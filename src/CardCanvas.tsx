import React, { useEffect, useMemo, useRef, useState } from "react";
import { pageScale, clampPage } from "../desktop/canvas-view.mjs";
import type { PageImage, Board, Asset } from "./types";
import type { DragPayload } from "./BoardDrag";
import { Menu, Icon } from "./Design";
import { useVisiblePages } from "./useVisiblePages";
import { AssetImage } from "./AssetImage";
export function BoardCanvas({
  board,
  pages,
  busy,
  chosen,
  assets,
  onPick,
  onBegin,
  mode,
  onMode,
  onAction,
  format,
  sourceAvailable,
  viewCommand,
  onVisiblePages,
}: {
  board: Board;
  pages: PageImage[];
  busy: boolean;
  chosen: string[];
  assets: Map<string, Asset>;
  onPick: (id: string, multi: boolean) => void;
  onBegin: (e: React.PointerEvent, p: DragPayload) => void;
  mode: string;
  onMode: (s: string) => void;
  onAction: (id: string, action: string) => void;
  format: (t: number, i: number, sourceId?: string) => string;
  sourceAvailable: boolean;
  viewCommand?: { id: string; serial: number };
  onVisiblePages?: (pages: number[]) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null),
    [size, setSize] = useState({ w: 800, h: 500 }),
    [page, setPage] = useState(1),
    [view, setView] = useState("single");
  const items = useMemo(
    () => new Map(board.items.map((item, index) => [item.id, { item, index }])),
    [board.items],
  );
  const selection = useMemo(() => new Set(chosen), [chosen]);
  const [zooms, setZooms] = useState<
    Record<string, { fit: string; zoom: number }>
  >({ cards: { fit: "page", zoom: 100 }, exact: { fit: "page", zoom: 100 } });
  const { fit, zoom } = zooms[mode],
    current = clampPage(page, pages.length),
    cards = mode === "cards";
  useVisiblePages(viewport, pages.length, current, view, onVisiblePages);
  const setFit = (f: string) =>
    setZooms((z) => ({ ...z, [mode]: { ...z[mode], fit: f } }));
  useEffect(() => {
    if (!viewCommand) return;
    const { id } = viewCommand;
    if (id === "page" || id === "width") setFit(id);
    else if (id === "single" || id === "continuous") setView(id);
  }, [viewCommand]);
  const manual = (n: number) =>
    setZooms((z) => ({
      ...z,
      [mode]: { fit: "manual", zoom: Math.min(200, Math.max(10, n)) },
    }));
  useEffect(() => {
    const r = new ResizeObserver(([e]) =>
      setSize({ w: e.target.clientWidth, h: e.target.clientHeight }),
    );
    if (viewport.current) r.observe(viewport.current);
    return () => r.disconnect();
  }, []);
  useEffect(() => setPage(1), [board.id]);
  useEffect(() => {
    if (!busy) setPage((p) => clampPage(p, pages.length));
  }, [pages.length, busy]);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    if (view === "single") {
      el.scrollTop = 0;
      el.scrollLeft = 0;
    } else {
      const pg = el.querySelector<HTMLElement>(`[data-view-page="${current}"]`);
      if (pg) el.scrollTop = pg.offsetTop - 16;
    }
  }, [current, view, mode]);
  function dimensions(pg: PageImage) {
    if (!cards) {
      const s = pageScale(pg.width, pg.height, size.w, size.h, fit, zoom);
      return {
        w: pg.width * s,
        h: pg.height * s,
        s,
        cols: 0,
        rows: 0,
        image: 0,
      };
    }
    const cols = pg.cols || board.layout.cols,
      rows = pg.rows || board.layout.rows,
      ratio = (pg.cellW || 260) / (pg.imageH || 146),
      caption = board.mode === "overview" ? 46 : 66,
      gap = 16;
    const byWidth = Math.max(1, (size.w - 32 - (cols - 1) * gap) / cols),
      byHeight = Math.max(
        1,
        ((size.h - 58 - (rows - 1) * gap) / rows - caption) * ratio,
      );
    const cw =
      fit === "manual"
        ? (260 * zoom) / 100
        : fit === "width"
          ? byWidth
          : Math.min(byWidth, byHeight);
    return {
      w: cw * cols + (cols - 1) * gap,
      h: (cw / ratio + caption) * rows + (rows - 1) * gap,
      s: cw / 260,
      cols,
      rows,
      image: cw / ratio,
    };
  }
  const active = pages.find((p) => p.page === current),
    scale = active ? dimensions(active).s : 1;
  const shown =
    view === "single" ? pages.filter((p) => p.page === current) : pages;
  return (
    <div className="board-canvas-editor">
      <div
        className={
          "canvas-scroll editing-viewport " +
          view +
          (cards ? " card-viewport" : "")
        }
        ref={viewport}
      >
        {!board.items.length ? (
          <div className="canvas-empty" data-board-drop="append">
            <h2>让画面形成故事</h2>
            <p>从左侧拖入候选帧，或点击“全部排列”。</p>
          </div>
        ) : (
          shown.map((pg) => {
            const d = dimensions(pg);
            return (
              <figure
                key={pg.page}
                data-view-page={pg.page}
                data-preview-page={pg.page}
                style={{ width: d.w }}
              >
                <div
                  className={cards ? "card-page" : "interactive-page"}
                  style={{
                    width: d.w,
                    height: d.h,
                    ...(cards
                      ? {
                          display: "grid",
                          gridTemplateColumns: `repeat(${d.cols},minmax(0,1fr))`,
                          gridTemplateRows: `repeat(${d.rows},minmax(0,1fr))`,
                          gap: 16,
                        }
                      : {}),
                  }}
                >
                  {!cards && pg.url && (
                    <img
                      src={pg.url}
                      alt={`故事版第 ${pg.page} 页`}
                      draggable={false}
                    />
                  )}
                  {!cards && !pg.url && (
                    <div className="preview-placeholder">正在生成精确预览…</div>
                  )}
                  {(cards || !busy) &&
                    pg.cells?.map((cell, n) => {
                      const record = items.get(cell.itemId || ""),
                        item = record?.item,
                        asset = item ? assets.get(item.assetId) : undefined;
                      const common = {
                        key: cell.itemId || "empty" + n,
                        "data-board-drop": cell.itemId || "append",
                        "data-canvas-item": cell.itemId || undefined,
                        onPointerDown: (e: React.PointerEvent) => {
                          if (item && asset)
                            onBegin(e, {
                              kind: "item",
                              ids: [item.id],
                              image: asset.thumbUrl,
                            });
                        },
                        onClick: (e: React.MouseEvent) => {
                          if (cell.itemId)
                            onPick(cell.itemId, e.ctrlKey || e.metaKey);
                        },
                      };
                      return cards ? (
                        <div
                          {...common}
                          className={
                            "editor-card " +
                            (cell.itemId && selection.has(cell.itemId)
                              ? "chosen "
                              : "") +
                            (!item ? "empty-card " : "") +
                            (board.mode === "transition"
                              ? n % 2
                                ? "pair-right"
                                : "pair-left"
                              : "") +
                            (board.mode === "action" && cell.groupStart
                              ? " group-start"
                              : "")
                          }
                        >
                          {item && asset ? (
                            <>
                              <div
                                className="card-image"
                                style={{
                                  height: d.image,
                                  background: board.layout.background,
                                }}
                              >
                                <AssetImage
                                  asset={asset}
                                  width={d.w / d.cols}
                                  fit={
                                    board.layout.fit === "cover"
                                      ? "cover"
                                      : "contain"
                                  }
                                />
                              </div>
                              <div className="card-info">
                                <span className="card-number">
                                  {String(record!.index + 1).padStart(2, "0")}
                                </span>
                                <span
                                  className="card-time"
                                  title={format(
                                    asset.time,
                                    asset.index,
                                    asset.sourceId,
                                  )}
                                >
                                  {format(
                                    asset.time,
                                    asset.index,
                                    asset.sourceId,
                                  )}
                                </span>
                              </div>
                              <div className="card-caption">
                                <button
                                  className={"card-note" + (item.note ? "" : " empty-note")}
                                  aria-label={`编辑图片 ${record!.index + 1} 备注`}
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    if (e.ctrlKey || e.metaKey) return;
                                    e.stopPropagation();
                                    onAction(item.id, "note");
                                  }}
                                  title={item.note || "添加画面备注"}
                                >
                                  {item.note || "添加备注"}
                                </button>
                                <div
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <Menu
                                    label={`图片 ${record!.index + 1} 操作`}
                                  >
                                    <button
                                      onClick={() => onAction(item.id, "note")}
                                    >
                                      编辑备注
                                    </button>
                                    <button
                                      disabled={!sourceAvailable}
                                      onClick={() =>
                                        onAction(item.id, "nearby")
                                      }
                                    >
                                      附近帧替换
                                    </button>
                                    <button
                                      disabled={!sourceAvailable}
                                      onClick={() =>
                                        onAction(item.id, "source")
                                      }
                                    >
                                      回看源视频
                                    </button>
                                    <button
                                      onClick={() =>
                                        onAction(item.id, "remove")
                                      }
                                    >
                                      移除图片
                                    </button>
                                  </Menu>
                                </div>
                              </div>
                              {board.mode !== "overview" && (
                                <div className="card-group">
                                  {board.mode === "transition"
                                    ? `衔接对 ${item.pairLabel || ""} · ${n % 2 ? "右" : "左"}`
                                    : `${cell.group || "未分组"}${cell.continued ? "（续组）" : ""}`}
                                </div>
                              )}
                            </>
                          ) : (
                            <span>＋ 添加图片</span>
                          )}
                        </div>
                      ) : (
                        <div
                          {...common}
                          className={
                            "canvas-cell " +
                            (cell.itemId && chosen.includes(cell.itemId)
                              ? "chosen"
                              : "")
                          }
                          style={{
                            left: (cell.x / pg.width) * 100 + "%",
                            top: (cell.y / pg.height) * 100 + "%",
                            width: (cell.width / pg.width) * 100 + "%",
                            height: (cell.height / pg.height) * 100 + "%",
                          }}
                          title={
                            item ? "点击选择 · 拖动交换" : "拖入候选帧追加"
                          }
                        />
                      );
                    })}
                </div>
                <figcaption>
                  第 {pg.page} 页 · {pg.count} 张画面
                  {!cards ? ` · ${pg.width} × ${pg.height} px` : ""}
                </figcaption>
              </figure>
            );
          })
        )}
      </div>
      <div className="page-toolbar">
        <span className="canvas-label">故事版</span>
        <button
          aria-label="上一页"
          data-page-turn="previous"
          disabled={current <= 1 || busy}
          onClick={() => setPage((p) => clampPage(p - 1, pages.length))}
        >
          <Icon name="left" />
        </button>
        <input
          aria-label="故事版页码"
          type="number"
          min={1}
          max={Math.max(1, pages.length)}
          value={current}
          onChange={(e) =>
            setPage(clampPage(+e.target.value || 1, pages.length))
          }
        />
        <span>/ {pages.length}</span>
        <button
          aria-label="下一页"
          data-page-turn="next"
          disabled={current >= pages.length || busy}
          onClick={() => setPage((p) => clampPage(p + 1, pages.length))}
        >
          <Icon name="right" />
        </button>
        <button
          title="适合整页"
          className={fit === "page" ? "accent" : ""}
          onClick={() => setFit("page")}
        >
          整页
        </button>
        <button
          title="适合宽度"
          className={fit === "width" ? "accent" : ""}
          onClick={() => setFit("width")}
        >
          宽度
        </button>
        <input
          aria-label="画布缩放滑杆"
          className="zoom-range"
          type="range"
          min={10}
          max={200}
          value={Math.max(10, Math.min(200, scale * 100))}
          onChange={(e) => manual(+e.target.value)}
        />
        <label>
          <input
            aria-label="画布缩放百分比"
            type="number"
            min={10}
            max={200}
            value={fit === "manual" ? zoom : Math.round(scale * 100)}
            onChange={(e) => manual(+e.target.value || 10)}
          />
          %
        </label>
        <select
          aria-label="页面浏览方式"
          value={view}
          onChange={(e) => {
            setView(e.target.value);
            setFit("page");
          }}
        >
          <option value="single">单页浏览</option>
          <option value="continuous">连续浏览</option>
        </select>
        <div data-board-drop="append" className="canvas-add">
          ＋ 添加图片
        </div>
      </div>
    </div>
  );
}
