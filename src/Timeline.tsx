import { captureMarks, frameLabels } from "./media-layout.mjs";
import "./timeline.css";
import { Icon } from "./Design";
import { useEffect, useRef, useState, useMemo, type ReactNode } from "react";
import type { Source, Asset } from "./types";
import { formatTimecode, rateLabel } from "../desktop/timecode.mjs";
import { timelineAssets } from "./timeline-assets.mjs";
import { cutLabels, type ShotCut } from "./ShotReview";
export function Timeline({
  source,
  time,
  frameTime,
  frameIndex,
  range,
  assets,
  transport,
  positionEntry,
  onScrub,
  onStep,
  onRange,
  shotCuts,
  selectedCut,
  onShotCut,
}: {
  source: Source;
  time: number;
  frameTime?: number;
  frameIndex?: number;
  range: number[];
  assets: Asset[];
  transport: ReactNode;
  positionEntry: ReactNode;
  onStep: (delta: number) => void;
  onScrub: (time: number, final: boolean) => void;
  onRange: (r: number[]) => void;
  shotCuts?: ShotCut[];
  selectedCut?: number | null;
  onShotCut: (index: number) => void;
}) {
  const tc = (t: number, index?: number) => formatTimecode(source, t, index);
  const [zoom, setZoom] = useState(1),
    [left, setLeft] = useState(0),
    [width, setWidth] = useState(500),
    [ticks, setTicks] = useState<{ index: number; time: number }[]>([]);
  const viewport = useRef<HTMLDivElement>(null),
    drag = useRef<"head" | "in" | "out" | null>(null),
    pendingRange = useRef(range);
  const duration = Math.max(0.001, source.duration),
    span = duration / zoom,
    px = width / span;
  const thumbnails = useMemo(
    () => timelineAssets(assets, source.id, left, span, width),
    [assets, source.id, left, span, width],
  );
  const markers = useMemo(
    () => captureMarks(assets, source.id, left, span, px),
    [assets, source.id, left, span, px],
  );
  const visibleShots = useMemo(() => {
    const slots = new Map<number, ShotCut>();
    const spans: ShotCut[] = [];
    for (const cut of shotCuts ?? []) {
      if (
        cut.startTime !== undefined &&
        cut.endTime !== undefined &&
        cut.endTime > left &&
        cut.startTime < left + span
      )
        spans.push(cut);
      if (cut.time < left || cut.time > left + span) continue;
      // Keep markers legible in the overview. Zooming exposes individual cuts.
      const slot = Math.floor(((cut.time - left) * px) / 9);
      if (!slots.has(slot) || cut.index === selectedCut) slots.set(slot, cut);
    }
    return { markers: [...slots.values()], spans };
  }, [shotCuts, selectedCut, left, span, px]);
  const [workRange, setWorkRange] = useState(range);
  useEffect(() => {
    setWorkRange(range);
    pendingRange.current = range;
  }, [range[0], range[1]]);
  useEffect(() => {
    const ro = new ResizeObserver((e) => setWidth(e[0].contentRect.width));
    if (viewport.current) ro.observe(viewport.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    setZoom(1);
    setLeft(0);
  }, [source.id]);
  useEffect(() => {
    let active = true;
    if (source.indexState === "ready" && span < 20)
      window.frameboard
        .frameTicks(source.sessionId, left, left + span)
        .then((v: { index: number; time: number }[]) => {
          if (active) setTicks(v);
        })
        .catch(() => {});
    else setTicks([]);
    return () => {
      active = false;
    };
  }, [source.sessionId, source.indexState, left, span]);
  const adjustZoom = (
    value: number,
    anchor = Math.max(0, Math.min(1, (time - left) / span)),
  ) => {
    const z = Math.max(1, Math.min(2048, value));
    setLeft(
      Math.max(
        0,
        Math.min(
          duration - duration / z,
          left + span * anchor - (duration / z) * anchor,
        ),
      ),
    );
    setZoom(z);
  };
  const pan = (delta: number) => {
    setLeft((current) =>
      Math.max(0, Math.min(duration - span, current + delta)),
    );
  };
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey)
        adjustZoom(
          zoom * (e.deltaY > 0 ? 0.8 : 1.25),
          (e.clientX - el.getBoundingClientRect().left) / width,
        );
      else pan((e.deltaX || e.deltaY) / px);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoom, left, width, duration]);
  const step =
    [
      0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30,
      60, 120, 300, 600, 1800, 3600,
    ].find((s) => s * px >= 80) || 7200;
  const majors = [];
  for (
    let t = Math.ceil(left / step) * step;
    t <= Math.min(duration, left + span);
    t += step
  )
    majors.push(t);
  const position = (t: number) => (t - left) * px;
  const point = (e: React.PointerEvent) =>
    Math.max(
      0,
      Math.min(
        duration,
        left + (e.clientX - e.currentTarget.getBoundingClientRect().left) / px,
      ),
    );
  const hover = useRef<HTMLOutputElement>(null);
  const move = (e: React.PointerEvent, final = false) => {
    const t = point(e);
    if (drag.current === "head") onScrub(t, final);
    else if (drag.current) {
      const r = [...pendingRange.current];
      r[drag.current === "in" ? 0 : 1] =
        drag.current === "in"
          ? Math.min(t, r[1] - 0.001)
          : Math.max(t, r[0] + 0.001);
      pendingRange.current = r;
      setWorkRange(r);
      if (final) onRange(r);
    }
  };
  return (
    <div className="pro-timeline">
      <div className="timeline-tools">
        <div className="clock-readout">
          <strong>{tc(frameTime ?? time, frameIndex)}</strong>
          <small>
            {frameIndex === undefined
              ? "—"
              : String(frameIndex).padStart(5, "0")}
            （{rateLabel(source)}）
          </small>
        </div>
        {transport}
        {positionEntry}
        <div className="timeline-zoom" role="group" aria-label="时间轴缩放">
          <button
            title="缩小时间轴"
            aria-label="缩小时间轴"
            disabled={zoom === 1}
            onClick={() => adjustZoom(zoom / 2)}
          >
            <Icon name="minus" />
          </button>
          <button
            title="放大时间轴"
            aria-label="放大时间轴"
            disabled={zoom === 2048}
            onClick={() => adjustZoom(zoom * 2)}
          >
            <Icon name="plus" />
          </button>
          <button
            onClick={() => {
              setZoom(1);
              setLeft(0);
            }}
          >
            适合全片
          </button>
        </div>
      </div>
      <div className="timeline-track-shell">
        <div
          ref={viewport}
          className="time-ruler"
          role="slider"
          tabIndex={0}
          aria-label="视频时间轴"
          aria-description="左右键逐帧。放大后可用滚轮或 Page Up、Page Down 浏览。Ctrl 加滚轮缩放。"
          title="滚轮横移 · Ctrl＋滚轮缩放"
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={time}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              e.stopPropagation();
              onStep(e.key === "ArrowLeft" ? -1 : 1);
            } else if (e.key === "PageUp" || e.key === "PageDown") {
              e.preventDefault();
              e.stopPropagation();
              pan((e.key === "PageUp" ? -1 : 1) * span * 0.8);
            }
          }}
          onPointerDown={(e) => {
            e.currentTarget.focus();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current =
              ((e.target as HTMLElement).dataset.handle as any) || "head";
            move(e);
          }}
          onPointerMove={(e) => {
            if (drag.current) move(e);
            else if (hover.current) {
              const t = point(e);
              hover.current.style.left =
                Math.max(46, Math.min(width - 46, position(t))) + "px";
              hover.current.textContent = source.vfr
                ? t.toFixed(3) + " s"
                : tc(t);
            }
          }}
          onPointerUp={(e) => {
            if (drag.current) move(e, true);
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
            onScrub(time, true);
          }}
        >
          <output ref={hover} aria-hidden="true" className="ruler-hint" />
          {!ticks.length && (
            <div
              className="minor-ticks"
              style={{
                backgroundSize: (step * px) / 5 + "px 100%",
                backgroundPositionX: position(0) + "px",
              }}
            />
          )}
          {(span < 3 && ticks.length
            ? frameLabels(ticks, left, px, width)
            : majors
                .filter((t) => position(t) <= width - 76)
                .map((time) => ({
                  time,
                  index:
                    ticks.find((f) => f.time === time)?.index ??
                    (source.vfr
                      ? source.timecodeStarts?.[Math.floor(time)]
                      : undefined),
                }))
          ).map(({ time: t, index }) => (
            <div key={t} className="major-tick" style={{ left: position(t) }}>
              <span>{tc(t, index)}</span>
            </div>
          ))}
          {ticks.map((f, i) => (
            <i
              key={f.index}
              className="frame-tick"
              title={`源帧 ${f.index} · ${tc(f.time, f.index)}`}
              style={{ left: position(f.time) }}
            >
              {i < ticks.length - 1 &&
              (ticks[i + 1].time - f.time) * px > 40 ? (
                <small>{f.index}</small>
              ) : null}
            </i>
          ))}
          <div className="video-track">
            <div className="track-thumbnails" aria-hidden="true">
              {thumbnails.map(({ asset: a, x, width: w }: any) => (
                <img
                  key={source.sessionId + ":" + a.id}
                  src={a.thumbUrl}
                  alt=""
                  loading="lazy"
                  draggable={false}
                  style={{ left: x, width: w }}
                  onError={(e) => {
                    e.currentTarget.style.visibility = "hidden";
                  }}
                />
              ))}
            </div>
            <span>V1</span>
            <span>{source.name}</span>
          </div>
          <div
            className="work-range"
            style={{
              left: position(workRange[0]),
              width: (workRange[1] - workRange[0]) * px,
            }}
          />
          {(["in", "out"] as const).map((h, i) => (
            <div
              key={h}
              data-handle={h}
              title={i ? "拖动出点" : "拖动入点"}
              className={"range-handle " + h}
              style={{
                left: Math.max(0, Math.min(width - 9, position(workRange[i]))),
              }}
            >
              {i ? "O" : "I"}
            </div>
          ))}
          {markers.map((a) => (
            <i
              key={a.id}
              className="capture-marker"
              title={tc(a.time, a.index)}
              style={{
                left: Math.max(3, Math.min(width - 3, position(a.time))),
              }}
            />
          ))}
          <div className="playhead" style={{ left: position(time) }}>
            <b />
          </div>
        </div>
        {(visibleShots.markers.length > 0 || visibleShots.spans.length > 0) && (
          <div className="timeline-shots" aria-label="镜头切点">
            {visibleShots.spans.map((cut) => (
              <span
                key={cut.index}
                className="shot-transition"
                aria-hidden="true"
                style={{
                  left: Math.max(0, position(cut.startTime!)),
                  width:
                    Math.min(width, position(cut.endTime!)) -
                    Math.max(0, position(cut.startTime!)),
                }}
              />
            ))}
            {visibleShots.markers.map((cut) => (
              <button
                key={cut.index}
                type="button"
                tabIndex={-1}
                className="shot-cut-marker"
                aria-pressed={selectedCut === cut.index}
                aria-label={`${cutLabels[cut.kind]} ${tc(cut.time, cut.index)}`}
                title={`${cutLabels[cut.kind]} · ${tc(cut.time, cut.index)}`}
                style={{
                  left: Math.max(4, Math.min(width - 4, position(cut.time))),
                }}
                onClick={() => onShotCut(cut.index)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
