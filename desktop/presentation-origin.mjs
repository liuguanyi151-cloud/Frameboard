// The player's first unseeked presentation tells us whether the demuxer
// retained the stream start PTS or normalised it to zero. Recheck against
// the final index, not just the probe's provisional start time.
export function presentationOrigin(start, first) {
  if (!start) return 0;
  if (!Number.isFinite(first) || Math.abs(start) <= 0.000004) return null;
  if (Math.abs(first - start) <= 0.000002) return start;
  if (Math.abs(first) <= 0.000002) return 0;
  return null;
}
