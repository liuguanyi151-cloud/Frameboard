const sharp = require("sharp"),
  fs = require("node:fs/promises"),
  path = require("node:path");
const { paginate, geometry, timecode } = require("./core.cjs");
const { formatTimecode } = require("./timecode.mjs");
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c],
  );
function lines(s, max) {
  let out = [],
    line = "",
    n = 0;
  for (const c of String(s)) {
    const k = c.charCodeAt(0) > 255 ? 1 : 0.55;
    if (n + k > max || c === "\n") {
      out.push(line);
      line = "";
      n = 0;
      if (c === "\n") continue;
    }
    line += c;
    n += k;
  }
  if (line) out.push(line);
  return out;
}
async function render(p, b, pageIndex, out, options = {}) {
  const { pages } = paginate(b),
    items = pages[pageIndex];
  if (!items) throw Error("故事版为空");
  const g = geometry(b, p.source, items),
    l = b.layout,
    assets = new Map(p.assets.map((a) => [a.id, a]));
  const scale = options.previewWidth
    ? Math.min(1, options.previewWidth / g.width)
    : 1;
  const outputWidth = Math.max(1, Math.round(g.width * scale));
  const outputHeight = Math.max(1, Math.round(g.height * scale));
  let overlays = [],
    texts = [],
    clips = [];
  const text = (s, x, y, size = l.fontSize) =>
    texts.push(
      `<text x="${x}" y="${y}" font-family="Microsoft YaHei, sans-serif" font-size="${size}" fill="${esc(l.color)}">${esc(s)}</text>`,
    );
  if (!l.pure && l.title)
    text(
      p.title + " · " + b.name,
      l.margin,
      l.margin + l.fontSize * 1.3,
      l.fontSize * 1.2,
    );
  const cells = require("./board-layout.cjs").boardLayout(p, b)[pageIndex]
    .cells;
  for (let i = 0; i < items.length; i++) {
    const item = items[i],
      a = assets.get(item.assetId);
    if (!a) throw Error("缺少帧资产");
    const { x, y } = cells[i];
    const left = Math.round(x * scale),
      top = Math.round(y * scale);
    const cellWidth = Math.max(1, Math.round((x + g.cellW) * scale) - left);
    const imageHeight = Math.max(1, Math.round((y + g.imageH) * scale) - top);
    const produce = () =>
      sharp(a.file)
        .resize(cellWidth, imageHeight, {
          fit: l.fit === "cover" ? "cover" : "contain",
          background: l.background,
        })
        .png()
        .toBuffer();
    const img = options.tile
      ? await options.tile(
          a,
          [cellWidth, imageHeight, l.fit, l.background],
          produce,
        )
      : await produce();
    overlays.push({ input: img, left, top });
    if (!l.pure && g.caption) {
      clips.push(
        `<clipPath id="caption-${i}"><rect x="${x}" y="${y + g.imageH}" width="${g.cellW}" height="${g.caption}"/></clipPath>`,
      );
      texts.push(`<g clip-path="url(#caption-${i})">`);
      let first = [];
      if (l.number)
        first.push(
          String(pageIndex * l.rows * g.cols + i + 1).padStart(2, "0"),
        );
      if (l.time)
        first.push(
          formatTimecode(
            require("./multi-source.cjs").sourceFor(p, a),
            a.time,
            a.index,
          ),
        );
      if (first.length)
        text(first.join("  /  "), x, y + g.imageH + l.fontSize * 1.3);
      if (l.group && (item.group || item.pair)) {
        const prior = pageIndex > 0 ? pages[pageIndex - 1] : [];
        const continued =
          b.mode === "action" && i === 0 && prior.at(-1)?.group === item.group;
        const label = item.group
          ? item.group + (continued ? "（续）" : "")
          : `衔接对 ${item.pairLabel || ""}`;
        text(label, x + 7, y + g.imageH + l.fontSize * 2.6);
        if (b.mode !== "overview")
          texts.push(
            `<rect x="${x}" y="${y + g.imageH + l.fontSize * 1.65}" width="3" height="${l.fontSize * 1.1}" fill="${esc(l.color)}" opacity="0.6"/>`,
          );
      }
      if (l.note && item.note) {
        const allLines = lines(item.note, g.cellW / l.fontSize);
        const ls = allLines.slice(0, 2);
        if (allLines.length > 2) ls[1] = ls[1].slice(0, -1) + "…";
        ls.forEach((s, j) => text(s, x, y + g.imageH + l.fontSize * (3.7 + j)));
      }
      texts.push("</g>");
    }
  }
  if (!l.pure && l.page)
    text(`${pageIndex + 1} / ${pages.length}`, l.margin, g.height - l.margin);
  overlays.push({
    input: Buffer.from(
      `<svg width="${outputWidth}" height="${outputHeight}"${scale === 1 ? "" : ` viewBox="0 0 ${g.width} ${g.height}"`} xmlns="http://www.w3.org/2000/svg"><defs>${clips.join("")}</defs>${texts.join("")}</svg>`,
    ),
    left: 0,
    top: 0,
  });
  await sharp({
    create: {
      width: outputWidth,
      height: outputHeight,
      channels: 3,
      background: l.background,
    },
  })
    .composite(overlays)
    .toFormat(
      options.format === "jpeg" ? "jpeg" : "png",
      options.format === "jpeg" ? { quality: 93 } : {},
    )
    .toFile(out);
  return {
    ...g,
    cells,
    count: items.length,
    empty: g.rows * g.cols - items.length,
  };
}
async function uniqueFile(dir, name, write) {
  const ext = path.extname(name),
    base = path.basename(name, ext);
  for (let i = 0; i < 10000; i++) {
    const file = path.join(dir, base + (i ? ` (${i})` : "") + ext);
    let handle;
    try {
      handle = await fs.open(file, "wx");
    } catch (e) {
      if (e.code === "EEXIST") continue;
      throw e;
    }
    try {
      await write(file);
      return file;
    } catch (e) {
      await fs.rm(file, { force: true }).catch(() => {});
      throw e;
    } finally {
      await handle.close();
    }
  }
  throw Error("文件重名过多");
}
const safe = (s) =>
  String(s)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/[. ]+$/, "")
    .slice(0, 100) || "Frameboard";
module.exports = { render, uniqueFile, safe };
