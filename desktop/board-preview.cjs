const fs = require("node:fs/promises"),
  path = require("node:path"),
  { createHash } = require("node:crypto");
const core = require("./core.cjs"),
  { boardLayout } = require("./board-layout.cjs"),
  { render } = require("./render.cjs"),
  { formatTimecode } = require("./timecode.mjs"),
  { sourceFor } = require("./multi-source.cjs");
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
class BoardPreviewCache {
  constructor(
    root,
    url,
    {
      onEvict = () => {},
      renderer = render,
      maxPages = 32,
      maxTiles = 96,
      tileBytes = 48 * 1024 ** 2,
    } = {},
  ) {
    Object.assign(this, {
      root,
      url,
      onEvict,
      renderer,
      maxPages,
      maxTiles,
      tileBytes,
    });
    this.pages = new Map();
    this.tiles = new Map();
    this.bytes = 0;
    this.sequence = 0;
    this.chain = Promise.resolve();
  }
  async tile(asset, settings, versions, produce) {
    const key = digest([asset.file, versions.get(asset.file), settings]);
    const cached = this.tiles.get(key);
    if (cached) {
      this.tiles.delete(key);
      this.tiles.set(key, cached);
      return cached;
    }
    const value = await produce();
    this.tiles.set(key, value);
    this.bytes += value.length;
    while (this.tiles.size > this.maxTiles || this.bytes > this.tileBytes) {
      const old = this.tiles.keys().next().value;
      this.bytes -= this.tiles.get(old).length;
      this.tiles.delete(old);
    }
    return value;
  }
  request(p, bid, options) {
    core.validate(p);
    const board = p.boards.find((b) => b.id === bid);
    if (!board) throw Error("故事版不存在");
    if (
      options !== undefined &&
      (!options ||
        typeof options !== "object" ||
        Object.keys(options).some((k) => k !== "pages") ||
        !Array.isArray(options.pages) ||
        options.pages.length > 32 ||
        options.pages.some((n) => !Number.isSafeInteger(n) || n < 1))
    )
      throw Error("预览页码无效");
    const request = ++this.sequence;
    const run = async () => {
      if (request !== this.sequence) throw Error("预览已更新");
      const layout = boardLayout(p, board),
        { pages } = core.paginate(board);
      if (!layout.length) return [];
      const wanted = options
        ? [...new Set(options.pages.map((n) => Math.min(layout.length, n)))]
        : layout.map((pg) => pg.page);
      const assets = new Map(p.assets.map((a) => [a.id, a]));
      const result = layout.map((pg) => ({ ...pg, url: "" }));
      await fs.mkdir(this.root, { recursive: true });
      for (const page of wanted) {
        if (request !== this.sequence) throw Error("预览已更新");
        const index = page - 1,
          items = pages[index],
          versions = new Map();
        const identities = await Promise.all(
          items.map(async (item) => {
            const a = assets.get(item.assetId);
            const st = await fs.stat(a.file);
            const version = [st.size, st.mtimeMs];
            versions.set(a.file, version);
            return [
              a.id,
              a.file,
              version,
              formatTimecode(sourceFor(p, a), a.time, a.index),
            ];
          }),
        );
        const key = digest([
          p.title,
          board.name,
          board.mode,
          board.layout,
          page,
          pages.length,
          layout[index],
          items,
          identities,
        ]);
        let entry = this.pages.get(key);
        if (entry) {
          try {
            await fs.access(entry.file);
          } catch {
            this.pages.delete(key);
            entry = null;
          }
        }
        if (!entry) {
          const file = path.join(this.root, key + ".jpg"),
            temp = file + ".part.jpg";
          try {
            await this.renderer(p, board, index, temp, {
              previewWidth: 1200,
              format: "jpeg",
              tile: (a, settings, produce) =>
                this.tile(a, settings, versions, produce),
            });
            if (request !== this.sequence) throw Error("预览已更新");
            await fs.rename(temp, file);
            entry = { file };
            this.pages.set(key, entry);
          } finally {
            await fs.rm(temp, { force: true }).catch(() => {});
          }
        } else {
          this.pages.delete(key);
          this.pages.set(key, entry);
        }
        result[index] = { ...layout[index], url: this.url(entry.file) };
        while (this.pages.size > this.maxPages) {
          const oldest = this.pages.keys().next().value,
            evicted = this.pages.get(oldest);
          this.pages.delete(oldest);
          setTimeout(() => {
            if ([...this.pages.values()].some((e) => e.file === evicted.file))
              return;
            this.onEvict(evicted.file);
            void fs.rm(evicted.file, { force: true }).catch(() => {});
          }, 5000).unref();
        }
      }
      if (request !== this.sequence) throw Error("预览已更新");
      return result;
    };
    const value = this.chain.then(run, run);
    this.chain = value.catch(() => {});
    return value;
  }
}
module.exports = { BoardPreviewCache };
