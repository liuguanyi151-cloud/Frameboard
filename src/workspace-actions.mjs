export function exportAction(images, count, pages, ready, blocked) {
  if (images)
    return { label: "导出选中 " + count + " 张", disabled: blocked || !count };
  return {
    label: pages && ready ? "导出全部 " + pages + " 页" : "导出故事版",
    disabled: blocked || !pages || !ready,
  };
}

export function visibleSelection(assets, ids) {
  if (!ids.length) return [];
  const wanted = new Set(ids);
  return assets.filter((a) => wanted.has(a.id)).map((a) => a.id);
}

export function multipleSources(assets) {
  return assets.some((asset) => asset.sourceId !== assets[0].sourceId);
}

export function rangeSelection(assets, anchor, id) {
  const i = assets.findIndex((a) => a.id === anchor);
  const j = assets.findIndex((a) => a.id === id);
  if (j < 0) return [];
  if (i < 0) return [id];
  return assets.slice(Math.min(i, j), Math.max(i, j) + 1).map((a) => a.id);
}

export function historyMessage(redo, action, boards, active) {
  const board = boards.find((b) => b.id === active) || boards[0];
  return (
    (redo ? "已重做" : "已撤销") +
    (action || "上一步操作") +
    " · " +
    board.name +
    " 现有 " +
    board.items.length +
    " 张"
  );
}
