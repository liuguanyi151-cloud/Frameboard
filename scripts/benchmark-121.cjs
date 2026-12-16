const fs = require("node:fs/promises"),
  path = require("node:path"),
  sharp = require("sharp"),
  assert = require("node:assert/strict"),
  { performance } = require("node:perf_hooks");
const root = path.resolve(__dirname, ".."),
  out = path.join(root, "test-output/v121/benchmark-" + Date.now()),
  media = require("../desktop/media.cjs");
const timed = async (fn) => {
  const t = performance.now(),
    value = await fn();
  return { ms: Math.round(performance.now() - t), value };
};
(async () => {
  await fs.mkdir(out, { recursive: true });
  await media.init(path.join(root, "resources/media"));
  const result = {};
  const s = await media.probe(
      path.join(root, "fixtures/中文 素材/Big Buck Bunny 4K 已移动.mp4"),
    ),
    frames = await media.index(s),
    indices = Array.from(
      { length: 11 },
      (_, i) => Math.floor(frames.length * 0.7) + i - 5,
    );
  const sequential = await timed(async () => {
    for (const n of indices)
      await media.previewFrame(s, frames, n, path.join(out, "sequential"));
  });
  const batch = await timed(() =>
      media.previewFrames(s, frames, indices, path.join(out, "batch")),
    ),
    warm = await timed(() =>
      media.previewFrames(s, frames, indices, path.join(out, "batch")),
    );
  for (const n of indices)
    assert.deepEqual(
      await sharp(
        path.join(out, "sequential", `${s.id}-${n}-preview-srgb-v1.png`),
      )
        .raw()
        .toBuffer(),
      await sharp(path.join(out, "batch", `${s.id}-${n}-preview-srgb-v1.png`))
        .raw()
        .toBuffer(),
    );
  result.nearby4K = {
    frames: 11,
    separateMs: sequential.ms,
    batchMs: batch.ms,
    warmMs: warm.ms,
    pixelsIdentical: true,
    source: s.path,
  };
  const store = require("../desktop/project-store.cjs"),
    p = await store.readProject(
      path.join(root, "test-output/4K 故事版.frameboard"),
    ),
    b = p.boards[0];
  b.items = Array.from({ length: 25 }, (_, i) => ({
    ...b.items[i % b.items.length],
    id: "perf-" + i,
  }));
  b.layout.width = 3840;
  const before =
      require("../test-output/v121/baseline/desktop/render.cjs").render,
    after = require("../desktop/render.cjs").render;
  const full = await timed(async () => {
    for (let i = 0; i < 3; i++) {
      const file = path.join(out, `old-${i}.png`);
      await before(p, b, i, file);
      await sharp(file)
        .resize({ width: 1200, withoutEnlargement: true })
        .jpeg({ quality: 93 })
        .toFile(path.join(out, `old-preview-${i}.jpg`));
    }
  });
  const { BoardPreviewCache } = require("../desktop/board-preview.cjs"),
    cache = new BoardPreviewCache(path.join(out, "boards"), (x) => x);
  const first = await timed(() => cache.request(p, b.id, { pages: [1] })),
    next = await timed(() => cache.request(p, b.id, { pages: [2] })),
    repeat = await timed(() => cache.request(p, b.id, { pages: [1] }));
  b.items[0].note = "本页备注修改";
  const edit = await timed(() => cache.request(p, b.id, { pages: [1] }));
  await after(p, b, 2, path.join(out, "new-export.png"));
  const a = await sharp(path.join(out, "old-2.png")).raw().toBuffer(),
    z = await sharp(path.join(out, "new-export.png")).raw().toBuffer();
  assert(a.equals(z));
  result.board = {
    outputWidth: 3840,
    pages: 3,
    beforeAllMs: full.ms,
    currentPageMs: first.ms,
    nextPageMs: next.ms,
    revisitMs: repeat.ms,
    noteEditMs: edit.ms,
    exportPixelIdentical: true,
    tileCacheBytes: cache.bytes,
  };
  // Real encoders with the same source and two explicit foreground requests.
  for (const label of ["before", "after"]) {
    const base =
        label === "before"
          ? path.join(out, "../baseline/desktop")
          : path.join(root, "desktop"),
      m = require(path.join(base, "media.cjs")),
      { Playback } = require(path.join(base, "playback.cjs"));
    await m.init(path.join(root, "resources/media"));
    const dir = path.join(out, label + "-proxy");
    await fs.mkdir(dir, { recursive: true });
    const source = {
        ...s,
        id: label,
        indexState: "ready",
        hash: await m.hash(s.path),
      },
      q = new Playback(
        dir,
        () => {},
        (x) => x,
      );
    Object.assign(q, {
      source,
      frames,
      sessionId: label,
      controller: new AbortController(),
    });
    const original = m.proxy;
    let starts = 0;
    m.proxy = (...args) => {
      starts++;
      return original(...args);
    };
    const t = performance.now(),
      job = q.proxy(label);
    await new Promise((r) => setTimeout(r, 200));
    const latency = [];
    for (const n of indices.slice(3, 5)) {
      const step = await timed(() => q.preview({ sessionId: label, index: n }));
      latency.push(step.ms);
      await new Promise((r) => setTimeout(r, 200));
    }
    await job;
    result[label + "Proxy"] = {
      encoderStarts: starts,
      totalMs: Math.round(performance.now() - t),
      foregroundMs: latency,
    };
    await q.stop();
    m.proxy = original;
  }
  await fs.writeFile(
    path.join(out, "result.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify({ out, ...result }, null, 2));
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
