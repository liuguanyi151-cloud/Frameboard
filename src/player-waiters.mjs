// Cancelling a logical seek removes its timers, listeners and frame callback
// immediately. The next seek can use the same native decoder without waiting
// for a stale 1.5/15 second timeout.
export class PlayerWaiters {
  constructor() {
    this.controllers = new Set();
  }
  create() {
    const c = new AbortController();
    this.controllers.add(c);
    return c;
  }
  finish(c) {
    c.abort();
    this.controllers.delete(c);
  }
  cancel() {
    for (const c of this.controllers) c.abort();
    this.controllers.clear();
  }
}
/** @param {any} video @param {string} event @param {{signal?: AbortSignal, timeout?: number, message?: string}} options */
export function waitForMedia(
  video,
  event,
  { signal, timeout = 15000, message = "视频定位未完成" } = {},
) {
  return new Promise((resolve, reject) => {
    let timer;
    const clean = () => {
      clearTimeout(timer);
      video.removeEventListener(event, ok);
      video.removeEventListener("error", bad);
      signal?.removeEventListener("abort", abort);
    };
    const ok = () => {
        clean();
        resolve(true);
      },
      abort = () => {
        clean();
        resolve(false);
      },
      bad = () => {
        clean();
        reject(Error(message));
      };
    if (signal?.aborted) return abort();
    if (video.error) return bad();
    video.addEventListener(event, ok, { once: true });
    video.addEventListener("error", bad, { once: true });
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(bad, timeout);
  });
}
/** @param {any} video @param {number} wanted @param {{signal?: AbortSignal}} options */
export async function seekMedia(video, wanted, { signal } = {}) {
  if (signal?.aborted) return false;
  // Distinct pointer positions less than a millisecond apart can straddle
  // a frame boundary. Coalesce only the same browser media timestamp.
  const changed = Math.round(video.currentTime * 1e6) !== Math.round(wanted * 1e6);
  if (!changed && !video.seeking) return true;
  const done = waitForMedia(video, "seeked", { signal });
  // Pointer-up can confirm a seek already in progress. Do not restart it.
  if (changed) video.currentTime = wanted;
  return done;
}
/** @param {any} video @param {(metadata:any)=>boolean} accept @param {{signal?: AbortSignal, timeout?: number}} options */
export function waitForPresented(
  video,
  accept,
  { signal, timeout = 1500 } = {},
) {
  return new Promise((resolve, reject) => {
    let id = 0,
      timer,
      done = false;
    const clean = () => {
      done = true;
      clearTimeout(timer);
      if (id) video.cancelVideoFrameCallback(id);
      signal?.removeEventListener("abort", abort);
      video.removeEventListener("error", fail);
    };
    const abort = () => {
        clean();
        resolve(null);
      },
      fail = () => {
        clean();
        reject(Error("等待视频画面失败"));
      };
    const observe = () => {
      if (done) return;
      id = video.requestVideoFrameCallback((_now, metadata) => {
        if (accept(metadata)) {
          clean();
          resolve(metadata);
        } else observe();
      });
    };
    if (signal?.aborted) return abort();
    if (video.error) return fail();
    signal?.addEventListener("abort", abort, { once: true });
    video.addEventListener("error", fail, { once: true });
    timer = setTimeout(() => {
      clean();
      reject(Error("等待视频画面超时"));
    }, timeout);
    observe();
  });
}
