const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path");
test("大文件范围读取字节不变；取消定位关闭旧文件流；背压不读完整文件", async () => {
  const native = require("node:fs"),
    original = native.createReadStream;
  let stream;
  native.createReadStream = (...args) => (stream = original(...args));
  const { fileResponse } = require("../desktop/file-response.cjs");
  native.createReadStream = original;
  const file = path.resolve("test-output/v124/stream-test.bin"),
    bytes = Buffer.alloc(16 * 1024 * 1024);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  try {
    const c = new AbortController(),
      response = await fileResponse(
        file,
        new Request("http://local/video", {
          signal: c.signal,
          headers: { range: "bytes=1000-" },
        }),
      );
    const reader = response.body.getReader();
    assert.deepEqual(
      Buffer.from((await reader.read()).value),
      bytes.subarray(1000, 1000 + 256 * 1024),
    );
    await new Promise((r) => setTimeout(r, 40));
    assert(stream.bytesRead <= 1024 * 1024, "暂停消费时不继续读完整视频");
    const closed = new Promise((r) => stream.once("close", r));
    c.abort();
    await closed;
    await reader.read().catch(() => {});
    assert(stream.destroyed);
    const head = await fileResponse(
      file,
      new Request("http://local/video", { method: "HEAD" }),
    );
    assert.equal(head.body, null);
    assert.equal(head.headers.get("content-length"), String(bytes.length));
    const full = await fileResponse(file, new Request("http://local/video"));
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), bytes);
  } finally {
    await fs.rm(file, { force: true });
  }
});
