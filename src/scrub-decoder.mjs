// A single session owns the decoder and its full-resolution presentation cache.
// Exact capture never reads this cache. All images come from the original AVC track.
export class FrameCache {
  constructor(budget) {
    this.budget = budget;
    this.bytes = 0;
    this.frames = new Map();
    this.confirmed = new Set();
  }
  take(index) {
    const bitmap = this.frames.get(index);
    if (bitmap) {
      this.frames.delete(index);
      this.frames.set(index, bitmap);
    }
    return bitmap;
  }
  promote(index) {
    const image = this.take(index);
    if (image) this.confirmed.add(index);
    return image;
  }
  put(index, bitmap) {
    if (this.frames.has(index)) {
      bitmap.close();
      return;
    }
    this.frames.set(index, bitmap);
    this.bytes += bitmap.width * bitmap.height * 4;
    while (this.bytes > this.budget || this.frames.size > 32) {
      // Reserve a slot for the in-flight result. Mouse travel and speculative
      // neighbours must not evict the entire history of actual stops.
      const key =
        [...this.frames.keys()].find(
          (k) => k !== index && !this.confirmed.has(k),
        ) ?? this.frames.keys().next().value;
      const oldest = this.frames.get(key);
      this.frames.delete(key);
      this.confirmed.delete(key);
      this.bytes -= oldest.width * oldest.height * 4;
      oldest.close();
    }
  }
  clear() {
    for (const image of this.frames.values()) image.close();
    this.frames.clear();
    this.confirmed.clear();
    this.bytes = 0;
  }
}

// Each MP4 access unit can contain several NALs. Only plain, disposable
// non-reference pictures may be omitted; parameter sets and SEI are retained.
export function packetType(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let idr = false,
    slice = false,
    disposable = true;
  for (let n = 0; n < bytes.length;) {
    if (n + 5 > bytes.length) return null;
    const size = view.getUint32(n),
      header = bytes[n + 4],
      type = header & 31;
    if (!size || n + 4 + size > bytes.length || header & 128) return null;
    if (type === 5) idr = true;
    if (type === 1 || type === 5) slice = true;
    if (type !== 9 && (type !== 1 || header & 96)) disposable = false;
    n += size + 4;
  }
  return !slice ? null : idr ? "key" : disposable ? "discardable" : "delta";
}

export function sampleWindow(samples, index) {
  const count = samples.length / 4;
  if (!Number.isInteger(index) || index < 0 || index >= count) return null;
  let base = index;
  while (base > 0 && !samples[base * 4 + 3] && index - base <= 512) base--;
  if (!samples[base * 4 + 3]) return null;
  const start = samples[base * 4],
    target = samples[index * 4];
  // Decode order can differ from display order, including future reference
  // pictures. Require a complete closed group before using the byte ranges.
  const ids = [];
  let last = base;
  while (last < count && (last === base || !samples[last * 4 + 3])) {
    const offset = samples[last * 4];
    if (last - base > 512 || offset < start) return null;
    if (offset <= target) ids.push(last);
    last++;
  }
  if (last < count && samples[last * 4] <= target) return null;
  ids.sort((a, b) => samples[a * 4] - samples[b * 4]);
  const end = target + samples[index * 4 + 1];
  if (end - start > 32 * 1024 ** 2) return null;
  return { start, end, ids };
}

export class ScrubDecoder {
  constructor(track, url) {
    this.track = track;
    this.url = url;
    this.cache = new FrameCache(track.budget);
    this.config = {
      codec: track.codec,
      description: track.description,
      codedWidth: track.width,
      codedHeight: track.height,
      hardwareAcceleration: "prefer-hardware",
    };
    this.failed = false;
    this.job = null;
    this.decoder = null;
    this.timer = null;
    this.previous = -1;
  }
  static async create(track, url) {
    if (!track || !globalThis.VideoDecoder || !globalThis.OffscreenCanvas)
      return null;
    const engine = new ScrubDecoder(track, url);
    if (!(await VideoDecoder.isConfigSupported(engine.config)).supported)
      return null;
    return engine;
  }
  cancel() {
    this.job?.abort.abort();
    this.job = null;
    if (this.decoder?.state === "configured" && this.decoding) {
      this.decoder.reset();
    }
    this.decoding = false;
    clearTimeout(this.timer);
    if (this.decoder) this.timer = setTimeout(() => this.release(), 20000);
  }
  release() {
    this.cancel();
    if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    this.decoder = null;
    this.surface = null;
    clearTimeout(this.timer);
  }
  close() {
    this.release();
    this.cache.clear();
    this.failed = true;
  }
  output(frame) {
    try {
      const job = this.job;
      if (!job || job.abort.signal.aborted) return;
      const i = job.indices.get(frame.timestamp);
      if (i === undefined || (i !== job.index && i !== job.neighbor)) return;
      const { width, height } = this.track;
      if (
        frame.displayWidth !== width ||
        frame.displayHeight !== height ||
        ["pq", "hlg", "smpte2084", "arib-std-b67"].includes(
          frame.colorSpace.transfer,
        )
      )
        return;
      if (!this.surface) this.surface = new OffscreenCanvas(width, height);
      this.surface.getContext("2d", { alpha: false }).drawImage(frame, 0, 0);
      const image = this.surface.transferToImageBitmap();
      if (i === job.index) job.image = image;
      else job.extra = image;
    } catch {
      /* Missing target triggers native playback fallback. */
    } finally {
      frame.close();
    }
  }
  async decode(job) {
    const { samples, size } = this.track,
      { index, abort } = job;
    const range = sampleWindow(samples, index);
    if (!range) return false;
    const { start, end, ids } = range;
    const response = await fetch(this.url, {
      headers: { Range: "bytes=" + start + "-" + (end - 1) },
      signal: abort.signal,
    });
    if (
      response.status !== 206 ||
      response.headers.get("content-range") !==
        "bytes " + start + "-" + (end - 1) + "/" + size
    ) {
      await response.body?.cancel();
      return false;
    }
    const data = new Uint8Array(await response.arrayBuffer());
    if (data.length !== end - start || abort.signal.aborted) return false;
    const packets = [];
    for (const i of ids) {
      const pos = samples[i * 4] - start;
      const bytes = data.subarray(pos, pos + samples[i * 4 + 1]),
        type = packetType(bytes);
      if (!type || (i === ids[0]) !== (type === "key")) return false;
      if (type === "discardable" && i !== index) continue;
      const timestamp = samples[i * 4 + 2];
      job.indices.set(timestamp, i);
      packets.push({
        timestamp,
        type: type === "key" ? "key" : "delta",
        data: bytes,
      });
    }
    if (!this.decoder) {
      const instance = new VideoDecoder({
        output: (f) => (this.decoder === instance ? this.output(f) : f.close()),
        error: () => {
          if (this.decoder === instance) this.close();
        },
      });
      this.decoder = instance;
    }
    const decoder = this.decoder;
    if (decoder.state !== "configured") decoder.configure(this.config);
    this.decoding = true;
    for (const packet of packets) {
      if (decoder.decodeQueueSize >= 6) {
        await new Promise((resolve) => {
          const wake = () => {
            decoder.removeEventListener("dequeue", wake);
            abort.signal.removeEventListener("abort", wake);
            resolve();
          };
          abort.signal.addEventListener("abort", wake);
          decoder.addEventListener("dequeue", wake);
        });
      }
      if (abort.signal.aborted) return false;
      decoder.decode(new EncodedVideoChunk(packet));
    }
    await decoder.flush();
    if (abort.signal.aborted || !job.image) return false;
    if (
      job.extra &&
      this.cache.frames.size <
        Math.floor(
          this.track.budget / (this.track.width * this.track.height * 4) / 2,
        )
    ) {
      this.cache.put(job.neighbor, job.extra);
      job.extra = null;
    }
    this.cache.put(index, job.image);
    job.image = null;
    this.previous = index;
    return true;
  }
  request(index) {
    if (this.failed) return Promise.resolve(false);
    if (this.job?.index === index) return this.job.promise;
    this.cancel();
    if (this.cache.take(index)) return Promise.resolve(true);
    const job = {
      index,
      neighbor: index + (index >= this.previous ? 1 : -1),
      indices: new Map(),
      abort: new AbortController(),
    };
    this.job = job;
    clearTimeout(this.timer);
    const deadline = setTimeout(() => {
      if (this.job === job) this.close();
    }, 1800);
    job.promise = this.decode(job)
      .catch(() => {
        if (!job.abort.signal.aborted) this.failed = true;
        return false;
      })
      .finally(() => {
        clearTimeout(deadline);
        job.image?.close();
        job.extra?.close();
        if (this.job === job) {
          this.job = null;
          this.decoding = false;
          if (this.failed) this.close();
          else this.timer = setTimeout(() => this.release(), 20000);
        }
      });
    return job.promise;
  }
  paint(index, canvas, confirmed) {
    const image = confirmed
      ? this.cache.promote(index)
      : this.cache.take(index);
    if (!image || !canvas) return false;
    if (canvas.width !== image.width || canvas.height !== image.height) {
      canvas.width = image.width;
      canvas.height = image.height;
    }
    const context = canvas.getContext("2d", { alpha: false });
    if (!context || context.isContextLost?.()) return false;
    context.drawImage(image, 0, 0);
    return true;
  }
}
