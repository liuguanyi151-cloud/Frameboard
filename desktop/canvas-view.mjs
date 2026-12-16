export function pageScale(
  width,
  height,
  viewportWidth,
  viewportHeight,
  mode,
  zoom = 100,
) {
  if (width <= 0 || height <= 0) return 1;
  const w = Math.max(1, viewportWidth - 32),
    h = Math.max(1, viewportHeight - 58);
  if (mode === "manual") return Math.min(200, Math.max(10, zoom)) / 100;
  return mode === "width" ? w / width : Math.min(w / width, h / height);
}
export function clampPage(page, count) {
  return Math.max(1, Math.min(Math.max(1, count), page));
}
