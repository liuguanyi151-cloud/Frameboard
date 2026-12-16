const fs = require("node:fs/promises"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { createReadStream, createWriteStream } = require("node:fs");
const { Transform } = require("node:stream"),
  { pipeline } = require("node:stream/promises");
const core = require("./core.cjs");
const { mapLimit } = require("./map-limit.cjs");
const digest = (s) => crypto.createHash("sha256").update(s).digest("hex");
function inside(root, file) {
  const r = path.relative(path.resolve(root), path.resolve(file));
  if (!r || r.startsWith(".." + path.sep) || r === ".." || path.isAbsolute(r))
    throw Error("项目路径越界");
  return file;
}
async function atomicJson(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + "." + core.uid() + ".tmp";
  try {
    const h = await fs.open(temp, "wx");
    try {
      await h.writeFile(JSON.stringify(data, null, 2));
      await h.sync();
    } finally {
      await h.close();
    }
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}
async function readProject(file) {
  const p = core.validate(JSON.parse(await fs.readFile(file, "utf8")));
  // A manifest records content identity, never a live decoder session.
  for (const source of p.sources)
    for (const key of [
      "sessionId",
      "indexState",
      "hashState",
      "proxyState",
      "proxyPhase",
      "proxyAudioCodec",
      "audioTrack",
      "preparationError",
      "url",
    ])
      delete source[key];
  const assetRoot = p.assets.length
    ? await fs.realpath(file + ".assets")
    : null;
  await mapLimit(
    p.assets.flatMap((a) => ["file", "thumb"].map((k) => ({ a, k }))),
    8,
    async ({ a, k }) => {
      if (path.isAbsolute(a[k])) throw Error("项目资产路径必须为相对路径");
      a[k] = inside(file + ".assets", path.resolve(path.dirname(file), a[k]));
      inside(assetRoot, await fs.realpath(a[k]));
    },
  );
  for (const source of p.sources)
    if (!path.isAbsolute(source.path)) {
      if (/^[a-z]:/i.test(source.path)) throw Error("项目路径越界");
      source.path = inside(
        path.dirname(file),
        path.resolve(path.dirname(file), source.path),
      );
      const real = await fs.realpath(source.path).catch((e) => {
        if (e.code === "ENOENT") return null;
        throw e;
      });
      if (real) inside(await fs.realpath(path.dirname(file)), real);
    }
  return p;
}
async function copyVerified(source, dest, signal, onBytes = () => {}) {
  signal?.throwIfAborted();
  const stat = await fs.stat(source),
    hash = crypto.createHash("sha256");
  let bytes = 0;
  await pipeline(
    createReadStream(source),
    new Transform({
      transform(chunk, _enc, cb) {
        bytes += chunk.length;
        hash.update(chunk);
        onBytes(chunk.length);
        cb(null, chunk);
      },
    }),
    createWriteStream(dest, { flags: "wx" }),
    { signal },
  );
  const after = await fs.stat(source);
  if (
    stat.size !== after.size ||
    stat.mtimeMs !== after.mtimeMs ||
    bytes !== stat.size
  )
    throw Error("复制期间文件发生变化：" + path.basename(source));
  const expected = hash.digest("hex"),
    actual = await fileHash(dest, signal);
  if (actual !== expected)
    throw Error("复制校验失败：" + path.basename(source));
  return expected;
}
async function fileHash(file, signal) {
  const h = crypto.createHash("sha256");
  for await (const chunk of createReadStream(file, { signal })) h.update(chunk);
  return h.digest("hex");
}
async function collect(p) {
  core.validate(p);
  const files = new Map(),
    missing = [];
  const wanted = [
    ...new Set(
      p.assets.flatMap((a) => [path.resolve(a.file), path.resolve(a.thumb)]),
    ),
  ];
  const stats = await mapLimit(wanted, 8, async (f) => {
    try {
      const s = await fs.stat(f);
      if (!s.isFile()) throw Error();
      return s;
    } catch {
      missing.push(f);
    }
  });
  wanted.forEach((f, i) => {
    if (stats[i]) files.set(f, stats[i]);
  });
  if (missing.length) throw Error("缺少必要图片资产：\n" + missing.join("\n"));
  return files;
}
async function writeProject(
  file,
  p,
  { signal, onBytes, backup = false, sourcePath, sourcePaths = {} } = {},
) {
  const files = await collect(p),
    saved = structuredClone(p),
    dir = file + ".assets";
  await fs.mkdir(dir, { recursive: true });
  const names = new Map();
  await mapLimit([...files], 4, async ([f, stat]) => {
    signal?.throwIfAborted();
    const name =
      path.dirname(f) === path.resolve(dir)
        ? path.basename(f)
        : digest(f + ":" + stat.size + ":" + stat.mtimeMs) + path.extname(f);
    const dest = path.join(dir, name);
    try {
      await fs.access(dest);
    } catch {
      const tmp = dest + "." + core.uid() + ".part";
      try {
        await copyVerified(f, tmp, signal, onBytes);
        await fs.rename(tmp, dest);
      } finally {
        await fs.rm(tmp, { force: true }).catch(() => {});
      }
    }
    names.set(f, path.relative(path.dirname(file), dest));
  });
  for (const a of saved.assets) {
    a.file = names.get(path.resolve(a.file));
    a.thumb = names.get(path.resolve(a.thumb));
    delete a.url;
    delete a.thumbUrl;
  }
  for (const source of saved.sources) {
    for (const key of [
      "url",
      "thumbnailUrl",
      "sessionId",
      "indexState",
      "hashState",
      "proxyState",
      "proxyProgress",
      "proxyPhase",
      "proxyAudioCodec",
      "audioTrack",
      "preparationError",
    ])
      delete source[key];
    if (sourcePaths[source.id]) source.path = sourcePaths[source.id];
    else if (sourcePath !== undefined && source.id === saved.activeSourceId)
      source.path = sourcePath;
  }
  delete saved.source;
  delete saved.range;
  delete saved.migrated;
  signal?.throwIfAborted();
  if (backup)
    try {
      await fs.copyFile(file, file + ".bak");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  await atomicJson(file, saved);
  return saved;
}
async function estimate(p, includeSource) {
  const files = await collect(p);
  if (includeSource) {
    for (const source of p.sources) {
      if (!source.available)
        throw Error("源视频不可用，无法包含全部源视频：" + source.name);
      const stat = await fs.stat(source.path);
      files.set(path.resolve(source.path), stat);
    }
  }
  return {
    files: files.size + 1,
    bytes: [...files.values()].reduce((s, f) => s + f.size, 0),
  };
}
async function bundle(
  parent,
  p,
  { includeSource = false, signal, onProgress = () => {} } = {},
) {
  const estimateResult = await estimate(p, includeSource);
  const name =
    (p.title || "未命名项目")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/[. ]+$/g, "")
      .slice(0, 100) || "项目";
  const temp = path.join(parent, ".frameboard-packing-" + core.uid());
  let bytes = 0;
  await fs.mkdir(temp);
  try {
    const sourcePaths = {};
    const file = path.join(temp, name + ".frameboard");
    const progress = (n) => {
      bytes += n;
      onProgress({ done: bytes, total: estimateResult.bytes });
    };
    if (includeSource) {
      await fs.mkdir(path.join(temp, "素材"));
      for (const source of p.sources) {
        if (!source.hash) throw Error("源文件指纹尚未验证：" + source.name);
        const relative = path.join(
          "素材",
          source.id + "-" + path.basename(source.path),
        );
        const hash = await copyVerified(
          source.path,
          path.join(temp, relative),
          signal,
          progress,
        );
        if (hash !== source.hash)
          throw Error("源视频内容与项目记录不一致：" + source.name);
        sourcePaths[source.id] = relative;
      }
    }
    await writeProject(file, p, { signal, onBytes: progress, sourcePaths });
    await fs.writeFile(
      path.join(temp, "打开项目说明.txt"),
      includeSource
        ? "请整体移动本文件夹，打开其中的 .frameboard 项目。源视频已包含并校验。"
        : "请整体移动本文件夹，打开其中的 .frameboard 项目。已包含图片及编排；源视频仍依赖原位置，缺失时可编辑并导出已有图片。",
    );
    signal?.throwIfAborted();
    for (let n = 0; n < 10000; n++) {
      const dest = path.join(parent, name + (n ? " (" + n + ")" : "")),
        lock = dest + ".frameboard-lock";
      let handle;
      try {
        handle = await fs.open(lock, "wx");
      } catch (e) {
        if (e.code === "EEXIST") continue;
        throw e;
      }
      try {
        if (
          await fs.access(dest).then(
            () => true,
            () => false,
          )
        )
          continue;
        await fs.rename(temp, dest);
        return {
          directory: dest,
          file: path.join(dest, name + ".frameboard"),
          ...estimateResult,
        };
      } finally {
        await handle.close();
        await fs.rm(lock, { force: true });
      }
    }
    throw Error("同名文件夹过多");
  } catch (e) {
    await fs.rm(temp, { recursive: true, force: true });
    throw e;
  }
}
module.exports = {
  atomicJson,
  readProject,
  writeProject,
  collect,
  bundle,
  estimate,
  inside,
  fileHash,
  digest,
};
