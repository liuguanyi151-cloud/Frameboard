const fs = require("node:fs/promises"),
  path = require("node:path"),
  { performance } = require("node:perf_hooks"),
  sharp = require("sharp"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
  out = path.join(root, "test-output/v123/benchmark-" + Date.now());
const timed = async (f) => {
  const t = performance.now(),
    value = await f();
  return { ms: +(performance.now() - t).toFixed(1), value };
};
(async () => {
  await fs.mkdir(out, { recursive: true });
  const media = require("../desktop/media.cjs");
  await media.init(path.join(root, "resources/media"));
  const result = {};
  const { AssetViews } = require("../desktop/asset-views.cjs"),
    store = require("../desktop/project-store.cjs"),
    p = await store.readProject(
      path.join(root, "test-output/4K 故事版.frameboard"),
    ),
    views = new AssetViews(path.join(out, "views"));
  let originalBytes = 0,
    previewBytes = 0,
    originalPixels = 0,
    previewPixels = 0;
  const images = await timed(async () => {
    for (const asset of p.assets.slice(0, 12)) {
      const file = await views.get(asset, 640),
        m = await sharp(file).metadata();
      originalBytes += (await fs.stat(asset.file)).size;
      previewBytes += (await fs.stat(file)).size;
      originalPixels += asset.width * asset.height;
      previewPixels += m.width * m.height;
    }
  });
  const imageWarm = await timed(() =>
    Promise.all(p.assets.slice(0, 12).map((a) => views.get(a, 640))),
  );
  result.images = {
    count: 12,
    originalBytes,
    previewBytes,
    originalPixels,
    previewPixels,
    firstPrepareMs: images.ms,
    revisitMs: imageWarm.ms,
  };
  const source = JSON.parse(
      await fs.readFile(
        path.join(root, "test-output/v122/benchmark-TL5RBo/result.json"),
        "utf8",
      ),
    ).source,
    { SourceVerification } = require("../desktop/source-verification.cjs"),
    identity = new SourceVerification();
  const first = await timed(() => identity.verify(source)),
    again = await timed(() => identity.verify(source));
  assert.equal(first.value.hash, again.value.hash);
  result.largeFileIdentity = {
    source,
    bytes: (await fs.stat(source)).size,
    initialMs: first.ms,
    revisitMs: again.ms,
  };
  const fixture = path.join(root, "fixtures/中文 素材/十分钟长GOP.webm");
  for (const label of ["before", "after"]) {
    const base =
        label === "before"
          ? path.join(root, "test-output/v123/baseline/desktop")
          : path.join(root, "desktop"),
      m = require(path.join(base, "media.cjs")),
      { Playback } = require(path.join(base, "playback.cjs"));
    await m.init(path.join(root, "resources/media"));
    const dir = path.join(out, label),
      q = new Playback(
        dir,
        () => {},
        (x) => x,
      );
    const probe = await timed(() => m.probe(fixture));
    const attach = await timed(() => q.attach(probe.value));
    const index = await timed(() => q.ready);
    const count = q.frames.length;
    const warm = await timed(async () => {
      await q.attach(await m.probe(fixture));
      await q.ready;
    });
    result[label + "TenMinute"] = {
      probeMs: probe.ms,
      attachMs: attach.ms,
      indexMs: index.ms,
      revisitWithProbeMs: warm.ms,
      frames: count,
    };
    await q.stop();
  }
  const { copyForEdit } = await import("../desktop/project-copy.mjs"),
    big = structuredClone(p);
  big.assets = Array.from({ length: 10000 }, (_, i) => ({
    ...p.assets[i % p.assets.length],
    id: "a" + i,
  }));
  big.boards[0].items = big.assets.map((a, i) => ({
    id: "i" + i,
    assetId: a.id,
    note: "备注 " + i,
    group: "",
  }));
  const oldCopy = await timed(() => structuredClone(big)),
    newCopy = await timed(() => copyForEdit(big));
  assert.equal(newCopy.value.assets.length, 10000);
  result.projectCopy = {
    records: 10000,
    beforeMs: oldCopy.ms,
    afterMs: newCopy.ms,
  };
  const core = require("../desktop/core.cjs"),
    many = core.project(),
    raw = path.join(out, "raw");
  await fs.mkdir(raw);
  const png = await sharp({
      create: { width: 32, height: 18, channels: 3, background: "#66aa99" },
    })
      .png()
      .toBuffer(),
    jpg = await sharp(png).jpeg().toBuffer();
  const { mapLimit } = require("../desktop/map-limit.cjs");
  await mapLimit(
    Array.from({ length: 400 }, (_, i) => i),
    8,
    async (i) => {
      const file = path.join(raw, i + ".png"),
        thumb = path.join(raw, i + ".jpg");
      await fs.writeFile(file, png);
      await fs.writeFile(thumb, jpg);
      many.assets[i] = {
        id: "a" + i,
        file,
        thumb,
        width: 32,
        height: 18,
        index: i,
        time: i / 30,
      };
    },
  );
  many.boards[0].items = many.assets.map((a, i) => ({
    id: "b" + i,
    assetId: a.id,
    note: "",
    group: "",
  }));
  const manifest = path.join(out, "400张.frameboard");
  await store.writeProject(manifest, many);
  const oldStore = require("../test-output/v123/baseline/desktop/project-store.cjs"),
    readBefore = await timed(() => oldStore.readProject(manifest)),
    readAfter = await timed(() => store.readProject(manifest));
  assert.equal(readBefore.value.assets.length, readAfter.value.assets.length);
  result.projectRead = {
    images: 400,
    files: 800,
    beforeMs: readBefore.ms,
    afterMs: readAfter.ms,
  };
  await fs.writeFile(
    path.join(out, "result.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify({ out, ...result }, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
