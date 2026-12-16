const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const old =
    require("../test-output/v124/baseline/desktop/file-response.cjs").fileResponse,
  next = require("../desktop/file-response.cjs").fileResponse;
(async () => {
  const source = JSON.parse(
    await fs.readFile("test-output/v122/benchmark-TL5RBo/result.json", "utf8"),
  ).source;
  const file = typeof source === "string" ? source : source.path;
  const result = { source: file, size: (await fs.stat(file)).size, stream: [] };
  for (let n = 0; n < 8; n++)
    for (const [name, fn] of n % 2
      ? [
          ["new", next],
          ["old", old],
        ]
      : [
          ["old", old],
          ["new", next],
        ]) {
      const start = performance.now(),
        r = await fn(file, new Request("http://local/video"));
      let bytes = 0;
      for await (const b of r.body) bytes += b.length;
      assert.equal(bytes, result.size);
      result.stream.push({ name, ms: performance.now() - start });
    }
  for (const name of ["old", "new"]) {
    const xs = result.stream
      .filter((x) => x.name === name)
      .map((x) => x.ms)
      .sort((a, b) => a - b);
    result[name] = {
      medianMs: (xs[3] + xs[4]) / 2,
      minMs: xs[0],
      maxMs: xs.at(-1),
    };
  }
  const media = require("../desktop/media.cjs");
  await media.init(path.resolve("resources/media"));
  const s = await media.probe(file),
    dir = path.resolve("test-output/v124/lossless");
  await fs.mkdir(dir, { recursive: true });
  const start = performance.now(),
    copy = await media.proxy(s, dir);
  result.remuxMs = performance.now() - start;
  const p = await media.probe(copy);
  result.original = {
    width: s.width,
    height: s.height,
    codec: s.codec,
    pixelFormat: s.pixelFormat,
  };
  result.copy = {
    width: p.width,
    height: p.height,
    codec: p.codec,
    pixelFormat: p.pixelFormat,
  };
  const hash = (f) =>
    media.run("ffmpeg", [
      "-v",
      "error",
      "-ss",
      "26",
      "-i",
      f,
      "-frames:v",
      "10",
      "-f",
      "framemd5",
      "-",
    ]);
  const checks = (x) =>
    x
      .split("\n")
      .filter((x) => x && !x.startsWith("#"))
      .map((x) => x.split(",").slice(-2).join(","));
  assert.deepEqual(checks(await hash(file)), checks(await hash(copy)));
  result.real4K10FramesIdentical = true;
  await fs.writeFile(
    "test-output/v124/benchmark.json",
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
