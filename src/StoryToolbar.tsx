import { Icon } from "./Design";
import React from "react";
export function StoryToolbar({
  view,
  onView,
  children,
}: {
  view: string;
  onView: (view: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="story-toolbar" aria-label="故事版编辑工具">
      <div className="story-actions">{children}</div>
      <div className="story-view-switch" role="group" aria-label="画布视图">
        <button
          aria-pressed={view === "cards"}
          aria-label="卡片编辑"
          title="卡片编辑"
          onClick={() => onView("cards")}
        >
          <Icon name="board" />
          卡片<span>编辑</span>
        </button>
        <button
          aria-pressed={view === "exact"}
          aria-label="精确预览"
          title="精确预览"
          onClick={() => onView("exact")}
        >
          <Icon name="image" />
          精确<span>预览</span>
        </button>
      </div>
    </div>
  );
}
