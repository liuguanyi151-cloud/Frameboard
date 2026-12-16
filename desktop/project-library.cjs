const fs = require("node:fs/promises"),
  path = require("node:path");
const core = require("./core.cjs"),
  store = require("./project-store.cjs");
const { copyForEdit } = require("./project-copy.mjs");
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
class ProjectLibrary {
  constructor(root, { emit = () => {}, delay = 5000, maxDelay = 30000 } = {}) {
    this.root = root;
    this.session = core.uid();
    this.dir = path.join(root, "recovery", this.session);
    this.emit = emit;
    this.delay = delay;
    this.maxDelay = maxDelay;
    this.chain = Promise.resolve();
    this.pending = null;
    this.epoch = 0;
  }
  async init() {
    await fs.mkdir(this.dir, { recursive: true });
    await store.atomicJson(path.join(this.dir, "owner.json"), {
      version: 1,
      pid: process.pid,
      session: this.session,
    });
  }
  key(p, file) {
    return store.digest(file ? path.resolve(file).toLowerCase() : p.id);
  }
  schedule(p, file) {
    if (this.clearing) return;
    this.pending = {
      p: copyForEdit(p),
      file,
      key: this.key(p, file),
      epoch: this.epoch,
    };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.delay);
    this.maxTimer ??= setTimeout(() => this.flush(), this.maxDelay);
  }
  stopTimers() {
    clearTimeout(this.timer);
    clearTimeout(this.maxTimer);
    this.timer = this.maxTimer = null;
  }
  flush() {
    this.stopTimers();
    if (this.writing) {
      this.flushPending = true;
      return this.chain;
    }
    const snapshot = this.pending;
    this.pending = null;
    if (!snapshot) return this.chain;
    this.writing = true;
    this.chain = this.chain
      .then(async () => {
        if (snapshot.epoch !== this.epoch) return;
        const dir = path.join(this.dir, snapshot.key);
        await fs.mkdir(dir, { recursive: true });
        await store.writeProject(
          path.join(dir, "snapshot.frameboard"),
          snapshot.p,
        );
        await store.atomicJson(path.join(dir, "info.json"), {
          version: 1,
          title: snapshot.p.title,
          projectPath: snapshot.file,
          updated: Date.now(),
        });
        if (snapshot.epoch === this.epoch)
          this.emit({
            type: "recovery",
            state: "ready",
            projectId: snapshot.p.id,
            updated: Date.now(),
          });
        const disk = JSON.parse(
          await fs.readFile(path.join(dir, "snapshot.frameboard"), "utf8"),
        );
        const used = new Set(
          disk.assets.flatMap((a) => [
            path.basename(a.file),
            path.basename(a.thumb),
          ]),
        );
        const assets = path.join(dir, "snapshot.frameboard.assets");
        for (const n of await fs.readdir(assets))
          if (!used.has(n)) await fs.rm(path.join(assets, n), { force: true });
      })
      .catch((e) => {
        this.emit({
          type: "recovery",
          state: "error",
          projectId: snapshot.p.id,
          message: e.message,
        });
      })
      .finally(() => {
        this.writing = false;
        if (this.flushPending) {
          this.flushPending = false;
          if (this.pending) this.flush();
        }
      });
    return this.chain;
  }
  async clear(p, file) {
    this.clearing = true;
    this.flushPending = false;
    this.epoch++;
    this.pending = null;
    this.stopTimers();
    try {
      await this.chain;
      await fs.rm(path.join(this.dir, this.key(p, file)), {
        recursive: true,
        force: true,
      });
    } finally {
      this.epoch++;
      this.pending = null;
      this.stopTimers();
      this.clearing = false;
    }
  }
  async records() {
    const base = path.join(this.root, "recovery");
    await fs.mkdir(base, { recursive: true });
    const result = [];
    for (const session of await fs.readdir(base)) {
      if (!/^[a-f0-9-]{36}$/.test(session)) continue;
      const dir = path.join(base, session);
      let owner;
      try {
        owner = JSON.parse(
          await fs.readFile(path.join(dir, "owner.json"), "utf8"),
        );
      } catch {
        continue;
      }
      if (alive(owner.pid)) continue;
      for (const key of await fs.readdir(dir)) {
        if (!/^[a-f0-9]{64}$/.test(key)) continue;
        try {
          const manifest = path.join(dir, key, "snapshot.frameboard");
          const snapshot = await store.readProject(manifest);
          const info = await fs
            .readFile(path.join(dir, key, "info.json"), "utf8")
            .then(JSON.parse)
            .catch(async () => ({
              version: 1,
              title: snapshot.title,
              projectPath: null,
              updated: (await fs.stat(manifest)).mtimeMs,
            }));
          result.push({ ...info, id: session + "/" + key });
        } catch {
          result.push({
            id: session + "/" + key,
            title: "恢复记录损坏",
            unavailable: true,
            updated: 0,
          });
        }
      }
    }
    return result.sort((a, b) => b.updated - a.updated);
  }
  async locate(id) {
    if (typeof id !== "string" || !/^([a-f0-9-]{36})\/([a-f0-9]{64})$/.test(id))
      throw Error("无效恢复记录");
    const records = await this.records();
    if (!records.some((r) => r.id === id))
      throw Error("恢复记录正在使用或已不存在");
    return path.join(this.root, "recovery", ...id.split("/"));
  }
  async remove(id) {
    const dir = await this.locate(id);
    await fs.rm(dir, { recursive: true, force: true });
  }
  async claim(id) {
    const from = await this.locate(id);
    const p = await store.readProject(path.join(from, "snapshot.frameboard"));
    p.id = core.uid();
    p.title = (p.title || "未命名项目") + "-恢复";
    const dir = path.join(this.dir, this.key(p, null));
    await fs.rename(from, dir);
    this.claimed = { from, dir };
    const claimed = await store.readProject(
      path.join(dir, "snapshot.frameboard"),
    );
    claimed.id = p.id;
    claimed.title = p.title;
    return claimed;
  }
  async rollbackClaim() {
    if (this.claimed) {
      const { from, dir } = this.claimed;
      await fs.rename(dir, from);
      this.claimed = null;
    }
  }
  finishClaim() {
    this.claimed = null;
  }
  async recent() {
    await fs.mkdir(path.join(this.root, "recent"), { recursive: true });
    const rows = [];
    for (const n of await fs.readdir(path.join(this.root, "recent"))) {
      if (!/^[a-f0-9]{64}\.json$/.test(n)) continue;
      try {
        const r = JSON.parse(
          await fs.readFile(path.join(this.root, "recent", n), "utf8"),
        );
        r.available = await fs.access(r.path).then(
          () => true,
          () => false,
        );
        const sourcePaths =
          r.sourcePaths || (r.sourcePath ? [r.sourcePath] : []);
        r.sourceAvailable =
          sourcePaths.length > 0 &&
          (
            await Promise.all(
              sourcePaths.map((file) =>
                fs.access(file).then(
                  () => true,
                  () => false,
                ),
              ),
            )
          ).every(Boolean);
        rows.push(r);
      } catch {}
    }
    return rows.sort((a, b) => b.updated - a.updated).slice(0, 20);
  }
  async remember(p, file) {
    const id = store.digest(path.resolve(file).toLowerCase()),
      dir = path.join(this.root, "recent");
    await fs.mkdir(dir, { recursive: true });
    let thumb = null;
    const a = p.assets[0];
    if (a)
      try {
        thumb = path.join(dir, id + ".png");
        await fs.copyFile(a.thumb, thumb);
      } catch {
        thumb = null;
      }
    await store.atomicJson(path.join(dir, id + ".json"), {
      version: 1,
      id,
      title: p.title,
      path: path.resolve(file),
      sourcePath: p.source?.path,
      updated: Date.now(),
      thumb,
    });
    const all = await fs.readdir(dir);
    const valid = [];
    for (const n of all.filter((n) => n.endsWith(".json")))
      try {
        valid.push(JSON.parse(await fs.readFile(path.join(dir, n), "utf8")));
      } catch {}
    for (const r of valid.sort((a, b) => b.updated - a.updated).slice(20))
      await this.removeRecent(r.id);
  }
  async removeRecent(id) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw Error("无效最近项目");
    await fs.rm(path.join(this.root, "recent", id + ".json"), { force: true });
    await fs.rm(path.join(this.root, "recent", id + ".png"), { force: true });
  }
  async recentPath(id) {
    const r = (await this.recent()).find((r) => r.id === id);
    if (!r) throw Error("最近项目已不存在");
    return r.path;
  }
  async close() {
    this.stopTimers();
    await this.chain;
  }
}
module.exports = { ProjectLibrary };
