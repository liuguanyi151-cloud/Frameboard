import type { Source, VideoMarker } from "./types";
import { Icon } from "./Design";
import { formatTimecode } from "../desktop/timecode.mjs";

export function VideoMarkerPanel({
  markers,
  sources,
  canAdd,
  disabled,
  onAdd,
  onJump,
  onRemove,
}: {
  markers: readonly VideoMarker[];
  sources: readonly Source[];
  canAdd: boolean;
  disabled: boolean;
  onAdd: () => void;
  onJump: (marker: VideoMarker) => void;
  onRemove: (id: string) => void;
}) {
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  const rank = new Map(sources.map((source, index) => [source.id, index]));
  const ordered = [...markers].sort(
    (a, b) =>
      (rank.get(a.sourceId) ?? Infinity) - (rank.get(b.sourceId) ?? Infinity) ||
      a.index - b.index,
  );
  return (
    <section className="source-pane" aria-labelledby="marker-pane-title">
      <div className="video-drawer-heading">
        <h2 id="marker-pane-title">拉片标记</h2>
        <small className="source-pane-count">{markers.length}</small>
        <button
          type="button"
          className="marker-add"
          aria-label="标记当前帧"
          title={canAdd ? "标记当前帧" : "暂停播放并等待定位完成后可标记"}
          disabled={disabled || !canAdd}
          onClick={onAdd}
        >
          <Icon name="plus" />
        </button>
      </div>
      <div className="source-panel-content">
        {!ordered.length && (
          <p className="marker-empty">定位到想回看的画面后，点击「+」添加标记。</p>
        )}
        <ul className="video-marker-list">
          {ordered.map((marker) => {
            const source = sourceById.get(marker.sourceId);
            const timecode = formatTimecode(source, marker.time, marker.index);
            return (
              <li key={marker.id}>
                <button
                  type="button"
                  className="marker-jump"
                  disabled={!source?.available || disabled}
                  title={source?.available ? source.name : "源视频不可用"}
                  onClick={() => onJump(marker)}
                >
                  <time>{timecode}</time>
                  <span>{source?.name ?? "源视频不可用"}</span>
                </button>
                <button
                  type="button"
                  className="marker-remove"
                  aria-label={`移除 ${timecode} 的标记`}
                  title="移除此标记"
                  disabled={disabled}
                  onClick={() => onRemove(marker.id)}
                >
                  <Icon name="close" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
