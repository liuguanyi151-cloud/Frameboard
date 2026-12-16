const test = require("node:test"),
  assert = require("node:assert/strict");
const sample = (overrides = {}) => ({
  now: 0,
  active: true,
  seeking: false,
  hidden: false,
  ended: false,
  remaining: 10,
  mediaTime: 0,
  readyState: 4,
  total: 0,
  dropped: 0,
  ...overrides,
});
test("continuous playback: two unhealthy windows trigger proxy, recovered window resets streak", async () => {
  const { PlaybackHealth } = await import("../src/playback-control.mjs");
  const h = new PlaybackHealth();
  assert.equal(h.sample(sample()), null);
  assert.equal(
    h.sample(sample({ now: 1000, total: 30, dropped: 6, mediaTime: 1 })).slow,
    false,
  );
  assert.equal(
    h.sample(sample({ now: 2000, total: 60, dropped: 12, mediaTime: 2 })).slow,
    true,
  );
  assert.equal(
    h.sample(sample({ now: 3000, total: 90, dropped: 12, mediaTime: 3 })).slow,
    false,
  );
  assert.equal(
    h.sample(sample({ now: 4000, total: 120, dropped: 18, mediaTime: 4 })).slow,
    false,
  );
});
test("buffer starvation triggers once per wait episode; sparse buffered VFR holds do not", async () => {
  const { PlaybackHealth } = await import("../src/playback-control.mjs");
  const h = new PlaybackHealth();
  h.sample(sample());
  const a = h.sample(sample({ now: 1000, readyState: 2 }));
  assert(a.slow);
  assert.equal(a.waits, 1);
  assert.equal(h.sample(sample({ now: 2000, readyState: 2 })).waits, 1);
  assert.equal(h.sample(sample({ now: 3000, readyState: 4 })).slow, false);
  assert.equal(h.sample(sample({ now: 4000, readyState: 2 })).waits, 2);
});
test("pause, seek, hidden window, end and counter reset cannot trigger automatic transcode", async () => {
  const { PlaybackHealth } = await import("../src/playback-control.mjs");
  for (const extra of [
    { active: false },
    { seeking: true },
    { hidden: true },
    { ended: true },
    { remaining: 0.1 },
  ]) {
    const h = new PlaybackHealth();
    h.sample(sample());
    assert.equal(
      h.sample(sample({ now: 1000, readyState: 2, ...extra })),
      null,
    );
    assert.equal(h.sample(sample({ now: 2000 })), null);
  }
  const h = new PlaybackHealth();
  h.sample(sample({ total: 100 }));
  assert.equal(h.sample(sample({ now: 1000, total: 0 })), null);
});
test("latest drag target replaces pending waiter without accumulating thousands of promises", async () => {
  const { LatestPosition } = await import("../src/playback-control.mjs");
  let release;
  const q = new LatestPosition(
    () => new Promise((r) => (release = r)),
    () => {},
    () => {},
  );
  q.request(0);
  for (let i = 1; i <= 1000; i++) q.request(i);
  assert.equal(q.waiters.size, 2);
  q.invalidate();
  release();
  await new Promise((r) => setTimeout(r, 1));
  assert.equal(q.waiters.size, 0);
});
