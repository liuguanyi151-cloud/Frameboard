const { test } = require("node:test"),
  assert = require("node:assert/strict");
const core = require("../desktop/core.cjs"),
  { boardLayout } = require("../desktop/board-layout.cjs");
const { filterCandidates } = require("../desktop/candidate-filter.mjs");
test("轻量布局与导出共用分页及几何，包含稳定实例、空位和续组", () => {
  const p = core.project(),
    b = p.boards[0];
  b.items = Array.from({ length: 15 }, (_, n) => ({
    id: String(n),
    group: "动作",
    assetId: "a" + n,
    note: "",
  }));
  b.mode = "action";
  const result = boardLayout(p, b),
    pagination = core.paginate(b);
  assert.equal(result.length, 2);
  assert.equal(result[1].empty, 9);
  assert.equal(result[1].cells[0].continued, true);
  for (let page = 0; page < 2; page++) {
    const g = core.geometry(b, p.source, pagination.pages[page]);
    assert.equal(result[page].width, g.width);
    assert.equal(result[page].height, g.height);
    assert.deepEqual(
      result[page].cells.filter((c) => c.itemId).map((c) => c.itemId),
      pagination.pages[page].map((i) => i.id),
    );
  }
  b.layout.compact = true;
  assert.equal(boardLayout(p, b)[1].rows, 1);
  b.layout.ratio = 9 / 16;
  b.layout.pure = true;
  assert.equal(boardLayout(p, b)[0].caption, 0);
  assert(boardLayout(p, b)[0].imageH > boardLayout(p, b)[0].cellW);
});
test("轻量衔接布局遵守成对容量并拒绝不完整对", () => {
  const p = core.project(),
    b = p.boards[0];
  b.mode = "transition";
  b.layout.cols = 3;
  b.layout.rows = 1;
  b.items = Array.from({ length: 4 }, (_, n) => ({
    id: String(n),
    assetId: "a" + n,
    pair: String(n >> 1),
    note: "",
    group: "",
  }));
  const pages = boardLayout(p, b);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].cols, 2);
  assert.equal(pages[0].cells[0].pair, pages[0].cells[1].pair);
  b.items.pop();
  assert.throws(() => boardLayout(p, b), /未成对/);
});
test("候选搜索按显示时间码与实际序号匹配，筛选保持顺序", () => {
  const assets = [
      { id: "a", time: 0, index: 0 },
      { id: "b", time: 6.567, index: 197 },
      { id: "c", time: 7, index: 210 },
    ],
    used = new Set(["b"]);
  const fmt = (t, i) => (i === 197 ? "0:00:06:17" : "0:00:07:00");
  assert.deepEqual(
    filterCandidates(assets, used, "used", "", fmt).map((a) => a.id),
    ["b"],
  );
  assert.deepEqual(
    filterCandidates(assets, used, "unused", "", fmt).map((a) => a.id),
    ["a", "c"],
  );
  assert.equal(
    filterCandidates(assets, used, "all", "6:17", fmt)[0].index,
    197,
  );
  assert.equal(filterCandidates(assets, used, "all", "197", fmt)[0].id, "b");
  assert.equal(filterCandidates(assets, used, "all", "不存在", fmt).length, 0);
  assert.equal(filterCandidates([], used, "all", "", fmt).length, 0);
});
