const { randomUUID } = require('node:crypto');

// Serializes UI confirmations independently of media tasks and project writes.
class Dialogs {
  constructor({ emit, context, fallback, timeout = 2500 }) {
    Object.assign(this, { emit, context, fallback, timeout });
    this.ready = false;
    this.queue = [];
    this.active = null;
  }
  ask(options) {
    const buttons = options.buttons || ['知道了'];
    const request = { ...options, buttons, id: randomUUID(),
      cancelId: options.cancelId ?? buttons.length - 1,
      defaultId: options.defaultId ?? 0 };
    return new Promise(resolve => {
      this.queue.push({ request, resolve, context: this.contextFor(request), settled: false });
      this.next();
    });
  }
  contextFor(request) {
    const value=this.context();
    return request.contextScope==='project'?String(value).split(':')[0]:value;
  }
  next() {
    if (this.active || !this.queue.length) return;
    const entry = this.active = this.queue.shift();
    if (entry.context !== this.contextFor(entry.request)) return this.finish(entry.request.cancelId);
    if (!this.ready) return this.native(entry);
    this.emit({ type: 'dialog', dialog: entry.request });
    entry.timer = setTimeout(() => this.native(entry), this.timeout);
  }
  shown(id) {
    if (this.active?.request.id !== id) return false;
    clearTimeout(this.active.timer);
    return true;
  }
  async native(entry) {
    if (this.active !== entry || entry.native) return;
    entry.native = true;
    this.emit({ type: 'dialog', dialog: null });
    try {
      const answer = await this.fallback(entry.request);
      if (this.active === entry) this.reply(entry.request.id, answer.response, true);
    } catch {
      if (this.active === entry) this.finish(entry.request.cancelId);
    }
  }
  reply(id, response, native = false) {
    const e = this.active;
    if (!e || e.request.id !== id || e.settled || (e.native && !native)) return false;
    if (!Number.isInteger(response) || response < 0 || response >= e.request.buttons.length)
      throw Error('无效弹窗选项');
    clearTimeout(e.timer);
    if (e.context !== this.contextFor(e.request)) return this.finish(e.request.cancelId);
    if (e.request.holdIds?.includes(response) && !e.native) {
      e.settled = true;
      this.emit({ type: 'dialog', dialog: { ...e.request, busy: true } });
      e.resolve({ response, id });
    } else this.finish(response);
    return true;
  }
  finish(response) {
    const e = this.active;
    if (!e) return;
    clearTimeout(e.timer);
    this.active = null;
    this.emit({ type: 'dialog', dialog: null });
    if (!e.settled) e.resolve({ response, id: e.request.id });
    this.next();
  }
  release(id) {
    if (this.active?.request.id === id) this.finish(this.active.request.cancelId);
  }
  cancelAll() {
    this.ready = false;
    const queued = this.queue.splice(0);
    for (const e of queued) e.resolve({ response: e.request.cancelId, id: e.request.id });
    if (this.active) this.finish(this.active.request.cancelId);
  }
}
module.exports = { Dialogs };
