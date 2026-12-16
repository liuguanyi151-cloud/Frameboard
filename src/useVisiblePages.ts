import { useEffect, useRef, type RefObject } from "react";

// Report only pages near the viewport. Image URL changes do not reset scroll
// or the observer, and single-page navigation always prioritizes that page.
export function useVisiblePages(
  viewport: RefObject<HTMLDivElement | null>,
  count: number,
  current: number,
  view: string,
  onVisible?: (pages: number[]) => void,
) {
  const callback = useRef(onVisible);
  callback.current = onVisible;
  const last = useRef("");
  useEffect(() => {
    const report = (pages: number[]) => {
      const key = pages.join(",");
      if (key !== last.current) {
        last.current = key;
        callback.current?.(pages);
      }
    };
    if (!count || view === "single") {
      report([current]);
      return;
    }
    const root = viewport.current;
    if (!root) return;
    const visible = new Set<number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const n = Number((entry.target as HTMLElement).dataset.previewPage);
          if (entry.isIntersecting) visible.add(n);
          else visible.delete(n);
        }
        if (visible.size)
          report([...visible].sort((a, b) => a - b).slice(0, 32));
      },
      { root, rootMargin: "180px 0px" },
    );
    root
      .querySelectorAll("[data-preview-page]")
      .forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [viewport, count, current, view]);
}
