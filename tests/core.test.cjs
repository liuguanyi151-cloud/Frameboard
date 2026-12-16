const { test } = require("node:test"),
  assert = require("node:assert/strict");
const {
  targets,
  closest,
  board,
  paginate,
  geometry,
  project,
  validate,
} = require("../desktop/core.cjs");
const frames = Array.from({ length: 600 }, (_, index) => ({
  index,
  time: index / 30,
}));
test("5—15 秒左闭右开每秒十张", () =>
  assert.deepEqual(
    targets(frames, 5, 15, "interval", 1).map((i) => frames[i].time),
    [5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  ));
test("均匀抽帧包含范围内首末帧且不请求视频末尾", () => {
  const t = targets(frames, 5, 15, "count", 12);
  assert.equal(t.length, 12);
  assert.equal(t[0], 150);
  assert.equal(t.at(-1), 449);
  assert.equal(new Set(t).size, 12);
});
test("VFR 实际时间点与重复时间戳", () => {
  const f = [0, 0.04, 0.11, 0.11, 0.19, 0.4].map((time, index) => ({
    time,
    index,
  }));
  assert.equal(closest(f, 0.1), 2);
  assert.deepEqual(targets(f, 0, 0.5, "count", 6), [0, 1, 2, 3, 4, 5]);
  assert.throws(() => targets(f, 0, 0.5, "count", 7), /独立帧/);
});
test("相邻等距取早帧，间隔目标去重", () => {
  assert.equal(closest([{ time: 0 }, { time: 2 }], 1), 0);
  assert.deepEqual(
    targets([{ time: 0 }, { time: 1 }], 0, 1.1, "interval", 0.1),
    [0, 1],
  );
});
test("无效范围拒绝", () => {
  assert.throws(() => targets(frames, 15, 5, "count", 12));
  assert.throws(() => targets(frames, 0, 1, "interval", 0));
});
test("20 张十二宫格完整分页", () => {
  const b = board();
  b.items = Array.from({ length: 20 }, (_, i) => ({ id: String(i) }));
  const { pages } = paginate(b);
  assert.deepEqual(
    pages.map((p) => p.length),
    [12, 8],
  );
  assert.equal(pages.flat().length, 20);
});
test("衔接对不拆行不拆页，未成对拒绝", () => {
  const b = board();
  b.mode = "transition";
  b.layout.cols = 3;
  b.layout.rows = 2;
  b.items = Array.from({ length: 10 }, (_, i) => ({
    id: String(i),
    pair: String(i >> 1),
  }));
  const result = paginate(b);
  assert.equal(result.cols, 2);
  assert.deepEqual(
    result.pages.map((p) => p.length),
    [4, 4, 2],
  );
  b.items.pop();
  assert.throws(() => paginate(b), /未成对/);
});
test("紧凑布局不改变格比例且移除空行", () => {
  const b = board();
  b.items = Array.from({ length: 5 }, () => ({}));
  const a = geometry(b, { width: 1920, height: 1080 }, b.items);
  b.layout.compact = true;
  const c = geometry(b, { width: 1920, height: 1080 }, b.items);
  assert.equal(a.cellW, c.cellW);
  assert.equal(a.imageH, c.imageH);
  assert(c.height < a.height);
});
test("纯图片没有文字区域，超大图拒绝", () => {
  const b = board();
  b.layout.pure = true;
  const g = geometry(b, null, [{}]);
  assert.equal(g.caption + g.title + g.footer, 0);
  b.layout.width = 18000;
  assert.throws(() => geometry(b, null, [{}]), /超限/);
});
test("项目引用验证防止静默丢图", () => {
  const p = project();
  p.boards[0].items.push({ assetId: "missing" });
  assert.throws(() => validate(p), /缺失/);
});
