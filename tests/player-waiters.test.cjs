const test = require("node:test"),
  assert = require("node:assert/strict");
class Video extends EventTarget {
  constructor() {
    super();
    this.callbacks = new Map();
    this.sequence = 0;
  }
  requestVideoFrameCallback(f) {
    this.callbacks.set(++this.sequence, f);
    return this.sequence;
  }
  cancelVideoFrameCallback(id) {
    this.callbacks.delete(id);
  }
  present(time) {
    const cs = [...this.callbacks.values()];
    this.callbacks.clear();
    cs.forEach((f) => f(0, { mediaTime: time }));
  }
}
test('松手确认相同目标不会重置正在解码的定位，取消后不再写入',async()=>{
 const {seekMedia}=await import('../src/player-waiters.mjs');
 const v=new Video();let time=0,writes=0;Object.defineProperty(v,'currentTime',{get:()=>time,set:t=>{time=t;writes++;v.seeking=true;}});
 const c=new AbortController(),first=seekMedia(v,10,{signal:c.signal});c.abort();assert.equal(await first,false);
 const final=seekMedia(v,10);assert.equal(writes,1);v.seeking=false;v.dispatchEvent(new Event('seeked'));assert.equal(await final,true);
 assert.equal(await seekMedia(v,10),true);assert.equal(writes,1);
 assert.equal(await seekMedia(v,20,{signal:c.signal}),false);assert.equal(writes,1);
});
test("过期定位立即解除事件、计时器和呈现回调，新目标不等待旧超时", async () => {
  const { PlayerWaiters, waitForMedia, waitForPresented } =
    await import("../src/player-waiters.mjs");
  const { LatestPosition } = await import("../src/playback-control.mjs");
  const video = new Video(),
    pending = new PlayerWaiters(),
    calls = [],
    shown = [];
  const q = new LatestPosition(
    async (time) => {
      calls.push(time);
      const c = pending.create();
      try {
        return await waitForPresented(video, (m) => m.mediaTime === time, {
          signal: c.signal,
        });
      } finally {
        pending.finish(c);
      }
    },
    (t) => shown.push(t),
    () => {},
    () => performance.now(),
    () => pending.cancel(),
  );
  const first = q.request(1);
  await new Promise((r) => setTimeout(r, 5));
  q.invalidate();
  assert.equal(await first, null);
  assert.equal(video.callbacks.size, 0);
  const started = performance.now(),
    last = q.request(2);
  while (calls.length < 2) await new Promise((r) => setTimeout(r, 2));
  video.present(1);
  assert.equal(video.callbacks.size, 1);
  video.present(2);
  assert.equal((await last).mediaTime, 2);
  assert(performance.now() - started < 250);
  assert.deepEqual(shown, [2]);
  assert.equal(video.callbacks.size, 0);
  assert.equal(pending.controllers.size, 0);
  const c = pending.create(),
    metadata = waitForMedia(video, "loadedmetadata", { signal: c.signal });
  pending.cancel();
  assert.equal(await metadata, false);
  video.dispatchEvent(new Event("loadedmetadata"));
});
test("快速取消100次不会积累回调，失败与超时不伪报呈现成功", async () => {
  const { PlayerWaiters, waitForMedia, waitForPresented } =
    await import("../src/player-waiters.mjs");
  const p = new PlayerWaiters(),
    v = new Video();
  for (let i = 0; i < 100; i++) {
    const c = p.create(),
      a = waitForPresented(v, () => true, { signal: c.signal }),
      b = waitForMedia(v, "seeked", { signal: c.signal });
    p.cancel();
    assert.equal(await a, null);
    assert.equal(await b, false);
    assert.equal(v.callbacks.size, 0);
  }
  await assert.rejects(
    waitForPresented(v, () => true, { timeout: 5 }),
    /超时/,
  );
  assert.equal(v.callbacks.size, 0);
  const bad = waitForPresented(v, () => true);
  v.dispatchEvent(new Event("error"));
  await assert.rejects(bad, /失败/);
});

test("相隔不足 1 ms 的指针落点跨越帧边界时重新定位", async () => {
  const { seekMedia } = await import("../src/player-waiters.mjs");
  const video = new Video();
  video.currentTime = 20.7;
  const done = seekMedia(video, 20.69954);
  assert.equal(video.currentTime, 20.69954);
  video.dispatchEvent(new Event("seeked"));
  assert.equal(await done, true);
});
