const { test } = require("node:test");
const assert = require("node:assert/strict");
const actions = import("../src/workspace-actions.mjs");
const assets = [
  { id: "c", sourceId: "2" },
  { id: "b", sourceId: "1" },
  { id: "a", sourceId: "1" },
];
test("加入仅使用筛选后可见的素材，遵循当前排序并排除隐藏选择", async () => {
  const { visibleSelection } = await actions;
  assert.deepEqual(visibleSelection(assets, ["a", "x", "c", "a"]), ["c", "a"]);
  assert.deepEqual(visibleSelection([], ["a"]), []);
});
test("Shift 选择双向范围，旧锚点失效后只选当前帧", async () => {
  const { rangeSelection } = await actions;
  assert.deepEqual(rangeSelection(assets, "a", "c"), ["c", "b", "a"]);
  assert.deepEqual(rangeSelection(assets, "x", "a"), ["a"]);
  assert.deepEqual(rangeSelection(assets, "a", "x"), []);
});
test("混合来源才需要文件名，虚拟卡片的图像高度不变", async () => {
  const { multipleSources } = await actions;
  const { candidateLayout } = await import("../src/media-layout.mjs");
  assert(multipleSources(assets));
  assert(!multipleSources(assets.slice(1)));
  assert(!multipleSources([]));
  for (const width of [246, 300, 400, 610]) {
    const mixed = candidateLayout(width, 400, 158, 100000, 231, true),
      single = candidateLayout(width, 400, 158, 100000, 231, false);
    assert.equal(single.rowH - 24, mixed.rowH - 44);
    assert(single.endRow * single.cols >= 231);
  }
});
test("顶部和右栏共享导出范围，过期预览、空页和运行中的任务不可提交", async () => {
  const { exportAction } = await actions;
  assert.deepEqual(exportAction(false, 4, 2, true, false), {
    label: "导出全部 2 页",
    disabled: false,
  });
  assert(exportAction(false, 4, 2, false, false).disabled);
  assert(exportAction(false, 4, 0, true, false).disabled);
  assert(exportAction(true, 4, 2, true, true).disabled);
  assert(exportAction(true, 0, 3, true, false).disabled);
  assert.deepEqual(exportAction(true, 4, 0, false, false), {
    label: "导出选中 4 张",
    disabled: false,
  });
});
test("撤销和重做按恢复后的活动故事版输出真实数量", async () => {
  const { historyMessage } = await actions;
  const boards = [
    { id: "x", name: "第一版", items: [] },
    { id: "y", name: "第二版", items: [1, 2] },
  ];
  assert.equal(
    historyMessage(false, "清空故事版", boards, "y"),
    "已撤销清空故事版 · 第二版 现有 2 张",
  );
  assert.equal(
    historyMessage(true, "清空故事版", boards, "x"),
    "已重做清空故事版 · 第一版 现有 0 张",
  );
});
