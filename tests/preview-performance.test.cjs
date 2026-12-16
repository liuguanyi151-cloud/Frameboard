const { test, before } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  sharp = require("sharp");
// Count real subprocesses, not calls to the public wrapper.
const cp = require("node:child_process"),
  spawn = cp.spawn;
let decoders = 0;
cp.spawn = function (file, ...args) {
  if (path.basename(file) === "ffmpeg.exe") decoders++;
  return spawn.call(this, file, ...args);
};
const media = require("../desktop/media.cjs"),
  { Playback } = require("../desktop/playback.cjs"),
  core = require("../desktop/core.cjs"),
  { BoardPreviewCache } = require("../desktop/board-preview.cjs");
let out;
before(async () => {
  out = await fs.mkdtemp(path.resolve("test-output/v121/tests-"));
  await media.init(path.resolve("resources/media"));
});
test("附近帧一次解码，CFR / VFR / 旋转 / 非零起点像素与独立解码一致", async () => {
  for (const name of [
    "帧编号 reference.mp4",
    "可变帧率.webm",
    "旋转竖屏.mov",
    "Big Buck Bunny 4K 已移动.mp4",
  ]) {
    const source = await media.probe(path.resolve("fixtures/中文 素材", name)),
      frames = await media.index(source),
      n = Math.floor(frames.length * 0.7),
      indices = [n - 1, n, n + 1];
    const start = decoders,
      results = await media.previewFrames(
        source,
        frames,
        indices,
        path.join(out, "batch"),
      );
    assert.equal(decoders - start, 1, name + " must use one FFmpeg");
    for (const r of results) {
      const single = await media.previewFrame(
        source,
        frames,
        r.index,
        path.join(out, "single"),
      );
      assert.deepEqual(
        await sharp(r.file).raw().toBuffer(),
        await sharp(single.file).raw().toBuffer(),
        name + ":" + r.index,
      );
    }
    const used = decoders;
    await media.previewFrames(source, frames, indices, path.join(out, "batch"));
    assert.equal(decoders, used, "cache reuse must not decode");
  }
});
test("附近帧重复时间戳保留帧序号，错误索引与取消不发布错误文件", async () => {
  const file = path.join(out, "duplicate.mkv");
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=96x64:rate=10:duration=1",
    "-vf",
    "setpts=floor(N/2)/(10*TB)",
    "-fps_mode",
    "passthrough",
    "-c:v",
    "ffv1",
    "-y",
    file,
  ]);
  const source = await media.probe(file),
    frames = await media.index(source),
    results = await media.previewFrames(
      source,
      frames,
      [2, 3],
      path.join(out, "duplicate"),
    );
  assert.equal(results[0].pts, results[1].pts);
  assert.notDeepEqual(
    await sharp(results[0].file).raw().toBuffer(),
    await sharp(results[1].file).raw().toBuffer(),
  );
  for (const r of results) {
    const single = await media.previewFrame(
      source,
      frames,
      r.index,
      path.join(out, "dup-reference"),
    );
    assert.deepEqual(
      await sharp(r.file).raw().toBuffer(),
      await sharp(single.file).raw().toBuffer(),
    );
  }
  const bad = structuredClone(frames);
  bad[2].pts = "999999";
  await assert.rejects(
    media.previewFrames(source, bad, [3], path.join(out, "bad")),
    /不一致/,
  );
  assert.deepEqual(await fs.readdir(path.join(out, "bad")), []);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    media.previewFrames(
      source,
      frames,
      [2],
      path.join(out, "cancel"),
      controller.signal,
    ),
    /取消/,
  );
  assert.deepEqual(await fs.readdir(path.join(out, "cancel")), []);
  await assert.rejects(
    media.previewFrames(source, frames.concat(frames), [0, 11], out),
    /超限/,
  );
});
test("缓存命中不等待预取，精确请求不取消或等待正在运行的代理", async () => {
  const p = new Playback(
    path.join(out, "control"),
    () => {},
    (x) => x,
  );
  Object.assign(p, {
    source: { id: "s", hash: "control", indexState: "ready" },
    frames: [{ index: 0, time: 0 }],
    sessionId: "s",
    controller: new AbortController(),
  });
  const originals = {
    proxy: media.proxy,
    previewFrame: media.previewFrame,
    cachedPreviewFrame: media.cachedPreviewFrame,
  };
  let started,
    aborted = false,
    calls = 0;
  const ready = new Promise((r) => (started = r));
  media.proxy = (s, d, signal) =>
    new Promise((resolve, reject) => {
      calls++;
      started();
      signal.addEventListener("abort", () => {
        aborted = true;
        reject(Error("cancel"));
      });
    });
  media.cachedPreviewFrame = async () => null;
  media.previewFrame = async () => ({
    index: 0,
    file: path.join(out, "mock.png"),
  });
  try {
    const proxy = p.proxy("s");
    await ready;
    p.prioritize();
    assert(
      await Promise.race([
        p.preview({ index: 0, sessionId: "s" }),
        new Promise((_, r) =>
          setTimeout(() => r(Error("foreground waited for proxy")), 500),
        ),
      ]),
    );
    assert.equal(calls, 1);
    assert.equal(aborted, false);
    let release;
    p.chain = new Promise((r) => (release = r));
    media.cachedPreviewFrame = async () => ({
      index: 0,
      file: path.join(out, "warm.png"),
    });
    assert(
      await Promise.race([
        p.preview({ index: 0, sessionId: "s" }),
        new Promise((_, r) =>
          setTimeout(() => r(Error("cache waited for prefetch")), 500),
        ),
      ]),
    );
    release();
    p.cancelProxy("s");
    assert.equal(await proxy, null);
    assert(aborted);
    assert.throws(() => p.resolve({ sessionId: "old" }), /切换/);
  } finally {
    Object.assign(media, originals);
  }
});
async function project() {
  const p = core.project(),
    file = path.join(out, "asset.png");
  await sharp({
    create: { width: 320, height: 180, channels: 3, background: "#339966" },
  })
    .png()
    .toFile(file);
  p.assets = [
    { id: "a", file, thumb: file, index: 0, time: 0, width: 320, height: 180 },
  ];
  p.boards[0].items = Array.from({ length: 25 }, (_, i) => ({
    id: "item" + i,
    assetId: "a",
    note: "备注" + i,
    group: "",
  }));
  p.boards[0].layout.ratio = 16 / 9;
  return p;
}
test("附近帧接口限制十一张、隔离会话，取消后不返回旧窗口", async () => {
  const p = new Playback(
    path.join(out, "window-api"),
    () => {},
    (x) => x,
  );
  Object.assign(p, {
    source: { id: "s", indexState: "ready" },
    frames: Array.from({ length: 30 }, (_, index) => ({
      index,
      time: index / 30,
    })),
    sessionId: "window",
    controller: new AbortController(),
  });
  const original = media.previewFrames;
  let indices;
  media.previewFrames = async (s, f, w) => {
    indices = w;
    return w.map((index) => ({
      ...f[index],
      file: path.join(out, index + ".png"),
    }));
  };
  try {
    const values = await p.previewWindow({ index: 15, sessionId: "window" });
    assert.deepEqual(
      indices,
      Array.from({ length: 11 }, (_, i) => 10 + i),
    );
    assert(values.every((x) => x.sessionId === "window" && x.url));
    await assert.rejects(
      p.previewWindow({ index: 0, sessionId: "old" }),
      /切换/,
    );
    let started;
    const ready = new Promise((r) => (started = r));
    media.previewFrames = (s, f, w, d, signal) =>
      new Promise((resolve, reject) => {
        started();
        signal.addEventListener("abort", () => reject(Error("cancel")));
      });
    const pending = p.previewWindow({ index: 20, sessionId: "window" });
    await ready;
    p.cancelPreview();
    assert.equal(await pending, null);
  } finally {
    media.previewFrames = original;
  }
});
test("整页预览按需渲染并复用未修改页面；界面几何仍为导出尺寸", async () => {
  const p = await project(),
    board = p.boards[0];
  let calls = 0;
  const real = require("../desktop/render.cjs").render;
  const cache = new BoardPreviewCache(path.join(out, "boards"), (x) => x, {
    renderer: async (...a) => {
      calls++;
      return real(...a);
    },
  });
  const pages = await cache.request(p, board.id, { pages: [2] });
  assert.equal(pages.length, 3);
  assert.deepEqual(
    pages.map((p) => !!p.url),
    [false, true, false],
  );
  assert.equal((await sharp(pages[1].url).metadata()).width, 1200);
  assert.equal(pages[1].width, 2400);
  await cache.request(p, board.id, { pages: [2] });
  assert.equal(calls, 1);
  p.boards[0].items[0].note = "修改第一页";
  await cache.request(p, board.id, { pages: [2] });
  assert.equal(calls, 1, "other page note must not invalidate");
  await cache.request(p, board.id, { pages: [1] });
  assert.equal(calls, 2);
  assert(cache.tiles.size <= cache.maxTiles);
  assert(cache.bytes <= cache.tileBytes);
  p.boards[0].items[0].note = "再次修改";
  await cache.request(p, board.id, { pages: [1] });
  assert.equal(calls, 3);
  const clamped = await cache.request(p, board.id, { pages: [99] });
  assert(clamped[2].url);
  assert.throws(() => cache.request(p, board.id, { pages: [0] }), /无效/);
});
test("过期故事版请求不发布页面，后续请求正常完成", async () => {
  const p = await project(),
    board = p.boards[0];
  let release, started;
  const ready = new Promise((r) => (started = r));
  let calls = 0;
  const cache = new BoardPreviewCache(path.join(out, "stale"), (x) => x, {
    renderer: async (p, b, i, file) => {
      if (!calls++) {
        started();
        await new Promise((r) => (release = r));
      }
      await fs.writeFile(file, "render");
    },
  });
  const old = cache.request(p, board.id, { pages: [1] });
  await ready;
  const next = cache.request(p, board.id, { pages: [2] });
  const rejected = assert.rejects(old, /已更新/);
  release();
  await rejected;
  const pages = await next;
  assert.deepEqual(
    pages.map((p) => !!p.url),
    [false, true, false],
  );
  assert.equal(cache.pages.size, 1);
});
