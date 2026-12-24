// The part that understands text. It turns a post into 384 numbers that stand for
// its meaning, and compares those with what each topic looks like. Everything
// runs on this computer. tools/ai/build.py makes the files it reads.

const MAX_PIECES = 128;
const UNKNOWN = 3;
const [START, END] = [0, 2];

// Splits text into the pieces the model knows, choosing the most likely split.
export function createTokenizer(file) {
  const pieces = new Map();
  let longest = 0;
  let worst = 0;
  file.split("\n").forEach((line, id) => {
    const [piece, score] = line.split("\t");
    if (id <= UNKNOWN) return;
    pieces.set(piece, { id, score: Number(score) });
    longest = Math.max(longest, piece.length);
    worst = Math.min(worst, Number(score));
  });

  return (text) => {
    const clean = text.normalize("NFKC").replace(/[\p{Cc}\s\u200b-\u200f\ufeff]+/gu, " ").trim();
    const input = "▁" + clean.replaceAll(" ", "▁");
    // best[i] is the best way to split the first i characters.
    const best = [{ score: 0 }];
    for (let start = 0; start < input.length; start++) {
      if (!best[start]) continue;
      const add = (length, id, score) => {
        const end = start + length;
        const total = best[start].score + score;
        if (!best[end] || total > best[end].score) best[end] = { score: total, id, from: start };
      };
      for (let length = 1; length <= longest && start + length <= input.length; length++) {
        const piece = pieces.get(input.slice(start, start + length));
        if (piece) add(length, piece.id, piece.score);
      }
      const letter = String.fromCodePoint(input.codePointAt(start));
      if (!pieces.has(letter)) add(letter.length, UNKNOWN, worst - 10);
    }
    const ids = [];
    for (let end = input.length; end > 0; end = best[end].from) {
      // Unknown letters in a row count as one piece.
      if (best[end].id !== UNKNOWN || ids[0] !== UNKNOWN) ids.unshift(best[end].id);
    }
    return [START, ...ids.slice(0, MAX_PIECES - 2), END];
  };
}

function toUnit(vector) {
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
}

function dot(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

const fromBase64 = (text) => Int8Array.from(atob(text), (c) => c.charCodeAt(0));

// Saved vectors are 384 bytes as text, small enough for chrome.storage.
export const pack = (vector) =>
  btoa(String.fromCharCode(...Uint8Array.from(toUnit(vector), (value) => Math.round(value * 127) & 255)));
const unpack = (text) => toUnit(Float32Array.from(fromBase64(text)));

// How much closer a text is to a typed topic than posts usually are.
const OWN_TOPIC = 2.75;
// From here on, a post counts as the same kind of post as one that was corrected.
const ALIKE = 0.5;
const SAME = 0.8;
const CORRECTION = 12;
const CACHE_SIZE = 1000;

// fp16 as written by numpy.
function fromHalf(bits) {
  const exponent = (bits >> 10) & 31;
  const value = exponent ? (1024 + (bits & 1023)) * 2 ** (exponent - 25) : (bits & 1023) * 2 ** -24;
  return bits & 0x8000 ? -value : value;
}

// The weight matrices come in 4 bits, which keeps the extension small, and the
// model runs faster in float32. tools/ai/build.py wrote them: per matrix and
// output, blocks of inputs that share a scale and a zero point.
export function unpackWeights(file, { block, matrices }) {
  const bytes = new Uint8Array(file);
  const end = Math.max(...matrices.map(({ at, rows, size }) => at + rows * size * 4));
  const out = new Float32Array(end / 4);
  for (const { rows, size, at, values, scales, zeros } of matrices) {
    const blocks = size / block;
    const half = new Uint16Array(file, scales, rows * blocks);
    for (let row = 0; row < rows; row++) {
      for (let b = 0; b < blocks; b++) {
        const i = row * blocks + b;
        const scale = fromHalf(half[i]);
        const zero = (bytes[zeros + (i >> 1)] >> ((i & 1) * 4)) & 15;
        let to = at / 4 + b * block * rows + row; // The model wants [inputs, outputs].
        for (let from = values + (i * block) / 2, last = from + block / 2; from < last; from++) {
          out[to] = ((bytes[from] & 15) - zero) * scale;
          out[to + rows] = ((bytes[from] >> 4) - zero) * scale;
          to += 2 * rows;
        }
      }
    }
  }
  return out;
}

export async function createBrain({ ort, model, weights, pieces, topics }) {
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ["wasm"],
    externalData: [{ path: "weights", data: new Uint8Array(unpackWeights(weights.file, weights.index).buffer) }],
  });
  const tokenize = createTokenizer(pieces);
  const mean = Float32Array.from(topics.mean);
  const size = mean.length;
  const bytes = fromBase64(topics.crowd);
  const crowd = Array.from({ length: bytes.length / size }, (_, i) =>
    toUnit(Float32Array.from(bytes.subarray(i * size, (i + 1) * size))));
  const read = new Map(); // text -> what the model made of it

  async function understand(text) {
    const known = read.get(text);
    if (known) return known;
    const ids = tokenize(`query: ${text}`);
    const tensor = (value) =>
      new ort.Tensor("int64", BigInt64Array.from(ids, (id) => BigInt(value ?? id)), [1, ids.length]);
    const { last_hidden_state: output } = await session.run({
      input_ids: tensor(), attention_mask: tensor(1), token_type_ids: tensor(0),
    });
    const sum = new Float32Array(size);
    for (let i = 0; i < output.data.length; i++) sum[i % size] += output.data[i];
    const raw = toUnit(sum);
    const result = { raw, meaning: toUnit(raw.map((value, i) => value - mean[i])) };
    if (read.size >= CACHE_SIZE) read.delete(read.keys().next().value);
    read.set(text, result);
    return result;
  }

  // A typed topic, with how close to it posts usually are.
  async function measure(name) {
    const { meaning } = await understand(name);
    const usual = crowd.map((post) => dot(post, meaning)).sort((a, b) => a - b);
    const middle = usual[usual.length >> 1];
    const spread = usual.map((value) => Math.abs(value - middle)).sort((a, b) => a - b)[usual.length >> 1];
    return { meaning, middle, spread: spread * 1.4826 };
  }

  // `own` are the topics the user typed. `corrections` are [{ topic, vector }] of
  // posts the user said are not about that topic. For each text it returns
  //   odds  how much speaks for each topic, as log-odds
  //   own   the typed topics it is close to
  //   not   topics the user ruled out for this very kind of post
  async function think({ texts, own = [], corrections = [] }) {
    const ownTopics = await Promise.all(own.map(async (id) => ({ id, ...(await measure(id.slice("own:".length))) })));
    const lessons = corrections.map(({ topic, vector }) => ({ topic, meaning: unpack(vector) }));
    const answers = [];
    for (const text of texts) {
      const { raw, meaning } = await understand(text);
      const odds = {};
      topics.topics.forEach((topic, i) => { odds[topic] = topics.bias[i] + dot(topics.weights[i], raw); });
      const not = new Set();
      for (const lesson of lessons) {
        const likeness = dot(lesson.meaning, meaning);
        if (likeness < ALIKE || !(lesson.topic in odds)) continue;
        if (likeness >= SAME) not.add(lesson.topic);
        odds[lesson.topic] -= CORRECTION * Math.min(1, (likeness - ALIKE + 0.1) / (SAME - ALIKE));
      }
      answers.push({
        odds, not: [...not],
        own: ownTopics
          .filter((topic) => dot(topic.meaning, meaning) > topic.middle + OWN_TOPIC * topic.spread)
          .map(({ id }) => id),
      });
    }
    return answers;
  }

  return {
    think, tokenize,
    remember: async (text) => pack((await understand(text)).meaning),
    wordWeight: topics.wordWeight,
  };
}
