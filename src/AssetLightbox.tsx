import { useEffect, useRef, useState } from "react";
import type { Asset } from "./types";

export function AssetLightbox({
  asset,
  timecode,
  onClose,
}: {
  asset: Asset;
  timecode: string;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const action = useRef(onClose);
  const [loaded, setLoaded] = useState(""),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    const image = new Image();
    image.decoding = "async";
    image.src = asset.url;
    setFailed(false);
    void image
      .decode()
      .then(() => {
        if (active) setLoaded(asset.url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      image.removeAttribute("src");
    };
  }, [asset.url]);
  action.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const keyboard = (e: KeyboardEvent) => {
      if (document.querySelector(".confirm-backdrop")) return;
      e.stopImmediatePropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        action.current();
      }
      if (e.key === "Tab") {
        e.preventDefault();
        close.current?.focus();
      }
    };
    window.addEventListener("keydown", keyboard, true);
    return () => {
      window.removeEventListener("keydown", keyboard, true);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      else
        document
          .querySelector<HTMLElement>(".tray-scroll")
          ?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div className="modal-backdrop" onClick={() => onClose()}>
      <div
        className="lightbox"
        role="dialog"
        aria-modal="true"
        aria-label="查看原图"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={loaded === asset.url ? asset.url : asset.thumbUrl || asset.url}
          decoding="async"
          alt={`源帧 ${asset.index}`}
          style={{
            width: Math.min(
              asset.width,
              innerWidth * 0.9,
              (innerHeight * 0.8 * asset.width) / asset.height,
            ),
            aspectRatio: `${asset.width}/${asset.height}`,
          }}
        />
        {loaded !== asset.url && (
          <small role="status">
            {failed ? "原图加载失败，暂显示缩略图" : "正在加载原图…"}
          </small>
        )}
        <p>
          {timecode} · 源解码帧 {asset.index} · {asset.width} × {asset.height}
          <button ref={close} onClick={onClose}>
            关闭
          </button>
        </p>
      </div>
    </div>
  );
}
