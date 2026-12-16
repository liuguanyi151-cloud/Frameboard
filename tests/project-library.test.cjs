const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const core = require("../desktop/core.cjs"),
  store = require("../desktop/project-store.cjs");
const { ProjectLibrary } = require("../desktop/project-library.cjs");
test('持续编辑达到上限仍提交，空闲计时可重置，恢复字段保持独立',async t=>{
 const {dir,p}=await fixture(t);const defaults=new ProjectLibrary(dir);
 assert.equal(defaults.delay,5000);assert.equal(defaults.maxDelay,30000);
 let finish;const ready=new Promise(r=>finish=r);
 const lib=new ProjectLibrary(path.join(dir,'timed'),{delay:100,maxDelay:180,emit:e=>{if(e.state==='ready')finish(e)}});
 await lib.init();const timer=setInterval(()=>{p.title='持续编辑 '+Date.now();lib.schedule(p,null)},20);
 t.after(async()=>{clearInterval(timer);await lib.clear(p,null);await lib.close()});
 await Promise.race([ready,new Promise((_,reject)=>{const timeout=setTimeout(()=>reject(Error('持续编辑未触发恢复')),1500);timeout.unref()})]);
 clearInterval(timer);const q=await store.readProject(path.join(lib.dir,lib.key(p,null),'snapshot.frameboard'));
 assert.match(q.title,/持续编辑/);assert.equal(q.version,2);
});
test("原子更新模拟 ENOSPC/EACCES，失败后仍可读取上一清单", async (t) => {
  const { dir, p } = await fixture(t),
    file = path.join(dir, "atomic.frameboard");
  await store.writeProject(file, p);
  const original = await fs.readFile(file, "utf8");
  const rename = fs.rename;
  try {
    for (const code of ["ENOSPC", "EACCES"]) {
      fs.rename = async (a, b) => {
        if (b === file) throw Object.assign(Error(code), { code });
        return rename(a, b);
      };
      p.title = "不应提交的修改";
      await assert.rejects(store.writeProject(file, p), new RegExp(code));
      assert.equal(await fs.readFile(file, "utf8"), original);
      assert.equal((await store.readProject(file)).assets.length, 1);
    }
  } finally {
    fs.rename = rename;
  }
  assert.equal(
    (await fs.readdir(dir)).filter((n) => n.endsWith(".tmp")).length,
    0,
  );
});
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "frameboard-108-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const p = core.project();
  p.title = "中文 测试";
  const file = path.join(dir, "image.png"),
    thumb = path.join(dir, "thumb.png"),
    source = path.join(dir, "source.mp4");
  await fs.writeFile(file, "original");
  await fs.writeFile(thumb, "thumbnail");
  await fs.writeFile(source, "test source bytes");
  p.assets = [
    {
      id: "a",
      index: 197,
      time: 197 / 30,
      width: 640,
      height: 360,
      file,
      thumb,
    },
  ];
  p.boards[0].items = [{ id: "i", assetId: "a", note: "保留备注", group: "A" }];
  p.source = {
    id: "source",
    path: source,
    available: true,
    hash: await store.fileHash(source),
  };
  return { dir, p };
}
test("项目读写保留实例，重复保存不增殖资产，拒绝越界", async (t) => {
  const { dir, p } = await fixture(t),
    file = path.join(dir, "test.frameboard");
  await store.writeProject(file, p);
  const q = await store.readProject(file);
  p.source.sessionId = "expired";
  p.source.indexState = "ready";
  p.source.hashState = "ready";
  await store.writeProject(file, p);
  const clean = await store.readProject(file);
  assert.equal(clean.source.sessionId, undefined);
  assert.equal(clean.source.indexState, undefined);
  assert.equal(clean.source.hash, p.source.hash);
  assert.deepEqual(q.boards, p.boards);
  await store.writeProject(file, q, { backup: true });
  assert.equal((await fs.readdir(file + ".assets")).length, 2);
  assert.equal(await fs.readFile(q.assets[0].file, "utf8"), "original");
  const bad = JSON.parse(await fs.readFile(file, "utf8"));
  bad.assets[0].file = "../image.png";
  await fs.writeFile(file, JSON.stringify(bad));
  await assert.rejects(store.readProject(file), /越界/);
});
test("含源视频打包整体迁移后资产及源指纹保持一致，重名追加", async (t) => {
  const { dir, p } = await fixture(t);
  const parent = path.join(dir, "packages");
  await fs.mkdir(parent);
  const a = await store.bundle(parent, p, { includeSource: true }),
    b = await store.bundle(parent, p, { includeSource: true });
  assert.notEqual(a.directory, b.directory);
  assert.equal(p.title, "中文 测试");
  const moved = path.join(dir, "moved");
  await fs.rename(a.directory, moved);
  await fs.rm(p.source.path);
  const q = await store.readProject(path.join(moved, path.basename(a.file)));
  assert.equal(await store.fileHash(q.source.path), p.source.hash);
  assert.equal(await fs.readFile(q.assets[0].file, "utf8"), "original");
  assert.deepEqual(q.boards, p.boards);
});
test("无源打包可保留图片，缺失图片、错误源身份及取消不发布文件夹", async (t) => {
  const { dir, p } = await fixture(t),
    parent = path.join(dir, "packs");
  await fs.mkdir(parent);
  p.source.available = false;
  const result = await store.bundle(parent, p);
  assert.equal((await store.readProject(result.file)).assets.length, 1);
  await assert.rejects(
    store.bundle(parent, p, { includeSource: true }),
    /不可用/,
  );
  p.source.available = true;
  p.source.hash = "bad";
  await assert.rejects(
    store.bundle(parent, p, { includeSource: true }),
    /不一致/,
  );
  const abort = new AbortController();
  await assert.rejects(
    store.bundle(parent, p, {
      signal: abort.signal,
      onProgress: () => abort.abort(),
    }),
  );
  assert.equal((await fs.readdir(parent)).length, 1);
  await fs.rm(p.assets[0].thumb);
  await assert.rejects(store.estimate(p, false), /缺少必要/);
});
test("恢复串行写入仅保留最新状态，清理等待在途写入并阻止复活", async (t) => {
  const { dir, p } = await fixture(t);
  const lib = new ProjectLibrary(path.join(dir, "library"), { delay: 10000 });
  await lib.init();
  t.after(() => lib.close());
  lib.schedule(p, null);
  await lib.flush();
  p.boards[0].items[0].note = "最近修改";
  lib.schedule(p, null);
  await lib.flush();
  const file = path.join(lib.dir, lib.key(p, null), "snapshot.frameboard");
  assert.equal(
    (await store.readProject(file)).boards[0].items[0].note,
    "最近修改",
  );
  lib.schedule(p, null);
  const writing = lib.flush();
  const clearing = lib.clear(p, null);
  lib.schedule(p, null);
  await Promise.all([writing, clearing]);
  await assert.rejects(fs.access(file));
  assert.equal(lib.pending, null);
});
test("恢复失败保留上次有效清单；其他实例无法清理活跃实例记录", async (t) => {
  const { dir, p } = await fixture(t),
    root = path.join(dir, "library"),
    events = [];
  const a = new ProjectLibrary(root, { emit: (e) => events.push(e) }),
    b = new ProjectLibrary(root);
  await a.init();
  await b.init();
  t.after(async () => {
    await a.close();
    await b.close();
  });
  a.schedule(p, null);
  await a.flush();
  const original = p.assets[0].file;
  p.assets[0].file = path.join(dir, "missing.png");
  a.schedule(p, null);
  await a.flush();
  assert.equal(events.at(-1).state, "error");
  assert.equal(
    (
      await store.readProject(
        path.join(a.dir, a.key(p, null), "snapshot.frameboard"),
      )
    ).assets.length,
    1,
  );
  assert.equal((await b.records()).length, 0);
  await assert.rejects(b.remove(a.session + "/" + a.key(p, null)), /正在使用/);
  p.assets[0].file = original;
  await store.atomicJson(path.join(a.dir, "owner.json"), {
    version: 1,
    pid: 2147483647,
  });
  const records = await b.records();
  assert.equal(records.length, 1);
  const restored = await b.claim(records[0].id);
  assert.match(restored.title, /-恢复$/);
  assert.notEqual(restored.id, p.id);
  assert.equal(await fs.readFile(restored.assets[0].file, "utf8"), "original");
});
test("最近项目规范化去重、缺失状态、独立缩略图及20项限制", async (t) => {
  const { dir, p } = await fixture(t),
    lib = new ProjectLibrary(path.join(dir, "library"));
  await lib.init();
  t.after(() => lib.close());
  const file = path.join(dir, "recent.frameboard");
  await store.writeProject(file, p);
  await lib.remember(p, file);
  await lib.remember(p, path.join(dir, ".", "recent.frameboard"));
  let rows = await lib.recent();
  assert.equal(rows.length, 1);
  await fs.rm(file);
  await fs.rm(p.assets[0].thumb);
  rows = await lib.recent();
  assert.equal(rows[0].available, false);
  assert.equal(await fs.readFile(rows[0].thumb, "utf8"), "thumbnail");
  for (let i = 0; i < 22; i++)
    await lib.remember(p, path.join(dir, i + ".frameboard"));
  assert.equal((await lib.recent()).length, 20);
  const id = (await lib.recent())[0].id;
  await lib.removeRecent(id);
  assert.equal((await lib.recent()).length, 19);
  assert.equal(await fs.readFile(p.assets[0].file, "utf8"), "original");
});
