/** Shared immutable board operations; caller commits one undo entry. */
export function appendFrames(board, assets, ids, onlyUnused, makeId) {
  const selected = new Set(ids),
    used = new Set(board.items.map((i) => i.assetId));
  const added = assets
    .filter(
      (a) =>
        !a.hidden && selected.has(a.id) && (!onlyUnused || !used.has(a.id)),
    )
    .sort((a, b) => a.time - b.time || a.index - b.index)
    .map((a) => ({ id: makeId(), assetId: a.id, note: "", group: "" }));
  return { ...board, items: [...board.items, ...added] };
}
export function replaceFrame(board, target, assetId) {
  if (!board.items.some((i) => i.id === target))
    throw Error("目标格子已不存在");
  return {
    ...board,
    items: board.items.map((i) => (i.id === target ? { ...i, assetId } : i)),
  };
}
export function swapFrames(board, from, to) {
  if (from === to) return board;
  const source = board.items.find((i) => i.id === from),
    target = board.items.find((i) => i.id === to);
  if (!source || !target) throw Error("交换目标已不存在");
  const unit = (i) =>
    board.mode === "transition" && i.pair
      ? board.items.filter((x) => x.pair === i.pair)
      : [i];
  const a = unit(source),
    b = unit(target);
  if (a.some((i) => b.includes(i))) return board;
  if (a.length !== b.length)
    throw Error("完整衔接对只能与另一组完整衔接对交换，不能与单图交换");
  return {
    ...board,
    items: board.items.map((i) =>
      a.includes(i) ? b[a.indexOf(i)] : b.includes(i) ? a[b.indexOf(i)] : i,
    ),
  };
}
