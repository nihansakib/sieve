// Runs the model away from everything else, so neither Facebook nor the popup
// slows down. Messages are { id, type, ... } and answers { id, result | error }.
import * as ort from "./ort/ort.wasm.min.mjs";
import { createBrain } from "./brain.js";

// Several threads need a cross-origin isolated page, which manifest.json asks for.
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, navigator.hardwareConcurrency >> 1)) : 1;
ort.env.wasm.wasmPaths = new URL("./ort/", import.meta.url).href;

// Files that compress well are stored gzipped, which keeps the extension small.
async function load(name) {
  const { body } = await fetch(new URL(name, import.meta.url));
  const file = new Response(name.endsWith(".gz") ? body.pipeThrough(new DecompressionStream("gzip")) : body);
  return /\.(json|txt)/.test(name) ? (name.includes(".json") ? file.json() : file.text()) : file.arrayBuffer();
}

const files = ["ort/ort-wasm-simd-threaded.wasm.gz", "model.onnx", "weights.bin", "weights.json", "pieces.txt.gz", "topics.json"];
const brain = Promise.all(files.map(load)).then(([runtime, model, file, index, pieces, topics]) => {
  ort.env.wasm.wasmBinary = runtime;
  return createBrain({ ort, model: new Uint8Array(model), weights: { file, index }, pieces, topics });
});
brain.catch(() => {}); // Each message reports the error itself.

const jobs = {
  async think(message) {
    const { think, wordWeight } = await brain;
    const start = performance.now();
    const answers = await think(message);
    return { answers, wordWeight, ms: performance.now() - start };
  },
  remember: async ({ text }) => (await brain).remember(text),
};

// One at a time: the model can't do two things at once.
let queue = Promise.resolve();
addEventListener("message", ({ data }) => {
  queue = queue.then(async () => {
    try {
      postMessage({ id: data.id, result: await jobs[data.type](data) });
    } catch (error) {
      postMessage({ id: data.id, error: String(error) });
    }
  });
});
