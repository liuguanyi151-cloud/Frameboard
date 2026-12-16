function candidates(frames, mediaTime, offset = 0, tolerance = 0.002) {
  if (!Number.isFinite(mediaTime) || !frames.length) return [];
  let lo = 0, hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid].time + offset < mediaTime - tolerance) lo = mid + 1;
    else hi = mid;
  }
  const found = [];
  for (let i = lo; i < frames.length && frames[i].time + offset <= mediaTime + tolerance; i++)
    if (Math.abs(frames[i].time + offset - mediaTime) <= tolerance) found.push(i);
  return found;
}
function proxyMapping(sourceFrames, proxyFrames) {
  if (!Array.isArray(sourceFrames) || proxyFrames.length !== sourceFrames.length || !proxyFrames.length)
    throw Error('预览副本帧数与源帧不一致，无法精确对应');
  return proxyFrames.map((frame, i) => {
    if (!Number.isFinite(frame.time) ||
        Math.abs(frame.time - sourceFrames[i].time) > 0.03)
      throw Error('预览副本时间戳与源帧不一致，无法精确对应');
    return { time: frame.time, index: sourceFrames[i].index };
  });
}
module.exports = { candidates, proxyMapping };
