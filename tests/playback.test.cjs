const { test, before } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  sharp = require("sharp");
const media = require("../desktop/media.cjs"),
  { Playback } = require("../desktop/playback.cjs");
const out = path.resolve("test-output/v101-tests"),
  root = path.resolve("fixtures/中文 素材");
test("本地媒体协议返回正确的 206 字节范围，后段 seek 不回到文件头", async () => {
  const { fileResponse } = require("../desktop/file-response.cjs");
  const file = path.join(root, "帧编号 reference.mp4"),
    all = await fs.readFile(file);
  for (const [header, start, end] of [
    ["bytes=100-199", 100, 199],
    ["bytes=-10", all.length - 10, all.length - 1],
    ["bytes=200-", 200, all.length - 1],
  ]) {
    const response = await fileResponse(
      file,
      new Request("http://local/video", { headers: { range: header } }),
    );
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(
      response.headers.get("content-range"),
      `bytes ${start}-${end}/${all.length}`,
    );
    assert.deepEqual(
      Buffer.from(await response.arrayBuffer()),
      all.subarray(start, end + 1),
    );
  }
  assert.equal(
    (
      await fileResponse(
        file,
        new Request("http://local/video", {
          headers: { range: "bytes=999999999-" },
        }),
      )
    ).status,
    416,
  );
});
before(async () => {
  await media.init(path.resolve("resources/media"));
  await fs.mkdir(out, { recursive: true });
});
test("优化解码逐像素匹配顺序解码：VFR、旋转、长 GOP、非零起点 4K", async () => {
  for (const name of [
    "帧编号 reference.mp4",
    "可变帧率.webm",
    "旋转竖屏.mov",
    "Big Buck Bunny 4K 已移动.mp4",
  ]) {
    const source = await media.probe(path.join(root, name)),
      frames = await media.index(source),
      n = Math.floor(frames.length * 0.75),
      file = path.join(out, name + ".png");
    await media.decode(source, frames, n, file);
    const reference = await media.extract(
      source,
      frames[n],
      path.join(out, "reference"),
    );
    assert.deepEqual(
      await sharp(file).raw().toBuffer(),
      await sharp(reference.file).raw().toBuffer(),
    );
  }
});
test("预览取消、最近请求、旧会话隔离与完整指纹缓存复用", async () => {
  const events = [],
    manager = new Playback(
      path.join(out, "cache"),
      (e) => events.push(e),
      (x) => x,
    );
  const source = await media.probe(path.join(root, "帧编号 reference.mp4"));
  await manager.attach(source);
  assert.equal(source.indexState, "loading");
  await manager.ready;
  assert.equal(source.indexState, "ready");
  assert.equal(source.hashState, "ready");
  const sessionId = manager.sessionId;
  const requests = [100, 200, 300].map((index) =>
    manager.preview({ index, sessionId }),
  );
  const results = await Promise.all(requests);
  assert.equal(results[0], null);
  assert.equal(results[1], null);
  assert.equal(results[2].index, 300);
  manager.cancelPreview();
  await manager.stop();
  const originalIndex = media.index;
  media.index = () => {
    throw Error("缓存未命中");
  };
  try {
    await manager.attach(await media.probe(source.path));
    await manager.ready;
    assert.equal(manager.source.indexState, "ready");
  } finally {
    media.index = originalIndex;
  }
  assert.throws(() => manager.resolve({ sessionId, index: 0 }), /会话/);
  await manager.stop();
});
test("错误内容指纹不可复用，旧项目缺少状态字段可准备", async () => {
  const manager = new Playback(
      path.join(out, "cache"),
      () => {},
      (x) => x,
    ),
    s = await media.probe(path.join(root, "可变帧率.webm"));
  s.hash = "wrong";
  await manager.attach(s);
  await manager.ready;
  assert.equal(s.indexState, "error");
  assert.match(s.preparationError, /内容已变化/);
  await manager.stop();
});
test("重复时间戳按显示序号区分并检测索引不匹配", async () => {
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
  const s = await media.probe(file),
    f = await media.index(s);
  assert(f.some((v, i) => i > 0 && v.pts === f[i - 1].pts));
  for (const n of [2, 3]) {
    const target = path.join(out, `dup-${n}.png`);
    await media.decode(s, f, n, target);
    const ref = await media.extract(s, f[n], path.join(out, "refdup"));
    assert.deepEqual(
      await sharp(target).raw().toBuffer(),
      await sharp(ref.file).raw().toBuffer(),
    );
  }
  const broken = structuredClone(f);
  broken[2].pts = "999999";
  await assert.rejects(
    media.decode(s, broken, 3, path.join(out, "bad.png")),
    /不一致/,
  );
});

test("呈现帧按实际时间戳解析；重复时间戳需画面区分；副本映射校验", async () => {
  const { candidates, proxyMapping } = require("../desktop/presented-frame.cjs");
  const file = path.join(out, "duplicate.mkv");
  const source = await media.probe(file), frames = await media.index(source);
  assert.deepEqual(candidates(frames, frames[2].time), [2, 3]);
  const manager = new Playback(path.join(out, "cache-presented"), () => {}, x => x);
  manager.source = { ...source, indexState: "ready", sessionId: "presented" };
  manager.frames = frames;
  manager.sessionId = "presented";
  manager.controller = new AbortController();
  await assert.rejects(manager.resolvePresented({ sessionId: "presented",
    mediaTime: frames[2].time }), /待确认/);
  const image = await media.previewFrame(source, frames, 3,
    path.join(out, "identity"), manager.controller.signal);
  const sample = "data:image/jpeg;base64," +
    (await sharp(image.file).jpeg({ quality: 90 }).toBuffer()).toString("base64");
  const actual = await manager.resolvePresented({ sessionId: "presented",
    mediaTime: frames[3].time, sample });
  assert.equal(actual.index, 3);
  const map = proxyMapping(frames, frames);
  manager.proxyMapping = map;
  manager.source.proxyState = "ready";
  assert.equal((await manager.resolvePresented({ sessionId: "presented",
    mediaTime: map[3].time, sample, proxy: true })).index, 3);
  assert.throws(() => proxyMapping(frames, frames.slice(1)), /帧数/);
  await assert.rejects(manager.resolvePresented({ sessionId: "wrong",
    mediaTime: frames[3].time }), /会话/);
});

test("VFR 副本保留源帧数量、顺序及时间戳映射", async () => {
  const { proxyMapping } = require("../desktop/presented-frame.cjs");
  const source = await media.probe(path.join(root, "可变帧率.webm"));
  const sourceFrames = await media.index(source);
  const directory = path.join(out, "proxy-mapping");
  await fs.mkdir(directory, { recursive: true });
  const generated = await media.proxy(source, directory);
  const preview = await media.probe(generated);
  const previewFrames = await media.index(preview);
  const mapping = proxyMapping(sourceFrames, previewFrames);
  assert.equal(mapping.length, sourceFrames.length);
  assert.equal(mapping.at(-1).index, sourceFrames.at(-1).index);
});

test("稀疏 VFR 定位范围按实际相邻时间戳而非名义帧率", () => {
  const manager = new Playback(out, () => {}, x => x);
  manager.sessionId = "sparse";
  manager.source = { indexState: "ready", duration: 3.1 };
  manager.frames = [
    { index: 0, time: 0 },
    { index: 1, time: .1 },
    { index: 2, time: 3 },
  ];
  const frame = manager.resolve({ sessionId: "sparse", time: 2, floor: true });
  assert.equal(frame.index, 1);
  assert.equal(frame.nextTime, 3);
  assert.throws(() => manager.resolve({ sessionId: "sparse", time: -1, floor: true }), /无效/);
});
