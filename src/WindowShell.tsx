import React, { useEffect, useRef, useState } from "react";
import brand from "../resources/brand.svg";
import "./window-shell.css";
export type ShellCommand = {
  id: string;
  label: string;
  shortcut?: string;
  disabled?: boolean;
};
export function WindowShell({
  menus,
  execute,
  onOpenChange,
  children,
}: {
  menus: ShellCommand[][];
  execute: (id: string, target?: HTMLElement | null) => void;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const [state, setState] = useState({
      title: "镜序 Frameboard",
      focused: true,
    }),
    [open, setOpen] = useState(-1);
  const root = useRef<HTMLDivElement>(null),
    previous = useRef<HTMLElement | null>(null);
  const labels = ["文件", "编辑", "视图", "帮助"];
  function close(restore = true) {
    setOpen(-1);
    onOpenChange(false);
    if (restore) previous.current?.focus();
  }
  function show(i: number) {
    if (open < 0) previous.current = document.activeElement as HTMLElement;
    setOpen(i);
    onOpenChange(true);
  }
  useEffect(() => {
    let active = true;
    window.frameboard.windowInfo().then((s: any) => {
      if (active) setState(s);
    });
    const off = window.frameboard.onEvent((s: any) => {
      if (s.type === "window") setState(s);
    });
    return () => {
      active = false;
      off();
    };
  }, []);
  useEffect(() => {
    if (open >= 0)
      root.current
        ?.querySelector<HTMLElement>(
          '.shell-popup [role="menuitem"]:not(:disabled)',
        )
        ?.focus();
  }, [open]);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (open >= 0 && !(e.target as HTMLElement).closest('.shell-menubar,.application-menu')) close(false);
    };
    const key = (e: KeyboardEvent) => {
      const alt = "fevh".indexOf(e.key.toLowerCase());
      if (e.altKey && !e.ctrlKey && alt >= 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        show(alt);
        return;
      }
      if (open < 0) return;
      e.stopImmediatePropagation();
      if (e.key === "Escape" || e.key === "Alt" || e.key === "Tab") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        show((open + (e.key === "ArrowRight" ? 1 : 3)) % 4);
        return;
      }
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        const items = [
          ...root.current!.querySelectorAll<HTMLButtonElement>(
            '.shell-popup [role="menuitem"]:not(:disabled)',
          ),
        ];
        const index = items.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const next =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : (index + (e.key === "ArrowDown" ? 1 : items.length - 1)) %
                items.length;
        items[next]?.focus();
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        (document.activeElement as HTMLButtonElement)?.click();
      }
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", key, true);
    };
  });
  const text = previous.current?.matches(
    'input,textarea,[contenteditable="true"]',
  );
  return (
    <div
      className={"window-shell" + (state.focused ? "" : " inactive")}
      ref={root}
    >
      <div className="window-safe">
        <button className="application-menu" aria-label="应用菜单" title="应用菜单 · Alt+F" aria-expanded={open >= 0} onPointerDown={(e)=>e.preventDefault()} onClick={()=>open>=0?close():show(0)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
        </button>
        <img className="shell-logo" src={brand} alt="镜序" />
        <div className="shell-menubar" role="menubar" hidden={open < 0}>
          {labels.map((label, i) => (
            <div className="shell-menu" key={label}>
              <button
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={open === i}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => (open === i ? close() : show(i))}
                onMouseEnter={() => {
                  if (open >= 0 && open !== i) show(i);
                }}
              >
                {label}
              </button>
              {open === i && (
                <div role="menu" className="shell-popup">
                  {menus[i].map((item) => (
                    <button
                      key={item.id}
                      role="menuitem"
                      disabled={
                        text && ["undo", "redo"].includes(item.id)
                          ? false
                          : item.disabled
                      }
                      onClick={() => {
                        const target = previous.current;
                        close();
                        execute(item.id, target);
                      }}
                    >
                      <span>{item.label}</span>
                      <kbd>{item.shortcut}</kbd>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="window-project" title={state.title}>
          {state.title.replace(/ — 镜序 Frameboard$/, "")}
        </div>
        {children}
      </div>
    </div>
  );
}
