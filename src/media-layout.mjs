/** The source row is only needed when comparing videos. */
export function candidateLayout(width, height, thumbSize, scroll, count, showSource = true) {
  const gutter = 8;
  const cols = Math.max(
    1,
    Math.min(
      Math.floor((width + gutter) / 128),
      Math.round((width + gutter) / thumbSize),
    ),
  );
  const cardWidth = Math.max(1, (width + gutter) / cols - gutter);
  const rowH = Math.ceil((cardWidth * 9) / 16) + (showSource ? 54 : 34);
  const rows = Math.ceil(count / cols);
  const firstVisible = Math.min(
    Math.floor(scroll / rowH),
    Math.max(0, rows - Math.ceil(height / rowH)),
  );
  const startRow = Math.max(0, firstVisible - 2);
  const endRow = startRow + Math.ceil(height / rowH) + 5;
  return { gutter, cols, cardWidth, rowH, startRow, endRow };
}

/** Thin only the visible marks. Asset identities and times always come from the source. */
export function captureMarks(assets, sourceId, left, span, px) {
  const marks = [];
  const slots = new Set();
  for (const a of assets) {
    if (
      a.sourceId !== sourceId ||
      a.hidden ||
      a.time < left ||
      a.time > left + span
    )
      continue;
    const slot = Math.floor(((a.time - left) * px) / 6);
    if (slots.has(slot)) continue;
    slots.add(slot);
    marks.push(a);
  }
  return marks;
}

/** Lay out labels by actual separation, including irregular frame timestamps.
 * @param {{time:number,index:number}[]} ticks
 */
export function frameLabels(ticks, left, px, width) {
  let next = 0;
  return ticks.filter(({ time }) => {
    const x = (time - left) * px;
    if (x < next || x > width - 76) return false;
    next = x + 84;
    return true;
  });
}
