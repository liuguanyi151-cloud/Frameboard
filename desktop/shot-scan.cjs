const path = require("node:path");
const { Worker } = require("node:worker_threads");

const frameBytes = 48 * 27 * 3;
const windowFrames = 100,
  contextFrames = 25,
  stride = 50;

async function* readFrames(stream) {
  let remainder = Buffer.alloc(0);
  for await (const chunk of stream) {
    const bytes = remainder.length ? Buffer.concat([remainder, chunk]) : chunk;
    const end = bytes.length - (bytes.length % frameBytes);
    for (let start = 0; start < end; start += frameBytes)
      yield bytes.subarray(start, start + frameBytes);
    remainder = bytes.subarray(end);
  }
  if (remainder.length) throw Error("精准检测收到不完整的图像帧");
}

async function scanShotFrames(stream, count, modelPath, signal, progress) {
  const worker = new Worker(path.join(__dirname, "shot-worker.cjs"), {
    workerData: modelPath,
  });
  let pending, failure;
  worker.on("message", ({ scores, error }) => {
    if (error) pending?.reject(Error(`精准镜头检测失败：${error}`));
    else pending?.resolve(scores);
  });
  worker.on("error", (error) => {
    failure = error;
    pending?.reject(failure);
  });
  worker.on("exit", () => {
    failure ??= Error(
      signal?.aborted ? "任务已取消" : "精准镜头检测进程已退出",
    );
    pending?.reject(failure);
  });
  let batch = [],
    decoded = 0,
    last;
  const scores = [];
  async function infer() {
    if (signal?.aborted) throw Error("任务已取消");
    if (failure) throw failure;
    const input = new Uint8Array(windowFrames * frameBytes);
    batch.forEach((frame, offset) => input.set(frame, offset * frameBytes));
    const result = await new Promise((resolve, reject) => {
      pending = { resolve, reject };
      worker.postMessage(input, [input.buffer]);
    }).finally(() => {
      pending = null;
    });
    if (signal?.aborted) throw Error("任务已取消");
    scores.push(...result.slice(0, count - scores.length));
    batch = batch.slice(stride);
    progress?.(scores.length, count);
  }
  try {
    for await (const frame of readFrames(stream)) {
      if (signal?.aborted) throw Error("任务已取消");
      if (++decoded > count) throw Error("精准检测的解码帧多于源索引");
      if (decoded === 1) batch = Array(contextFrames).fill(frame);
      batch.push(frame);
      last = frame;
      if (batch.length === windowFrames) await infer();
    }
    if (decoded !== count) throw Error("精准检测的解码帧与源索引不一致");
    while (scores.length < count) {
      while (batch.length < windowFrames) batch.push(last);
      await infer();
    }
    return scores;
  } finally {
    // Let in-flight native inference finish before unloading its worker.
    await worker.terminate();
  }
}

module.exports = { scanShotFrames };
