export class CommandTask {
  constructor(publish, yieldFrame) {
    this.publish = publish;
    this.yieldFrame = yieldFrame;
  }
  run(label, action) {
    if (this.pending) return this.pending;
    this.publish(label);
    const work = (async () => {
      await this.yieldFrame();
      return await action();
    })();
    this.pending = work;
    const finish = () => {
      if (this.pending === work) {
        this.pending = null;
        this.publish("");
      }
    };
    work.then(finish, finish);
    return work;
  }
}
