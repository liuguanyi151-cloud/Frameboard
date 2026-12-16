export function playerTarget(time, duration, startTime = 0, copy = false) {
  return Math.max(
    0,
    Math.min(
      Number.isFinite(duration) ? Math.max(0, duration - 0.001) : Infinity,
      time + (copy ? 0 : startTime),
    ),
  );
}
// currentTime is the requested seek position, not proof that a frame painted.
// Reuse only an actual callback snapshot for this media session and frame.
export function matchesPresentation(
  snapshot,
  wanted,
  expected,
  sessionId,
  copy,
  startTime = 0,
  calibrated = false,
) {
  if (!snapshot || snapshot.sessionId !== sessionId || snapshot.proxy !== copy)
    return false;
  if (!expected) return Math.abs(snapshot.mediaTime - wanted) < 0.05;
  const adjusted = snapshot.mediaTime - (copy ? 0 : startTime);
  return (calibrated ? [adjusted] : [adjusted, snapshot.mediaTime]).some(
    (time) =>
      time >= expected.time - 0.000002 && time < expected.nextTime - 0.000002,
  );
}
