const fs = require("node:fs/promises"),
  path = require("node:path");
const media = require("./media.cjs");
const signature = (st) =>
  [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs, st.birthtimeNs]
    .map(String)
    .join(":");
class SourceVerification {
  constructor({
    hash = (file, signal) => media.hash(file, signal),
    maxFiles = 16,
    maxFrames = 100000,
  } = {}) {
    Object.assign(this, { hash, maxFiles, maxFrames });
    this.verified = new Map();
    this.jobs = new Map();
    this.frameCount = 0;
  }
  async verify(file, signal) {
    signal?.throwIfAborted();
    const full = path.resolve(file),
      key = process.platform === "win32" ? full.toLowerCase() : full;
    const stamp = signature(await fs.stat(full, { bigint: true }));
    signal?.throwIfAborted();
    const cached = this.verified.get(key);
    if (cached?.signature === stamp) {
      this.verified.delete(key);
      this.verified.set(key, cached);
      return { path: key, signature: stamp, hash: cached.hash };
    }
    if (cached) {
      this.frameCount -= cached.frames?.length || 0;
      this.verified.delete(key);
    }
    const jobKey = key + ":" + stamp;
    let job = this.jobs.get(jobKey);
    if (!job || job.controller.signal.aborted) {
      job = { controller: new AbortController(), clients: new Set() };
      const active = job;
      job.promise = (async () => {
        const hash = await this.hash(full, active.controller.signal);
        active.controller.signal.throwIfAborted();
        if (signature(await fs.stat(full, { bigint: true })) !== stamp)
          throw Error("验证期间源文件内容已变化，请重新导入");
        this.verified.set(key, { signature: stamp, hash });
        while (this.verified.size > this.maxFiles) {
          const first = this.verified.keys().next().value;
          this.frameCount -= this.verified.get(first).frames?.length || 0;
          this.verified.delete(first);
        }
        return { path: key, signature: stamp, hash };
      })().finally(() => {
        if (this.jobs.get(jobKey) === active) this.jobs.delete(jobKey);
      });
      this.jobs.set(jobKey, job);
    }
    return new Promise((resolve, reject) => {
      const client = Symbol();
      job.clients.add(client);
      const finish = () => {
        signal?.removeEventListener("abort", abort);
        job.clients.delete(client);
      };
      const abort = () => {
        finish();
        if (!job.clients.size) job.controller.abort();
        reject(Error("任务已取消"));
      };
      signal?.addEventListener("abort", abort, { once: true });
      job.promise.then(
        (value) => {
          finish();
          if (!signal?.aborted) resolve(value);
        },
        (error) => {
          finish();
          reject(error);
        },
      );
      if (signal?.aborted) abort();
    });
  }
  index(ticket) {
    const entry = this.verified.get(ticket.path);
    return entry?.signature === ticket.signature &&
      entry.hash === ticket.hash &&
      entry.frames
      ? { frames: entry.frames, metadata: entry.metadata }
      : null;
  }
  candidate(file, stat) {
    const full = path.resolve(file),
      key = process.platform === "win32" ? full.toLowerCase() : full;
    const entry = this.verified.get(key);
    return entry?.signature === signature(stat) && entry.frames ? true : false;
  }
  rememberIndex(ticket, frames, metadata) {
    const entry = this.verified.get(ticket.path);
    if (
      !entry ||
      entry.signature !== ticket.signature ||
      entry.hash !== ticket.hash ||
      frames.length > this.maxFrames
    )
      return;
    this.frameCount -= entry.frames?.length || 0;
    entry.frames = frames;
    entry.metadata = { ...metadata };
    this.frameCount += frames.length;
    for (const value of this.verified.values()) {
      if (this.frameCount <= this.maxFrames) break;
      if (value === entry) continue;
      this.frameCount -= value.frames?.length || 0;
      delete value.frames;
      delete value.metadata;
    }
  }
}
module.exports = {
  SourceVerification,
  verifiedSources: new SourceVerification(),
};
