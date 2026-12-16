const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const core = require("../desktop/core.cjs"),
  multi = require("../desktop/multi-source.cjs"),
  store = require("../desktop/project-store.cjs");
test("v1 migration freezes original ratio and retains source and item identities", () => {
  const p = {
    ...core.project(),
    version: 1,
    source: { id: "s", path: "v.mp4", width: 1080, height: 1920, duration: 9 },
    range: [2, 7],
  };
  delete p.sources;
  delete p.activeSourceId;
  const before = core.geometry(p.boards[0], p.source, []);
  core.validate(p);
  assert.equal(p.version, 2);
  assert.equal(p.sources[0].id, "s");
  assert.deepEqual(p.range, [2, 7]);
  assert.equal(p.boards[0].layout.ratio, 1080 / 1920);
  assert.deepEqual(core.geometry(p.boards[0], null, []), before);
  assert(p.migrated);
});
test("mixed frame rates format each asset from its own source and order by source then index", () => {
  const { formatTimecode } = require("../desktop/timecode.mjs");
  const p = core.project();
  p.sources = [
    { id: "a", fps: "30", duration: 10 },
    { id: "b", fps: "25", duration: 10 },
    { id: "v", vfr: true, timecodeStarts: { 1: 20 }, duration: 3 },
  ];
  p.activeSourceId = "b";
  multi.normalize(p);
  const a = { sourceId: "a", index: 197, time: 197 / 30 },
    b = { sourceId: "b", index: 197, time: 197 / 25 },
    v = { sourceId: "v", index: 23, time: 1.2 };
  assert.equal(
    formatTimecode(multi.sourceFor(p, a), a.time, a.index),
    "0:00:06:17",
  );
  assert.equal(
    formatTimecode(multi.sourceFor(p, b), b.time, b.index),
    "0:00:07:22",
  );
  assert.equal(
    formatTimecode(multi.sourceFor(p, v), v.time, v.index),
    "0:00:01:03",
  );
  assert.deepEqual(multi.orderedAssets(p, [v, b, a]), [a, b, v]);
});
test("multiple source manifests omit runtime aliases and sessions, preserve ranges and positions", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fb-multi-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const p = core.project();
  p.sources = [
    {
      id: "a",
      name: "a",
      path: path.join(dir, "a.mp4"),
      duration: 10,
      range: [2, 8],
      position: 4,
      sessionId: "stale",
    },
    {
      id: "b",
      name: "b",
      path: path.join(dir, "b.mp4"),
      duration: 20,
      range: [0, 20],
      position: 17,
    },
  ];
  p.activeSourceId = "b";
  multi.normalize(p);
  const file = path.join(dir, "p.frameboard");
  await store.writeProject(file, p);
  const raw = JSON.parse(await fs.readFile(file));
  assert(!raw.source);
  assert(!raw.range);
  assert(!raw.sources[0].sessionId);
  const q = await store.readProject(file);
  assert.equal(q.source.id, "b");
  assert.equal(q.source.position, 17);
  assert.deepEqual(q.sources[0].range, [2, 8]);
});
test("bundle copies all same-name sources, moves independently and rejects partial source inclusion", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fb-multi-pack-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const p = core.project();
  for (const id of ["a", "b"]) {
    const folder = path.join(dir, id);
    await fs.mkdir(folder);
    const file = path.join(folder, "相同.mp4");
    await fs.writeFile(file, id);
    p.sources.push({
      id,
      path: file,
      name: "相同.mp4",
      duration: 2,
      available: true,
      hash: await store.fileHash(file),
    });
  }
  p.activeSourceId = "a";
  multi.normalize(p);
  const result = await store.bundle(dir, p, { includeSource: true });
  const moved = path.join(dir, "移动后");
  await fs.rename(result.directory, moved);
  for (const s of p.sources) await fs.unlink(s.path);
  const q = await store.readProject(
    path.join(moved, path.basename(result.file)),
  );
  assert.notEqual(q.sources[0].path, q.sources[1].path);
  for (const s of q.sources) assert.equal(await store.fileHash(s.path), s.hash);
  q.sources[1].available = false;
  await assert.rejects(store.estimate(q, true), /不可用/);
  await store.bundle(dir, q, { includeSource: false });
});
test("relative source traversal on any inactive source is rejected", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fb-source-path-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const p = core.project();
  p.sources = [
    { id: "a", path: path.join(dir, "a.mp4") },
    { id: "b", path: "../outside.mp4" },
  ];
  p.activeSourceId = "a";
  const file = path.join(dir, "unsafe.frameboard");
  await fs.writeFile(file, JSON.stringify(p));
  await assert.rejects(store.readProject(file), /越界/);
});
