const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  sharp = require("sharp");
const media = require("../desktop/media.cjs"),
  { Playback } = require("../desktop/playback.cjs");
let root;
test.before(async () => {
  await fs.mkdir(path.resolve("test-output/v125"), { recursive: true });
  root = await fs.mkdtemp(path.resolve("test-output/v125/pipeline-"));
  await media.init(path.resolve("resources/media"));
});
test("同次产出原图和缩略图，旋转/VFR/16位原图与独立单输出像素一致", async () => {
  const high = path.join(root, "16位.mkv");
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=192x108:rate=10:duration=1",
    "-pix_fmt",
    "gbrp16le",
    "-c:v",
    "ffv1",
    "-y",
    high,
  ]);
  for (const file of [
    path.resolve("fixtures/中文 素材/旋转竖屏.mov"),
    path.resolve("fixtures/中文 素材/可变帧率.webm"),
    high,
  ]) {
    const s = await media.probe(file),
      frames = await media.index(s),
      f = frames[Math.floor(frames.length * 0.7)],
      dir = path.join(root, s.id);
    await fs.mkdir(dir);
    const a = await media.extract({ ...s, _frames: frames }, f, dir),
      ref = path.join(dir, "independent.png");
    await media.decode(s, frames, f.index, ref);
    const ma = await sharp(a.file).metadata(),
      mr = await sharp(ref).metadata();
    assert.equal(ma.bitsPerSample, mr.bitsPerSample);
    assert.deepEqual(
      await sharp(a.file).raw({ depth: "ushort" }).toBuffer(),
      await sharp(ref).raw({ depth: "ushort" }).toBuffer(),
    );
    const thumb = await sharp(a.thumb).metadata();
    assert(thumb.width <= 400 && thumb.height <= 300);
    assert(thumb.width <= s.width && thumb.height <= s.height);
    assert.equal(ma.width, s.width);
    assert.equal(ma.height, s.height);
  }
});
test("配对输出索引校验失败不发布原图或缩略图，取消清理完整", async () => {
  const s = await media.probe(
      path.resolve("fixtures/中文 素材/帧编号 reference.mp4"),
    ),
    frames = await media.index(s);
  frames[5].pts = "wrong";
  const dir = path.join(root, "bad");
  await assert.rejects(
    media.extract({ ...s, _frames: frames }, frames[10], dir),
    /不一致/,
  );
  assert.deepEqual(await fs.readdir(dir), []);
});
test("4K定位不自动启动11帧预取，附近帧仍可主动请求", async () => {
  const p = new Playback(
    path.join(root, "prefetch"),
    () => {},
    (x) => x,
  );
  Object.assign(p, {
    source: { id: "s", width: 3840, height: 2160, indexState: "ready" },
    frames: [{ index: 0, time: 0 }],
    sessionId: "s",
  });
  const saved = {
    cached: media.cachedPreviewFrame,
    preview: media.previewFrame,
  };
  let calls = 0;
  media.cachedPreviewFrame = async () => null;
  media.previewFrame = async () => ({
    file: path.join(root, "mock.png"),
    index: 0,
  });
  p.retainPreviews = async () => {};
  p.prefetch = () => {
    calls++;
  };
  try {
    await p.preview({ sessionId: "s", index: 0 });
    await p.chain;
    await new Promise((r) => setImmediate(r));
    assert.equal(calls, 0);
    p.source.width = 1280;
    p.source.height = 720;
    await p.preview({ sessionId: "s", index: 0 });
    await p.chain;
    await new Promise((r) => setImmediate(r));
    assert.equal(calls, 1);
  } finally {
    media.cachedPreviewFrame = saved.cached;
    media.previewFrame = saved.preview;
    await p.captures.clear();
  }
});
