const fs = require("node:fs/promises"),
  path = require("node:path"),
  { performance } = require("node:perf_hooks"),
  m = require("../desktop/media.cjs"),
  { Playback } = require("../desktop/playback.cjs");
(async () => {
  await m.init(path.resolve("resources/media"));
  const out = path.resolve("test-output/v101-benchmark");
  await fs.mkdir(out, { recursive: true });
  await fs.rm(path.join(out, "done.txt"), { force: true });
  await fs.writeFile(path.join(out, "pid.txt"), String(process.pid));
  let results = [];
  for (const name of ["十分钟长GOP.webm", "Big Buck Bunny 4K 已移动.mp4"]) {
    const t = performance.now(),
      s = await m.probe(path.resolve("fixtures/中文 素材", name)),
      probeMs = performance.now() - t;
    const manager = new Playback(
        path.join(out, "cache-" + Date.now()),
        () => {},
        (x) => x,
      ),
      start = performance.now();
    await manager.attach(s);
    await manager.ready;
    const prepareMs = performance.now() - start,
      samples = [];
    for (const ratio of [0.123, 0.457, 0.753, 0.953]) {
      const n = Math.floor(manager.frames.length * ratio),
        before = performance.now(),
        r = await manager.preview({ index: n });
      manager.cancelPreview();
      samples.push({
        index: n,
        ms: performance.now() - before,
        fallback: r.fallback,
      });
    }
    await manager.stop();
    const warm = performance.now();
    await manager.attach(await m.probe(s.path));
    await manager.ready;
    const warmPrepareMs = performance.now() - warm;
    await manager.stop();
    results.push({
      name,
      codec: s.codec,
      width: s.width,
      height: s.height,
      duration: s.duration,
      frames: manager.frames.length,
      probeMs,
      prepareMs,
      warmPrepareMs,
      samples,
    });
    console.log(results.at(-1));
  }
  await fs.writeFile(
    path.join(out, "results.json"),
    JSON.stringify(results, null, 2),
  );
  await fs.writeFile(path.join(out, "done.txt"), "complete");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
