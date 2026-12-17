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

// Only the interactive card grid has fixed-height captions. Printed pages use pageScale.
export function cardPageSize(width, height, cols, rows, ratio, grouped, fit, zoom) {
  const gap = width < 960 ? 12 : 16;
  const caption = 32 + 2 + (grouped ? 20 : 0); // action row, borders, group label
  const byWidth = Math.max(1, (width - 32 - (cols - 1) * gap) / cols);
  const byHeight = Math.max(1, ((height - 58 - (rows - 1) * gap) / rows - caption) * ratio);
  const cw = fit === "manual" ? 260 * zoom / 100
    : fit === "width" ? byWidth : Math.min(byWidth, byHeight);
  return {
    w: cw * cols + (cols - 1) * gap,
    h: (cw / ratio + caption) * rows + (rows - 1) * gap,
    s: cw / 260,
    cols, rows, gap, image: cw / ratio,
  };
}
