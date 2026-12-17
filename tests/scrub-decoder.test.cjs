const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildScrubTrack } = require("../desktop/scrub-track.cjs");
const load = () => import("../src/scrub-decoder.mjs");
test("原尺寸缓存优先保留确认落点，限制字节并释放位图", async () => {
  const { FrameCache } = await load(),
    cache = new FrameCache(3 * 4 * 10 * 10);
  const released = [];
  const put = (n) =>
    cache.put(n, { width: 10, height: 10, close: () => released.push(n) });
  put(1);
  cache.promote(1);
  put(2);
  put(3);
  cache.promote(3);
  put(4);
  put(5);
  assert.deepEqual(released, [2, 4]);
  assert(cache.take(1));
  assert.equal(cache.bytes, 1200);
  cache.clear();
  assert.equal(cache.bytes, 0);
  assert.equal(released.length, 5);
});
test("AVC 仅跳过明确的非参考帧，保留 IDR、引用和参数集，拒绝越界", async () => {
  const { packetType } = await load();
  const bytes = (...types) =>
    Uint8Array.from(types.flatMap((n) => [0, 0, 0, 2, n, 0]));
  assert.equal(packetType(bytes(9, 1)), "discardable");
  assert.equal(packetType(bytes(0x67, 0x68, 0x65)), "key");
  assert.equal(packetType(bytes(1, 0x41)), "delta");
  assert.equal(packetType(bytes(6, 1)), "delta");
  assert.equal(packetType(bytes(0x41).slice(0, -1)), null);
  assert.equal(packetType(bytes(0xc1)), null);
  assert.equal(packetType(bytes(9)), null);
});
test("B 帧以解码顺序读取到目标，允许后向参考，超长 GOP 回退", async () => {
  const { sampleWindow } = await load();
  const s = new Float64Array([
    10, 10, 0, 1, 40, 20, 1000, 0, 20, 20, 2000, 0, 60, 20, 3000, 1,
  ]);
  assert.deepEqual(sampleWindow(s, 1), { start: 10, end: 60, ids: [0, 2, 1] });
  assert.deepEqual(sampleWindow(s, 2).ids, [0, 2]);
  assert.equal(sampleWindow(s, 4), null);
  const long = new Float64Array(520 * 4);
  long[3] = 1;
  assert.equal(sampleWindow(long, 515), null);
});
test("定位轨道验证源视频、帧位置和颜色，不使用缺失或歧义索引", async () => {
  const source = {
    hash: "x",
    codec: "h264",
    pixelFormat: "yuv420p",
    width: 1280,
    height: 720,
    codedWidth: 1280,
    codedHeight: 720,
    path: "x.mp4",
    size: 256,
    stream: 0,
  };
  const stream = {
    codec_tag_string: "avc1",
    field_order: "progressive",
    is_avc: "true",
    nal_length_size: 4,
    nb_frames: 2,
    extradata:
      "00000000: 0164 0033 ffe1 001b 6764 0033 acca 500f  .d.3....gd.3..P.",
  };
  const run = async () => JSON.stringify({ streams: [stream] });
  const frames = [
    { index: 0, pts: "0", pos: "20", packetSize: 66, key: true, time: 0 },
    { index: 1, pts: "1", pos: "100", packetSize: 45, key: false, time: 0.04 },
  ];
  const build = () => buildScrubTrack(source, frames, null, run);
  assert.equal((await build()).codec, "avc1.640033");
  source.rotation = 90;
  assert.equal(await build(), null);
  source.rotation = 0;
  stream.color_transfer = "smpte2084";
  assert.equal(await build(), null);
  delete stream.color_transfer;
  frames[1].time = 0;
  assert.equal(await build(), null);
  frames[1].time = 0.04;
  frames[1].pos = "40";
  assert.equal(await build(), null);
  frames[1].pos = "240";
  assert.equal(await build(), null);
});
test("拖动中的同帧请求合并，改换目标中止旧任务，切换会话释放结果", async () => {
  const { ScrubDecoder } = await load();
  const engine = new ScrubDecoder({ budget: 4000 }, "");
  const jobs = [];
  engine.decode = (job) =>
    new Promise((resolve) => {
      jobs.push(job);
      job.abort.signal.addEventListener("abort", () => resolve(false));
    });
  const pending = engine.request(10);
  assert.equal(engine.request(10), pending);
  const latest = engine.request(20);
  assert.equal(await pending, false);
  assert.equal(jobs.length, 2);
  assert.equal(engine.job.index, 20);
  engine.close();
  assert.equal(await latest, false);
  assert.equal(await engine.request(30), false);
  assert.equal(jobs.length, 2);
});
test("旧索引按文件位置和 PTS 补齐样本，时间戳不匹配则回退", async () => {
  const source = {
    hash: "x",
    codec: "h264",
    pixelFormat: "yuv420p",
    width: 1280,
    height: 720,
    codedWidth: 1280,
    codedHeight: 720,
    path: "x.mp4",
    size: 256,
    stream: 0,
  };
  const stream = {
    codec_tag_string: "avc1",
    field_order: "progressive",
    is_avc: "true",
    nal_length_size: 4,
    nb_frames: 2,
    extradata:
      "00000000: 0164 0033 ffe1 001b 6764 0033 acca 500f  .d.3....gd.3..P.",
  };
  const frames = [
    { index: 0, pts: "0", pos: "20", key: true, time: 0 },
    { index: 1, pts: "1", pos: "100", key: false, time: 0.04 },
  ];
  const run = async (_, args, { onLine }) => {
    if (!onLine) return JSON.stringify({ streams: [stream] });
    onLine("0,66,20,K__");
    onLine("1,45,100,___");
  };
  const build = () => buildScrubTrack(source, frames, null, run);
  assert.deepEqual(
    [...(await build()).samples],
    [20, 66, 0, 1, 100, 45, 40000, 0],
  );
  frames[1].pts = "2";
  assert.equal(await build(), null);
});
