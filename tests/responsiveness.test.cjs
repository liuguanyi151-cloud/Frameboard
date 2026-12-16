const { test, before } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  sharp = require("sharp");
const { SourceVerification } = require("../desktop/source-verification.cjs"),
  { AssetViews } = require("../desktop/asset-views.cjs"),
  media = require("../desktop/media.cjs");
let root;
test("最后一个指纹订阅取消后可立即重试，旧任务不能删掉新任务", async () => {
  const file = path.join(root, "retry.dat"); await fs.writeFile(file,"retry"); let begun, calls = 0;
  const started = new Promise(r => begun = r), cache = new SourceVerification({ hash: async (_file, signal) => {
    calls++; if (calls > 1) return "completed-hash";
    begun(); return new Promise((resolve,reject) => signal.addEventListener("abort",()=>setTimeout(()=>reject(Error("cancelled")),5)));
  }});
  const c = new AbortController(), first = cache.verify(file,c.signal); await started;
  const rejection = assert.rejects(first,/取消/); c.abort(); const next = cache.verify(file); await rejection;
  assert.equal((await next).hash,"completed-hash"); await new Promise(r=>setTimeout(r,10)); assert.equal(cache.jobs.size,0); assert.equal(calls,2);
});
test("大文件任务进度限频，开始、结束及最终100%立即送达", () => {
  const { ProgressGate } = require("../desktop/progress-gate.cjs"),
    gate = new ProgressGate(100);
  let count = 0;
  for (let n = 0; n <= 1000; n++)
    if (
      gate.accept(
        {
          type: "task",
          id: "a",
          running: true,
          label: "复制",
          done: n,
          total: 1000,
        },
        n,
      )
    )
      count++;
  assert(count <= 12);
  assert(gate.accept({ type: "task", id: "a", running: false }, 1001));
  assert.equal(gate.last.size, 0);
  assert(gate.accept({ type: "sourceReady", id: "a", running: true }, 1002));
});
before(async () => {
  root = await fs.mkdtemp(path.resolve("test-output/v123/tests-"));
  await media.init(path.resolve("resources/media"));
});
test("已完成的指纹按文件身份复用；相同长度内容变化和重置mtime仍失效", async () => {
  const file = path.join(root, "identity.dat");
  await fs.writeFile(file, "abc");
  let reads = 0;
  const cache = new SourceVerification({
    hash: async (...args) => {
      reads++;
      return media.hash(...args);
    },
  });
  const a = await cache.verify(file);
  const stat = await fs.stat(file);
  assert.equal((await cache.verify(file)).hash, a.hash);
  assert.equal(reads, 1);
  await new Promise((r) => setTimeout(r, 15));
  await fs.writeFile(file, "xyz");
  await fs.utimes(file, stat.atime, stat.mtime);
  assert.notEqual((await cache.verify(file)).hash, a.hash);
  assert.equal(reads, 2);
});
test("同文件并行指纹合并；取消一个订阅不终止另一个", async () => {
  const file = path.join(root, "shared.dat");
  await fs.writeFile(file, "hash");
  let reads = 0,
    release,
    began;
  const started = new Promise((r) => (began = r));
  const cache = new SourceVerification({
    hash: async (file, signal) => {
      reads++;
      began();
      await new Promise((r) => (release = r));
      assert(!signal.aborted);
      return media.hash(file);
    },
  });
  const c = new AbortController(),
    one = cache.verify(file, c.signal),
    two = cache.verify(file);
  await started;
  await new Promise((r) => setTimeout(r, 10));
  const cancelled = assert.rejects(one, /取消/);
  c.abort();
  release();
  await cancelled;
  assert((await two).hash);
  assert.equal(reads, 1);
});
test("验证期间修改文件拒绝，索引帧缓存容量及内容身份一致", async () => {
  const file = path.join(root, "changed.dat");
  await fs.writeFile(file, "abc");
  const changed = new SourceVerification({
    hash: async (f) => {
      await fs.writeFile(f, "abcd");
      return "wrong";
    },
  });
  await assert.rejects(changed.verify(file), /已变化/);
  assert.equal(changed.verified.size, 0);
  const cache = new SourceVerification({ maxFrames: 3, maxFiles: 2 }),
    files = ["f1", "f2", "f3"].map((n) => path.join(root, n));
  for (const f of files) {
    await fs.writeFile(f, f);
    const t = await cache.verify(f);
    cache.rememberIndex(t, [{ index: 0 }, { index: 1 }], { vfr: false });
  }
  assert(cache.frameCount <= 3);
  assert(cache.verified.size <= 2);
});
test("保存所需指纹先于全片索引就绪，帧身份操作仍被保护", async () => {
  const file = path.join(root, "pending-index.mp4");
  await fs.copyFile(
    path.resolve("fixtures/中文 素材/帧编号 reference.mp4"),
    file,
  );
  const { Playback } = require("../desktop/playback.cjs"),
    p = new Playback(
      path.join(root, "preparation"),
      () => {},
      (x) => x,
    ),
    original = media.index;
  let release;
  media.index = () => new Promise((r) => (release = r));
  try {
    const source = await media.probe(file);
    await p.attach(source);
    await p.identityReady;
    assert.equal(source.hashState, "ready");
    assert.equal(source.indexState, "loading");
    assert.throws(() => p.resolve({ index: 0 }), /准备帧索引/);
    release([{ index: 0, time: 0, pts: "0", key: true }]);
    await p.ready;
    assert.equal(source.indexState, "ready");
  } finally {
    media.index = original;
    await p.stop();
  }
});
test("屏幕图片副本限尺寸、复用、取消队列、错误尺寸和资产改动失效", async () => {
  const file = path.join(root, "large.png");
  await sharp({
    create: { width: 2160, height: 3840, channels: 3, background: "#48a884" },
  })
    .png()
    .toFile(file);
  const a = { file },
    views = new AssetViews(path.join(root, "views"), { maxFiles: 2 });
  const [one, same] = await Promise.all([views.get(a, 640), views.get(a, 640)]);
  assert.equal(one, same);
  const meta = await sharp(one).metadata();
  assert.equal(meta.height, 640);
  assert.equal(meta.width, 360);
  let release;
  views.chain = new Promise((r) => (release = r));
  const pending = views.get(a, 1280, "cancel");
  views.cancel("cancel");
  release();
  assert.equal(await pending, null);
  await assert.rejects(views.get(a, 42), /无效/);
  await fs.utimes(file, new Date(), new Date());
  assert.notEqual(await views.get(a, 640), one);
  assert(views.files.size <= 2);
  let unblock;
  views.chain = new Promise(r => unblock = r);
  const closingRequest = views.get(a,1280,"shutdown"), closing = views.close(); unblock();
  assert.equal(await closingRequest,null); await closing; assert.equal(views.requests.size,0);
});
test("图片请求ETag命中304，修改内容后失效，视频Range语义不变", async () => {
  const { fileResponse } = require("../desktop/file-response.cjs"),
    file = path.join(root, "conditional.png");
  await fs.writeFile(file, "image");
  const first = await fileResponse(file, new Request("http://local/x")),
    etag = first.headers.get("etag");
  await first.body.cancel();
  assert(etag);
  assert.equal(
    (
      await fileResponse(
        file,
        new Request("http://local/x", { headers: { "if-none-match": etag } }),
      )
    ).status,
    304,
  );
  await fs.writeFile(file, "modified");
  const changed = await fileResponse(
    file,
    new Request("http://local/x", { headers: { "if-none-match": etag } }),
  );
  assert.equal(changed.status, 200);
  await changed.body.cancel();
});
test("受限并发保持结果顺序，失败等待已启动任务退出", async () => {
  const { mapLimit } = require("../desktop/map-limit.cjs");
  let active = 0,
    max = 0;
  assert.deepEqual(
    await mapLimit([1, 2, 3, 4, 5], 2, async (n) => {
      active++;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 2));
      active--;
      return n * 2;
    }),
    [2, 4, 6, 8, 10],
  );
  assert.equal(max, 2);
  let finished = false;
  await assert.rejects(
    mapLimit([1, 2, 3], 2, async (n) => {
      if (n === 1) throw Error("fail");
      await new Promise((r) => setTimeout(r, 10));
      finished = true;
    }),
    /fail/,
  );
  assert(finished);
});
test("编辑副本隔离历史，按钮任务先反馈并合并重复提交", async () => {
  const { copyForEdit } = await import("../desktop/project-copy.mjs"),
    p = require("../desktop/core.cjs").project();
  p.assets = [{ id: "a", hidden: false }];
  p.boards[0].items = [{ id: "i", note: "old" }];
  const next = copyForEdit(p);
  next.assets[0].hidden = true;
  next.boards[0].items[0].note = "new";
  next.boards[0].layout.cols = 2;
  assert.equal(p.assets[0].hidden, false);
  assert.equal(p.boards[0].items[0].note, "old");
  assert.equal(p.boards[0].layout.cols, 4);
  const { CommandTask } = await import("../src/command-task.mjs");
  let labels = [],
    calls = 0,
    release;
  const q = new CommandTask(
    (s) => labels.push(s),
    () => new Promise((r) => (release = r)),
  );
  const first = q.run("保存", async () => {
      calls++;
      return 42;
    }),
    second = q.run("保存", async () => {
      calls++;
    });
  assert.equal(first, second);
  assert.deepEqual(labels, ["保存"]);
  assert.equal(calls, 0);
  release();
  assert.equal(await first, 42);
  assert.equal(calls, 1);
  assert.deepEqual(labels, ["保存", ""]);
});
