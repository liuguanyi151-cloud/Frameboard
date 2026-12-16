import { useEffect, useRef, useState } from "react";
import type { Asset } from "./types";

// Keep a cheap, already available thumbnail on screen while the bounded
// background service prepares a screen-sized copy. Only visible cards request it.
export function AssetImage({
  asset,
  width,
  fit,
}: {
  asset: Asset;
  width: number;
  fit: "cover" | "contain";
}) {
  const image = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState({ key: "", url: "" });
  const size = width > 520 ? 1280 : 640;
  const key = `${asset.id}:${asset.file}:${size}`;
  useEffect(() => {
    let active = true;
    let requestId = "",
      revision = 0,
      shown = false;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        if (visible === shown) return;
        shown = visible;
        const serial = ++revision;
        if (requestId)
          void window.frameboard.cancelAssetView(requestId).catch(() => {});
        if (!visible) {
          setLoaded({ key: "", url: "" });
          return;
        }
        requestId = crypto.randomUUID();
        void window.frameboard
          .assetView(asset.id, size, requestId)
          .then(async (url: string | null) => {
            if (!active || serial !== revision || !url) return;
            const preview = new Image();
            preview.decoding = "async";
            preview.src = url;
            await preview.decode();
            if (active && serial === revision) setLoaded({ key, url });
          })
          .catch(() => {
            if (active && serial === revision)
              setLoaded({ key, url: asset.thumbUrl || asset.url });
          });
      },
      { rootMargin: "120px" },
    );
    if (image.current) observer.observe(image.current);
    return () => {
      active = false;
      revision++;
      observer.disconnect();
      if (requestId)
        void window.frameboard.cancelAssetView(requestId).catch(() => {});
    };
  }, [key, asset.url]);
  return (
    <img
      ref={image}
      src={loaded.key === key ? loaded.url : asset.thumbUrl || asset.url}
      decoding="async"
      loading="lazy"
      draggable={false}
      alt={`源帧 ${asset.index}`}
      style={{ objectFit: fit }}
    />
  );
}
