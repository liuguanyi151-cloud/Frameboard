import React, { useEffect, useRef, useState } from "react";
import { PlaybackHealth } from "./playback-control.mjs";
export function PlaybackStatus({
  video,
  sessionId,
  proxy,
  active,
  onSlow,
  seekSamples,
}: {
  video: React.RefObject<HTMLVideoElement | null>;
  sessionId?: string;
  proxy: boolean;
  active: () => boolean;
  onSlow: () => void;
  seekSamples: () => number[];
}) {
  const callbacks = useRef({ active, onSlow, seekSamples });
  callbacks.current = { active, onSlow, seekSamples };
  const [status, setStatus] = useState<any>(null);
  const [seeks, setSeeks] = useState<number[]>([]);
  useEffect(() => {
    const health = new PlaybackHealth();
    setStatus(null);
    setSeeks([]);
    const timer = setInterval(() => {
      const v = video.current;
      if (!v) return;
      const quality = v.getVideoPlaybackQuality();
      const next = health.sample({
        now: performance.now(),
        active: callbacks.current.active() && !v.paused,
        seeking: v.seeking,
        hidden: document.hidden,
        ended: v.ended,
        remaining: v.duration - v.currentTime,
        mediaTime: v.currentTime,
        readyState: v.readyState,
        total: quality.totalVideoFrames,
        dropped: quality.droppedVideoFrames,
      });
      if (next) setStatus(next);
      else
        setStatus((previous: any) =>
          previous?.waiting ? { ...previous, waiting: false } : previous,
        );
      setSeeks([...callbacks.current.seekSamples()]);
      if (next?.slow && !proxy) callbacks.current.onSlow();
    }, 1000);
    return () => clearInterval(timer);
  }, [sessionId, proxy, video]);
  return (
    <details className="playback-health">
      <summary>
        播放状态 · {proxy ? "原画兼容封装" : "原片播放"}
        {status
          ? ` · ${status.waiting ? "正在等待画面" : "最近 " + status.fps.toFixed(1) + " fps"}`
          : ""}
      </summary>
      <div>
        最近呈现：{status ? status.fps.toFixed(1) + " fps" : "播放后统计"} ·
        最近一秒跳帧：{status ? (status.ratio * 100).toFixed(1) + "%" : "—"} ·
        本次预览等待：{status?.waits ?? 0} 次
      </div>
      <div>
        最近定位呈现：
        {seeks.length
          ? seeks.map((n) => Math.round(n) + " ms").join(" / ")
          : "暂无记录"}
        。统计仅用于预览诊断，帧身份仍以源索引为准。
      </div>
    </details>
  );
}
