const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { targets } = require("../desktop/core.cjs");
const frames = Array.from({ length: 300 }, (_, index) => ({
  index,
  time: index / 30,
  pts: String(5000 + index),
}));
test("帧间隔：非零入点 197—226 每十帧得到 197、207、217", () => {
  assert.deepEqual(
    targets(frames, frames[197].time, frames[227].time, "frameInterval", 10),
    [197, 207, 217],
  );
  assert.deepEqual(
    targets(
      frames,
      frames[197].time + 0.001,
      frames[227].time,
      "frameInterval",
      10,
    ),
    [198, 208, 218],
  );
});
test("帧间隔：每帧、超大间隔、末尾排除及不强补尾帧", () => {
  assert.deepEqual(targets(frames, 0, 0.1, "frameInterval", 1), [0, 1, 2]);
  assert.deepEqual(targets(frames, 0, 10, "frameInterval", 1000), [0]);
  assert.deepEqual(
    targets(frames, frames[297].time, 10, "frameInterval", 2),
    [297, 299],
  );
  assert.deepEqual(targets(frames, 0, 0.15, "frameInterval", 3), [0, 3]);
});
test("帧间隔：VFR 与重复时间戳均按实际显示顺序，不按秒换算", () => {
  const f = [0, 0.1, 0.1, 0.11, 0.7, 1, 1, 2].map((time, index) => ({
    time,
    index,
  }));
  assert.deepEqual(targets(f, 0.1, 2, "frameInterval", 2), [1, 3, 5]);
  assert.deepEqual(targets(f, 0.1, 0.11, "frameInterval", 1), [1, 2]);
});
test("帧间隔：拒绝小数、零、负数、未知模式、超限；保留旧秒间隔", () => {
  for (const n of [0, -1, 0.5, NaN, Infinity])
    assert.throws(() => targets(frames, 0, 1, "frameInterval", n));
  assert.throws(() => targets(frames, 0, 1, "typo", 10), /未知/);
  assert.deepEqual(targets(frames, 0, 1, "interval", 0.5), [0, 15]);
  const big = Array.from({ length: 100001 }, (_, i) => ({ time: i }));
  assert.throws(() => targets(big, 0, 100002, "frameInterval", 1), /100,000/);
});
test("真实编号与 VFR 素材：帧间隔结果对应源索引并提取一致", async () => {
  const path = require("node:path"),
    fs = require("node:fs/promises"),
    media = require("../desktop/media.cjs"),
    sharp = require("sharp");
  await media.init(path.resolve("resources/media"));
  const out = path.resolve("test-output/v104-tests");
  await fs.mkdir(out, { recursive: true });
  for (const name of ["帧编号 reference.mp4", "可变帧率.webm"]) {
    const s = await media.probe(path.resolve("fixtures/中文 素材", name)),
      f = await media.index(s);
    const end = Math.min(48, f.length - 1);
    assert(end > 17);
    const list = targets(f, f[17].time, f[end].time, "frameInterval", 10);
    assert.deepEqual(
      list,
      [17, 27, 37, 47].filter((n) => n < end),
    );
    for (const n of list) {
      const a = await media.extract({ ...s, _frames: f }, f[n], out);
      assert.equal(a.index, n);
      assert.equal(a.pts, f[n].pts);
      assert.equal((await sharp(a.file).metadata()).width, s.width);
    }
  }
});
