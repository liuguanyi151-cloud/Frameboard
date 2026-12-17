const fs = require("node:fs/promises"),
  path = require("node:path"),
  { spawn } = require("node:child_process"),
  { createHash } = require("node:crypto"),
  { createReadStream } = require("node:fs"),
  readline = require("node:readline");
const sharp = require("sharp");
const os = require("node:os");
sharp.cache({ memory: 64, files: 16, items: 64 });
sharp.concurrency(2);
const { uid, frameBounds } = require("./core.cjs");
const shots = require("./shot-cuts.cjs");
const { sampleIndex } = require("./hevc-sample-index.cjs");
const { prepareTimecodes } = require("./timecode.mjs");
let binaryRoot;
async function findBin(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  if (entries.some((e) => e.name === "ffmpeg.exe")) return root;
  for (const e of entries)
    if (e.isDirectory()) {
      const found = await findBin(path.join(root, e.name));
      if (found) return found;
    }
}
async function init(root) {
  binaryRoot = await findBin(root);
  if (!binaryRoot) throw Error("随包 FFmpeg 组件缺失，请重新安装");
}
function run(
  tool,
  args,
  { signal, onLine, onErrorLine, readOutput, priority } = {},
) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Error("任务已取消"));
      return;
    }
    const p = spawn(path.join(binaryRoot, tool + ".exe"), args, {
      windowsHide: true,
      shell: false,
    });
    if (priority !== undefined)
      p.once("spawn", () => {
        try {
          os.setPriority(p.pid, priority);
        } catch {
          /* Thread limits still apply. */
        }
      });
    let out = "",
      err = "",
      spawnError,
      outputError;
    const abort = () => p.kill();
    signal?.addEventListener("abort", abort, { once: true });
    const output =
      readOutput &&
      Promise.resolve()
        .then(() => readOutput(p.stdout))
        .then(
          (value) => {
            out = value;
          },
          (error) => {
            outputError = error;
            p.kill();
          },
        );
    if (!readOutput && !onLine)
      p.stdout.on("data", (d) => {
        out += d;
      });
    if (onLine)
      readline.createInterface({ input: p.stdout }).on("line", onLine);
    if (onErrorLine)
      readline.createInterface({ input: p.stderr }).on("line", onErrorLine);
    p.stderr.on("data", (d) => {
      err = (err + d).slice(-16000);
    });
    p.on("error", (e) => {
      spawnError = e;
    });
    p.on("close", async (c) => {
      await output;
      signal?.removeEventListener("abort", abort);
      if (signal?.aborted) reject(Error("任务已取消"));
      else if (spawnError) reject(spawnError);
      else if (outputError) reject(outputError);
      else if (c === 0) resolve(out);
      else reject(Error(err || `${tool} 退出 ${c}`));
    });
  });
}
async function hash(file, signal) {
  const h = createHash("sha256");
  for await (const b of createReadStream(file)) {
    if (signal?.aborted) throw Error("任务已取消");
    h.update(b);
  }
  return h.digest("hex");
}
async function probe(file) {
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw Error("请选择本地视频文件");
  const data = JSON.parse(
    await run("ffprobe", [
      "-v",
      "error",
      "-show_format",
      "-show_streams",
      "-of",
      "json",
      file,
    ]),
  );
  const v = data.streams.find(
    (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
  );
  if (!v) throw Error("未找到可解码的视频流");
  const audioStreams = data.streams.filter((s) => s.codec_type === "audio");
  const audio =
    audioStreams.find((s) => s.disposition?.default) ?? audioStreams[0];
  const rotation = Number(
    v.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ||
      v.tags?.rotate ||
      0,
  );
  const sar = (v.sample_aspect_ratio || "1:1").split(":").map(Number);
  let width = Math.round(v.width * (sar[0] / sar[1] || 1)),
    height = v.height;
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  return {
    id: uid(),
    path: file,
    name: path.basename(file),
    size: stat.size,
    duration: Number(data.format.duration || v.duration),
    width,
    height,
    codedWidth: v.width,
    codedHeight: v.height,
    rotation,
    stream: v.index,
    fps: v.avg_frame_rate,
    nominalFps: v.r_frame_rate,
    timeBase: v.time_base,
    codec: v.codec_name,
    audioTrack: audio
      ? {
          stream: audio.index,
          codec: audio.codec_name,
          channels: audio.channels,
          needsCompatibility: ["ac3", "eac3"].includes(audio.codec_name),
        }
      : null,
    pixelFormat: v.pix_fmt,
    sampleAspectRatio: sar[0] / sar[1] || 1,
    colorSpace: v.color_space,
    colorTransfer: v.color_transfer,
    colorPrimaries: v.color_primaries,
    colorRange: v.color_range,
    vfr: null,
    hash: null,
    startTime: Number(v.start_time || 0),
    available: true,
  };
}
async function index(source, signal, progress) {
  // Leave CPU headroom for playback, fingerprinting and foreground captures.
  const threads =
    source.codec === "hevc"
      ? Math.max(1, Math.min(3, Math.floor(os.availableParallelism() / 4)))
      : ["h264", "vp9", "vp8", "av1"].includes(source.codec)
        ? Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 3)))
        : 1;
  const samples = await sampleIndex(source, threads, signal, progress, run);
  if (samples) return finishIndex(source, samples);
  if (threads > 1) {
    try {
      return await scanFrameIndex(source, signal, progress, threads);
    } catch (error) {
      if (signal?.aborted) throw error;
      // Keep the single-threaded behavior for files that fail parallel decoding.
    }
  }
  return scanFrameIndex(source, signal, progress, 1);
}

async function scanFrameIndex(source, signal, progress, threads) {
  progress?.(0, "decode");
  const frames = [];
  let lastProgress = 0;
  let decodeError = false;
  await run(
    "ffprobe",
    [
      "-v",
      "error",
      ...(threads > 1 ? [`-threads:${source.stream}`, String(threads)] : []),
      "-select_streams",
      String(source.stream),
      "-show_frames",
      "-show_entries",
      "frame=best_effort_timestamp,best_effort_timestamp_time,key_frame,pkt_pos,pkt_dts,pkt_size",
      "-of",
      "compact=p=0:nk=0",
      source.path,
    ],
    {
      signal,
      priority: os.constants.priority.PRIORITY_BELOW_NORMAL,
      onErrorLine:
        threads > 1
          ? (line) => {
              decodeError ||= !!line.trim();
            }
          : undefined,
      onLine: (line) => {
        const fields = Object.fromEntries(
          line
            .split("|")
            .filter((s) => s.includes("="))
            .map((s) => s.split("=")),
        );
        if (fields.best_effort_timestamp_time !== undefined) {
          let pts = Number(fields.best_effort_timestamp_time);
          if (Number.isFinite(pts)) {
            frames.push({
              index: frames.length,
              pts: fields.best_effort_timestamp,
              pos: fields.pkt_pos ?? null,
              ...(source.codec === "h264" ? { packetSize: Number(fields.pkt_size) } : {}),
              dts: fields.pkt_dts ?? null,
              time: pts,
              key: fields.key_frame === "1",
            });
            if (
              frames.length % 50 === 0 &&
              Date.now() - lastProgress >= 350
            ) {
              lastProgress = Date.now();
              progress?.(frames.length, "decode");
            }
          }
        }
      },
    },
  );
  if (decodeError) throw Error("并行帧索引解码失败");
  return finishIndex(source, frames);
}

function finishIndex(source, frames) {
  if (!frames.length) throw Error("无法建立有效解码帧索引");
  const start = frames[0].time;
  let deltas = [];
  for (let i = frames.length - 1; i >= 0; i--) {
    frames[i].time -= start;
    if (i && frames[i].time < frames[i - 1].time - start - 0.000001)
      throw Error("视频时间戳不连续，无法可靠精确定位");
    if (i)
      deltas.push(
        Math.round((frames[i].time - (frames[i - 1].time - start)) * 1e6),
      );
  }
  const positive = deltas.filter((d) => d > 0),
    median =
      [...positive].sort((a, b) => a - b)[Math.floor(positive.length / 2)] || 0;
  source.vfr = positive.some(
    (d) => Math.abs(d - median) > Math.max(100, median * 0.02),
  );
  source.startTime = start;
  source.duration = Math.max(
    source.duration || 0,
    frames.at(-1).time + (median / 1e6 || 0.04),
  );
  prepareTimecodes(source, frames);
  return frames;
}
async function quickShots(
  source,
  frames,
  start,
  end,
  threshold,
  signal,
  progress,
) {
  const { lo, hi } = frameBounds(frames, start, end);
  if (!Number.isFinite(threshold) || threshold < 1 || threshold > 100)
    throw Error("镜头检测灵敏度不正确");
  const cuts = [];
  let read = 0,
    header = null,
    mismatch = false,
    lastCut = -Infinity;
  // Decode in display order and compare exact PTS with the index. Detection
  // can use small frames. The selected indices are extracted from the source.
  const filter = `trim=end_frame=${hi + 1},scale=160:90:force_original_aspect_ratio=decrease,format=rgb24,scdet=t=0,metadata=mode=print:key=lavfi.scd.score:file='pipe\\:1'`;
  await run(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-copyts",
      "-threads",
      "2",
      "-noautorotate",
      "-i",
      source.path,
      "-map",
      `0:${source.stream}`,
      "-an",
      "-sn",
      "-dn",
      "-filter_threads",
      "1",
      "-vf",
      filter,
      "-fps_mode",
      "passthrough",
      "-frames:v",
      String(hi + 1),
      "-f",
      "null",
      "-",
    ],
    {
      signal,
      priority: os.constants.priority.PRIORITY_BELOW_NORMAL,
      onLine(line) {
        const match = /^frame:\s*(\d+)\s+pts:\s*(-?\d+)/.exec(line);
        if (match) {
          if (header) mismatch = true;
          header = match;
          return;
        }
        if (!line.startsWith("lavfi.scd.score=")) return;
        const index = read++;
        const score = Number(line.slice("lavfi.scd.score=".length));
        if (
          !header ||
          Number(header[1]) !== index ||
          header[2] !== String(frames[index]?.pts) ||
          !Number.isFinite(score)
        )
          mismatch = true;
        header = null;
        if (read % 60 === 0 || read === hi + 1) progress?.(read, hi + 1);
        if (
          !mismatch &&
          index > lo &&
          index <= hi &&
          score >= threshold &&
          frames[index].time - lastCut >= 0.25
        ) {
          cuts.push({ index, kind: "hard" });
          lastCut = frames[index].time;
        }
      },
    },
  );
  if (mismatch || header || read !== hi + 1)
    throw Error("镜头检测的解码帧与源索引不一致，请重新打开视频后重试");
  if (cuts.length >= 100000) throw Error("镜头数量过多，请缩小检测范围");
  return { lo, hi, cuts, flashes: [] };
}
async function shotTargets(
  source,
  frames,
  start,
  end,
  threshold,
  signal,
  progress,
) {
  const { lo, hi, cuts } = await quickShots(
    source,
    frames,
    start,
    end,
    threshold,
    signal,
    progress,
  );
  return shots.shotTargets(frames, lo, hi, cuts);
}
async function preciseShots(
  source,
  frames,
  start,
  end,
  modelPath,
  signal,
  progress,
) {
  const { lo, hi } = frameBounds(frames, start, end);
  await fs.access(modelPath).catch(() => {
    throw Error("精准检测模型缺失，请重新安装镜序或选择快速模式");
  });
  const first = Math.max(0, lo - 25),
    last = Math.min(frames.length - 1, hi + 25);
  const count = last - first + 1;
  let observed = 0,
    invalid = false;
  const scores = await run(
    "ffmpeg",
    [
      "-v",
      "info",
      "-nostats",
      "-nostdin",
      "-copyts",
      "-threads",
      "2",
      "-i",
      source.path,
      "-map",
      `0:${source.stream}`,
      "-an",
      "-sn",
      "-dn",
      "-filter_threads",
      "1",
      "-vf",
      `trim=start_frame=${first}:end_frame=${last + 1},scale=48:27,format=rgb24,showinfo=checksum=0`,
      "-fps_mode",
      "passthrough",
      "-c:v",
      "rawvideo",
      "-threads:v",
      "1",
      "-frames:v",
      String(count),
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    {
      signal,
      priority: os.constants.priority.PRIORITY_BELOW_NORMAL,
      onErrorLine(line) {
        const sample = /showinfo.*\bn:\s*(\d+)\s+pts:\s*(-?\d+)/.exec(line);
        if (!sample) return;
        if (
          Number(sample[1]) !== observed ||
          sample[2] !== String(frames[first + observed]?.pts)
        )
          invalid = true;
        observed++;
      },
      readOutput: (stream) =>
        require("./shot-scan.cjs").scanShotFrames(
          stream,
          count,
          modelPath,
          signal,
          progress,
        ),
    },
  );
  if (invalid || observed !== count)
    throw Error("精准检测的解码帧与源索引不一致，请重新打开视频");
  const result = shots.classifyShots(scores, first, lo, hi);
  if (result.cuts.length >= 100000) throw Error("镜头数量过多，请缩小检测范围");
  return { lo, hi, ...result };
}
async function extract(source, frame, dir, signal) {
  await fs.mkdir(dir, { recursive: true });
  const id = `${source.id}-${frame.index}`,
    file = path.join(dir, id + ".png"),
    thumb = path.join(dir, id + ".jpg");
  try {
    await fs.access(file);
  } catch {
    const temp = path.join(dir, id + ".part.png");
    const pairedThumb = path.join(dir, id + ".decode.part.jpg");
    try {
      if (source._frames)
        await decode(
          source,
          source._frames,
          frame.index,
          temp,
          signal,
          undefined,
          pairedThumb,
        );
      else
        await run(
          "ffmpeg",
          [
            "-v",
            "error",
            "-nostdin",
            "-i",
            source.path,
            "-map",
            `0:${source.stream}`,
            "-vf",
            `select=eq(n\\,${frame.index}),scale=${source.width}:${source.height}:flags=lanczos,setsar=1`,
            "-fps_mode",
            "passthrough",
            "-frames:v",
            "1",
            "-threads",
            "2",
            "-y",
            temp,
          ],
          { signal },
        );
      await sharp(temp).metadata();
      if (signal?.aborted) throw Error("截帧已取消");
      if (source._frames) {
        await sharp(pairedThumb).metadata();
        await fs.rename(pairedThumb, thumb);
      }
      await fs.rename(temp, file);
    } finally {
      await fs.rm(temp, { force: true });
      await fs.rm(pairedThumb, { force: true });
    }
  }
  try {
    await fs.access(thumb);
  } catch {
    const tempThumb = thumb + ".part.jpg";
    try {
      await sharp(file)
        .resize({
          width: 400,
          height: 300,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: 82 })
        .toFile(tempThumb);
      if (signal?.aborted) throw Error("截帧已取消");
      await fs.rename(tempThumb, thumb);
    } finally {
      await fs.rm(tempThumb, { force: true });
    }
  }
  return {
    id,
    sourceId: source.id,
    index: frame.index,
    time: frame.time,
    pts: frame.pts,
    width: source.width,
    height: source.height,
    file,
    thumb,
    method: "manual",
    hidden: false,
  };
}
async function proxy(source, dir, signal, progress, audioCodec = "aac") {
  const file = path.join(dir, source.id + "-copy.mp4"),
    temp = path.join(dir, source.id + "-copy.part.mp4");
  const audio = source.audioTrack;
  const convertAudio = audio?.needsCompatibility === true;
  const audioOptions = !convertAudio
    ? ["-c:a", "copy"]
    : audioCodec === "flac"
      ? ["-c:a", "flac", "-compression_level", "3", "-strict", "experimental"]
      : ["-c:a", "aac", "-b:a", audio.channels > 2 ? "384k" : "192k"];
  const colorTagged =
    source.colorSpace || source.colorPrimaries || source.colorTransfer || source.colorRange;
  // Local range requests can read the MP4 index at EOF. The audio
  // workaround does not need a second pass over the entire video file.
  const movFlags = [!convertAudio && "faststart", colorTagged && "write_colr"].filter(Boolean);
  try {
    await run(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-progress",
        "pipe:1",
        "-i",
        source.path,
        "-map",
        `0:${source.stream}`,
        "-map",
        convertAudio ? `0:${audio.stream}` : "0:a:0?",
        "-c:v",
        "copy",
        ...audioOptions,
        "-map_metadata",
        "0",
        ...(movFlags.length ? ["-movflags", "+" + movFlags.join("+")] : []),
        "-y",
        temp,
      ],
      {
        signal,
        priority: os.constants.priority.PRIORITY_BELOW_NORMAL,
        onLine: (line) => {
          if (line.startsWith("out_time_us="))
            progress?.(
              Math.min(
                100,
                (Number(line.split("=")[1]) / 1000000 / source.duration) * 100,
              ),
            );
        },
      },
    );
    await fs.rename(temp, file);
    return file;
  } catch (e) {
    if (signal?.aborted) throw e;
    throw Error(
      `无法在保留原视频码流的前提下完成兼容封装；未降低画质或重新编码。${e.message}`,
    );
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function videoPacketSignature(source, signal) {
  const signature = createHash("sha256");
  const isHash = (value) => /^SHA256:[a-f0-9]{64}$/u.test(value);
  const isTick = (value) => /^-?\d+$/u.test(value);
  let packets = 0;
  let stream;
  let valid = true;
  await run(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      String(source.stream),
      "-show_packets",
      "-show_streams",
      "-show_data_hash",
      "sha256",
      "-show_entries",
      "packet=pts,dts,duration,flags,data_hash:stream=codec_name,time_base,start_pts,extradata_hash",
      "-of",
      "compact=p=1:nk=0",
      source.path,
    ],
    {
      signal,
      priority: os.constants.priority.PRIORITY_BELOW_NORMAL,
      onErrorLine: (line) => {
        valid &&= !line.trim();
      },
      onLine: (line) => {
        const [section, ...entries] = line.split("|");
        if (section !== "packet" && section !== "stream") return;
        const fields = Object.fromEntries(
          entries.filter((x) => x.includes("=")).map((x) => x.split("=", 2)),
        );
        if (section === "stream") {
          stream = fields;
          return;
        }
        const { pts, dts, duration, data_hash, flags } = fields;
        if (![pts, dts, duration].every(isTick) || !isHash(data_hash) || !flags) {
          valid = false;
          return;
        }
        signature.update([pts, dts, duration, flags, data_hash].join("|") + "\n");
        packets++;
      },
    },
  );
  if (
    !valid || !packets || !stream ||
    !isTick(stream.start_pts) || !isHash(stream.extradata_hash)
  )
    return null;
  return signature
    .update([
      packets, stream.codec_name, stream.time_base, stream.start_pts, stream.extradata_hash,
    ].join("|"))
    .digest("hex");
}

async function sameVideoPackets(original, copy, signal) {
  if (original.timeBase !== copy.timeBase) return false;
  try {
    const expected = await videoPacketSignature(original, signal);
    return expected !== null && expected === (await videoPacketSignature(copy, signal));
  } catch (error) {
    if (signal?.aborted) throw error;
    return false;
  }
}

const extracting = new Map();
async function cachedExtract(source, frame, dir, signal) {
  const key = path.resolve(dir) + "/" + source.id + "/" + frame.index;
  if (extracting.has(key)) return extracting.get(key);
  const promise = extract(source, frame, dir, signal).finally(() =>
    extracting.delete(key),
  );
  extracting.set(key, promise);
  return promise;
}
module.exports = {
  init,
  run,
  probe,
  index,
  hash,
  extract: cachedExtract,
  proxy,
  sameVideoPackets,
  shotTargets,
  quickShots,
  preciseShots,
  decode,
  previewFrame,
  previewFrames,
  cachedPreviewFrame,
};

// Seek to a preceding keyframe, then validate every decoded PTS up to the
// requested frame against the full display-order index. Ambiguous seeks fall
// back to decoding from the start; timestamp equality alone is never identity.
async function decode(source, frames, n, file, signal, maxSize, thumbnail) {
  let anchor = n;
  while (anchor > 0 && !frames[anchor].key) anchor--;
  // Open GOPs may depend on the previous GOP; retry that anchor on mismatch.
  let previous = anchor;
  if (previous > 0) {
    previous--;
    while (previous > 0 && !frames[previous].key) previous--;
  }
  const scale = maxSize
    ? `scale=${source.width}:${source.height},scale=${maxSize}:${maxSize}:force_original_aspect_ratio=decrease,setsar=1`
    : `scale=${source.width}:${source.height}:flags=lanczos,setsar=1`;
  for (const start of [...new Set([anchor, previous, 0])]) {
    const observed = [];
    try {
      await run(
        "ffmpeg",
        [
          "-v",
          "info",
          "-nostdin",
          ...(start
            ? [
                "-seek_timestamp",
                "1",
                "-ss",
                String(
                  Math.max(
                    0,
                    frames[start].time + (source.startTime || 0) - 0.00001,
                  ),
                ),
              ]
            : []),
          "-copyts",
          "-threads",
          String(
            thumbnail
              ? Math.max(
                  1,
                  Math.min(4, Math.floor(os.availableParallelism() / 2)),
                )
              : 2,
          ),
          "-i",
          source.path,
          ...(thumbnail
            ? [
                "-filter_complex_threads",
                "2",
                "-filter_complex",
                `[0:${source.stream}]showinfo=checksum=0,select=eq(n\\,${n - start}),${scale},split=2[original][small];[small]scale=w='min(400,iw)':h='min(300,ih)':force_original_aspect_ratio=decrease[thumbnail]`,
                "-map",
                "[original]",
              ]
            : [
                "-map",
                `0:${source.stream}`,
                "-vf",
                `showinfo=checksum=0,select=eq(n\\,${n - start}),${scale}`,
              ]),
          "-fps_mode",
          "passthrough",
          "-frames:v",
          "1",
          "-compression_level",
          "1",
          "-threads",
          "2",
          "-y",
          file,
          ...(thumbnail
            ? [
                "-map",
                "[thumbnail]",
                "-fps_mode",
                "passthrough",
                "-frames:v",
                "1",
                "-threads",
                "1",
                "-q:v",
                "3",
                "-y",
                thumbnail,
              ]
            : []),
        ],
        {
          signal,
          priority: thumbnail
            ? os.constants.priority.PRIORITY_BELOW_NORMAL
            : undefined,
          onErrorLine: (line) => {
            const match = line.match(/\bn:\s*\d+\s+pts:\s*(-?\d+)\s+pts_time:/);
            if (match) observed.push(match[1]);
          },
        },
      );
      const valid =
        observed.length >= n - start + 1 &&
        observed
          .slice(0, n - start + 1)
          .every((pts, i) => pts === String(frames[start + i].pts));
      if (valid) return { fallback: start === 0 && anchor > 0 };
      if (start === 0) throw Error("解码时间戳与帧索引不一致，未使用近似画面");
    } catch (e) {
      if (signal?.aborted || start === 0) throw e;
    }
  }
}
async function previewFrame(source, frames, n, dir, signal) {
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${source.id}-${n}-preview-srgb-v1.png`);
  let fallback = false;
  try {
    await fs.access(file);
  } catch {
    const temp = file + ".part.png";
    try {
      ({ fallback } = await decode(source, frames, n, temp, signal, 1280));
      // FFmpeg PNGs can carry BT.709 cICP/gAMA metadata. The browser image
      // pipeline interprets that differently from its video pipeline. Convert
      // the preview to an explicitly tagged sRGB image; originals stay intact.
      const normalized = await sharp(temp)
        .withIccProfile("srgb")
        .png()
        .toBuffer();
      if (signal?.aborted) throw Error("预览已取消");
      await fs.writeFile(temp, normalized);
      await fs.rename(temp, file);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
  return { ...frames[n], sourceId: source.id, file, fallback };
}

function previewPath(source, n, dir) {
  return path.join(dir, `${source.id}-${n}-preview-srgb-v1.png`);
}
async function cachedPreviewFrame(source, frames, n, dir) {
  const file = previewPath(source, n, dir);
  try {
    await fs.access(file);
  } catch {
    return null;
  }
  return { ...frames[n], sourceId: source.id, file, fallback: false };
}
// Decode one bounded display-order window, verify every PTS, then publish
// normalized previews atomically. Only complete, verified frames are published.
async function previewFrames(source, frames, indices, dir, signal) {
  const wanted = [...new Set(indices)]
    .filter((n) => Number.isInteger(n) && n >= 0 && n < frames.length)
    .sort((a, b) => a - b);
  if (!wanted.length) return [];
  if (wanted.length > 11 || wanted.at(-1) - wanted[0] > 10)
    throw Error("附近帧窗口超限");
  await fs.mkdir(dir, { recursive: true });
  const cached = await Promise.all(
    wanted.map((n) => cachedPreviewFrame(source, frames, n, dir)),
  );
  const missing = wanted.filter((n, i) => !cached[i]);
  if (!missing.length) return cached;
  const first = missing[0],
    last = missing.at(-1);
  let anchor = first;
  while (anchor > 0 && !frames[anchor].key) anchor--;
  let previous = anchor;
  if (previous > 0) {
    previous--;
    while (previous > 0 && !frames[previous].key) previous--;
  }
  const work = await fs.mkdtemp(path.join(dir, "window-"));
  let success = false,
    fallback = false;
  try {
    for (const start of [...new Set([anchor, previous, 0])]) {
      const observed = [];
      try {
        await run(
          "ffmpeg",
          [
            "-v",
            "info",
            "-nostdin",
            ...(start
              ? [
                  "-seek_timestamp",
                  "1",
                  "-ss",
                  String(
                    Math.max(
                      0,
                      frames[start].time + (source.startTime || 0) - 0.00001,
                    ),
                  ),
                ]
              : []),
            "-copyts",
            "-threads",
            "2",
            "-i",
            source.path,
            "-map",
            `0:${source.stream}`,
            "-vf",
            `showinfo=checksum=0,select=between(n\\,${first - start}\\,${last - start}),scale=${source.width}:${source.height},scale=1280:1280:force_original_aspect_ratio=decrease,setsar=1`,
            "-fps_mode",
            "passthrough",
            "-frames:v",
            String(last - first + 1),
            "-threads",
            "2",
            "-start_number",
            String(first),
            "-y",
            path.join(work, "%d.png"),
          ],
          {
            signal,
            onErrorLine: (line) => {
              const match = line.match(
                /\bn:\s*\d+\s+pts:\s*(-?\d+)\s+pts_time:/,
              );
              if (match) observed.push(match[1]);
            },
          },
        );
        const valid =
          observed.length >= last - start + 1 &&
          observed
            .slice(0, last - start + 1)
            .every((pts, i) => pts === String(frames[start + i].pts));
        if (!valid) throw Error("附近帧解码时间戳与索引不一致");
        success = true;
        fallback = start === 0 && anchor > 0;
        break;
      } catch (e) {
        if (signal?.aborted) throw e;
        if (start === 0) break;
      }
    }
    if (!success) {
      const results = [];
      for (const n of wanted)
        results.push(await previewFrame(source, frames, n, dir, signal));
      return results;
    }
    const results = [];
    for (const n of wanted) {
      const existing = cached[wanted.indexOf(n)];
      if (existing) {
        results.push(existing);
        continue;
      }
      if (signal?.aborted) throw Error("预览已取消");
      const normalized = await sharp(path.join(work, n + ".png"))
        .withIccProfile("srgb")
        .png()
        .toBuffer();
      const temp = path.join(work, n + "-srgb.png");
      await fs.writeFile(temp, normalized);
      if (signal?.aborted) throw Error("预览已取消");
      const file = previewPath(source, n, dir);
      await fs.rename(temp, file);
      results.push({ ...frames[n], sourceId: source.id, file, fallback });
    }
    return results;
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}
