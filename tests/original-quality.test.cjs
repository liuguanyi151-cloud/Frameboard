const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const media = require("../desktop/media.cjs");
const { Playback } = require("../desktop/playback.cjs");
const out = path.resolve("test-output/v124/unit-" + process.pid);
test.before(async () => {
  await media.init(path.resolve("resources/media"));
  await fs.mkdir(out, { recursive: true });
});

test("原画封装保持旋转、非方形像素、色彩属性与逐帧像素", async () => {
  const files = [path.resolve("fixtures/中文 素材/旋转竖屏.mov")];
  const sar = path.join(out, "色彩SAR.mkv");
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x180:rate=24:duration=1",
    "-vf",
    "setsar=2/1",
    "-c:v",
    "mpeg4",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-color_range",
    "tv",
    "-y",
    sar,
  ]);
  files.push(sar);
  for (const file of files) {
    const s = await media.probe(file),
      copy = await media.proxy(s, out),
      p = await media.probe(copy);
    for (const key of [
      "codec",
      "width",
      "height",
      "codedWidth",
      "codedHeight",
      "rotation",
      "pixelFormat",
      "sampleAspectRatio",
      "colorSpace",
      "colorTransfer",
      "colorPrimaries",
      "colorRange",
    ])
      assert.equal(p[key], s[key], key);
    const pixels = (f) =>
      media.run("ffmpeg", [
        "-v",
        "error",
        "-i",
        f,
        "-map",
        "0:v:0",
        "-f",
        "framemd5",
        "-",
      ]);
    // Container time bases can differ; compare decoded pixel checksums and sizes.
    const checks = (x) =>
      x
        .split("\n")
        .filter((l) => l && !l.startsWith("#"))
        .map((l) => l.split(",").slice(-2).join(",").trim());
    assert.deepEqual(checks(await pixels(file)), checks(await pixels(copy)));
  }
});

test("MP4不支持的源编码明确失败并清理，不降级转码", async () => {
  const file = path.join(out, "无损HuffYUV.mkv");
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=96x64:rate=10:duration=1",
    "-c:v",
    "huffyuv",
    "-y",
    file,
  ]);
  const s = await media.probe(file);
  await assert.rejects(media.proxy(s, out));
  assert(!(await fs.readdir(out)).some((f) => f.startsWith(s.id + "-copy")));
});

test("旧低清缓存不使用，按内容验证的新封装可复用", async () => {
  const root = path.join(out, "cache"),
    m = new Playback(
      root,
      () => {},
      (x) => x,
    );
  await m.attach(
    await media.probe(path.resolve("fixtures/中文 素材/帧编号 reference.mp4")),
  );
  try {
    await m.ready;
    await fs.writeFile(
      path.join(root, m.source.hash + "-shortgop-v3.webm"),
      "old low quality",
    );
    const file = await m.proxy(m.sessionId);
    assert(file.endsWith("-bitstream-v4.mp4"));
    const map = JSON.parse(await fs.readFile(file + ".map.json", "utf8"));
    assert.equal(map.version, 4);
    assert.equal(map.mode, "stream-copy");
    const stat = await fs.stat(file);
    assert.equal((await media.probe(file)).width, m.source.width);
    const proxy = media.proxy;
    media.proxy = () => {
      throw Error("不应重新生成");
    };
    try {
      assert.equal(await m.proxy(m.sessionId), file);
      assert.equal((await fs.stat(file)).mtimeMs, stat.mtimeMs);
    } finally {
      media.proxy = proxy;
    }
  } finally {
    await m.stop();
  }
});

test("杜比默认音轨转为可播放的 AAC，视频码流和帧映射保持一致", async () => {
  const file = path.join(out, "多音轨 AC-3.mp4");
  await media.run("ffmpeg", [
    "-v", "error",
    "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=24:duration=3",
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=5.1(side)",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
    "-t", "3",
    "-map", "0:v:0", "-map", "1:a:0", "-map", "2:a:0",
    "-c:v", "mpeg4", "-c:a", "ac3", "-ac", "6",
    "-disposition:a:0", "0", "-disposition:a:1", "default",
    "-y", file,
  ]);
  const checked = await media.probe(file);
  assert.deepEqual(checked.audioTrack, {
    stream: 2, codec: "ac3", channels: 6, needsCompatibility: true,
  });
  const root = path.join(out, "audio-cache");
  const manager = new Playback(root, () => {}, (value) => value);
  try {
    // Projects saved by older versions receive the same metadata on reopen.
    await manager.attach({ ...checked, audioTrack: undefined });
    await manager.ready;
    assert.deepEqual(manager.source.audioTrack, checked.audioTrack);
    await fs.copyFile(file, path.join(root, manager.source.hash + "-bitstream-v4.mp4"));
    const scan = media.index;
    media.index = () => { throw Error("码流与时间戳相同时应复用原帧索引"); };
    let copy;
    try {
      copy = await manager.proxy(manager.sessionId);
    } finally {
      media.index = scan;
    }
    assert(copy.endsWith("-bitstream-v4-aac-2.mp4"));
    const compatible = await media.probe(copy);
    assert.equal(compatible.audioTrack.codec, "aac");
    assert.equal(compatible.audioTrack.channels, 6);
    assert.deepEqual(
      manager.proxyMapping.map((entry) => entry.index),
      manager.frames.map((frame) => frame.index),
    );
    const videoHash = (input) => media.run("ffmpeg", [
      "-v", "error", "-i", input, "-map", "0:v:0", "-c:v", "copy",
      "-f", "streamhash", "-hash", "sha256", "-",
    ]);
    assert.equal(await videoHash(copy), await videoHash(file));
    const shifted = path.join(out, "相同码流不同起点.mp4");
    await media.run("ffmpeg", [
      "-v", "error", "-itsoffset", "0.125", "-i", file,
      "-map", "0:v:0", "-c:v", "copy", "-y", shifted,
    ]);
    assert.equal(await videoHash(shifted), await videoHash(file));
    assert.equal(await media.sameVideoPackets(checked, await media.probe(shifted)), false);
    let peak;
    await media.run("ffmpeg", [
      "-v", "info", "-i", copy, "-map", "0:a:0", "-af", "volumedetect", "-f", "null", "-",
    ], {
      onErrorLine(line) {
        const match = /\bmax_volume: (-?\d+(?:\.\d+)?) dB/.exec(line);
        if (match) peak = Number(match[1]);
      },
    });
    assert(peak > -50, "The selected default track must produce audible samples");
    const makeProxy = media.proxy;
    media.proxy = () => { throw Error("兼容音轨缓存不应重新生成"); };
    try {
      assert.equal(await manager.proxy(manager.sessionId, true), copy);
      assert.equal(manager.source.proxyAudioCodec, "aac");
    } finally {
      media.proxy = makeProxy;
    }
    const progress = [];
    const lossless = new Playback(
      path.join(out, "lossless-audio-cache"),
      ({ source }) => progress.push([source.proxyPhase, source.proxyProgress]),
      (value) => value,
    );
    try {
      await lossless.attach(await media.probe(file));
      await lossless.ready;
      const losslessFile = await lossless.proxy(lossless.sessionId, true);
      assert(losslessFile.endsWith("-bitstream-v4-flac-2.mp4"));
      const track = (await media.probe(losslessFile)).audioTrack;
      assert.equal(track.codec, "flac");
      assert.equal(track.channels, 6);
      assert.equal(lossless.source.proxyAudioCodec, "flac");
      assert.equal(await videoHash(losslessFile), await videoHash(file));
      const audioHash = (input, stream) => media.run("ffmpeg", [
        "-v", "error", "-i", input, "-map", `0:${stream}`, "-c:a", "pcm_s24le",
        "-f", "hash", "-hash", "sha256", "-",
      ]);
      assert.equal(await audioHash(losslessFile, track.stream), await audioHash(file, 2));
      assert(progress.some(([phase]) => phase === "verifying"));
      assert(progress.every(([phase, percent]) => !phase || percent < 100));
      assert.equal(lossless.source.proxyProgress, 100);
    } finally {
      await lossless.stop();
    }
  } finally {
    await manager.stop();
  }
});
