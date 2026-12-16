const fs = require("node:fs/promises"),
  path = require("node:path"),
  { performance } = require("node:perf_hooks"),
  assert = require("node:assert/strict"),
  sharp = require("sharp");
const media = require("../desktop/media.cjs"),
  old = require("../test-output/v122/baseline/desktop/media.cjs"),
  { CaptureReady } = require("../desktop/capture-ready.cjs");
const timed = async (f) => {
  const t = performance.now(),
    value = await f();
  return { ms: +(performance.now() - t).toFixed(1), value };
};
(async () => {
  const out = await fs.mkdtemp(path.resolve("test-output/v122/benchmark-"));
  await media.init(path.resolve("resources/media"));
  await old.init(path.resolve("resources/media"));
  const sourceFile =
      process.argv[2] ||
      path.resolve("fixtures/中文 素材/帧编号 reference.mp4"),
    s = await media.probe(sourceFile),
    frames = await media.index(s);
  const n = frames.length > 1000 ? 656 : 197,
    source = { ...s, _frames: frames };
  const before = await timed(() =>
      old.extract(source, frames[n], path.join(out, "before")),
    ),
    cold = await timed(() =>
      media.extract(source, frames[n], path.join(out, "cold")),
    );
  const ready = new CaptureReady(path.join(out, "ready"));
  const preparation = await timed(() =>
      ready.request(source, frames, frames[n + 1], "benchmark"),
    ),
    warm = await timed(() =>
      ready.take(
        source,
        frames,
        frames[n + 1],
        "benchmark",
        path.join(out, "warm"),
      ),
    ),
    duplicate = await timed(() =>
      media.extract(source, frames[n], path.join(out, "cold")),
    );
  assert.deepEqual(
    await sharp(before.value.file).raw().toBuffer(),
    await sharp(cold.value.file).raw().toBuffer(),
  );
  const result = {
    source: sourceFile,
    width: s.width,
    height: s.height,
    frame: n,
    beforeMs: before.ms,
    coldMs: cold.ms,
    preparationMs: preparation.ms,
    preparedCaptureMs: warm.ms,
    duplicateMs: duplicate.ms,
    pixelsIdentical: true,
  };
  await fs.writeFile(
    path.join(out, "result.json"),
    JSON.stringify(result, null, 2),
  );
  await ready.clear();
  console.log(JSON.stringify({ out, ...result }, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
