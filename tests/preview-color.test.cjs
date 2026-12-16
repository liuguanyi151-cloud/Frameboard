const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  sharp = require("sharp"),
  media = require("../desktop/media.cjs");
test("precise previews attach sRGB profile without changing decoded RGB samples and ignore legacy color cache", async () => {
  await media.init(path.resolve("resources/media"));
  const dir = path.resolve("test-output/v120/color-unit");
  await fs.mkdir(dir, { recursive: true });
  const video = path.join(dir, "bt709.mkv");
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=160x90:rate=10:duration=1",
    "-c:v",
    "ffv1",
    "-pix_fmt",
    "yuv420p",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-color_range",
    "tv",
    "-y",
    video,
  ]);
  const source = await media.probe(video),
    frames = await media.index(source),
    reference = path.join(dir, "reference.png");
  await media.decode(source, frames, 3, reference, undefined, 1280);
  const old = path.join(dir, source.id + "-3-preview.png");
  await sharp({
    create: { width: 10, height: 10, channels: 3, background: "#ffffff" },
  })
    .png()
    .toFile(old);
  const result = await media.previewFrame(source, frames, 3, dir);
  assert.notEqual(result.file, old);
  assert.equal(result.index, 3);
  const meta = await sharp(result.file).metadata();
  assert(meta.hasProfile);
  assert(meta.icc.length > 0);
  assert.deepEqual(
    await sharp(result.file).raw().toBuffer(),
    await sharp(reference).raw().toBuffer(),
  );
  const b = await fs.readFile(result.file);
  for (let i = 8; i + 12 <= b.length;) {
    const n = b.readUInt32BE(i),
      type = b.toString("ascii", i + 4, i + 8);
    assert.notEqual(type, "cICP");
    i += n + 12;
  }
  assert.equal((await sharp(old).metadata()).width, 10);
});
