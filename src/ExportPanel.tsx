import React from "react";
import { Icon } from "./Design";
import type { Board } from "./types";

export function ExportPanel({
  active,
  board,
  images,
  count,
  onMode,
  onChange,
  choose,
  open,
  action,
  execute,
  blocked,
  children,
}: {
  active: boolean;
  board: Board;
  images: boolean;
  count: number;
  onMode: (images: boolean) => void;
  onChange: (settings: Partial<Board["export"]>) => void;
  choose: () => void;
  open: () => void;
  action: { label: string; disabled: boolean };
  execute: () => void;
  blocked: boolean;
  children: React.ReactNode;
}) {
  if (!active) return <>{children}</>;
  const { format, quality, scale = 1, originals, dir } = board.export;
  return (
    <section className="export-settings" aria-label="导出设置">
      <div className="export-options">
        <h3>导出设置</h3>
        <div className="candidate-filters" role="group" aria-label="导出内容">
          <button
            className={!images ? "active" : ""}
            aria-pressed={!images}
            onClick={() => onMode(false)}
          >
            故事版
          </button>
          <button
            className={images ? "active" : ""}
            aria-pressed={images}
            disabled={!count}
            title={count ? "导出选中的候选帧" : "请先在候选区选择图片"}
            onClick={() => onMode(true)}
          >
            选中单帧 · {count}
          </button>
        </div>
        <label className="field">
          文件格式
          <select
            value={format}
            onChange={(e) => onChange({ format: e.target.value })}
          >
            <option value="png">PNG · 无损图像</option>
            <option value="jpg">JPG · 较小文件</option>
          </select>
        </label>
        {format === "jpg" && (
          <label className="field">
            JPG 质量 {quality}
            <input
              type="range"
              min={1}
              max={100}
              value={quality}
              onChange={(e) => onChange({ quality: +e.target.value })}
            />
          </label>
        )}
        {images ? (
          <label className="field">
            单帧缩放
            <select
              value={scale}
              onChange={(e) => onChange({ scale: +e.target.value })}
            >
              <option value={1}>100% · 原始显示分辨率</option>
              <option value={0.5}>50%</option>
              <option value={0.25}>25%</option>
            </select>
          </label>
        ) : (
          <>
            <div className="export-size">
              <span>故事版宽度</span>
              <strong>{board.layout.width} px</strong>
            </div>
            <label className="check-field">
              <input
                type="checkbox"
                checked={originals}
                onChange={(e) => onChange({ originals: e.target.checked })}
              />
              配套导出原图
            </label>
            <details className="export-layout">
              <summary>调整画布排版</summary>
              {children}
            </details>
          </>
        )}
      </div>
      <div className="export-execute">
        <div className="export-location">
          输出目录
          <button disabled={!dir} onClick={open} title="打开输出文件夹">
            <Icon name="folder" />
            打开文件夹
          </button>
        </div>
        <button
          className="directory"
          aria-label="选择输出文件夹"
          disabled={blocked}
          onClick={choose}
          title={dir || "选择输出文件夹"}
        >
          <span dir="auto">{dir || "选择输出文件夹…"}</span>
          <Icon name="more" />
        </button>
        <button
          className="primary full"
          disabled={action.disabled}
          onClick={execute}
        >
          <Icon name="export" />
          {action.label}
        </button>
        <small>
          {dir ? "重名文件自动编号，保留已有文件" : "点击导出后可选择保存位置"}
        </small>
      </div>
    </section>
  );
}
