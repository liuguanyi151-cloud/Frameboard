class ProgressGate {
  constructor(interval = 100) {
    this.interval = interval;
    this.last = new Map();
  }
  accept(event, now = Date.now()) {
    if (event.type !== "task" || !event.id) return true;
    if (!event.running) {
      this.last.delete(event.id);
      return true;
    }
    const prior = this.last.get(event.id);
    const complete = event.total > 0 && event.done >= event.total;
    if (
      prior &&
      prior.label === event.label &&
      !complete &&
      now - prior.time < this.interval
    )
      return false;
    this.last.set(event.id, { label: event.label, time: now });
    return true;
  }
}
module.exports = { ProgressGate };
