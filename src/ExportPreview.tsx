import { Icon } from "./Design";
import React, { useEffect, useRef, useState } from "react";
import { pageScale, clampPage } from "../desktop/canvas-view.mjs";
import type { PageImage } from "./types";
import "./export-preview.css";
import { useVisiblePages } from "./useVisiblePages";

export function ExportPreview({
  pages,
  busy,
  empty,
  error,
  onRetry,
  onCandidates,
  onVisiblePages,
}: {
  pages: PageImage[];
  busy: boolean;
  empty: boolean;
  error: string;
  onRetry: () => void;
  onCandidates: () => void;
  onVisiblePages?: (pages: number[]) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [page, setPage] = useState(1);
  const [fit, setFit] = useState("page");
  const [zoom, setZoom] = useState(100);
  const [view, setView] = useState("single");
  const current = clampPage(page, pages.length);
  useVisiblePages(viewport, pages.length, current, view, onVisiblePages);
  const active = pages[current - 1];
  const scale = (pg: PageImage) =>
    pageScale(pg.width, pg.height, size.w, size.h, fit, zoom);
  const percent = active ? Math.round(scale(active) * 1000) / 10 : 100;
  const manual = (value: number) => {
    if (Number.isFinite(value)) {
      setZoom(Math.max(10, Math.min(200, value)));
      setFit("manual");
    }
  };
  useEffect(() => {
    const el = viewport.current!;
    const observer = new ResizeObserver(() =>
      setSize({ w: el.clientWidth, h: el.clientHeight }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!busy) setPage((p) => clampPage(p, pages.length));
  }, [pages.length, busy]);
  useEffect(() => {
    const el = viewport.current!;
    el.scrollLeft = 0;
    el.scrollTop =
      view === "single"
        ? 0
        : Math.max(
            0,
            (el.querySelector<HTMLElement>(`[data-export-page="${current}"]`)
              ?.offsetTop || 16) - 16,
          );
  }, [current, view, fit]);
  const shown = view === "single" ? (active ? [active] : []) : pages;
  return (
    <div className="export-preview">
      <div
        className="export-preview-viewport"
        ref={viewport}
        aria-label="故事版导出预览"
        aria-busy={busy}
      >
        {empty ? (
          <div className="canvas-empty">
            <h2>故事版还没有图片</h2>
            <p>加入候选帧后即可预览导出页面。</p>
            <button onClick={onCandidates}>前往候选帧</button>
          </div>
        ) : error ? (
          <div className="canvas-empty" role="alert">
            <h2>预览生成失败</h2>
            <p>{error}</p>
            <button onClick={onRetry}>重新生成预览</button>
          </div>
        ) : !pages.length ? (
          <div className="canvas-empty" role="status">
            正在生成精确预览…
          </div>
        ) : (
          shown.map((pg) => {
            const s = scale(pg);
            return (
              <figure
                key={pg.page}
                data-export-page={pg.page}
                data-preview-page={pg.page}
                style={{ width: pg.width * s }}
              >
                <div
                  className="export-page-image"
                  style={{ width: pg.width * s, height: pg.height * s }}
                >
                  {pg.url ? (
                    <img
                      src={pg.url}
                      alt={`故事版第 ${pg.page} 页`}
                      draggable={false}
                    />
                  ) : (
                    <div className="preview-placeholder">正在生成精确预览…</div>
                  )}
                </div>
                <figcaption
                  title={`第 ${pg.page} 页 · ${pg.width} × ${pg.height} px · ${pg.count} 张 · ${pg.empty} 个空位`}
                >
                  第 {pg.page} 页 · {pg.width} × {pg.height} px · {pg.count} 张
                  · {pg.empty} 个空位
                </figcaption>
              </figure>
            );
          })
        )}
      </div>
      <div
        className="page-toolbar export-preview-toolbar"
        aria-label="导出预览浏览工具栏"
      >
        <button
          aria-label="上一页"
          disabled={current <= 1 || !pages.length}
          onClick={() => setPage(current - 1)}
        >
          <Icon name="left" />
        </button>
        <label>
          <input
            aria-label="预览页码"
            type="number"
            min={1}
            max={Math.max(1, pages.length)}
            value={current}
            disabled={!pages.length}
            onChange={(e) =>
              setPage(clampPage(Number(e.target.value), pages.length))
            }
          />{" "}
          / {pages.length}
        </label>
        <button
          aria-label="下一页"
          disabled={current >= pages.length}
          onClick={() => setPage(current + 1)}
        >
          <Icon name="right" />
        </button>
        <select
          aria-label="预览适应方式"
          value={fit}
          onChange={(e) => setFit(e.target.value)}
        >
          <option value="page">适合整页</option>
          <option value="width">适合宽度</option>
          <option value="manual">手动缩放</option>
        </select>
        <input
          className="zoom-range"
          aria-label="预览缩放滑杆"
          type="range"
          min={10}
          max={200}
          value={Math.max(10, Math.min(200, percent))}
          onChange={(e) => manual(Number(e.target.value))}
        />
        <label>
          <input
            aria-label="预览缩放百分比"
            type="number"
            value={percent}
            min={fit === "manual" ? 10 : 0}
            max={200}
            step={1}
            onChange={(e) => manual(Number(e.target.value))}
          />
          %
        </label>
        <select
          aria-label="预览浏览方式"
          value={view}
          onChange={(e) => setView(e.target.value)}
        >
          <option value="single">单页</option>
          <option value="continuous">连续浏览</option>
        </select>
      </div>
    </div>
  );
}
