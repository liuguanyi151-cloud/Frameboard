/** @param {any} source */
export function frameRate(source) {
  const [n, d = 1] = String(source?.fps || "")
    .split("/")
    .map(Number);
  const rate = n / d;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return {
    rate,
    base: Math.round(rate),
    ndf: Math.abs(rate - Math.round(rate)) > 0.0001,
  };
}
/** @param {any} source */
export function rateLabel(source) {
  const r = frameRate(source);
  return source?.vfr
    ? "VFR"
    : r
      ? `${r.rate.toFixed(2)} fps${r.ndf ? " · NDF" : ""}`
      : "帧率待确认";
}
export function secondPart(time) {
  return Math.floor(Math.max(0, time) + 0.000001);
}
function parts(seconds, frame) {
  return `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}:${typeof frame === "number" ? String(frame).padStart(2, "0") : frame}`;
}
/** @param {any} source @param {number} time @param {number|undefined} index */
export function formatTimecode(source, time, index = undefined) {
  if (!Number.isFinite(time) || time < 0) return "—";
  if (source?.vfr) {
    const second = secondPart(time),
      first = source.timecodeStarts?.[second];
    return parts(
      second,
      Number.isInteger(index) && Number.isInteger(first) ? index - first : "—",
    );
  }
  const r = frameRate(source);
  if (!r) return "—";
  const n = Number.isInteger(index)
    ? index
    : Math.floor(time * r.rate + 0.00001);
  return parts(Math.floor(n / r.base), n % r.base);
}
/** @param {any} source @param {any[]} frames */
export function prepareTimecodes(source, frames) {
  source.frameCount = frames.length;
  source.timecodeStarts = {};
  if (source.vfr)
    for (const frame of frames) {
      const sec = secondPart(frame.time);
      if (source.timecodeStarts[sec] === undefined)
        source.timecodeStarts[sec] = frame.index;
    }
  const last = frames.at(-1);
  source.endTimecode =
    source.vfr && last
      ? parts(
          secondPart(source.duration),
          secondPart(source.duration) > secondPart(last.time)
            ? 0
            : last.index - source.timecodeStarts[secondPart(last.time)] + 1,
        )
      : formatTimecode(source, source.duration, frames.length);
}
/** @param {string} text @param {any} source @param {any[]} frames @param {boolean} allowEnd */
export function parseTimecode(text, source, frames, allowEnd = false) {
  const input = String(text).trim();
  if (!/^\d+:\d{1,3}$|^\d+:\d{2}:\d{2}:\d{1,3}$/.test(input))
    throw Error("请输入 时:分:秒:帧 或 秒:帧，例如 0:00:06:17 或 6:17");
  const p = input.split(":").map(Number);
  if (
    p.some((n) => !Number.isSafeInteger(n)) ||
    (p.length === 4 && (p[1] > 59 || p[2] > 59))
  )
    throw Error("时间码格式无效，分钟和秒必须为 00—59");
  const seconds = p.length === 2 ? p[0] : p[0] * 3600 + p[1] * 60 + p[2],
    f = p.at(-1);
  if (allowEnd && parts(seconds, f) === source.endTimecode)
    return { index: frames.length, time: source.duration, end: true };
  let index;
  if (source.vfr) {
    const first = source.timecodeStarts?.[seconds];
    if (
      first === undefined ||
      !frames[first + f] ||
      secondPart(frames[first + f].time) !== seconds
    )
      throw Error("该秒内不存在此实际帧（VFR）");
    index = first + f;
  } else {
    const r = frameRate(source);
    if (!r) throw Error("帧率尚未确认");
    if (f >= r.base)
      throw Error(`帧位必须为 00—${String(r.base - 1).padStart(2, "0")}`);
    index = seconds * r.base + f;
  }
  if (!frames[index]) throw Error("时间码超出视频的实际帧范围");
  return { ...frames[index], end: false };
}
