const os = require("node:os");
const path = require("node:path");

// Only expose byte ranges from the active, verified video track. No path or
// byte offsets are accepted from the renderer. All other tracks stay native.
async function buildScrubTrack(s, frames, signal, run) {
  if (
    !s?.hash ||
    s.codec !== "h264" ||
    s.rotation ||
    s.pixelFormat !== "yuv420p" ||
    s.width !== s.codedWidth ||
    s.height !== s.codedHeight ||
    s.width * s.height > 4096 * 2160 ||
    !frames.length ||
    frames.length > 400000 ||
    !frames[0].key ||
    s.startTime < 0 ||
    ![".mp4", ".mov", ".m4v"].includes(path.extname(s.path).toLowerCase())
  )
    return null;
  const priority = os.constants.priority.PRIORITY_BELOW_NORMAL;
  const base = ["-v", "error", "-select_streams", String(s.stream)];
  const result = await run(
    "ffprobe",
    [
      ...base,
      "-show_data",
      "-show_entries",
      "stream=codec_tag_string,field_order,extradata,nb_frames,color_transfer,color_primaries,color_space,color_range,is_avc,nal_length_size",
      "-of",
      "json",
      s.path,
    ],
    { signal, priority },
  );
  const stream = JSON.parse(result).streams[0];
  if (
    !stream ||
    stream.codec_tag_string !== "avc1" ||
    stream.field_order !== "progressive" ||
    stream.is_avc !== "true" ||
    Number(stream.nal_length_size) !== 4 ||
    Number(stream.nb_frames) !== frames.length ||
    stream.color_range === "pc" ||
    [stream.color_transfer, stream.color_primaries, stream.color_space].some(
      (c) => c && c !== "bt709",
    )
  )
    return null;
  const hex = stream.extradata
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(": ")[1].split("  ")[0].replaceAll(" ", ""))
    .join("");
  if (!/^01[0-9a-f]{12,8190}$/i.test(hex) || hex.length % 2) return null;
  const description = Uint8Array.from(Buffer.from(hex, "hex"));
  const samples = new Float64Array(frames.length * 4);
  const order = new Map();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i],
      offset = Number(f.pos);
    if (
      f.index !== i ||
      !f.pos ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      order.has(offset) ||
      !Number.isFinite(f.time) ||
      (i && f.time - frames[i - 1].time < 0.0041)
    )
      return null;
    order.set(offset, i);
    samples.set(
      [offset, f.packetSize || 0, Math.round(f.time * 1e6), +f.key],
      i * 4,
    );
  }
  // Existing v3 caches have no sample lengths. Fill those once per session
  // from the container, without decoding again or rewriting the saved project.
  if (!frames[0].packetSize) {
    let count = 0,
      invalid = false;
    await run(
      "ffprobe",
      [
        ...base,
        "-show_entries",
        "packet=pts,size,pos,flags",
        "-of",
        "csv=p=0",
        s.path,
      ],
      {
        signal,
        priority,
        onLine: (line) => {
          const [pts, length, pos, flags] = line.split(",");
          const i = order.get(Number(pos));
          if (
            i === undefined ||
            frames[i].pts !== pts ||
            samples[i * 4 + 1] ||
            flags !== (frames[i].key ? "K__" : "___")
          ) {
            invalid = true;
            return;
          }
          samples[i * 4 + 1] = Number(length);
          count++;
        },
      },
    );
    if (invalid || count !== frames.length) return null;
  }
  let end = 0;
  for (const offset of [...order.keys()].sort((a, b) => a - b)) {
    const size = samples[order.get(offset) * 4 + 1];
    if (
      !Number.isSafeInteger(size) ||
      size <= 4 ||
      offset < end ||
      offset + size > s.size
    )
      return null;
    end = offset + size;
  }
  const memory = Math.min(
    os.totalmem() / 64,
    os.freemem() / 12,
    256 * 1024 ** 2,
  );
  if (memory < s.width * s.height * 8) return null;
  return {
    samples,
    description,
    codec: "avc1." + hex.slice(2, 8),
    width: s.width,
    height: s.height,
    size: s.size,
    budget: Math.floor(memory),
  };
}
module.exports = { buildScrubTrack };
