import { useMemo } from "react";
import type { Source, Asset } from "./types";
import { Icon } from "./Design";
import { rateLabel, formatTimecode } from "../desktop/timecode.mjs";

export function VideoSourcePanel({
  source,
  sources,
  assets,
  onImport,
  onActivate,
  onRelink,
  disabled,
}: {
  source: Source | null;
  sources: Source[];
  assets: Asset[];
  onImport: () => void;
  onActivate: (id: string) => void;
  onRelink: (id: string) => void;
  disabled: boolean;
}) {
  const thumbnails = useMemo(() => {
    const result = new Map<string, string>();
    for (const asset of assets) {
      if (asset.thumbUrl && !result.has(asset.sourceId))
        result.set(asset.sourceId, asset.thumbUrl);
    }
    return result;
  }, [assets]);

  return (
    <section className="source-pane" aria-labelledby="source-pane-title">
      <div className="video-drawer-heading">
        <h2 id="source-pane-title">素材库</h2>
        <small className="source-pane-count">{sources.length}</small>
      </div>
      <div className="source-panel-content">
        <button
          type="button"
          className="source-import"
          aria-label="导入视频"
          disabled={disabled}
          onClick={onImport}
        >
          <span className="source-import-icon"><Icon name="plus" /></span>
          <strong>导入视频</strong>
          <small>从本机选择或拖入视频</small>
        </button>
        {sources.length > 0 && (
          <>
            <h3>项目视频</h3>
            <div className="source-library" role="list" aria-label="项目视频素材">
              {sources.map((s) => {
                const active = source?.id === s.id;
                const thumb = thumbnails.get(s.id) || s.thumbnailUrl;
                const duration = s.endTimecode || formatTimecode(s, s.duration);
                return (
                  <div
                    key={s.id}
                    className={"source-library-item" + (active ? " active" : "")}
                    role="listitem"
                    aria-current={active ? "true" : undefined}
                    tabIndex={0}
                    draggable
                    data-source-id={s.id}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("application/x-frameboard-source", s.id);
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    onDoubleClick={() => onActivate(s.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && e.target === e.currentTarget) {
                        e.preventDefault();
                        onActivate(s.id);
                      }
                    }}
                    title={s.name + " · 双击加载或拖到预览区"}
                  >
                    <div className="source-thumb">
                      {thumb ? (
                        <img src={thumb} draggable={false} alt="" />
                      ) : (
                        <Icon name="video" />
                      )}
                    </div>
                    <div className="source-item-info">
                      <strong>{s.name}</strong>
                      <small>{duration} · {rateLabel(s)}</small>
                      <small className="source-item-status">
                        {active ? "当前视频 · " : ""}
                        {!s.available
                          ? "源文件不可用"
                          : s.indexState === "ready"
                            ? "精确帧就绪"
                            : s.indexState === "loading"
                              ? "准备帧索引"
                              : s.hashState === "loading"
                                ? "验证指纹中"
                                : "等待加载"}
                      </small>
                    </div>
                    {!s.available && (
                      <button
                        type="button"
                        disabled={disabled}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRelink(s.id);
                        }}
                      >
                        重新定位
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {source && (
          <details className="source-details" open>
            <summary>当前视频信息</summary>
            <dl>
              <div><dt>分辨率</dt><dd>{source.width} × {source.height}</dd></div>
              <div>
                <dt>帧率 / 帧数</dt>
                <dd>{rateLabel(source)}{source.frameCount ? ` · ${source.frameCount.toLocaleString()} 帧` : ""}</dd>
              </div>
              <div><dt>视频编码</dt><dd>{source.codec.toUpperCase()}</dd></div>
              {source.audioTrack !== undefined && (
                <div>
                  <dt>音频轨道</dt>
                  <dd>
                    {source.audioTrack
                      ? `${source.audioTrack.codec.toUpperCase()} · ${source.audioTrack.channels} 声道`
                      : "无"}
                  </dd>
                </div>
              )}
              <div><dt>文件大小</dt><dd>{(source.size / 1048576).toFixed(1)} MB</dd></div>
              <div><dt>文件位置</dt><dd className="source-path" title={source.path}>{source.path}</dd></div>
            </dl>
          </details>
        )}
      </div>
    </section>
  );
}
