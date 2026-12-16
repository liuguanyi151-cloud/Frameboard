const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const sharp = require("sharp");
const media = require("../desktop/media.cjs");
const { Playback } = require("../desktop/playback.cjs");
const { presentationOrigin } = require("../desktop/presentation-origin.mjs");

test("非零起点只按本次原片的首帧时钟匹配，未知时钟和真实重叠仍需校验", async () => {
  const startTime = 0.066667;
  const player = new Playback(
    "test-output",
    () => {},
    (x) => x,
  );
  player.source = { startTime, indexState: "ready" };
  player.controller = new AbortController();
  player.sessionId = "original";
  player.frames = Array.from({ length: 30 }, (_, index) => ({
    index,
    time: index / 30,
  }));
  const resolve = (firstMediaTime, sessionId = "original") =>
    player.resolvePresented({ mediaTime: 0.4, sessionId, firstMediaTime });
  assert.equal((await resolve(0.066666)).index, 10);
  assert.equal((await resolve(0)).index, 12);
  await assert.rejects(resolve(), /需要画面校验/);
  await assert.rejects(resolve(0.2), /需要画面校验/);
  await assert.rejects(resolve(startTime, "stale"), /会话/);
  player.frames[11].time = player.frames[10].time;
  await assert.rejects(resolve(startTime), /需要画面校验/);
  assert.equal(presentationOrigin(startTime, NaN), null);
  assert.equal(presentationOrigin(0), 0);
});

test("已校准偏移后不复用错开两帧的旧回调", async () => {
  const { matchesPresentation: m } =
    await import("../src/presentation-target.mjs");
  const expected = { time: 1, nextTime: 1 + 1 / 30 };
  const paint = { mediaTime: 1, sessionId: "s", proxy: false };
  assert(!m(paint, 1.066667, expected, "s", false, 0.066667, true));
  assert(
    m(
      { ...paint, mediaTime: 1.066666 },
      1.066667,
      expected,
      "s",
      false,
      0.066667,
      true,
    ),
  );
});

test("H.264 正偏移 MP4 快速索引逐帧等同完整解码，原图像素一致", async () => {
  await media.init(path.resolve("resources/media"));
  await fs.mkdir(path.resolve("test-output"), { recursive: true });
  const dir = await fs.mkdtemp(path.resolve("test-output", "avc-"));
  const file = path.join(dir, "offset.mp4");
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=128x72:rate=12:duration=62",
    "-c:v",
    "libopenh264",
    "-g",
    "24",
    "-threads:v",
    "2",
    "-output_ts_offset",
    "2",
    "-y",
    file,
  ]);
  const s = await media.probe(file);
  assert(s.startTime > 0);
  const progress = [];
  const fast = await media.index(s, undefined, (n, phase) =>
    progress.push([n, phase]),
  );
  assert.deepEqual(progress.at(-1), [744, "edges"]);
  assert(fast.every((f) => f.dts === null));
  const full = await media.index({ ...s, duration: 0 });
  const identity = ({ dts, ...other }) => other;
  assert.deepEqual(fast.map(identity), full.map(identity));
  for (const n of [0, 197, 743]) {
    const a = await media.extract(
      { ...s, _frames: fast },
      fast[n],
      path.join(dir, "a"),
    );
    const b = await media.extract(
      { ...s, _frames: full },
      full[n],
      path.join(dir, "b"),
    );
    assert.deepEqual(
      await sharp(a.file).raw().toBuffer(),
      await sharp(b.file).raw().toBuffer(),
    );
  }
  const aborted = AbortSignal.abort();
  await assert.rejects(media.index({ ...s }, aborted), /取消/);
});
