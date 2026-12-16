const { test } = require("node:test"),
  assert = require("node:assert/strict");
const {
  frameRate,
  formatTimecode,
  parseTimecode,
  prepareTimecodes,
  rateLabel,
} = require("../desktop/timecode.mjs");
const fixture = (fps, n = 500) => {
  const source = {
      fps,
      vfr: false,
      duration:
        n / (Number(fps.split("/")[0]) / Number(fps.split("/")[1] || 1)),
    },
    r = frameRate(source).rate,
    frames = Array.from({ length: n }, (_, index) => ({
      index,
      time: index / r,
      pts: String(index),
    }));
  prepareTimecodes(source, frames);
  return { source, frames };
};
test("30 fps：6:17 = 零起始帧 197；6:29 下一帧 7:00", () => {
  const { source, frames } = fixture("30/1");
  assert.equal(formatTimecode(source, frames[197].time, 197), "0:00:06:17");
  assert.equal(parseTimecode("6:17", source, frames).index, 197);
  assert.equal(parseTimecode("0:00:06:17", source, frames).index, 197);
  assert.equal(formatTimecode(source, frames[209].time, 209), "0:00:06:29");
  assert.equal(formatTimecode(source, frames[210].time, 210), "0:00:07:00");
});
test("24、25、60 fps 进位与 23.976/29.97/59.94 NDF", () => {
  for (const fps of [
    "24/1",
    "25/1",
    "60/1",
    "24000/1001",
    "30000/1001",
    "60000/1001",
  ]) {
    const { source, frames } = fixture(fps),
      r = frameRate(source);
    assert.equal(
      formatTimecode(source, frames[r.base * 7].time, r.base * 7),
      "0:00:07:00",
    );
    assert.equal(parseTimecode("7:00", source, frames).index, r.base * 7);
    if (fps.includes("1001")) assert.match(rateLabel(source), /NDF/);
  }
});
test("非法时间码、帧位越界、末尾仅允许用作出点", () => {
  const { source, frames } = fixture("30/1", 210);
  for (const value of [
    "12.167",
    "6:30",
    "-1:00",
    "0:60:00:00",
    "1:2:3",
    "99999:00",
  ])
    assert.throws(() => parseTimecode(value, source, frames));
  assert.throws(() => parseTimecode("7:00", source, frames));
  assert.deepEqual(parseTimecode("7:00", source, frames, true), {
    index: 210,
    time: 7,
    end: true,
  });
});
test("VFR 秒内实际序号、重复时间戳、不存在帧拒绝", () => {
  const source = { fps: "30/1", vfr: true, duration: 2.2 },
    frames = [0, 0.2, 0.9, 1, 1, 1.4, 2].map((time, index) => ({
      time,
      index,
      pts: String(time * 1000 + 5000),
    }));
  prepareTimecodes(source, frames);
  assert.equal(formatTimecode(source, 1, 4), "0:00:01:01");
  assert.equal(parseTimecode("1:01", source, frames).index, 4);
  assert.equal(parseTimecode("1:02", source, frames).index, 5);
  assert.throws(() => parseTimecode("1:03", source, frames), /不存在/);
  assert.equal(formatTimecode(source, 1), "0:00:01:—");
  assert.equal(
    parseTimecode(source.endTimecode, source, frames, true).time,
    2.2,
  );
});
test("时分进位与非零原始起点不影响归一化时间码", () => {
  const source = { fps: "30/1", startTime: 123.5, vfr: false };
  assert.equal(formatTimecode(source, 3600, 108000), "1:00:00:00");
  assert.equal(formatTimecode(source, 6 + 17 / 30, 197), "0:00:06:17");
});
