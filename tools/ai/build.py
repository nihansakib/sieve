"""Builds the files in ai/ that let Scrolluma understand posts.

It takes the open model multilingual-e5-small (MIT licence), removes the words of
languages Scrolluma doesn't read, stores its weights in 4 bits, and trains a small
topic classifier on top with posts.txt and the word lists in content/topics.js.

    pip install numpy scipy scikit-learn onnx onnxruntime "tokenizers<0.23"
    python tools/ai/build.py <folder for the downloaded model> [<output folder>]

Needs Node as well, to read the word lists. tools/ai/check.mjs then says how well
the result finds topics in sentences others wrote.
"""
import base64, gzip, hashlib, json, re, subprocess, sys, unicodedata, urllib.request, warnings
from pathlib import Path

import numpy as np
import onnx
import onnxruntime
from onnx import TensorProto, helper, numpy_helper
from scipy.optimize import minimize
from scipy.special import logsumexp
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from tokenizers import Tokenizer

warnings.filterwarnings("ignore", category=FutureWarning)
ROOT = Path(__file__).resolve().parents[2]
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "ai"
SOURCE = "https://huggingface.co/intfloat/multilingual-e5-small/resolve/614241f622f53c4eeff9890bdc4f31cfecc418b3/"
FILES = {  # name: (path, sha256)
    "model.onnx": ("onnx/model.onnx", "ca456c06b3a9505ddfd9131408916dd79290368331e7d76bb621f1cba6bc8665"),
    "tokenizer.json": ("tokenizer.json", "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39"),
}
BLOCK = 32  # Weights that share a scale in the 4-bit model.
COMMON = 120_000  # Latin pieces below this rank stay. The model lists common ones first.
MAX_PIECES = 128
STRENGTH = 3  # How closely the classifier follows its examples.
MAX_WORD_SCORE = 4  # The same limit as in content/topics.js.


# ---- The model, without the languages Scrolluma doesn't read ----------------------

def download(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name, (path, sha) in FILES.items():
        if not (folder / name).exists():
            urllib.request.urlretrieve(SOURCE + path, folder / name)
        if hashlib.sha256((folder / name).read_bytes()).hexdigest() != sha:
            sys.exit(f"The downloaded {name} is not the expected file.")


def is_needed(rank, piece):
    letters = piece.replace("▁", "")
    if not letters or all("\u0980" <= c <= "\u09ff" or c in "\u0964\u0965\u200c\u200d" for c in letters):
        return True
    if letters.isascii():
        return rank < COMMON or len(letters) <= 3 or not any(c.isalpha() for c in letters)
    signs = {"So", "Sk", "Sc", "Sm", "Po", "Pd", "Pi", "Pf", "Mn", "Cf"}  # Emoji and punctuation.
    return len(letters) <= 3 and all(unicodedata.category(c) in signs for c in letters)


def quantize(weights):
    """4 bits per weight. Each BLOCK of a row shares a scale and a zero point."""
    rows, size = weights.shape
    blocks = weights.reshape(rows, size // BLOCK, BLOCK)
    low, high = np.minimum(blocks.min(-1), 0), np.maximum(blocks.max(-1), 0)
    scales = (np.maximum(high - low, 1e-8) / 15).astype(np.float16)
    step = scales.astype(np.float32)
    zeros = np.clip(np.round(-low / step), 0, 15)
    values = np.clip(np.round(blocks / step[..., None]) + zeros[..., None], 0, 15).astype(np.uint8)
    pack = lambda v: v[..., 0::2] | (v[..., 1::2] << 4)  # Two to a byte, the first in the low half.
    return pack(values), scales, pack(zeros.astype(np.uint8))


def unpack(values, scales, zeros):
    """What ai/brain.js makes of quantize(): float32 weights, [rows, size]."""
    split = lambda v: np.stack([v & 15, v >> 4], -1).reshape(*v.shape[:-1], -1).astype(np.float32)
    rows = len(values)
    return ((split(values) - split(zeros)[..., None]) * scales.astype(np.float32)[..., None]).reshape(rows, -1)


def to_4_bits(model, keep):
    """The word table and the weight matrices in 4 bits. The table stays like that,
    with ONNX Runtime's GatherBlockQuantized. The matrices go to weights.bin, and
    ai/brain.js turns them into float32 again before the model starts: float32 is
    faster than 4 bits in the browser. Returns the model and weights.bin's parts."""
    weights = {tensor.name: tensor for tensor in model.graph.initializer}
    array = lambda name: numpy_helper.to_array(weights[name])
    nodes, parts, offset = [], [], 0
    for node in model.graph.node:
        if node.op_type == "Gather" and node.input[0] == "embeddings.word_embeddings.weight":
            table = array(node.input[0])[keep]
            values, scales, zeros = quantize(table)
            names = [f"word_embeddings_{part}" for part in ("4bit", "scales", "zeros", "half")]
            model.graph.initializer.extend([numpy_helper.from_array(values.reshape(len(table), -1), names[0]),
                                            numpy_helper.from_array(scales, names[1]), numpy_helper.from_array(zeros, names[2])])
            nodes.append(helper.make_node("GatherBlockQuantized", [names[0], node.input[1], names[1], names[2]], [names[3]],
                                          domain="com.microsoft", bits=4, block_size=BLOCK, gather_axis=0, quantize_axis=1))
            node = helper.make_node("Cast", [names[3]], node.output, to=TensorProto.FLOAT)
        elif node.op_type == "Gather" and node.input[0] == "embeddings.position_embeddings.weight":
            positions = weights[node.input[0]]  # Only the first MAX_PIECES are ever used.
            positions.CopyFrom(numpy_helper.from_array(array(node.input[0])[:MAX_PIECES + 2], positions.name))
        elif node.op_type == "MatMul" and node.input[1] in weights:
            matrix = array(node.input[1])  # [inputs, outputs]
            values, scales, zeros = quantize(matrix.T)
            outside = numpy_helper.from_array(np.zeros(1, np.float32), node.input[1])
            outside.ClearField("raw_data")
            outside.dims[:] = matrix.shape
            outside.data_location = TensorProto.EXTERNAL
            size = matrix.size * 4
            for key, value in (("location", "weights"), ("offset", str(offset)), ("length", str(size))):
                outside.external_data.add(key=key, value=value)
            weights[node.input[1]].CopyFrom(outside)
            parts.append({"name": node.input[1], "rows": matrix.shape[1], "size": matrix.shape[0], "at": offset,
                          "data": (values, scales, zeros)})
            offset += size
        nodes.append(node)
    model.graph.ClearField("node")
    model.graph.node.extend(nodes)
    used = {name for node in model.graph.node for name in node.input}
    kept = [tensor for tensor in model.graph.initializer if tensor.name in used]
    model.graph.ClearField("initializer")
    model.graph.initializer.extend(kept)
    model.opset_import.append(helper.make_opsetid("com.microsoft", 1))
    return model, parts


def save_weights(parts):
    """weights.bin: per matrix its 4-bit values, scales and zero points, one after
    the other. weights.json says where each part is and where its float32 go."""
    blob, index = bytearray(), []
    for part in parts:
        entry = {key: part[key] for key in ("name", "rows", "size", "at")}
        for key, array in zip(("values", "scales", "zeros"), part["data"]):
            blob += bytes(-len(blob) % 4)
            entry[key] = len(blob)
            blob += array.tobytes()
        index.append(entry)
    (OUT / "weights.bin").write_bytes(blob)
    (OUT / "weights.json").write_text(json.dumps({"block": BLOCK, "matrices": index}), "utf8")


def save_unpacked(parts, folder):
    """The float32 weights next to a copy of the model, for training here."""
    with open(folder / "weights", "wb") as file:
        for part in parts:
            file.write(unpack(*part["data"]).T.astype(np.float32).tobytes())


def shrink(folder):
    source = json.loads((folder / "tokenizer.json").read_text("utf8"))
    vocab = source["model"]["vocab"][:250_001]  # Without <mask>.
    keep = [rank for rank, (piece, _) in enumerate(vocab) if rank < 4 or is_needed(rank, piece)]
    source["model"]["vocab"] = [vocab[rank] for rank in keep]
    source["added_tokens"] = [token for token in source["added_tokens"] if token["id"] < 4]

    OUT.mkdir(parents=True, exist_ok=True)
    model, parts = to_4_bits(onnx.load(folder / "model.onnx"), keep)
    onnx.save(model, OUT / "model.onnx")
    save_weights(parts)
    onnx.save(model, folder / "unpacked.onnx")
    save_unpacked(parts, folder)
    lines = [f"{piece}\t{score:.4f}" for piece, score in source["model"]["vocab"]]
    (OUT / "pieces.txt.gz").write_bytes(gzip.compress("\n".join(lines).encode("utf8"), 9, mtime=0))
    return Tokenizer.from_str(json.dumps(source))


def unit(vectors):
    return vectors / np.maximum(np.linalg.norm(vectors, axis=-1, keepdims=True), 1e-9)


def create_reader(tokenizer, folder):
    tokenizer.no_truncation()
    tokenizer.no_padding()
    session = onnxruntime.InferenceSession(folder / "unpacked.onnx")

    def read(texts):
        vectors = []
        for text in texts:
            ids = tokenizer.encode("query: " + text).ids
            if len(ids) > MAX_PIECES:
                ids = ids[: MAX_PIECES - 1] + ids[-1:]
            ids = np.array([ids], dtype=np.int64)
            feeds = {"input_ids": ids, "attention_mask": np.ones_like(ids), "token_type_ids": np.zeros_like(ids)}
            vectors.append(session.run(None, feeds)[0][0].mean(axis=0))
        return unit(np.array(vectors))

    return read


# ---- What it learns from -------------------------------------------------------

def read_posts():
    topic, posts = None, []
    for line in (ROOT / "tools/ai/posts.txt").read_text("utf8").splitlines():
        heading = re.fullmatch(r"# ([a-z]+)", line.strip())
        if heading:
            topic = heading[1]
        elif topic and line.strip() and not line.startswith("#"):
            posts.append((line.strip(), topic))
    return posts


def ask_word_engine(texts):
    """The word lists, and the score the word engine gives each text per topic."""
    script = """
      import { readFileSync } from "node:fs";
      for (const file of ["shared/features.js", "content/words.js", "content/topics.js"]) (0, eval)(readFileSync(file, "utf8"));
      const { createClassifier, seeds } = SCROLLUMA.topicEngine;
      const classify = createClassifier({ strictness: "eager" });
      const scores = JSON.parse(readFileSync(0, "utf8")).map((text) =>
        Object.fromEntries(classify([{ text }]).map(({ id, score }) => [id, score])));
      console.log(JSON.stringify({ seeds, scores }));
    """
    done = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, input=json.dumps(texts),
                          capture_output=True, text=True, check=True)
    answer = json.loads(done.stdout)
    return answer["seeds"], answer["scores"]


CONSONANTS = dict(zip("কখগঘঙচছজঝঞটঠডঢণতথদধনপফবভমযরলশষসহৎং",
                      "k kh g gh ng ch ch j jh n t th d dh n t th d dh n p f b bh m j r l sh sh s h t ng".split()))
VOWELS = dict(zip("অআইঈউঊঋএঐওঔ", "o a i i u u ri e oi o ou".split()))
SIGNS = dict(zip("ািীুূৃেৈোৌ", "a i i u u ri e oi o ou".split()))
NUKTA, HASANTA = "\u09bc", "\u09cd"


def banglish(text):
    """Bangla in Latin letters, roughly the way people type it."""
    def spell(word):
        out, i = "", 0
        while i < len(word):
            letter = word[i]
            if letter not in CONSONANTS:
                out += VOWELS.get(letter) or SIGNS.get(letter) or ""
                i += 1
                continue
            sound = CONSONANTS[letter]
            i += 1
            if word[i:i + 1] == NUKTA:
                sound = {"ড": "r", "ঢ": "r", "য": "y"}.get(letter, sound)
                i += 1
            out += sound
            following = word[i:i + 1]
            if following == HASANTA:
                i += 1
            elif letter not in "ৎং" and following in CONSONANTS and following != "ং" and i + 1 < len(word):
                out += "o"
        return out

    text = unicodedata.normalize("NFC", text)
    text = re.sub(r"[\u0980-\u09e5\u09f0-\u09ff]+", lambda match: spell(match[0]), text)
    return text.translate(str.maketrans("০১২৩৪৫৬৭৮৯।", "0123456789."))


# ---- Training ------------------------------------------------------------------

def train(examples, vectors):
    texts, topics, weights = zip(*examples)
    x = np.array([vectors[text] for text in texts])
    mean = x.mean(axis=0)
    model = LogisticRegression(C=STRENGTH, max_iter=3000).fit(x - mean, topics, sample_weight=weights)
    return model, mean


def main():
    folder = Path(sys.argv[1])
    download(folder)
    read = create_reader(shrink(folder), folder)

    posts = read_posts()
    texts, topics = [text for text, _ in posts], np.array([topic for _, topic in posts])
    seeds, word_scores = ask_word_engine(texts)
    words = [(seed["phrase"], seed["topic"], 0.3 * seed["weight"]) for seed in seeds]
    respelled = {text: banglish(text) for text in texts if re.search(r"[\u0985-\u09b9]", text)}
    everything = list(dict.fromkeys([*texts, *respelled.values(), *(phrase for phrase, _, _ in words)]))
    vectors = dict(zip(everything, read(everything)))

    def examples(indexes):
        chosen = [(texts[i], topics[i]) for i in indexes]
        return ([(text, topic, 2.0) for text, topic in chosen] + words +
                [(respelled[text], topic, 1.0) for text, topic in chosen if text in respelled])

    # How sure it may be: judge every post with a model that never saw it, then fit
    # how much its scores and the word engine's count.
    scores = None
    for learn, test in StratifiedKFold(5, shuffle=True, random_state=0).split(texts, topics):
        model, mean = train(examples(learn), vectors)
        if scores is None:
            scores = np.zeros((len(texts), len(model.classes_)))
        scores[test] = model.decision_function(np.array([vectors[texts[i]] for i in test]) - mean)
    classes = list(model.classes_)
    none = classes.index("none")
    right = np.array([classes.index(topic) for topic in topics])
    evidence = np.array([[0 if topic == "none" else min(found.get(topic, 0), MAX_WORD_SCORE) for topic in classes]
                         for found in word_scores])

    def log_odds(settings):
        scale, word_weight, none_bias = settings
        total = scores * scale + evidence * word_weight
        total[:, none] += none_bias
        return total - logsumexp(total, axis=1, keepdims=True)

    loss = lambda settings: -log_odds(settings)[np.arange(len(right)), right].mean()
    scale, word_weight, none_bias = minimize(loss, [2, 0.5, 0], method="Nelder-Mead").x
    chances = np.exp(log_odds((scale, word_weight, none_bias)))
    for name, least in [("careful", 0.8), ("balanced", 0.5), ("eager", 0.25)]:
        found = [{classes[i] for i in np.flatnonzero(row >= least)} - {"none"} for row in chances]
        about = [(topic, hits) for topic, hits in zip(topics, found) if topic != "none"]
        plain = [hits for topic, hits in zip(topics, found) if topic == "none"]
        print(f"{name:8s} found {np.mean([t in h for t, h in about]):.0%}, wrong topic {np.mean([bool(h - {t}) for t, h in about]):.0%}, "
              f"false alarms {sum(map(bool, plain))}/{len(plain)}")

    model, mean = train(examples(range(len(texts))), vectors)
    weights = model.coef_ * scale
    bias = (model.intercept_ - model.coef_ @ mean) * scale
    bias[none] += none_bias
    # Posts about all sorts of things, to judge whether a text is closer to a topic
    # the user typed than posts usually are.
    crowd = np.round(unit(np.array([vectors[text] for text in texts[::2]]) - mean) * 127).astype(np.int8)
    (OUT / "topics.json").write_text(json.dumps({
        "topics": classes,
        "weights": [[round(float(value), 3) for value in row] for row in weights],
        "bias": [round(float(value), 3) for value in bias],
        "mean": [round(float(value), 5) for value in mean],
        "wordWeight": round(float(word_weight), 3),
        "crowd": base64.b64encode(crowd.tobytes()).decode(),
    }), "utf8")
    print(f"scale {scale:.2f}, words {word_weight:.2f}, none {none_bias:+.2f}; "
          + ", ".join(f"{path.name} {path.stat().st_size / 1e6:.1f} MB" for path in sorted(OUT.glob("*.*"))))


main()
