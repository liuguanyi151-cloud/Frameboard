const { paginate, geometry } = require("./core.cjs");
function boardLayout(project, board) {
  const { pages } = paginate(board);
  return pages.map((items, pi) => {
    const g = geometry(board, project.source, items),
      l = board.layout;
    return {
      ...g,
      page: pi + 1,
      count: items.length,
      empty: g.rows * g.cols - items.length,
      cells: Array.from({ length: g.rows * g.cols }, (_, n) => {
        const item = items[n],
          prior = n ? items[n - 1] : pages[pi - 1]?.at(-1);
        return {
          itemId: item?.id || null,
          group: item?.group || "",
          pair: item?.pair || null,
          continued: !!item?.group && n === 0 && prior?.group === item.group,
          groupStart: !!item?.group && (n === 0 || prior?.group !== item.group),
          x: Math.round(l.margin + (n % g.cols) * (g.cellW + l.gap)),
          y: Math.round(
            l.margin +
              g.title +
              Math.floor(n / g.cols) * (g.imageH + g.caption + l.gap),
          ),
          width: g.cellW,
          height: g.imageH + g.caption,
        };
      }),
    };
  });
}
module.exports = { boardLayout };
