const fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os");
const media = require("../desktop/media.cjs"),
  core = require("../desktop/core.cjs"),
  { render } = require("../desktop/render.cjs");
(async () => {
  const out = path.resolve("test-output/benchmark");
  await fs.mkdir(out, { recursive: true });
  await fs.rm(path.join(out, "done.txt"), { force: true });
  await fs.writeFile(path.join(out, "pid.txt"), String(process.pid));
  let peak = 0;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 100);
  const timing = {};
  try {
    await media.init(path.resolve("resources/media"));
    const file = path.resolve(
      "fixtures/中文 素材/Big Buck Bunny 4K 已移动.mp4",
    );
    let t = performance.now();
    const s = await media.probe(file),
      frames = await media.index(s);
    timing.probeIndexSeconds = (performance.now() - t) / 1000;
    const p = core.project();
    p.source = s;
    p.title = "4K 性能验收";
    t = performance.now();
    for (const n of core.targets(frames, 5, 15, "count", 12))
      p.assets.push(await media.extract(s, frames[n], out));
    timing.extract12Seconds = (performance.now() - t) / 1000;
    const b = p.boards[0];
    b.items = p.assets.map((a) => ({
      id: core.uid(),
      assetId: a.id,
      note: "",
      group: "",
    }));
    t = performance.now();
    await render(p, b, 0, path.join(out, "4k-board.png"));
    timing.renderSeconds = (performance.now() - t) / 1000;
    t = performance.now();
    await media.proxy(s, out);
    timing.proxySeconds = (performance.now() - t) / 1000;
    await fs.writeFile(
      path.join(out, "results.json"),
      JSON.stringify(
        {
          date: new Date().toISOString(),
          platform: os.platform(),
          release: os.release(),
          cpu: os.cpus()[0].model,
          totalMemoryGiB: os.totalmem() / 2 ** 30,
          source: s,
          frameCount: frames.length,
          timing,
          mediaNodePeakMiB: peak / 2 ** 20,
          note: "Node media runner RSS excludes FFmpeg children; see process-tree-memory.json for tree sampling.",
        },
        null,
        2,
      ),
    );
    console.log(timing);
  } finally {
    clearInterval(timer);
    await fs.writeFile(path.join(out, "done.txt"), "complete");
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
