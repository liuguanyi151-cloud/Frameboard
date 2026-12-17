import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
const paths: Record<string, string> = {
  trash: "M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  capture:
    "M3 9V5h5m8 0h5v4M3 15v4h5m8 0h5v-4 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z",
  addBoard: "M12 20H3V4h18v8M3 10h18M9 4v16M18 14v8M14 18h8",
  send: "M12 20V4m-7 7 7-7 7 7",
  expand: "M3 9V4h6m6 0h6v5M3 15v5h6m6 0h6v-5",
  minus: "M5 12h14",
  layers: "M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
  check: "M5 12l4 4L19 6",
  jump: "M6 18 18 6M6 6h12v12",
  image: "M3 4h18v16H3zM3 16l6-6 6 6 3-3 3 3M16 8h.1",
  settings:
    "M3 6h5m4 0h9M3 12h11m4 0h3M3 18h4m4 0h10M8 4v4h4V4zM14 10v4h4v-4zM7 16v4h4v-4z",
  ratio: "M2 5h20v14H2zM6 12v3h3m6-6h3v3",
  type: "M4 7V4h16v3m-8-3v16m-4 0h8",
  color: "M12 3C8 8 5 11 5 14a7 7 0 0 0 14 0c0-3-3-6-7-11ZM9 14q0 3 3 3",
  ruler: "m3 15 12-12 6 6-12 12zM6 12l3 3m0-6 2 2m1-5 3 3",
  refresh: "M20 10a8 8 0 1 0-1 6M20 4v6h-6",
  folder: "M3 6h7l2 2h9v11H3z",
  assistant: "M3 4h18v13H10l-5 4v-4H3zM7 9h10M7 12h6",
  bookmark: "M6 4h12v16l-6-4-6 4z",
  plus: "M12 5v14 M5 12h14",
  close: "M6 6l12 12 M18 6L6 18",
  video: "M2 5h20v14H2zM10 9l5 3-5 3z",
  board: "M3 3h18v18H3z M3 10h18 M10 3v18",
  export: "M12 16V3 M7 8l5-5 5 5 M4 13v8h16v-8",
  save: "M4 3h13l4 4v14H3V3z M7 3v6h9V3 M7 21v-8h10v8",
  more: "M12 4v1 M12 11v1 M12 18v1",
  undo: "M9 5L3 11l6 6 M3 11h11a7 7 0 017 7",
  redo: "M15 5l6 6-6 6 M21 11H10a7 7 0 00-7 7",
  edit: "M4 16l12-12 4 4L8 20H4z",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  chevron: "M6 9l6 6 6-6",
  "panel-collapse": "M9 5l7 7-7 7 M21 4v16",
  "panel-expand": "M15 5l-7 7 7 7 M3 4v16",
  search: "M10 3a7 7 0 100 14 7 7 0 000-14 M15 15l6 6",
  play: "M8 4l12 8-12 8z",
  pause: "M8 4v16 M16 4v16",
  previous: "M5 4v16 M19 5L8 12l11 7z",
  next: "M19 4v16 M5 5l11 7-11 7z",
};
export function Icon({ name }: { name: string }) {
  return (
    <svg
      className="ui-icon"
      data-icon={name}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] || paths.board} />
    </svg>
  );
}
export function IconButton({
  icon,
  label,
  shortcut,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: string;
  label: string;
  shortcut?: string;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const show = (e: React.SyntheticEvent<HTMLButtonElement>) =>
    setAnchor(e.currentTarget.getBoundingClientRect());
  const hide = () => setAnchor(null);
  return (
    <button
      type="button"
      aria-label={label}
      onPointerEnter={show}
      onFocus={(e) => {
        if (e.currentTarget.matches(":focus-visible")) show(e);
      }}
      onPointerDown={hide}
      onPointerLeave={hide}
      onBlur={hide}
      onKeyDown={hide}
      {...props}
    >
      <Icon name={icon} />
      {anchor &&
        createPortal(
          <span
            className="tool-hint"
            role="tooltip"
            style={{
              left: Math.max(
                8,
                Math.min(
                  innerWidth - 184,
                  anchor.left < 48 ? anchor.right + 8 : anchor.left - 12,
                ),
              ),
              top: Math.min(
                innerHeight - 38,
                anchor.left < 48 ? anchor.top : anchor.bottom + 6,
              ),
            }}
          >
            {label}
            {shortcut && <kbd>{shortcut}</kbd>}
          </span>,
          document.body,
        )}
    </button>
  );
}
export function Menu({
  label,
  children,
  caption,
  disabled = false,
}: {
  label: string;
  children: React.ReactNode;
  caption?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    popup = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!open || !trigger.current || !popup.current) return;
    const r = trigger.current.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = popup.current;
    const below = r.bottom + 4;
    setPosition({
      left: Math.max(8, Math.min(innerWidth - w - 8, r.right - w)),
      top: Math.max(8, below + h <= innerHeight - 8 ? below : r.top - h - 4),
    });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (
        !popup.current?.contains(e.target as Node) &&
        !trigger.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  return (
    <div
      className="menu-root"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <button
        ref={trigger}
        disabled={disabled}
        className={caption ? "menu-caption" : undefined}
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {caption || <Icon name="more" />}
      </button>
      {open &&
        createPortal(
          <div
            ref={popup}
            className="menu-popup"
            style={{
              position: "fixed",
              left: position.left,
              top: position.top,
              right: "auto",
              bottom: "auto",
              zIndex: "var(--z-menu)",
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
            }}
          >
            {children}
          </div>,
          document.body,
        )}
    </div>
  );
}
export function AppHeader({
  tab,
  setTab,
  status,
  disabled,
  onSave,
  undo,
  redo,
  canUndo,
  canRedo,
  exportButton,
}: {
  tab: string;
  setTab: (s: string) => void;
  status: string;
  disabled: boolean;
  onSave: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  exportButton: {label:string;disabled:boolean;execute:()=>void};
}) {
  return (
    <header className="app-header">
      <nav className="workspace-nav">
        {[
          ["video", "视频与抽帧"],
          ["board", "故事版编辑"],
          ["export", "导出"],
        ].map(([id, label]) => (
          <button
            key={id}
            aria-current={tab === id ? "page" : undefined}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            <Icon name={id} />
            {label}
          </button>
        ))}
      </nav>
      <div className="header-actions">
        <span className="save-state" title={status}>
          {status}
        </span>
        <IconButton
          icon="undo"
          label="撤销"
          shortcut="Ctrl+Z"
          disabled={!canUndo}
          onClick={undo}
        />
        <IconButton
          icon="redo"
          label="重做"
          shortcut="Ctrl+Shift+Z"
          disabled={!canRedo}
          onClick={redo}
        />
        <IconButton
          icon="save"
          label="保存项目"
          shortcut="Ctrl+S"
          disabled={disabled}
          onClick={onSave}
        />
        <button className="primary" data-preview={tab !== "export"} disabled={exportButton.disabled}
          onClick={exportButton.execute}>
          <Icon name="export" />
          {exportButton.label}
        </button>
      </div>
    </header>
  );
}
export function PropertyGroup({
  title,
  advanced = false,
  children,
}: {
  title: string;
  advanced?: boolean;
  children: React.ReactNode;
}) {
  const key = "fb.group." + title;
  const [open, setOpen] = useState(() => {
    try {
      const s = localStorage.getItem(key);
      return s === null ? !advanced : s === "true";
    } catch {
      return !advanced;
    }
  });
  return (
    <section className="property-group">
      <button
        className="group-heading"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          try {
            localStorage.setItem(key, String(!open));
          } catch {}
        }}
      >
        <Icon
          name={
            (
              {
                画面比例: "ratio",
                尺寸与间距: "ruler",
                颜色与字体: "color",
                文字显示: "type",
              } as Record<string, string>
            )[title] || "board"
          }
        />
        {title}
        <Icon name="chevron" />
      </button>
      {open && <div className="group-body">{children}</div>}
    </section>
  );
}
