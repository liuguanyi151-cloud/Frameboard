const test = require("node:test"),
  assert = require("node:assert/strict");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test("latest position coalesces pending targets and suppresses stale presentation", async () => {
  const { LatestPosition } = await import("../src/playback-control.mjs");
  let releases = [],
    calls = [],
    shown = [];
  const q = new LatestPosition(
    (t) => {
      calls.push(t);
      return new Promise((r) => releases.push(r));
    },
    (t) => shown.push(t),
    () => {},
  );
  q.request(1);
  q.request(2);
  q.request(3);
  releases.shift()();
  await wait(65);
  assert.deepEqual(calls, [1, 3]);
  assert.deepEqual(shown, []);
  releases.shift()();
  await wait(5);
  assert.deepEqual(shown, [3]);
});
test("invalidating a source suppresses in-flight results and drops queued target", async () => {
  const { LatestPosition } = await import("../src/playback-control.mjs");
  let done,
    shown = [];
  const q = new LatestPosition(
    () => new Promise((r) => (done = r)),
    (x) => shown.push(x),
    () => {},
  );
  q.request(1);
  q.request(2);
  q.invalidate();
  done();
  await wait(5);
  assert.deepEqual(shown, []);
  assert.equal(q.pending, null);
});
test("frame stepping accumulates repeats while resolving actual index and clamps endpoints", async () => {
  const { FrameStepper } = await import("../src/playback-control.mjs");
  let finish;
  const q = new FrameStepper(() => new Promise((r) => (finish = r)));
  const a = q.move(1, 6.5, 300, "a"),
    b = q.move(1, 6.5, 300, "a"),
    c = q.move(-1, 6.5, 300, "a");
  finish({ index: 197 });
  assert.deepEqual(await Promise.all([a, b, c]), [198, null, null]);
  assert.equal(await q.move(1000, 0, 300, "a"), 299);
  assert.equal(await q.move(-1000, 0, 300, "a"), 0);
});
test("frame stepping discards resolving index after source/target changes", async () => {
  const { FrameStepper } = await import("../src/playback-control.mjs");
  let finish;
  const q = new FrameStepper(() => new Promise((r) => (finish = r)));
  const a = q.move(1, 1, 300, "a");
  q.reset();
  finish({ index: 30 });
  assert.equal(await a, null);
});

test("slow valid presentations notify caller after three samples", async () => {
  const { LatestPosition } = await import("../src/playback-control.mjs");
  let clock = 0,
    triggers = 0;
  const q = new LatestPosition(
    async () => {
      clock += 250;
    },
    () => {},
    () => triggers++,
    () => clock,
  );
  for (let i = 0; i < 3; i++) {
    q.request(i);
    await wait(1);
  }
  assert.equal(triggers, 1);
  assert.equal(q.samples.length, 3);
});
test("proxy generation is session-scoped and cancel waits for media exit", async () => {
  const { Playback } = require("../desktop/playback.cjs"),
    media = require("../desktop/media.cjs"),
    fs = require("node:fs/promises"),
    path = require("node:path");
  const root = path.resolve("test-output/v110/proxy-cancel");
  await fs.mkdir(root, { recursive: true });
  const p = new Playback(
    root,
    () => {},
    (x) => x,
  );
  p.source = { hash: "cancel-test", duration: 3, indexState: "ready" };
  p.sessionId = "test";
  p.frames = [{ index: 0, time: 0 }];
  p.controller = new AbortController();
  const original = media.proxy;
  let started,
    exited = false;
  const ready = new Promise((r) => (started = r));
  media.proxy = async (s, d, signal) =>
    new Promise((resolve, reject) => {
      started();
      signal.addEventListener("abort", () =>
        setTimeout(() => {
          exited = true;
          reject(Error("cancel"));
        }, 10),
      );
    });
  try {
    assert.throws(() => p.cancelProxy("wrong"));
    const work = p.proxy("test");
    await ready;
    p.cancelProxy("test");
    assert.equal(await work, null);
    assert(exited);
    assert.equal(p.source.proxyState, "idle");
  } finally {
    media.proxy = original;
  }
});
