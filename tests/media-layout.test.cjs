const { test } = require("node:test");
const assert = require("node:assert/strict");

test("候选缩略图在不同栏宽、缩放和删除后的滚动位置保持可见", async () => {
  const { candidateLayout } = await import("../src/media-layout.mjs");
  for (const width of [218, 280, 334, 480, 1190]) {
    for (const zoom of [120, 170, 260]) {
      const { cols, cardWidth, rowH, gutter, startRow, endRow } =
        candidateLayout(width, 530, zoom, 100000, 17);
      assert.ok(
        Math.abs(cardWidth * cols + gutter * (cols - 1) - width) < 0.01,
      );
      assert.ok(cardWidth >= 120);
      assert.equal(rowH - 54, Math.ceil((cardWidth * 9) / 16));
      assert.ok(startRow * cols < 17 && endRow * cols >= 17);
    }
  }
  const large = candidateLayout(330, 420, 170, 13000, 100000);
  assert.ok(large.startRow > 0 && large.endRow - large.startRow < 12);
  assert.equal(candidateLayout(280, 530, 260, 0, 0).cols, 1);
});
test("密集标记在屏幕上抽稀，放大后仍使用原始帧", async () => {
  const { captureMarks } = await import("../src/media-layout.mjs");
  const assets = Array.from({ length: 10000 }, (_, index) => ({
    sourceId: "a",
    index,
    time: index / 100,
  }));
  const visible = captureMarks(
    [
      ...assets,
      { sourceId: "b", time: 100 },
      { sourceId: "a", time: 100, hidden: true },
    ],
    "a",
    0,
    100,
    6,
  );
  assert.equal(visible.length, 100);
  const detail = captureMarks(assets, "a", 4, 0.1, 1000);
  assert.equal(detail.length, 11);
  assert.equal(detail[0], assets[400]);
});

test("不规则帧时间刻度不会跨分桶碰撞或挤出右缘", async () => {
  const { frameLabels } = await import("../src/media-layout.mjs");
  const labels = frameLabels(
    [0, 80, 90, 160, 170, 180, 300].map((time) => ({ time })),
    0,
    1,
    345,
  );
  assert.deepEqual(
    labels.map((t) => t.time),
    [0, 90, 180],
  );
});
