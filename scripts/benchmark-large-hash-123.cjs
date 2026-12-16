const fs = require("node:fs/promises"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  { performance } = require("node:perf_hooks"),
  assert = require("node:assert/strict"),
  { SourceVerification } = require("../desktop/source-verification.cjs");
(async () => {
  const out = await fs.mkdtemp(path.resolve("test-output/v123/large-hash-")),
    file = path.join(out, "1GiB.dat"),
    bytes = 1024 ** 3,
    chunk = crypto.randomBytes(4 * 1024 ** 2),
    handle = await fs.open(file, "wx");
  try {
    for (let n = 0; n < bytes / chunk.length; n++) await handle.write(chunk);
    await handle.sync();
  } finally {
    await handle.close();
  }
  const v = new SourceVerification(),
    start = performance.now(),
    first = await v.verify(file),
    fullMs = performance.now() - start,
    two = performance.now(),
    second = await v.verify(file),
    revisitMs = performance.now() - two;
  assert.equal(first.hash, second.hash);
  const result = {
    bytes,
    fullMs,
    revisitMs,
    hashesEqual: true,
    kind: "合成真实写入的1GiB数据文件，仅验证指纹路径；非视频解码基准，OS文件缓存未清空",
  };
  await fs.writeFile(
    path.join(out, "result.json"),
    JSON.stringify(result, null, 2),
  );
  await fs.rm(file);
  console.log(JSON.stringify({ out, ...result }, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
