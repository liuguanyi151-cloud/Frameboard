const test = require("node:test"),
  assert = require("node:assert/strict");
test("松手复用已经呈现的同一实际帧；帧中时间点不等于PTS也无需二次拖动", async () => {
  const { matchesPresentation: m } =
    await import("../src/presentation-target.mjs");
  const f = { sessionId: "s", proxy: false, mediaTime: 6.56 };
  assert(m(f, 6.582, { time: 6.56, nextTime: 6.6 }, "s", false));
  assert(
    !m(
      { ...f, mediaTime: 6.52 },
      6.582,
      { time: 6.56, nextTime: 6.6 },
      "s",
      false,
    ),
  );
  assert(
    !m(
      { ...f, mediaTime: 6.6 },
      6.582,
      { time: 6.56, nextTime: 6.6 },
      "s",
      false,
    ),
  );
});
test("旧素材/封装的呈现不复用，VFR和非零起点按实际区间", async () => {
  const { matchesPresentation: m } =
    await import("../src/presentation-target.mjs");
  const f = { sessionId: "s", proxy: false, mediaTime: 9.2 };
  assert(m(f, 9.4, { time: 6.2, nextTime: 6.8 }, "s", false, 3));
  assert(!m(f, 9.4, { time: 6.2, nextTime: 6.8 }, "new", false, 3));
  assert(!m(f, 9.4, { time: 6.2, nextTime: 6.8 }, "s", true, 3));
});
test("片尾、负值与未加载时的目标使用同一钳制规则", async () => {
  const { playerTarget: p } = await import("../src/presentation-target.mjs");
  assert.equal(p(20, 20), 19.999);
  assert.equal(p(-1, 20), 0);
  assert.equal(p(5, Infinity, 3), 8);
  assert.equal(p(5, 20, 3, true), 5);
  assert.equal(p(0, 0), 0);
});
