const fs = require("node:fs/promises"),
  path = require("node:path"),
  { createHash } = require("node:crypto"),
  sharp = require("sharp");
class AssetViews {
  constructor(root, { maxFiles = 96, maxBytes = 128 * 1024 ** 2 } = {}) {
    Object.assign(this, { root, maxFiles, maxBytes });
    this.files = new Map();
    this.bytes = 0;
    this.pending = new Map();
    this.chain = Promise.resolve();
    this.requests = new Map();
  }
  cancel(id) {
    const request = this.requests.get(id);
    if (request) request.active = false;
  }
  async close() {
    for (const request of this.requests.values()) request.active = false;
    await this.chain;
  }
  async get(asset, width, id = Symbol()) {
    const request = { active: true };
    this.requests.set(id, request);
    try {
      return await this.resolve(asset, width, request);
    } finally {
      this.requests.delete(id);
    }
  }
  async resolve(asset, width, request) {
    if (![640, 1280].includes(width)) throw Error("预览尺寸无效");
    const st = await fs.stat(asset.file);
    if (!request.active) return null;
    const key = createHash("sha256")
      .update(
        JSON.stringify([asset.file, st.size, st.mtimeMs, st.ctimeMs, width]),
      )
      .digest("hex");
    let entry = this.files.get(key);
    if (entry) {
      try {
        await fs.access(entry.file);
        this.files.delete(key);
        this.files.set(key, entry);
        return entry.file;
      } catch {
        if (this.files.get(key) === entry) {
          this.files.delete(key);
          this.bytes -= entry.bytes;
        }
      }
    }
    if (this.pending.has(key)) {
      const job = this.pending.get(key);
      job.clients.add(request);
      return job.work;
    }
    const job = { clients: new Set([request]) };
    const work = this.chain.then(async () => {
      if (![...job.clients].some((r) => r.active)) return null;
      await fs.mkdir(this.root, { recursive: true });
      const file = path.join(this.root, key.slice(0, 24) + ".png"),
        temp = file + ".part.png";
      try {
        await sharp(asset.file)
          .resize({
            width,
            height: width,
            fit: "inside",
            withoutEnlargement: true,
          })
          .keepMetadata()
          .png({ compressionLevel: 1 })
          .toFile(temp);
        await fs.rename(temp, file);
        const bytes = (await fs.stat(file)).size;
        this.files.set(key, { file, bytes });
        this.bytes += bytes;
        while (this.files.size > this.maxFiles || this.bytes > this.maxBytes) {
          const first = this.files.keys().next().value,
            old = this.files.get(first);
          this.files.delete(first);
          this.bytes -= old.bytes;
          // Already issued URLs may still be mounted. The session directory is
          // cleaned on exit; keep a small grace interval for mounted images.
          setTimeout(() => {
            if (![...this.files.values()].some((v) => v.file === old.file))
              void fs.rm(old.file, { force: true }).catch(() => {});
          }, 5000).unref();
        }
        return file;
      } finally {
        await fs.rm(temp, { force: true }).catch(() => {});
      }
    });
    job.work = work;
    this.pending.set(key, job);
    this.chain = work.catch(() => {});
    work.then(
      () => this.pending.delete(key),
      () => this.pending.delete(key),
    );
    return work;
  }
}
module.exports = { AssetViews };
