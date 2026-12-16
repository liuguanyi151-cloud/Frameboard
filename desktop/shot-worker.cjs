const { parentPort, workerData } = require("node:worker_threads");
const ort = require("onnxruntime-node");

const frameBytes = 48 * 27 * 3;
let session;

function scoreWindow(pixels, single, many) {
  return Array.from({ length: 50 }, (_, offset) => {
    const i = offset + 25;
    const start = i * frameBytes;
    let next = 0,
      previous = 0,
      returnDistance = 0,
      brightness = 0;
    for (let p = start; p < start + frameBytes; p++) {
      const a = pixels[p - frameBytes],
        b = pixels[p],
        c = pixels[p + frameBytes];
      next += Math.abs(b - c);
      previous += Math.abs(a - b);
      returnDistance += Math.abs(a - c);
      brightness += b;
    }
    const scale = 255 * frameBytes;
    const flash =
      brightness > 0.72 * scale &&
      returnDistance < 0.06 * scale &&
      Math.min(previous, next) > 0.18 * scale;
    return { single: single[i], many: many[i], jump: next / scale, flash };
  });
}

parentPort.on("message", async (pixels) => {
  try {
    session ??= await ort.InferenceSession.create(workerData, {
      executionProviders: ["cpu"],
      intraOpNumThreads: 2,
      interOpNumThreads: 1,
      extra: { session: { intra_op: { allow_spinning: "0" } } },
    });
    const output = await session.run({
      input: new ort.Tensor(
        "float32",
        Float32Array.from(pixels),
        [1, 100, 27, 48, 3],
      ),
    });
    parentPort.postMessage({
      scores: scoreWindow(pixels, output["534"].data, output["535"].data),
    });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
