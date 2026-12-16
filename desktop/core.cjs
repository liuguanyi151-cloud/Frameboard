const { randomUUID } = require("node:crypto");
const uid = () => randomUUID();
const defaults = () => ({
  rows: 3,
  cols: 4,
  width: 2400,
  ratio: 0,
  fit: "contain",
  margin: 40,
  gap: 16,
  fontSize: 22,
  background: "#17191c",
  color: "#eeeeee",
  title: true,
  number: true,
  time: true,
  group: true,
  note: true,
  page: true,
  pure: false,
  compact: false,
});
const board = (name = "故事版 01") => ({
  id: uid(),
  name,
  mode: "overview",
  items: [],
  layout: defaults(),
  export: { format: "png", quality: 92, originals: false },
});
const project = () => ({
  version: 2,
  sources: [],
  activeSourceId: null,
  id: uid(),
  title: "未命名项目",
  source: null,
  assets: [],
  boards: [board()],
  range: [0, 0],
});
function closest(frames, t, lo = 0, hi = frames.length - 1) {
  if (hi < lo) throw Error("范围内没有可用帧");
  let a = lo,
    b = hi;
  while (a < b) {
    let m = (a + b) >> 1;
    if (frames[m].time < t) a = m + 1;
    else b = m;
  }
  return a > lo &&
    Math.abs(frames[a - 1].time - t) <= Math.abs(frames[a].time - t)
    ? a - 1
    : a;
}
function frameBounds(frames, start, end) {
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start
  )
    throw Error("入点必须小于出点");
  const lo = frames.findIndex((f) => f.time >= start),
    hi = frames.findLastIndex((f) => f.time < end);
  if (lo < 0 || hi < lo) throw Error("范围内没有可用帧");
  return { lo, hi };
}
function targets(frames, start, end, mode, value) {
  if (!["count", "interval", "frameInterval"].includes(mode))
    throw Error("未知抽帧方式");
  if (!Number.isFinite(value) || value <= 0)
    throw Error("请输入大于零的抽帧设置");
  const { lo, hi } = frameBounds(frames, start, end);
  let result = [];
  if (mode === "frameInterval") {
    if (!Number.isSafeInteger(value)) throw Error("帧间隔必须为正整数");
    if (Math.ceil((hi - lo + 1) / value) > 100000)
      throw Error("单次最多 100,000 个目标，请增大间隔");
    for (let i = lo; i <= hi; i += value) result.push(i);
  } else if (mode === "count") {
    if (value > 100000) throw Error("单次最多 100,000 个目标，请减少数量");
    if (!Number.isInteger(value) || value > hi - lo + 1)
      throw Error(`范围内仅有 ${hi - lo + 1} 个独立帧，请调整数量`);
    for (let i = 0; i < value; i++) {
      const min = i ? result[i - 1] + 1 : lo,
        max = hi - (value - 1 - i);
      result.push(
        closest(
          frames,
          value === 1
            ? frames[lo].time
            : frames[lo].time +
                ((frames[hi].time - frames[lo].time) * i) / (value - 1),
          min,
          max,
        ),
      );
    }
  } else {
    if (Math.ceil((end - start) / value) > 100000)
      throw Error("单次最多 100,000 个目标，请增大间隔");
    for (let i = 0; start + i * value < end - 1e-9; i++)
      result.push(closest(frames, start + i * value, lo, hi));
  }
  return [...new Set(result)];
}
function paginate(b) {
  const l = b.layout;
  if (
    !Number.isInteger(l.rows) ||
    !Number.isInteger(l.cols) ||
    l.rows < 1 ||
    l.cols < 1 ||
    l.rows > 20 ||
    l.cols > 20
  )
    throw Error("行列范围为 1—20");
  const cols =
    b.mode === "transition" ? Math.max(2, l.cols - (l.cols % 2)) : l.cols;
  const cap = l.rows * cols;
  let pages = [],
    page = [];
  if (b.mode === "transition") {
    for (let i = 0; i < b.items.length;) {
      let item = b.items[i];
      if (!item.pair || !b.items[i + 1] || b.items[i + 1].pair !== item.pair)
        throw Error("衔接版含未成对图片，请选中两张组成衔接对");
      if (page.length + 2 > cap) {
        pages.push(page);
        page = [];
      }
      page.push(item, b.items[i + 1]);
      i += 2;
    }
  } else {
    for (const item of b.items) {
      if (page.length === cap) {
        pages.push(page);
        page = [];
      }
      page.push(item);
    }
  }
  if (page.length) pages.push(page);
  return { pages, cols };
}
function geometry(b, source, pageItems) {
  const l = b.layout,
    { cols } = paginate(b);
  if (
    !Number.isFinite(l.margin) ||
    l.margin < 0 ||
    l.margin > 400 ||
    !Number.isFinite(l.gap) ||
    l.gap < 0 ||
    l.gap > 200 ||
    !Number.isFinite(l.fontSize) ||
    l.fontSize < 10 ||
    l.fontSize > 100 ||
    !Number.isFinite(l.ratio) ||
    l.ratio < 0 ||
    !/#[0-9a-f]{6}$/i.test(l.background) ||
    !/#[0-9a-f]{6}$/i.test(l.color)
  )
    throw Error("画布设置无效：检查边距、间距、字体、比例及颜色");
  const rows = l.compact
    ? Math.max(1, Math.ceil(pageItems.length / cols))
    : l.rows;
  const width = Math.round(l.width);
  const cellW = Math.floor((width - 2 * l.margin - (cols - 1) * l.gap) / cols);
  const ratio =
    l.ratio > 0 ? l.ratio : source?.width / source?.height || 16 / 9;
  const imageH = Math.round(cellW / ratio);
  const text = !l.pure && (l.number || l.time || l.group || l.note);
  const caption = text ? Math.ceil(l.fontSize * 4.8) : 0;
  const title = !l.pure && l.title ? Math.ceil(l.fontSize * 2.2) : 0;
  const footer = !l.pure && l.page ? Math.ceil(l.fontSize * 1.8) : 0;
  const height = Math.round(
    l.margin * 2 +
      title +
      rows * (imageH + caption) +
      (rows - 1) * l.gap +
      footer,
  );
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    cellW < 8 ||
    width > 16384 ||
    height > 16384 ||
    width * height > 64000000 ||
    height < 1
  )
    throw Error(
      "画布尺寸超限：请减少宽度、行列或边距（最大 64 百万像素 / 16,384 边长）",
    );
  return { width, height, cols, rows, cellW, imageH, caption, title, footer };
}
function timecode(t) {
  const ms = Math.max(0, Math.round(t * 1000));
  return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
}
function validate(p) {
  if (
    ![1, 2].includes(p?.version) ||
    !Array.isArray(p.assets) ||
    !Array.isArray(p.boards) ||
    !p.boards.length
  )
    throw Error("项目格式不受支持或文件损坏");
  if (
    p.version === 2 &&
    p.sources?.length &&
    !p.sources.some((s) => s.id === p.activeSourceId)
  )
    throw Error("活动素材引用无效");
  require("./multi-source.cjs").normalize(p);
  const sourceIds = new Set(p.sources.map((s) => s.id));
  if (sourceIds.size !== p.sources.length) throw Error("素材 ID 重复");
  if (
    p.sources.some(
      (s) =>
        typeof s.id !== "string" ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(s.id) ||
        typeof s.path !== "string",
    )
  )
    throw Error("素材信息损坏");
  if (p.markers !== undefined) {
    if (!Array.isArray(p.markers)) throw Error("拉片标记元数据损坏");
    const markerIds = new Set();
    for (const marker of p.markers) {
      if (
        typeof marker?.id !== "string" ||
        !marker.id ||
        markerIds.has(marker.id) ||
        !sourceIds.has(marker.sourceId) ||
        !Number.isSafeInteger(marker.index) ||
        marker.index < 0 ||
        !Number.isFinite(marker.time) ||
        marker.time < 0
      )
        throw Error("拉片标记元数据损坏");
      markerIds.add(marker.id);
    }
  }
  const assets = new Set(p.assets.map((a) => a.id));
  if (assets.size !== p.assets.length)
    throw Error("候选帧 ID 重复，项目数据损坏");
  for (const a of p.assets) {
    if (p.sources.length && a.sourceId && !sourceIds.has(a.sourceId))
      throw Error("帧资产引用了缺失的源视频");
    if (
      typeof a.id !== "string" ||
      typeof a.file !== "string" ||
      typeof a.thumb !== "string" ||
      !Number.isInteger(a.index) ||
      a.index < 0 ||
      !Number.isFinite(a.time) ||
      a.time < 0 ||
      !Number.isFinite(a.width) ||
      !Number.isFinite(a.height) ||
      a.width < 1 ||
      a.height < 1
    )
      throw Error("候选帧元数据损坏");
  }
  if (new Set(p.boards.map((b) => b.id)).size !== p.boards.length)
    throw Error("故事版 ID 重复");
  for (const b of p.boards) {
    if (!Array.isArray(b.items)) throw Error("故事版数据损坏");
    for (const i of b.items)
      if (!assets.has(i.assetId)) throw Error("故事版引用了缺失的帧资产");
  }
  return p;
}
module.exports = {
  uid,
  defaults,
  board,
  project,
  closest,
  frameBounds,
  targets,
  paginate,
  geometry,
  timecode,
  validate,
};
