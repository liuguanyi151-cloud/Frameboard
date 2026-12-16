import type { ReactNode } from "react";
import { Icon, IconButton } from "./Design";
import "./video-sidebar.css";

const panels = [
  { id: "library", icon: "folder", label: "素材库" },
  { id: "assistant", icon: "assistant", label: "AI 拉片助手" },
  { id: "markers", icon: "bookmark", label: "拉片标记" },
] as const;

export type VideoPanel = (typeof panels)[number]["id"];

export function VideoSidebar({
  active,
  collapsed,
  onSelect,
  onToggle,
  divider,
  ...content
}: Record<VideoPanel, ReactNode> & {
  active: VideoPanel;
  collapsed: boolean;
  onSelect: (panel: VideoPanel) => void;
  onToggle: () => void;
  divider: ReactNode;
}) {
  const toggleLabel = collapsed ? "展开左侧面板" : "收起左侧面板";
  return (
    <aside
      className={"video-source-panel" + (collapsed ? " source-collapsed" : "")}
      aria-label="视频工作区侧栏"
    >
      <div className="video-side-rail" role="group" aria-label="左侧面板">
        {panels.map(({ id, icon, label }) => (
          <IconButton
            icon={icon}
            label={label}
            key={id}
            aria-expanded={!collapsed && active === id}
            aria-controls={`video-panel-${id}`}
            onClick={() => onSelect(id)}
          />
        ))}
        <button
          type="button"
          className="video-side-toggle"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={!collapsed}
          aria-controls={`video-panel-${active}`}
          onClick={onToggle}
        >
          <Icon name={collapsed ? "panel-collapse" : "panel-expand"} />
        </button>
      </div>
      {panels.map(({ id }) => {
        const visible = !collapsed && active === id;
        return (
          <div
            className="video-side-drawer"
            id={`video-panel-${id}`}
            hidden={!visible}
            key={id}
          >
            {visible && content[id]}
          </div>
        );
      })}
      {!collapsed && divider}
    </aside>
  );
}
