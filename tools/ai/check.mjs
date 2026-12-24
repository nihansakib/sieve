// How well the AI finds topics in sentences others wrote: the SIB-200 test sets for
// Bangla and English (CC BY-SA 4.0, for testing only, never for training). Get them with
//   for l in ben_Beng eng_Latn; do curl -sSfL -o <folder>/$l.test.tsv \
//     https://huggingface.co/datasets/Davlan/sib200/resolve/main/data/$l/test.tsv; done
// and run: node tools/ai/check.mjs <folder> [<folder with model.onnx and the rest>]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const root = new URL("../../", import.meta.url);
const [SIB, AI = fileURLToPath(new URL("ai/", root))] = process.argv.slice(2);
const read = (file) => readFileSync(new URL(file, root), "utf8");
for (const file of ["shared/features.js", "content/words.js", "content/topics.js"]) (0, eval)(read(file));
const { combine, createClassifier } = SCROLLUMA.topicEngine;
const ort = await import(new URL("ai/ort/ort.wasm.min.mjs", root));
const { createBrain } = await import(new URL("ai/brain.js", root));
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmBinary = gunzipSync(readFileSync(new URL("ai/ort/ort-wasm-simd-threaded.wasm.gz", root)));
const file = (name) => readFileSync(`${AI}/${name}`);
const brain = await createBrain({
  ort, model: file("model.onnx"), pieces: gunzipSync(file("pieces.txt.gz")).toString("utf8"),
  topics: JSON.parse(file("topics.json")), weights: { file: new Uint8Array(file("weights.bin")).buffer, index: JSON.parse(file("weights.json")) },
});

// SIB's topics and ours. Geography has no match, so it is left out.
const MATCH = {
  "science/technology": ["science", "tech"], travel: ["travel"], politics: ["politics"],
  sports: ["cricket", "football"], health: ["health"], entertainment: ["movies", "music"],
};
const hints = createClassifier({ strictness: "eager" });
const percent = (part) => `${Math.round(part * 100)}%`;
let ms = 0;
let count = 0;
for (const language of ["ben_Beng", "eng_Latn"]) {
  const rows = readFileSync(`${SIB}/${language}.test.tsv`, "utf8").trim().split("\n").slice(1)
    .map((line) => line.split("\t")).filter(([, topic]) => MATCH[topic]);
  const texts = rows.map(([, , text]) => text);
  const start = performance.now();
  const answers = await brain.think({ texts });
  ms += performance.now() - start;
  count += texts.length;
  const found = (strictness) => answers.filter((answer, i) =>
    combine(hints([{ text: texts[i] }]), { ...answer, wordWeight: brain.wordWeight }, strictness)
      .some(({ id }) => MATCH[rows[i][1]].includes(id))).length / rows.length;
  console.log(`${language}: ${rows.length} sentences, found on Balanced ${percent(found("balanced"))}, on the first hint ${percent(found("eager"))}`);
}
console.log(`${(ms / count).toFixed(0)} ms per sentence on one thread`);
