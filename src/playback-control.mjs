// One active player seek, one latest target. Completion means a presented frame.
export class LatestPosition {
  constructor(
    locate,
    presented,
    slow,
    now = () => performance.now(),
    interrupt = () => {},
  ) {
    this.locate = locate;
    this.presented = presented;
    this.slow = slow;
    this.now = now;
    this.interrupt = interrupt;
    this.sequence = 0;
    this.epoch = 0;
    this.pending = null;
    this.running = false;
    this.last = -Infinity;
    this.samples = [];
    this.waiters = new Map();
  }
  request(time) {
    if (this.pending) {
      this.waiters.get(this.pending.id)?.(null);
      this.waiters.delete(this.pending.id);
    }
    this.pending = { time, id: ++this.sequence };
    const result = new Promise((resolve) =>
      this.waiters.set(this.pending.id, resolve),
    );
    this.pump();
    return result;
  }
  invalidate() {
    this.epoch++;
    this.sequence++;
    this.pending = null;
    this.interrupt();
    for (const done of this.waiters.values()) done(null);
    this.waiters.clear();
  }
  async pump() {
    if (this.running || !this.pending) return;
    this.running = true;
    while (this.pending) {
      const delay = Math.max(0, 50 - (this.now() - this.last));
      if (delay) await new Promise((r) => setTimeout(r, delay));
      if (!this.pending) break;
      const job = this.pending;
      this.pending = null;
      this.last = this.now();
      const epoch = this.epoch;
      const alarm = setTimeout(() => {
        if (epoch === this.epoch && job.id === this.sequence) this.slow();
      }, 800);
      try {
        const frame = await this.locate(job.time);
        if (epoch !== this.epoch) continue;
        const elapsed = this.now() - this.last;
        this.samples.push(elapsed);
        this.samples = this.samples.slice(-5);
        if (
          job.id === this.sequence &&
          this.samples.filter((x) => x > 200).length >= 3
        )
          this.slow();
        if (job.id === this.sequence) this.presented(job.time, frame);
        this.waiters.get(job.id)?.(
          job.id === this.sequence ? frame || null : null,
        );
      } catch {
        this.waiters.get(job.id)?.(null);
      } finally {
        this.waiters.delete(job.id);
        clearTimeout(alarm);
      }
    }
    this.running = false;
  }
}
export class FrameStepper {
  constructor(resolve) {
    this.resolve = resolve;
    this.reset();
  }
  reset() {
    this.generation = (this.generation || 0) + 1;
    this.index = null;
    this.delta = 0;
    this.resolving = null;
  }
  lock(index) {
    this.index = index;
    this.delta = 0;
    this.resolving = null;
  }
  async move(delta, time, count, sessionId) {
    this.delta += delta;
    const generation = this.generation;
    if (this.index === null) {
      this.resolving ||= this.resolve({ time, sessionId });
      const f = await this.resolving;
      if (generation !== this.generation) return null;
      if (this.index === null) this.index = f.index;
    }
    if (!this.delta) return null;
    this.index = Math.max(0, Math.min(count - 1, this.index + this.delta));
    this.delta = 0;
    return this.index;
  }
}
// Sample actual decoder counters; never infer source-frame identity from playback FPS.
export class PlaybackHealth {
  constructor() {
    this.reset();
  }
  reset() {
    this.previous = null;
    this.badWindows = 0;
    this.waits = 0;
    this.inWait = false;
  }
  sample(s) {
    const previous = this.previous;
    if (!s.active || s.seeking || s.hidden || s.ended || s.remaining < 0.25) {
      this.previous = null;
      this.badWindows = 0;
      this.inWait = false;
      return null;
    }
    this.previous = s;
    if (!previous) return null;
    const dt = s.now - previous.now;
    if (
      dt < 500 ||
      dt > 3000 ||
      s.total < previous.total ||
      s.dropped < previous.dropped
    ) {
      this.badWindows = 0;
      return null;
    }
    const total = s.total - previous.total,
      dropped = s.dropped - previous.dropped;
    const ratio = total ? Math.min(1, dropped / total) : 0;
    // Exclude sparse VFR holds with buffered frames, paused seeks and hidden windows.
    const waiting =
      s.readyState < 3 &&
      s.mediaTime <= previous.mediaTime + 0.001 &&
      dt >= 800;
    if (waiting && !this.inWait) this.waits++;
    this.inWait = waiting;
    this.badWindows = total >= 10 && ratio >= 0.1 ? this.badWindows + 1 : 0;
    return {
      fps: (Math.max(0, total - dropped) * 1000) / dt,
      dropped,
      total,
      ratio,
      waits: this.waits,
      waiting,
      slow: waiting || this.badWindows >= 2,
    };
  }
}
