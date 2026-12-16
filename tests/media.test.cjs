const { test, before } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  sharp = require("sharp");
const media = require("../desktop/media.cjs"),
  core = require("../desktop/core.cjs"),
  { render, uniqueFile } = require("../desktop/render.cjs");
const root = path.resolve("fixtures/中文 素材"),
  out = path.resolve("test-output/integration");
before(async () => {
  await media.init(path.resolve("resources/media"));
  await fs.mkdir(out, { recursive: true });
});
test("真实媒体：MP4 / MOV / MKV / WebM 元数据、VFR 与旋转", async () => {
  for (const name of [
    "帧编号 reference.mp4",
    "旋转竖屏.mov",
    "封装.mkv",
    "可变帧率.webm",
  ]) {
    const s = await media.probe(path.join(root, name)),
      f = await media.index(s);
    assert(f.length > 10);
    if (name.includes("旋转")) {
      assert.equal(s.width, 360);
      assert.equal(s.height, 640);
    }
    if (name.includes("可变")) {
      assert.equal(s.vfr, true);
      assert(
        new Set(
          f.slice(1).map((x, i) => Math.round((x.time - f[i].time) * 1000)),
        ).size > 1,
      );
    }
    const a = await media.extract(s, f[10], out),
      meta = await sharp(a.file).metadata();
    assert.equal(meta.width, s.width);
    assert.equal(meta.height, s.height);
  }
});
test("实际 PNG 与独立时间定位解码像素一致", async () => {
  const s = await media.probe(path.join(root, "帧编号 reference.mp4")),
    f = await media.index(s);
  const a = await media.extract(s, f[150], out),
    reference = path.join(out, "reference.png");
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-ss",
    "5",
    "-i",
    s.path,
    "-frames:v",
    "1",
    "-y",
    reference,
  ]);
  assert.deepEqual(
    await sharp(a.file).raw().toBuffer(),
    await sharp(reference).raw().toBuffer(),
  );
});
test("HEVC 并行索引保留非零起点、可变帧率及原图帧身份", async (t) => {
  const file = path.join(out, "并行 HEVC 索引.mp4");
  await media.run("ffmpeg", [
    "-v", "error",
    "-f", "lavfi", "-i", "testsrc2=size=128x72:rate=24:duration=2",
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=2",
    "-map", "1:a:0", "-map", "0:v:0",
    "-vf", "select='not(eq(mod(n,5),1))',setpts=PTS+2/TB",
    "-fps_mode", "passthrough",
    "-c:v", "libkvazaar", "-threads:v", "2", "-g", "12",
    "-c:a", "aac", "-y", file,
  ]);
  const source = await media.probe(file);
  assert.equal(source.codec, "hevc");
  assert.equal(source.stream, 1);

  const parallelism = t.mock.method(os, "availableParallelism", () => 4);
  const serialSource = { ...source };
  const serial = await media.index(serialSource);
  assert(serial.length > 20);
  assert(serialSource.startTime >= 2);
  assert.equal(serialSource.vfr, true);

  parallelism.mock.mockImplementation(() => 16);
  const parallelSource = { ...source };
  const parallel = await media.index(parallelSource);
  assert.deepEqual(parallel, serial);
  assert.deepEqual(parallelSource, serialSource);
  const serialDir = path.join(out, "hevc-serial");
  const parallelDir = path.join(out, "hevc-parallel");
  await Promise.all([fs.mkdir(serialDir, { recursive: true }), fs.mkdir(parallelDir, { recursive: true })]);
  for (const n of [0, 17, serial.length - 1]) {
    const before = await media.extract(serialSource, serial[n], serialDir);
    const after = await media.extract(parallelSource, parallel[n], parallelDir);
    assert.deepEqual(await fs.readFile(after.file), await fs.readFile(before.file));
  }
});
test("HEVC MP4 快速索引保持帧身份，剪辑前导帧使用完整索引", async () => {
  const file = path.join(out, "恒定帧率 HEVC.mp4");
  await media.run("ffmpeg", [
    "-v", "error",
    "-f", "lavfi", "-i", "testsrc2=size=128x72:rate=12:duration=62",
    "-c:v", "libkvazaar", "-field_order", "progressive",
    "-threads:v", "2", "-kvazaar-params", "gop=0",
    "-y", file,
  ]);
  const source = await media.probe(file);
  const decoded = await media.index({ ...source, duration: 0 });
  const fast = await media.index(source);
  const identity = ({ dts, ...frame }) => frame;
  assert.equal(decoded.length, 744);
  assert(fast.every((frame) => frame.dts === null), "Expected a sample-based index");
  assert.deepEqual(fast.map(identity), decoded.map(identity));

  const target = 197;
  const before = await media.extract(source, decoded[target], path.join(out, "hevc-sample-reference"));
  const after = await media.extract(
    { ...source, _frames: fast },
    fast[target],
    path.join(out, "hevc-sample-fast"),
  );
  assert.deepEqual(
    await sharp(after.file).raw().toBuffer(),
    await sharp(before.file).raw().toBuffer(),
  );

  const clipped = path.join(out, "快切封装 HEVC.mp4");
  await media.run("ffmpeg", [
    "-v", "error", "-ss", "0.375", "-i", file,
    "-t", "61", "-c", "copy", "-y", clipped,
  ]);
  const editedSource = await media.probe(clipped);
  assert(editedSource.duration >= 60);
  assert.notEqual(
    (await media.index(editedSource))[0].dts,
    null,
    "Expected full decoded indexing for a clip with preroll",
  );
});
test("实际 20 张输出无遗漏，纯图页几何与预览一致", async () => {
  const s = await media.probe(path.join(root, "帧编号 reference.mp4")),
    f = await media.index(s),
    p = core.project();
  p.source = s;
  p.title = "分页验收";
  for (const n of core.targets(f, 0, 20, "count", 20)) {
    p.assets.push(await media.extract(s, f[n], out));
  }
  const b = p.boards[0];
  b.layout.pure = true;
  b.items = p.assets.map((a) => ({
    id: core.uid(),
    assetId: a.id,
    note: "不会显示",
    group: "不会显示",
  }));
  const { pages } = core.paginate(b);
  assert.deepEqual(
    pages.map((x) => x.length),
    [12, 8],
  );
  for (let i = 0; i < pages.length; i++) {
    const file = path.join(out, `page-${i}.png`),
      g = await render(p, b, i, file),
      meta = await sharp(file).metadata();
    assert.equal(meta.width, g.width);
    assert.equal(meta.height, g.height);
    assert.equal(g.caption + g.title + g.footer, 0);
  }
  await fs.writeFile(path.join(out, "render-project.json"), JSON.stringify(p));
});
test("VFR 逐帧原图对应独立全序列解码", async () => {
  const s = await media.probe(path.join(root, "可变帧率.webm")),
    f = await media.index(s),
    all = path.join(out, "vfr-%03d.png");
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-i",
    s.path,
    "-fps_mode",
    "passthrough",
    "-y",
    all,
  ]);
  for (const n of [0, 15, f.length - 1]) {
    const a = await media.extract(s, f[n], out),
      reference = path.join(out, `vfr-${String(n + 1).padStart(3, "0")}.png`);
    assert.deepEqual(
      await sharp(a.file).raw().toBuffer(),
      await sharp(reference).raw().toBuffer(),
    );
  }
});
test("取消实际媒体进程，清理未完成临时文件", async () => {
  const s = await media.probe(path.join(root, "帧编号 reference.mp4")),
    c = new AbortController();
  const dir = path.join(out, "cancel-" + core.uid());
  await fs.mkdir(dir);
  const work = media.proxy(s, dir, c.signal);
  c.abort();
  await assert.rejects(work);
  assert.deepEqual(await fs.readdir(dir), []);
});
test("文件冲突不覆盖且写入错误清理占位", async () => {
  const dir = path.join(out, "conflicts");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "same.txt"), "original");
  const file = await uniqueFile(dir, "same.txt", (f) => fs.writeFile(f, "new"));
  assert.notEqual(file, path.join(dir, "same.txt"));
  assert.equal(
    await fs.readFile(path.join(dir, "same.txt"), "utf8"),
    "original",
  );
  await assert.rejects(
    uniqueFile(dir, "broken.txt", async () => {
      throw Error("simulated disk full");
    }),
  );
  await assert.rejects(fs.access(path.join(dir, "broken.txt")));
});
test("损坏媒体错误明确", async () => {
  const file = path.join(out, "损坏.mp4");
  await fs.writeFile(file, "not a video");
  await assert.rejects(media.probe(file));
});

test("特殊字符路径安全且原文件不变", async () => {
  const file = path.join(out, "中文 $ & [片段] 空格.mp4");
  await fs.copyFile(path.join(root, "帧编号 reference.mp4"), file);
  const beforeHash = await media.hash(file);
  const s = await media.probe(file),
    f = await media.index(s);
  await media.extract(s, f[30], out);
  assert.equal(await media.hash(file), beforeHash);
});

test("非方形像素转换成正确显示尺寸", async () => {
  const file = path.join(out, "非方形像素.mp4");
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x240:rate=10:duration=1",
    "-vf",
    "setsar=2/1",
    "-c:v",
    "mpeg4",
    "-y",
    file,
  ]);
  const s = await media.probe(file),
    f = await media.index(s),
    a = await media.extract(s, f[0], out);
  assert.equal(s.width, 640);
  assert.equal(s.height, 240);
  assert.equal((await sharp(a.file).metadata()).width, 640);
});

test("原画兼容封装保留视频编码、像素及多声道音频", async () => {
  const file = path.join(out, "5.1音轨.mp4");
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x180:rate=10:duration=1",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=channel_layout=5.1(side):sample_rate=48000",
    "-t",
    "1",
    "-c:v",
    "mpeg4",
    "-c:a",
    "aac",
    "-y",
    file,
  ]);
  const s = await media.probe(file);
  const proxy = await media.proxy(s, out);
  const data = JSON.parse(
    await media.run("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-of",
      "json",
      proxy,
    ]),
  );
  assert.equal(data.streams.find((s) => s.codec_type === "audio").channels, 6);
  assert.equal(
    data.streams.find((s) => s.codec_type === "video").codec_name,
    "mpeg4",
  );
  const decoded = async (f) => media.run("ffmpeg", ["-v", "error", "-i", f,
    "-map", "0:v:0", "-f", "framemd5", "-"]);
  assert.equal(await decoded(file), await decoded(proxy));
});
