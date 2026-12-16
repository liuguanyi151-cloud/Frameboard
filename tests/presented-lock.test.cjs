const test = require("node:test"),
  assert = require("node:assert/strict");
test("普通呈现帧不读取GPU画面；重复时间戳仍严格校验", async () => {
  const { resolveVisibleFrame } = await import("../src/presented-lock.mjs");
  const image = { sessionId: "s", mediaTime: 1 };
  let reads = 0,
    calls = 0;
  const sample = () => {
    reads++;
    return "jpeg";
  };
  assert.equal(
    (
      await resolveVisibleFrame(
        image,
        async (x) => {
          assert.equal(x.sample, undefined);
          return { index: 30 };
        },
        sample,
        () => true,
      )
    ).index,
    30,
  );
  assert.equal(reads, 0);
  const frame = await resolveVisibleFrame(
    image,
    async (x) => {
      calls++;
      if (!x.sample) throw Error("重复时间戳需要画面校验，当前帧身份待确认");
      assert.equal(x.sample, "jpeg");
      return { index: 31 };
    },
    sample,
    () => true,
  );
  assert.equal(frame.index, 31);
  assert.equal(reads, 1);
  assert.equal(calls, 2);
});
test("会话/请求过期不读GPU、不发布旧帧；真实错误不误判为重复时间戳", async () => {
  const { resolveVisibleFrame } = await import("../src/presented-lock.mjs");
  let reads = 0;
  const sample = () => {
    reads++;
    return "jpeg";
  };
  assert.equal(
    await resolveVisibleFrame(
      {},
      async () => {
        throw Error("重复时间戳需要画面校验");
      },
      sample,
      () => false,
    ),
    null,
  );
  assert.equal(
    await resolveVisibleFrame(
      {},
      async () => ({ index: 9 }),
      sample,
      () => false,
    ),
    null,
  );
  await assert.rejects(
    resolveVisibleFrame(
      {},
      async () => {
        throw Error("索引未就绪");
      },
      sample,
      () => true,
    ),
    /索引/,
  );
  assert.equal(reads, 0);
});
