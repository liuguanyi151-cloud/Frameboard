const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const sharp = require("sharp");
const media = require("../desktop/media.cjs");
const { shotTargets } = require("../desktop/shot-cuts.cjs");

test("镜头检测根据真实画面切换取各段中间帧，遵循时间范围并保留原分辨率", async () => {
  await media.init(path.resolve("resources/media"));
  await fs.mkdir("test-output", { recursive: true });
  const out = await fs.mkdtemp(path.resolve("test-output/shot-"));
  const file = path.join(out, "镜头测试.webm");
  await media.run("ffmpeg", [
    "-v",
    "error",
    ...["red", "lime", "blue"].flatMap((color) => [
      "-f",
      "lavfi",
      "-i",
      `color=${color}:s=640x360:r=10:d=1.1`,
    ]),
    "-filter_complex",
    "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
    "-map",
    "[v]",
    "-c:v",
    "libvpx-vp9",
    "-deadline",
    "realtime",
    "-cpu-used",
    "6",
    "-y",
    file,
  ]);
  const source = await media.probe(file),
    frames = await media.index(source);
  assert.equal(frames.length, 33);
  const indices = await media.shotTargets(
    source,
    frames,
    0,
    source.duration,
    10,
  );
  assert.deepEqual(indices, [5, 16, 27]);
  assert.deepEqual(
    await media.shotTargets(source, frames, 0.4, 2.7, 10),
    [7, 16, 24],
  );
  assert.deepEqual(await media.shotTargets(source, frames, 1.1, 2.2, 10), [16]);
  for (const [channel, index] of indices.entries()) {
    const asset = await media.extract(
      { ...source, _frames: frames },
      frames[index],
      out,
    );
    const { data, info } = await sharp(asset.file)
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(info.width, 640);
    assert.equal(info.height, 360);
    assert(
      data[channel] > 220 &&
        data[(channel + 1) % 3] < 30 &&
        data[(channel + 2) % 3] < 30,
    );
  }
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    media.shotTargets(source, frames, 0, 3.3, 10, controller.signal),
    /取消/,
  );
  const broken = frames.map((f) => ({ ...f }));
  broken[11].pts = "999999999";
  await assert.rejects(
    media.shotTargets(source, broken, 0, 3.3, 10),
    /源索引不一致/,
  );
});

test("精准检测保留四帧快切、避开闪白和叠化，按源索引提取代表帧", async () => {
  await media.init(path.resolve("resources/media"));
  await fs.mkdir("test-output", { recursive: true });
  const out = await fs.mkdtemp(path.resolve("test-output/precise-shots-"));
  const fixture = (color) => [
    "-f",
    "lavfi",
    "-i",
    `color=${color}:s=320x180:r=30:d=2`,
  ];
  const samples = [
    {
      name: "insert",
      input: [
        ...fixture("blue"),
        ...fixture("lime"),
        ...fixture("red"),
        "-filter_complex",
        "[0:v]trim=end_frame=24[a];[1:v]trim=end_frame=4[b];[2:v]trim=end_frame=24[c];[a][b][c]concat=n=3:v=1:a=0[v]",
        "-map",
        "[v]",
      ],
      indices: [24, 28],
    },
    {
      name: "flash",
      input: [
        ...fixture("blue"),
        "-vf",
        "drawbox=c=white:t=fill:enable='eq(n,30)'",
      ],
      indices: [],
    },
    {
      name: "dissolve",
      input: [
        ...fixture("blue"),
        ...fixture("lime"),
        "-filter_complex",
        "[0:v][1:v]blend=all_expr='A*(1-clip((T-0.6)/0.6,0,1))+B*clip((T-0.6)/0.6,0,1)'[v]",
        "-map",
        "[v]",
      ],
      indices: [27],
    },
  ];
  const model = path.resolve("resources/shot-model/transnetv2.onnx");
  for (const { name, input, indices } of samples) {
    const file = path.join(out, name + ".webm");
    await media.run("ffmpeg", [
      "-v",
      "error",
      ...input,
      "-an",
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "6",
      "-y",
      file,
    ]);
    const source = await media.probe(file),
      frames = await media.index(source);
    const result = await media.preciseShots(
      source,
      frames,
      0,
      source.duration,
      model,
    );
    assert.deepEqual(
      result.cuts.map(({ index }) => index),
      indices,
      name,
    );
    const representatives = shotTargets(
      frames,
      result.lo,
      result.hi,
      result.cuts,
      result.flashes,
    );
    if (name === "insert") {
      assert.ok(representatives[1] >= 24 && representatives[1] < 28);
      const controller = new AbortController();
      await assert.rejects(
        media.preciseShots(
          source,
          frames,
          0,
          source.duration,
          model,
          controller.signal,
          () => controller.abort(),
        ),
        /取消/,
      );
    } else if (name === "flash") {
      assert.deepEqual(result.flashes, [30]);
      assert.notEqual(representatives[0], 30);
    } else {
      const [transition] = result.cuts;
      assert.equal(transition.kind, "gradual");
      assert.ok(
        representatives[0] < transition.start &&
          representatives[1] >= transition.end,
      );
    }
  }
});
