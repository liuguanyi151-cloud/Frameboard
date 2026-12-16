const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const media = require("./media.cjs");

// Speculative originals live separately from project/candidate assets. Only a
// successful take() copies them into the session asset directory.
class CaptureReady {
  constructor(
    root,
    {
      extract = media.extract,
      maxEntries = 2,
      maxBytes = 128 * 1024 ** 2,
    } = {},
  ) {
    // Keep FFmpeg output paths comfortably below legacy Windows path limits.
    this.root = path.join(root, randomUUID().replaceAll("-", "").slice(0, 12));
    Object.assign(this, { extract, maxEntries, maxBytes });
    this.entries = new Map();
    this.chain = Promise.resolve();
    this.pins = new Set();
    this.takes = new Set();
  }
  key(source, frame, sessionId) {
    return createHash("sha256")
      .update(JSON.stringify([sessionId, source.id, frame.index, frame.pts]))
      .digest("hex");
  }
  cancel(speculativeOnly = true) {
    if (!speculativeOnly || !this.job?.foreground) this.job?.controller.abort();
  }
  request(source, frames, frame, sessionId, foreground = false) {
    const key = this.key(source, frame, sessionId);
    const existing = this.entries.get(key);
    if (existing) {
      this.entries.delete(key);
      this.entries.set(key, existing);
      return Promise.resolve(existing);
    }
    if (this.job?.key === key && !this.job.controller.signal.aborted) {
      if (foreground) this.job.foreground = true;
      return this.job.promise;
    }
    if (this.job?.foreground && !foreground) return Promise.resolve(null);
    this.cancel();
    const job = { key, foreground, controller: new AbortController() };
    const dir = path.join(this.root, key.slice(0, 24));
    job.promise = this.chain.then(async () => {
      try {
        if (job.controller.signal.aborted) return null;
        const asset = await this.extract(
          { ...source, _frames: frames },
          frame,
          dir,
          job.controller.signal,
        );
        if (job.controller.signal.aborted) throw Error("截帧准备已取消");
        const stats = await Promise.all([
          fs.stat(asset.file),
          fs.stat(asset.thumb),
        ]);
        const entry = {
          asset,
          dir,
          bytes: stats.reduce((sum, st) => sum + st.size, 0),
        };
        this.entries.set(key, entry);
        await this.prune();
        return entry;
      } catch (e) {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
        if (job.controller.signal.aborted) return null;
        throw e;
      } finally {
        if (this.job === job) this.job = null;
        await this.prune();
      }
    });
    this.job = job;
    this.chain = job.promise.catch(() => {});
    return job.promise;
  }
  async prune() {
    let bytes = [...this.entries.values()].reduce((sum, e) => sum + e.bytes, 0);
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= this.maxEntries && bytes <= this.maxBytes) break;
      if (this.pins.has(key) || key === this.job?.key) continue;
      this.entries.delete(key);
      bytes -= entry.bytes;
      await fs.rm(entry.dir, { recursive: true, force: true });
    }
  }
  take(source, frames, frame, sessionId, destination) {
    const work = this.promote(source, frames, frame, sessionId, destination);
    this.takes.add(work);
    work.then(
      () => this.takes.delete(work),
      () => this.takes.delete(work),
    );
    return work;
  }
  async promote(source, frames, frame, sessionId, destination) {
    const key = this.key(source, frame, sessionId);
    this.pins.add(key);
    try {
      const entry = await this.request(source, frames, frame, sessionId, true);
      if (!entry) throw Error("截帧已取消");
      const file = path.join(destination, entry.asset.id + ".png");
      const thumb = path.join(destination, entry.asset.id + ".jpg");
      await fs.mkdir(destination, { recursive: true });
      // Complete both files before publishing success. Partial copies are never
      // returned as an asset; originals in the ready cache remain available.
      const temp = file + "." + randomUUID() + ".part.png";
      const tempThumb = thumb + "." + randomUUID() + ".part.jpg";
      try {
        await Promise.all([
          fs.copyFile(entry.asset.file, temp),
          fs.copyFile(entry.asset.thumb, tempThumb),
        ]);
        await fs.rename(tempThumb, thumb);
        await fs.rename(temp, file);
      } finally {
        await Promise.all([
          fs.rm(temp, { force: true }),
          fs.rm(tempThumb, { force: true }),
        ]);
      }
      return { ...entry.asset, file, thumb };
    } finally {
      this.pins.delete(key);
      await this.prune();
    }
  }
  async clear() {
    this.cancel(false);
    await this.chain;
    await Promise.allSettled([...this.takes]);
    this.job = null;
    this.entries.clear();
    await fs.rm(this.root, { recursive: true, force: true });
  }
}
module.exports = { CaptureReady };
