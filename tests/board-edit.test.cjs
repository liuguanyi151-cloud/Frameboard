const { test } = require("node:test"),
  assert = require("node:assert/strict");
const {
  appendFrames,
  replaceFrame,
  swapFrames,
} = require("../desktop/board-ops.mjs");
const core = require("../desktop/core.cjs");
const item = (id, assetId = id) => ({
  id,
  assetId,
  note: "备注" + id,
  group: "组" + id,
});
test("全部排列只追加未使用候选，保持顺序并可重复点击", () => {
  const b = { items: [item("b"), item("a")] };
  const a = [
    { id: "a", time: 0, index: 0 },
    { id: "c", time: 3, index: 3 },
    { id: "d", time: 2, index: 2 },
    { id: "hidden", hidden: true, time: 1, index: 1 },
  ];
  let seq = 0;
  const out = appendFrames(
    b,
    a,
    a.map((x) => x.id),
    true,
    () => String(++seq),
  );
  assert.deepEqual(
    out.items.map((i) => i.assetId),
    ["b", "a", "d", "c"],
  );
  assert.deepEqual(
    b.items.map((i) => i.id),
    ["b", "a"],
  );
  assert.deepEqual(
    appendFrames(
      out,
      a,
      a.map((x) => x.id),
      true,
      () => String(++seq),
    ),
    out,
  );
});
test("替换只变当前实例资产，其他实例和原故事版不变", () => {
  const b = {
    items: [
      { ...item("a", "same"), pair: "p", pairLabel: "左右" },
      item("b", "same"),
    ],
  };
  const n = replaceFrame(b, "a", "new");
  assert.deepEqual(n.items[0], { ...b.items[0], assetId: "new" });
  assert.deepEqual(n.items[1], b.items[1]);
  assert.equal(b.items[0].assetId, "same");
  assert.throws(() => replaceFrame(b, "missing", "x"));
});
test("两图交换而非插入，备注随实例移动，跨页位置不变", () => {
  const b = core.board();
  b.items = Array.from({ length: 20 }, (_, i) => item(String(i)));
  const out = swapFrames(b, "0", "19");
  assert.equal(out.items[0].id, "19");
  assert.equal(out.items[19].id, "0");
  assert.equal(out.items[1].id, "1");
  assert.equal(out.items[19].note, "备注0");
  assert.equal(core.paginate(out).pages[1].at(-1).id, "0");
  assert.equal(swapFrames(b, "0", "0"), b);
});
test("衔接对整体交换，左右固定，拒绝与单图交换", () => {
  const b = {
    mode: "transition",
    items: [
      { ...item("a"), pair: "p" },
      { ...item("b"), pair: "p" },
      { ...item("c"), pair: "q" },
      { ...item("d"), pair: "q" },
      item("e"),
    ],
  };
  assert.deepEqual(
    swapFrames(b, "b", "d").items.map((i) => i.id),
    ["c", "d", "a", "b", "e"],
  );
  assert.equal(swapFrames(b, "a", "b"), b);
  assert.throws(() => swapFrames(b, "a", "e"), /不能与单图/);
});
test("真实渲染返回同源格子几何，覆盖纯图、比例、紧凑和空位", async () => {
  const fs = require("node:fs/promises"),
    os = require("node:os"),
    path = require("node:path"),
    sharp = require("sharp");
  const { render } = require("../desktop/render.cjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "frameboard-cell-"));
  try {
    const image = path.join(dir, "red.png");
    await sharp({
      create: { width: 80, height: 60, channels: 3, background: "#ff0000" },
    })
      .png()
      .toFile(image);
    for (const pure of [false, true])
      for (const compact of [false, true]) {
        const b = core.board();
        b.layout.width = 640;
        b.layout.ratio = 1;
        b.layout.pure = pure;
        b.layout.compact = compact;
        b.items = [item("a")];
        const p = {
          title: "几何",
          source: { fps: "30/1", width: 80, height: 60 },
          assets: [{ id: "a", file: image, index: 0, time: 0 }],
        };
        const out = path.join(dir, `${pure}-${compact}.png`);
        const g = await render(p, b, 0, out);
        assert.equal(g.cells.length, compact ? 4 : 12);
        assert.equal(g.cells[0].itemId, "a");
        assert.equal(g.cells[1].itemId, null);
        assert.equal(g.cells[0].height, g.imageH + g.caption);
        const pixel = await sharp(out)
          .extract({
            left: g.cells[0].x + Math.floor(g.cellW / 2),
            top: g.cells[0].y + Math.floor(g.imageH / 2),
            width: 1,
            height: 1,
          })
          .raw()
          .toBuffer();
        assert.equal(pixel[0], 255);
        assert.equal(pixel[1], 0);
      }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
