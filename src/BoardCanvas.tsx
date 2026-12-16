import React, { useRef } from "react";
export function PanelDivider({
  side,
  width,
  label,
  onResize,
}: {
  side: "left" | "right";
  width: number;
  label?: string;
  onResize: (n: number) => void;
}) {
  const start = useRef({ x: 0, width: 0 });
  return (
    <div
      className={"panel-divider " + side}
      role="separator"
      aria-label={
        label ?? (side === "left" ? "调整候选栏宽度" : "调整属性栏宽度")
      }
      aria-orientation="vertical"
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        start.current = { x: e.clientX, width };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          onResize(
            start.current.width +
              (e.clientX - start.current.x) * (side === "left" ? 1 : -1),
          );
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          onResize(
            width +
              (e.key === "ArrowRight" ? 10 : -10) * (side === "left" ? 1 : -1),
          );
        }
      }}
    />
  );
}
