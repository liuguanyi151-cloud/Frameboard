const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const media = require("./media.cjs");
const core = require("./core.cjs");
const { prepareTimecodes } = require("./timecode.mjs");
const { candidates, proxyMapping } = require("./presented-frame.cjs");
const { presentationOrigin } = require("./presentation-origin.mjs");
const { buildScrubTrack } = require("./scrub-track.cjs");
const sharp = require("sharp");
const { CaptureReady } = require("./capture-ready.cjs");
const { verifiedSources } = require("./source-verification.cjs");

class Playback {
  constructor(root, emit, url, captureRoot = path.join(root, "capture-ready")) {
    this.root = root;
    this.emit = emit;
    this.url = url;
    this.chain = Promise.resolve();
    this.files = new Map();
    this.serial = 0;
    this.captureSerial = 0;
    this.captures = new CaptureReady(captureRoot);
  }
  publish(extra = {}) {
    this.emit({
      type: "sourceReady",
      sessionId: this.sessionId,
      source: { ...this.source },
      frameCount: this.frames.length,
      ...extra,
    });
  }
  async stop() {
    this.controller?.abort();
    this.proxyController?.abort();
    this.previewController?.abort();
    this.serial++;
    this.captureSerial++;
    await Promise.allSettled([
      this.ready,
      this.chain,
      this.proxyPromise,
      this.captures.clear(),
    ]);
    this.proxyPromise = null;
    this.proxyMapping = null;
    this.trackPromise = null;
    this.source = null;
    this.sessionId = null;
  }
  async attach(source) {
    await this.stop();
    this.source = source;
    this.frames = [];
    this.proxyMapping = null;
    this.sessionId = core.uid();
    source.sessionId = this.sessionId;
    source.indexState = "loading";
    source.hashState = "loading";
    source.proxyState = "idle";
    delete source.proxyPhase;
    delete source.proxyAudioCodec;
    delete source.preparationError;
    this.controller = new AbortController();
    this.identityReady = new Promise((resolve, reject) => {
      this.identityResolve = resolve;
      this.identityReject = reject;
    });
    this.identityReady.catch(() => {});
    this.ready = this.prepare(this.controller.signal).catch((e) => {
      this.identityReject?.(e);
      if (!this.controller.signal.aborted) {
        source.indexState = "error";
        source.hashState = source.hashState === "ready" ? "ready" : "error";
        source.preparationError = e.message;
        if (e.message.includes("内容已变化")) source.available = false;
        this.publish();
      }
    });
  }
  async prepare(signal) {
    const source = this.source;
    if (source.audioTrack === undefined) {
      source.audioTrack = (await media.probe(source.path)).audioTrack;
      signal.throwIfAborted();
    }
    await fs.mkdir(this.root, { recursive: true });
    const previewDir = path.join(this.root, "preview");
    await fs.mkdir(previewDir, { recursive: true });
    const previewEntries = await fs.readdir(previewDir, {
      withFileTypes: true,
    });
    for (const entry of previewEntries.filter(
      (e) => e.isDirectory() && e.name.startsWith("window-"),
    ))
      await fs.rm(path.join(previewDir, entry.name), {
        recursive: true,
        force: true,
      });
    const previews = await Promise.all(
      previewEntries
        .filter((e) => e.isFile())
        .map(async ({ name }) => {
          const file = path.join(previewDir, name);
          return { file, mtime: (await fs.stat(file)).mtimeMs };
        }),
    );
    for (const entry of previews.sort((a, b) => b.mtime - a.mtime).slice(96))
      await fs.rm(entry.file, { force: true });
    const st = await fs.stat(source.path);
    const key = createHash("sha256")
      .update(`${source.path}:${st.size}:${st.mtimeMs}`)
      .digest("hex");
    const manifest = path.join(this.root, key + ".json");
    // Keep the active index and one large audio compatibility copy. Video
    // stream copy can exceed the normal cache budget on a single 4K source.
    const entries = await fs.readdir(this.root, { withFileTypes: true });
    const records = await Promise.all(
      entries
        .filter((e) => e.isFile())
        .map(async (e) => {
          const file = path.join(this.root, e.name);
          const st = await fs.stat(file);
          return { file, size: st.size, mtime: st.mtimeMs };
        }),
    );
    const budget = 2 * 1024 ** 3;
    records.sort((a, b) => a.mtime - b.mtime);
    const cachedFiles = new Set(records.map(({ file }) => file));
    const largeAudioCopy = records.findLast(
      ({ file, size }) =>
        size > budget &&
        /-bitstream-v4-(?:aac|flac)-\d+\.mp4$/u.test(file) &&
        cachedFiles.has(file + ".map.json"),
    );
    const retained = new Set([manifest]);
    if (largeAudioCopy) {
      retained.add(largeAudioCopy.file);
      retained.add(largeAudioCopy.file + ".map.json");
    }
    const evictable = records.filter(({ file }) => !retained.has(file));
    let bytes = evictable.reduce((sum, r) => sum + r.size, 0);
    for (const r of evictable) {
      if (bytes <= budget) break;
      await fs.rm(r.file, { force: true });
      bytes -= r.size;
    }
    const memoryHint = verifiedSources.candidate(
      source.path,
      await fs.stat(source.path, { bigint: true }),
    );
    let cached;
    try {
      if (!memoryHint) {
        cached = JSON.parse(await fs.readFile(manifest, "utf8"));
      }
    } catch {}
    const cachedIndex =
      memoryHint ||
      (cached?.version === 3 &&
        Array.isArray(cached.frames) &&
        cached.frames.length);
    const hashWork = verifiedSources
      .verify(source.path, signal)
      .then((ticket) => {
        const { hash } = ticket;
        if (source.hash && source.hash !== hash)
          throw Error("源文件内容已变化，请重新导入");
        source.hash = hash;
        source.hashState = "ready";
        this.identityResolve?.(hash);
        this.publish();
        return ticket;
      });
    const report = (indexed, phase) => {
      if (!signal.aborted) this.publish({ indexed, phase });
    };
    const indexWork = cachedIndex
      ? null
      : media.index(source, signal, report);
    const work = await Promise.allSettled([
      hashWork,
      indexWork || Promise.resolve(null),
    ]);
    for (const outcome of work)
      if (outcome.status === "rejected") throw outcome.reason;
    const ticket = work[0].value,
      hash = ticket.hash;
    const memory = verifiedSources.index(ticket);
    if (memory) {
      this.frames = memory.frames;
      Object.assign(source, memory.metadata);
    } else if (
      cached?.hash === hash &&
      cached.version === 3 &&
      Array.isArray(cached.frames) &&
      cached.frames.length
    ) {
      this.frames = cached.frames;
      Object.assign(source, cached.metadata);
      await fs.utimes(manifest, new Date(), new Date()).catch(() => {});
    } else {
      this.frames =
        work[1].value ||
        (await media.index(source, signal, report));
      const metadata = {
        startTime: source.startTime,
        duration: source.duration,
        vfr: source.vfr,
      };
      const temp = manifest + "." + this.sessionId + ".tmp";
      await fs.writeFile(
        temp,
        JSON.stringify({ version: 3, hash, metadata, frames: this.frames }),
      );
      await fs.rename(temp, manifest);
    }
    if (signal.aborted) return;
    const after = await fs.stat(source.path);
    if (after.size !== st.size || after.mtimeMs !== st.mtimeMs)
      throw Error("准备期间源文件内容已变化，请重新导入");
    source.indexState = "ready";
    prepareTimecodes(source, this.frames);
    verifiedSources.rememberIndex(ticket, this.frames, {
      startTime: source.startTime,
      duration: source.duration,
      vfr: source.vfr,
    });
    this.publish();
  }
  check(sessionId) {
    if (sessionId && sessionId !== this.sessionId)
      throw Error("视频会话已切换");
    if (this.source?.indexState !== "ready")
      throw Error(this.source?.preparationError || "正在准备帧索引");
  }
  resolve(request) {
    this.check(request.sessionId);
    if (request.index !== undefined && !Number.isFinite(request.index))
      throw Error("无效帧序号");
    let n =
      request.index !== undefined
        ? Math.max(
            0,
            Math.min(this.frames.length - 1, Math.round(request.index)),
          )
        : core.closest(this.frames, Number(request.time) || 0);
    if (request.floor === true && request.index === undefined) {
      const t = Number(request.time);
      if (!Number.isFinite(t) || t < 0) throw Error("无效定位时间");
      let lo = 0,
        hi = this.frames.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (this.frames[mid].time <= t + 0.000001) lo = mid + 1;
        else hi = mid;
      }
      n = Math.max(0, lo - 1);
    }
    return {
      ...this.frames[n],
      nextTime: this.frames[n + 1]?.time ?? this.source.duration,
      sessionId: this.sessionId,
    };
  }
  async scrubTrack(sessionId) {
    if (!sessionId) return null;
    this.check(sessionId);
    this.trackPromise ??= buildScrubTrack(
      this.source,
      this.frames,
      this.controller.signal,
      media.run,
    ).catch(() => null);
    const track = await this.trackPromise;
    this.check(sessionId);
    return track;
  }
  async resolvePresented(request) {
    this.check(request.sessionId);
    const sessionId = this.sessionId,
      source = this.source,
      frames = this.frames,
      mapping = this.proxyMapping,
      signal = this.controller.signal;
    const { mediaTime, proxy, sample } = request;
    if (!Number.isFinite(mediaTime) || mediaTime < 0)
      throw Error("播放器尚未呈现有效画面");
    let indices;
    if (proxy) {
      if (!mapping || source.proxyState !== "ready")
        throw Error("预览副本映射尚未就绪");
      indices = candidates(mapping, mediaTime, 0, 0.002).map(
        (i) => mapping[i].index,
      );
    } else {
      const origin = presentationOrigin(source.startTime, request.firstMediaTime);
      indices = candidates(frames, mediaTime, origin ?? source.startTime ?? 0);
      if (origin === null) indices.push(...candidates(frames, mediaTime));
      indices = [...new Set(indices)];
    }
    if (!indices.length) throw Error("播放器画面时间戳未匹配源帧，请重新定位");
    let index = indices[0];
    if (indices.length > 1) {
      if (
        typeof sample !== "string" ||
        sample.length > 160000 ||
        !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(sample)
      )
        throw Error("重复时间戳需要画面校验，当前帧身份待确认");
      const input = await sharp(Buffer.from(sample.split(",")[1], "base64"))
        .resize(96, 96, { fit: "inside", background: "#000000" })
        .removeAlpha()
        .raw()
        .toBuffer();
      const scores = [];
      for (const i of indices.slice(0, 12)) {
        const image = await media.previewFrame(
          source,
          frames,
          i,
          path.join(this.root, "identity"),
          signal,
        );
        let output;
        try {
          output = await sharp(image.file)
            .resize(96, 96, { fit: "inside", background: "#000000" })
            .removeAlpha()
            .raw()
            .toBuffer();
        } finally {
          await fs.rm(image.file, { force: true }).catch(() => {});
        }
        if (sessionId !== this.sessionId || signal.aborted)
          throw Error("视频会话已切换");
        if (input.length !== output.length) continue;
        let sum = 0;
        for (let j = 0; j < input.length; j++)
          sum += Math.abs(input[j] - output[j]);
        scores.push({ index: i, error: sum / input.length });
      }
      scores.sort((a, b) => a.error - b.error);
      if (
        indices.length > 12 ||
        !scores.length ||
        scores[0].error > 45 ||
        (scores.length > 1 && scores[1].error - scores[0].error < 2)
      )
        throw Error("画面无法唯一对应源帧，当前帧身份待确认");
      index = scores[0].index;
    }
    if (sessionId !== this.sessionId || signal.aborted)
      throw Error("视频会话已切换");
    return { ...frames[index], sessionId };
  }
  cancelPreview() {
    this.serial++;
    this.previewController?.abort();
    this.cancelCapturePreparation();
  }
  cancelCapturePreparation() {
    this.captureSerial++;
    this.captures.cancel();
  }
  async prepareCapture(request) {
    this.check(request.sessionId);
    if (request.cancel === true) {
      this.cancelCapturePreparation();
      return false;
    }
    if (
      !Number.isInteger(request.index) ||
      request.index < 0 ||
      request.index >= this.frames.length
    )
      throw Error("无效帧序号");
    const frame = this.resolve(request),
      source = this.source,
      frames = this.frames,
      serial = ++this.captureSerial;
    // Avoid speculative large originals and resource contention during proxy
    // conversion; explicit capture still supports these sources normally.
    if (
      source.proxyState === "loading" ||
      source.width * source.height > 16 * 1024 ** 2
    )
      return false;
    await this.prioritize();
    if (serial !== this.captureSerial || request.sessionId !== this.sessionId)
      return false;
    const ready = await this.captures.request(
      source,
      frames,
      frame,
      this.sessionId,
    );
    return (
      !!ready &&
      serial === this.captureSerial &&
      request.sessionId === this.sessionId
    );
  }
  prioritize() {
    this.priorityUntil = Date.now() + 1000;
    if (this.prefetching) this.previewController?.abort();
    // The bounded background encoder keeps its work while foreground decoding runs.
    return this.prefetching ? this.chain : Promise.resolve();
  }
  cancelProxy(sessionId) {
    if (sessionId !== this.sessionId) throw Error("视频会话已切换");
    this.proxyCancelled = true;
    this.proxyController?.abort();
  }
  async preview(request) {
    this.cancelCapturePreparation();
    const frame = this.resolve(request),
      source = this.source,
      frames = this.frames;
    const serial = ++this.serial;
    const cached = await media.cachedPreviewFrame(
      source,
      frames,
      frame.index,
      path.join(this.root, "preview"),
    );
    if (serial !== this.serial) return null;
    if (cached) {
      await this.retainPreviews([cached]);
      return serial === this.serial
        ? {
            ...cached,
            sessionId: this.sessionId,
            requestId: request.requestId,
            url: this.url(cached.file),
          }
        : null;
    }
    this.prioritize();
    this.previewController?.abort();
    const work = async () => {
      if (serial !== this.serial) return null;
      const controller = new AbortController();
      this.previewController = controller;
      try {
        this.interactive = true;
        const result = await media.previewFrame(
          source,
          frames,
          frame.index,
          path.join(this.root, "preview"),
          controller.signal,
        );
        if (serial !== this.serial) return null;
        await this.retainPreviews([result]);
        return {
          ...result,
          sessionId: this.sessionId,
          requestId: request.requestId,
          url: this.url(result.file),
        };
      } catch (e) {
        if (controller.signal.aborted) return null;
        throw e;
      } finally {
        this.interactive = false;
        this.priorityUntil = Date.now() + 500;
      }
    };
    const result = this.chain.then(work);
    this.chain = result.catch(() => {});
    result.then(
      (value) => {
        // A large-source 11-frame speculative decode competes with original
        // capture. Explicit nearby-frame requests remain available at any size.
        if (
          value &&
          serial === this.serial &&
          this.source?.proxyState !== "loading" &&
          this.source.width * this.source.height <= 1920 * 1080
        )
          this.prefetch(frame.index, serial);
      },
      () => {},
    );
    return result;
  }
  async previewWindow(request) {
    this.cancelCapturePreparation();
    const frame = this.resolve(request),
      source = this.source,
      frames = this.frames,
      sessionId = this.sessionId,
      serial = ++this.serial;
    this.prioritize();
    this.previewController?.abort();
    const work = async () => {
      if (serial !== this.serial) return null;
      const controller = new AbortController();
      this.previewController = controller;
      try {
        this.interactive = true;
        const indices = Array.from(
          { length: 11 },
          (_, i) => frame.index + i - 5,
        ).filter((i) => i >= 0 && i < frames.length);
        const results = await media.previewFrames(
          source,
          frames,
          indices,
          path.join(this.root, "preview"),
          controller.signal,
        );
        if (serial !== this.serial || sessionId !== this.sessionId) return null;
        await this.retainPreviews(results);
        return results.map((r) => ({ ...r, sessionId, url: this.url(r.file) }));
      } catch (e) {
        if (controller.signal.aborted) return null;
        throw e;
      } finally {
        this.interactive = false;
        this.priorityUntil = Date.now() + 500;
      }
    };
    const result = this.chain.then(work);
    this.chain = result.catch(() => {});
    return result;
  }
  prefetch(n, serial) {
    this.chain = this.chain
      .then(async () => {
        if (serial !== this.serial || this.source?.proxyState === "loading")
          return;
        const controller = new AbortController();
        this.previewController = controller;
        const indices = Array.from({ length: 11 }, (_, i) => n + i - 5).filter(
          (i) => i >= 0 && i < this.frames.length,
        );
        try {
          this.prefetching = true;
          const results = await media.previewFrames(
            this.source,
            this.frames,
            indices,
            path.join(this.root, "preview"),
            controller.signal,
          );
          await this.retainPreviews(results);
        } catch {
          /* User interaction or a source switch preempts speculative work. */
        } finally {
          this.prefetching = false;
        }
      })
      .catch(() => {});
  }
  async retainPreviews(results) {
    for (const r of results) {
      this.files.delete(r.file);
      this.files.set(r.file, true);
    }
    while (this.files.size > 96) {
      const old = this.files.keys().next().value;
      this.files.delete(old);
      await fs.rm(old, { force: true }).catch(() => {});
    }
  }
  async readProxyMapping(file, hash, signal) {
    await fs.access(file);
    const saved = JSON.parse(await fs.readFile(file + ".map.json", "utf8"));
    if (
      saved.version !== 4 ||
      saved.mode !== "stream-copy" ||
      saved.hash !== hash ||
      typeof saved.fileHash !== "string" ||
      !Array.isArray(saved.mapping) ||
      saved.mapping.length !== this.frames.length ||
      saved.mapping.some(
        (entry, i) =>
          !Number.isFinite(entry.time) ||
          entry.index !== this.frames[i].index ||
          (i > 0 && entry.time < saved.mapping[i - 1].time),
      ) ||
      saved.fileHash !== (await media.hash(file, signal))
    )
      throw Error("预览映射缓存失效");
    return saved.mapping;
  }

  async proxy(sessionId, supportsFlac = false) {
    if (sessionId && sessionId !== this.sessionId)
      throw Error("视频会话已切换");
    if (this.proxyPromise) return this.proxyPromise;
    const source = this.source;
    const controller = new AbortController();
    this.proxyController = controller;
    const signal = AbortSignal.any([this.controller.signal, controller.signal]);
    this.proxyCancelled = false;
    this.proxyPromise = (async () => {
      await this.ready;
      if (signal.aborted) return null;
      this.check(sessionId);
      source.proxyState = "loading";
      source.proxyProgress = 0;
      source.proxyPhase = "cache";
      this.publish();
      // Full hash keys prevent proxy reuse for a different source.
      const hash = source.hash || (await media.hash(source.path, signal));
      const audio = source.audioTrack;
      const codecs = audio?.needsCompatibility
        ? supportsFlac ? ["flac", "aac"] : ["aac"]
        : ["copy"];
      const fileFor = (codec) => path.join(
        this.root,
        `${hash}-bitstream-v4${codec === "copy" ? "" : `-${codec}-${audio.stream}`}.mp4`,
      );
      let selected;
      this.proxyMapping = null;
      for (const codec of codecs) {
        const file = fileFor(codec);
        try {
          this.proxyMapping = await this.readProxyMapping(file, hash, signal);
          selected = { codec, file };
          if (codec !== "copy")
            await fs.utimes(file, new Date(), new Date()).catch(() => {});
          break;
        } catch {
          if (signal.aborted) return null;
        }
      }
      if (!selected) {
        while (
          (this.interactive || Date.now() < (this.priorityUntil || 0)) &&
          !signal.aborted
        )
          await new Promise((r) => setTimeout(r, 100));
        for (const codec of codecs) {
          if (signal.aborted) return null;
          const file = fileFor(codec);
          const mapFile = file + ".map.json";
          let generated, tempMap;
          try {
            source.proxyProgress = 0;
            source.proxyPhase = "encoding";
            this.publish();
            generated = await media.proxy(
              source,
              this.root,
              signal,
              (percent) => {
                source.proxyProgress = Math.min(99, percent);
                this.publish();
              },
              codec,
            );
            source.proxyPhase = "verifying";
            this.publish();
            const proxySource = await media.probe(generated);
            if (codec !== "copy" && proxySource.audioTrack?.codec !== codec)
              throw Error("未能生成可播放的兼容音轨");
            const original = await media.probe(source.path);
            for (const key of [
              "codec",
              "codedWidth",
              "codedHeight",
              "width",
              "height",
              "pixelFormat",
              "rotation",
              "sampleAspectRatio",
              "colorSpace",
              "colorTransfer",
              "colorPrimaries",
              "colorRange",
            ])
              if (
                (original[key] ?? "unknown") !== (proxySource[key] ?? "unknown")
              )
                throw Error(`兼容封装改变了画面属性（${key}），已拒绝使用`);
            // An audio-only conversion can reuse the exact displayed frame
            // times when the video packets, decoder config and timestamps match.
            const identicalVideo =
              codec !== "copy" &&
              (await media.sameVideoPackets(original, proxySource, signal));
            const mapping = identicalVideo
              ? this.frames.map(({ time, index }) => ({ time, index }))
              : proxyMapping(
                  this.frames,
                  await media.index(proxySource, signal),
                );
            const fileHash = await media.hash(generated, signal);
            tempMap = mapFile + "." + this.sessionId + ".tmp";
            await fs.writeFile(
              tempMap,
              JSON.stringify({
                version: 4,
                mode: "stream-copy",
                hash,
                fileHash,
                mapping,
              }),
            );
            if (signal.aborted) return null;
            await fs.rename(generated, file);
            await fs.rename(tempMap, mapFile);
            this.proxyMapping = mapping;
            selected = { codec, file };
            break;
          } catch (e) {
            if (signal.aborted) return null;
            if (codec !== "flac") throw e;
          } finally {
            if (generated)
              await fs.rm(generated, { force: true }).catch(() => {});
            if (tempMap) await fs.rm(tempMap, { force: true }).catch(() => {});
          }
        }
      }
      if (signal.aborted) return null;
      source.proxyState = "ready";
      source.proxyAudioCodec = selected.codec === "copy" ? undefined : selected.codec;
      source.proxyProgress = 100;
      delete source.proxyPhase;
      this.publish();
      return this.url(selected.file);
    })()
      .catch((e) => {
        if (!signal.aborted) {
          source.proxyState = "error";
          delete source.proxyPhase;
          this.publish();
        }
        throw e;
      })
      .finally(() => {
        this.proxyPromise = null;
        if (this.proxyCancelled && this.source === source) {
          source.proxyState = "idle";
          delete source.proxyPhase;
          this.publish();
        }
      });
    return this.proxyPromise;
  }
}
module.exports = { Playback };
