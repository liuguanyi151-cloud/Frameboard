const { test, before } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  sharp = require("sharp");
const media = require("../desktop/media.cjs"),
  { CaptureReady } = require("../desktop/capture-ready.cjs");
let root;
before(async () => {
  root = await fs.mkdtemp(path.resolve("test-output/v122/unit-"));
  await media.init(path.resolve("resources/media"));
});
test("失效准备在等待优先级后不会启动；代理生成和超大画面不预解码", async () => {
  const { Playback } = require("../desktop/playback.cjs");
  const p = new Playback(
    path.join(root, "guard"),
    () => {},
    (x) => x,
  );
  Object.assign(p, {
    source: { id: "s", width: 1920, height: 1080, indexState: "ready" },
    frames: [{ index: 0, time: 0 }],
    sessionId: "s",
  });
  let release,
    calls = 0;
  p.prioritize = () => new Promise((r) => (release = r));
  p.captures.request = async () => {
    calls++;
    return null;
  };
  const pending = p.prepareCapture({ index: 0, sessionId: "s" });
  p.cancelCapturePreparation();
  release();
  assert.equal(await pending, false);
  assert.equal(calls, 0);
  await assert.rejects(p.prepareCapture({ index: 9, sessionId: "s" }), /无效/);
  await assert.rejects(
    p.prepareCapture({ index: 0, sessionId: "old" }),
    /切换/,
  );
  p.source.proxyState = "loading";
  assert.equal(await p.prepareCapture({ index: 0, sessionId: "s" }), false);
  p.source.proxyState = "idle";
  p.source.width = 10000;
  p.source.height = 10000;
  assert.equal(await p.prepareCapture({ index: 0, sessionId: "s" }), false);
  assert.equal(calls, 0);
  await p.captures.clear();
});
test("暂停预备原图后，截取复用完整文件；缩略图不重复生成", async () => {
  const source = await media.probe(
      path.resolve("fixtures/中文 素材/帧编号 reference.mp4"),
    ),
    frames = await media.index(source);
  let calls = 0;
  const ready = new CaptureReady(path.join(root, "ready"), {
    extract: (...args) => {
      calls++;
      return media.extract(...args);
    },
  });
  const entry = await ready.request(source, frames, frames[197], "session");
  assert.equal(calls, 1);
  assert.equal(ready.entries.size, 1);
  const originalStats = await fs.stat(entry.asset.thumb),
    asset = await ready.take(
      source,
      frames,
      frames[197],
      "session",
      path.join(root, "assets"),
    );
  assert.equal(calls, 1);
  assert.equal(asset.index, 197);
  assert.deepEqual(
    await fs.readFile(entry.asset.file),
    await fs.readFile(asset.file),
  );
  await media.extract({ ...source, _frames: frames }, frames[197], entry.dir);
  assert.equal(
    (await fs.stat(entry.asset.thumb)).mtimeMs,
    originalStats.mtimeMs,
  );
  await ready.clear();
  assert(
    await fs.access(asset.file).then(
      () => true,
      () => false,
    ),
    "clearing readiness must not delete captured assets",
  );
});
test("准备中的同帧截取共用任务；继续定位不能取消已经提交的截取", async () => {
  let begin,
    release,
    calls = 0;
  const started = new Promise((r) => (begin = r));
  const ready = new CaptureReady(path.join(root, "shared"), {
    extract: async (source, frame, dir, signal) => {
      calls++;
      begin();
      await new Promise((r) => (release = r));
      assert(!signal.aborted);
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, "x.png"),
        thumb = path.join(dir, "x.jpg");
      await fs.writeFile(file, "png");
      await fs.writeFile(thumb, "jpg");
      return { id: "x", file, thumb, index: frame.index };
    },
  });
  const source = { id: "s" },
    frame = { index: 1, pts: "1" },
    warming = ready.request(source, [], frame, "s");
  await started;
  const capture = ready.take(
    source,
    [],
    frame,
    "s",
    path.join(root, "shared-assets"),
  );
  ready.cancel();
  assert.equal(
    await ready.request(source, [], { index: 2, pts: "2" }, "s"),
    null,
  );
  release();
  await warming;
  assert.equal((await capture).index, 1);
  assert.equal(calls, 1);
  await ready.clear();
});
test("过期准备被取消且清理；新会话相同帧号不复用；容量受限", async () => {
  let begin;
  const started = new Promise((r) => (begin = r));
  let calls = 0;
  const ready = new CaptureReady(path.join(root, "cancel"), {
    maxEntries: 1,
    extract: async (source, frame, dir, signal) => {
      calls++;
      if (calls === 1) {
        begin();
        await new Promise((resolve, reject) =>
          signal.addEventListener("abort", () => reject(Error("aborted"))),
        );
      }
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, "a.png"),
        thumb = path.join(dir, "a.jpg");
      await fs.writeFile(file, "png");
      await fs.writeFile(thumb, "jpg");
      return {
        id: source.id + "-" + frame.index,
        index: frame.index,
        file,
        thumb,
      };
    },
  });
  const source = { id: "s" },
    frame = { index: 1, pts: "1" },
    old = ready.request(source, [], frame, "old");
  await started;
  const next = ready.request(source, [], frame, "new");
  assert.equal(await old, null);
  await next;
  assert.equal(ready.entries.size, 1);
  await ready.request(source, [], { index: 2, pts: "2" }, "new");
  assert.equal(ready.entries.size, 1);
  assert.equal((await fs.readdir(ready.root)).length, 1);
  await ready.clear();
});
test("写入失败不返回成功资产；失败后可以重试", async () => {
  const source = { id: "s" },
    frame = { index: 1, pts: "1" };
  let calls = 0;
  const ready = new CaptureReady(path.join(root, "failure"), {
    extract: async (s, f, dir) => {
      calls++;
      if (calls === 1) throw Error("ENOSPC");
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, "a.png"),
        thumb = path.join(dir, "a.jpg");
      await fs.writeFile(file, "png");
      await fs.writeFile(thumb, "jpg");
      return { id: "a", file, thumb };
    },
  });
  await assert.rejects(
    ready.take(source, [], frame, "s", path.join(root, "failed-assets")),
    /ENOSPC/,
  );
  assert.equal(ready.entries.size, 0);
  const asset = await ready.take(
    source,
    [],
    frame,
    "s",
    path.join(root, "retried-assets"),
  );
  assert(await fs.readFile(asset.file));
  await ready.clear();
});
test("快速无损 PNG 与旧提取原图逐像素一致", async () => {
  const source = await media.probe(
      path.resolve("fixtures/中文 素材/帧编号 reference.mp4"),
    ),
    frames = await media.index(source),
    file = path.join(root, "raw.png"),
    reference = path.join(root, "reference.png");
  await media.decode(source, frames, 197, file);
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-i",
    source.path,
    "-vf",
    "select=eq(n\\,197),scale=" +
      source.width +
      ":" +
      source.height +
      ":flags=lanczos,setsar=1",
    "-frames:v",
    "1",
    "-fps_mode",
    "passthrough",
    "-y",
    reference,
  ]);
  assert.deepEqual(
    await sharp(file).raw().toBuffer(),
    await sharp(reference).raw().toBuffer(),
  );
});
