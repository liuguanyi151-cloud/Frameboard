import React, { useEffect, useRef, useState } from "react";
import { Icon } from "./Design";
import type { Asset } from "./types";
export type DragPayload = {
  kind: "asset" | "item";
  ids: string[];
  image: string;
};
export function useBoardDrag(
  scope: string,
  onDrop: (p: DragPayload, target: string) => void,
) {
  const active = useRef<{
    payload: DragPayload;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);
  const callback = useRef(onDrop);
  callback.current = onDrop;
  const suppress = useRef(false);
  const [ghost, setGhost] = useState<{
    payload: DragPayload;
    x: number;
    y: number;
    label: string;
  } | null>(null);
  useEffect(() => {
    let highlighted: HTMLElement | null = null;
    let pageButton: HTMLButtonElement | null = null,
      hoverSince = 0,
      flipped = false;
    let px = 0,
      py = 0;
    let raf = 0;
    const clear = () => {
      active.current = null;
      pageButton = null;
      hoverSince = 0;
      flipped = false;
      setGhost(null);
      highlighted?.classList.remove("drop-highlight");
      highlighted = null;
      cancelAnimationFrame(raf);
    };
    const target = () =>
      document
        .elementFromPoint(px, py)
        ?.closest<HTMLElement>("[data-board-drop]") || null;
    const paint = () => {
      const a = active.current;
      if (!a?.moved) return;
      const turn =
        document
          .elementFromPoint(px, py)
          ?.closest<HTMLButtonElement>("button[data-page-turn]") || null;
      if (turn !== pageButton) {
        pageButton = turn;
        hoverSince = performance.now();
        flipped = false;
      }
      if (
        turn &&
        !turn.disabled &&
        !flipped &&
        performance.now() - hoverSince >= 600
      ) {
        flipped = true;
        turn.click();
      }
      const el = target();
      if (highlighted !== el) {
        highlighted?.classList.remove("drop-highlight");
        highlighted = el;
        el?.classList.add("drop-highlight");
      }
      const t = el?.dataset.boardDrop;
      setGhost({
        payload: a.payload,
        x: px,
        y: py,
        label: turn
          ? "停留翻页后拖到目标格子"
          : !t
            ? "拖到格子或添加区域"
            : t === "append"
              ? a.payload.kind === "asset"
                ? "添加"
                : "请拖到另一张图片"
              : a.payload.kind === "item"
                ? "交换"
                : a.payload.ids.length === 1
                  ? "替换"
                  : "多张图片请拖到添加区域",
      });
    };
    const scroll = () => {
      if (!active.current?.moved) return;
      const el = document
        .elementFromPoint(px, py)
        ?.closest<HTMLElement>(".canvas-scroll,.sequence,.tray-scroll");
      if (el) {
        const r = el.getBoundingClientRect();
        if (py < r.top + 35) el.scrollTop -= 12;
        if (py > r.bottom - 35) el.scrollTop += 12;
        if (px < r.left + 35) el.scrollLeft -= 12;
        if (px > r.right - 35) el.scrollLeft += 12;
      }
      paint();
      raf = requestAnimationFrame(scroll);
    };
    const move = (e: PointerEvent) => {
      const a = active.current;
      if (!a) return;
      px = e.clientX;
      py = e.clientY;
      if (!a.moved && Math.hypot(px - a.x, py - a.y) > 6) {
        a.moved = true;
        suppress.current = true;
        raf = requestAnimationFrame(scroll);
      }
      if (a.moved) {
        e.preventDefault();
        paint();
      }
    };
    const up = () => {
      const a = active.current;
      const t = target()?.dataset.boardDrop;
      clear();
      if (a?.moved && t) callback.current(a.payload, t);
      setTimeout(() => {
        suppress.current = false;
      }, 0);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") clear();
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", clear);
    window.addEventListener("blur", clear);
    window.addEventListener("keydown", key);
    return () => {
      clear();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", clear);
      window.removeEventListener("blur", clear);
      window.removeEventListener("keydown", key);
    };
  }, [scope]);
  return {
    begin: (e: React.PointerEvent, payload: DragPayload) => {
      if (e.button !== 0) return;
      active.current = { payload, x: e.clientX, y: e.clientY, moved: false };
    },
    clickAllowed: () => !suppress.current,
    ghost: ghost ? (
      <div
        className="board-drag-ghost"
        style={{
          left: Math.min(ghost.x + 14, window.innerWidth - 170),
          top: Math.min(ghost.y + 14, window.innerHeight - 120),
        }}
      >
        <img src={ghost.payload.image} />
        <b>
          {ghost.label}
          {ghost.payload.ids.length > 1
            ? ` · ${ghost.payload.ids.length} 张`
            : ""}
        </b>
      </div>
    ) : null,
  };
}

export function CandidateTray({
  assets,
  showNames,
  selected,
  used,
  onSelect,
  onBegin,
  onPreview,
  format,
  filter,
  query,
  onFilter,
  onQuery,
}: {
  assets: Asset[];
  showNames: boolean;
  selected: string[];
  used: Set<string>;
  onSelect: (a: Asset, e: React.MouseEvent) => void;
  onBegin: (e: React.PointerEvent, a: Asset) => void;
  onPreview: (a: Asset) => void;
  format: (t: number, i: number, sourceId?: string) => string;
  filter: string;
  query: string;
  onFilter: (s: string) => void;
  onQuery: (s: string) => void;
}) {
  const el = useRef<HTMLDivElement>(null),
    [height, setHeight] = useState(400),
    [width, setWidth] = useState(220),
    [scroll, setScroll] = useState(0);
  useEffect(() => {
    const r = new ResizeObserver(([e]) => {
      setHeight(e.contentRect.height);
      setWidth(e.contentRect.width);
    });
    if (el.current) r.observe(el.current);
    return () => r.disconnect();
  }, []);
  useEffect(() => {
    if (el.current) el.current.scrollTop = 0;
    setScroll(0);
  }, [filter, query]);
  const cardWidth = Math.max(1, (width - 8) / 2),
    row = Math.ceil(((cardWidth - 6) * 9) / 16) + (showNames ? 66 : 50),
    rows = Math.ceil(assets.length / 2),
    startRow = Math.max(
      0,
      Math.min(
        Math.floor(scroll / row) - 2,
        Math.max(0, rows - Math.ceil(height / row)),
      ),
    ),
    start = startRow * 2,
    end = Math.min(assets.length, (startRow + Math.ceil(height / row) + 5) * 2);
  const selection = new Set(selected);
  useEffect(() => {
    if (!el.current) return;
    const next = Math.min(
      el.current.scrollTop,
      Math.max(0, rows * row - height),
    );
    el.current.scrollTop = next;
    setScroll(next);
  }, [rows, row, height]);
  return (
    <section className="candidate-tray">
      <div className="tray-heading">
        <strong>素材与画面</strong>
        <small>{assets.length} 张候选帧</small>
      </div>
      <div className="candidate-filters">
        {[
          ["all", "全部"],
          ["used", "已使用"],
          ["unused", "未使用"],
        ].map(([id, label]) => (
          <button
            key={id}
            className={filter === id ? "active" : ""}
            onClick={() => onFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="search-field">
        <Icon name="search" />
        <input
          className="candidate-search"
          aria-label="搜索候选帧"
          placeholder="搜索时间码、源帧序号…"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
        />
      </label>
      <div
        className="tray-scroll"
        tabIndex={-1}
        aria-label="候选帧网格"
        ref={el}
        onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
      >
        <div style={{ height: rows * row, position: "relative" }}>
          {assets.slice(start, end).map((a, j) => (
            <div
              key={a.id}
              data-candidate-id={a.id}
              className={"tray-card " + (selection.has(a.id) ? "selected" : "")}
              style={{
                position: "absolute",
                top: Math.floor((start + j) / 2) * row,
                left: ((start + j) % 2) * (cardWidth + 8),
                width: cardWidth,
                height: row - 8,
              }}
              role="button"
              tabIndex={0}
              title={a.sourceName}
              aria-label={`查看 ${format(a.time, a.index, a.sourceId)}，源帧 ${a.index}${used.has(a.id) ? "，已使用" : ""}`}
              aria-pressed={selection.has(a.id)}
              onDoubleClick={() => onPreview(a)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  onPreview(a);
                }
              }}
              onPointerDown={(e) => {
                e.currentTarget.focus();
                onBegin(e, a);
              }}
              onClick={(e) => onSelect(a, e)}
              onDragStart={(e) => e.preventDefault()}
            >
              <img
                src={a.thumbUrl}
                loading="lazy"
                decoding="async"
                draggable={false}
              />
              <div>
                <span title={format(a.time, a.index, a.sourceId)}>
                  {format(a.time, a.index, a.sourceId)}
                </span>
                <small title={"源帧 " + a.index}>源帧 {a.index}</small>
                {showNames && <small title={a.sourceName}>{a.sourceName || "源视频"}</small>}
                {used.has(a.id) && <b title="当前故事版已使用">已使用</b>}
              </div>
            </div>
          ))}
        </div>
        {!assets.length && (
          <p className="tray-empty">
            {query || filter !== "all"
              ? "没有匹配的候选帧"
              : "先截取画面，再开始编排。"}
          </p>
        )}
      </div>
    </section>
  );
}
