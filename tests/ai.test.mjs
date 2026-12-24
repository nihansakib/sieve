// The AI on posts that tools/ai/posts.txt does not contain, together with the word
// engine, as on Facebook. Run with: node tests/ai.test.mjs
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const root = new URL("../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
for (const file of ["shared/features.js", "content/words.js", "content/topics.js"]) (0, eval)(read(file));
const { combine, createClassifier } = SCROLLUMA.topicEngine;

const ort = await import(new URL("ai/ort/ort.wasm.min.mjs", root));
const { createBrain } = await import(new URL("ai/brain.js", root));
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmBinary = gunzipSync(readFileSync(new URL("ai/ort/ort-wasm-simd-threaded.wasm.gz", root)));
const bytes = (file) => readFileSync(new URL(file, root));
const brain = await createBrain({
  ort, model: bytes("ai/model.onnx"), pieces: gunzipSync(bytes("ai/pieces.txt.gz")).toString("utf8"), topics: JSON.parse(read("ai/topics.json")),
  weights: { file: new Uint8Array(bytes("ai/weights.bin")).buffer, index: JSON.parse(read("ai/weights.json")) },
});

const findHints = createClassifier({ strictness: "eager" });
async function topicsOf(texts, { strictness = "balanced", ...options } = {}) {
  const answers = await brain.think({ texts, ...options });
  return answers.map((answer, i) =>
    combine(findHints([{ text: texts[i] }]), { ...answer, wordWeight: brain.wordWeight }, strictness).map(({ id }) => id));
}

let total = 0;
let failed = 0;
const check = (ok, message) => {
  total++;
  if (ok) return;
  failed++;
  console.log(`FAIL ${message}`);
};

// Posts as people write them. Most have no word from the lists.
const POSTS = [
  ["cricket", "Bangladesh 212 all out. Taskin took five and still we might lose this one"],
  ["cricket", "লিটনের ব্যাটে ঝড়, মাত্র ৩২ বলে ফিফটি"],
  ["football", "Salah scores in the 90th minute and Anfield erupts"],
  ["football", "ajke rate barca r khela, ke ke jagbe?"],
  ["politics", "Thousands marched in the capital demanding that the government step down"],
  ["politics", "সংস্কার ছাড়া ভোট নয়, বললেন দলের মহাসচিব"],
  ["politics", "neta ra shudhu vote er age ashe, tarpor ar khobor nai"],
  ["news", "এইমাত্র পাওয়া খবর, বিস্তারিত আসছে"],
  ["violence", "গভীর রাতে বাসায় ঢুকে ব্যবসায়ীকে কুপিয়ে হত্যা"],
  ["violence", "Two people died after a bus hit a van on the highway"],
  ["movies", "Season 2 ends on such a cliffhanger, that last episode broke me"],
  ["movies", "ঈদে মুক্তি পাচ্ছে তিন ছবি, হলে যাচ্ছেন কোনটা দেখতে?"],
  ["music", "This playlist got me through the whole semester, especially the slow songs"],
  ["music", "অনুপম রায়ের কণ্ঠে এই সুর শুনলেই চোখ ভিজে আসে"],
  ["religion", "জুমার দিনের বিশেষ আমল যা আমাদের করা উচিত"],
  ["religion", "May God bless you all this Sunday, see you at church"],
  ["food", "আজকের দুপুরে গরম ভাত, ডাল আর ইলিশ মাছ ভাজা"],
  ["food", "Tried the new ramen place in Banani, the broth is unreal"],
  ["tech", "Our team built an app that reads medicine labels aloud, it runs fully on device"],
  ["tech", "ফোন স্লো হয়ে গেলে এই ৫টি সেটিংস বদলে ফেলুন"],
  ["education", "How I prepared for IELTS in six weeks and got 7.5"],
  ["education", "school life er shei class gulo khub miss kori, sir er boka o"],
  ["jobs", "We need a graphic designer, full time, Gulshan office. Salary negotiable"],
  ["jobs", "প্রাথমিক শিক্ষক নিয়োগের ভাইভার তারিখ ঘোষণা"],
  ["money", "How I saved my first one lakh taka on a small income"],
  ["shopping", "Winter hoodies back in stock! 890 tk only, message us your size"],
  ["shopping", "অরিজিনাল চামড়ার ওয়ালেট, ডেলিভারি চার্জ ফ্রি"],
  ["health", "সকালে খালি পেটে কুসুম গরম পানি খেলে কী হয়"],
  ["health", "Back pain from sitting all day? Try these three stretches"],
  ["travel", "Woke up above the clouds in Sajek, no filter needed"],
  ["travel", "Which is better for a honeymoon trip, Bali or the Maldives?"],
  ["comedy", "আমার বন্ধু: কাল থেকে পড়ব। পরদিন: 😂😂 হাহা"],
  ["fashion", "Eid look 2: black jamdani with silver jewellery"],
  ["gaming", "Anyone up for a few rounds of Valorant tonight? Need two more"],
  ["science", "Astronomers have found a planet that orbits two suns"],
  ["vehicles", "Took the Gixxer out on the Mawa highway, smooth as butter"],
  ["animals", "পাঁচটা ছানা দিয়েছে আমাদের বিড়াল, কেউ নিতে চাইলে জানাবেন"],
  ["relationships", "Seven years married and she still steals my fries"],
];
const PLAIN = [
  "Finally moved into the new flat, boxes everywhere", "আজ অনেক দিন পর স্কুলের বন্ধুদের সাথে দেখা",
  "Power cut again, third time today", "kal ke ke asbi bol, ami thakbo bikale", "Lovely light in the window this morning",
  "তোমরা সবাই ভালো থেকো, আবার দেখা হবে", "Thank you for 1000 followers, means a lot to me",
  "মন খারাপের দিনে কারও সাথে কথা বলতে ইচ্ছে করে না", "Does anyone have the number of the electrician in block C?",
  "New profile picture", "Ma er hater moto kichu nai", "It took me a while but I said what I had to say",
];
const found = await topicsOf(POSTS.map(([, text]) => text));
const misses = POSTS.filter(([topic], i) => !found[i].includes(topic));
const alarms = [];
(await topicsOf(PLAIN)).forEach((topics, i) => topics.length && alarms.push(`${PLAIN[i]} [${topics}]`));
console.log(`new posts: topic found in ${POSTS.length - misses.length}/${POSTS.length}, false alarms ${alarms.length}/${PLAIN.length}`);
for (const [topic, text] of misses) console.log(`  missed ${topic}: ${text}`);
for (const alarm of alarms) console.log(`  false alarm: ${alarm}`);
check(misses.length <= 3, "finds nearly every topic");
check(alarms.length <= 2, "leaves plain posts alone");

// Sure words count even where the AI is weak, as in Banglish.
const [banglish] = await topicsOf(["nirbachon kobe hobe keu jane na"]);
check(banglish.includes("politics"), `a sure word counts in Banglish: ${banglish}`);

// A correction holds for that post and similar ones, but not for the whole topic.
const funny = "The election of class captain was so much fun today";
const [before] = await topicsOf([funny]);
check(before.includes("politics"), `test post should look like politics: ${before}`);
const corrections = [{ topic: "politics", vector: await brain.remember(funny) }];
const [same, similar, real] = await topicsOf(
  [funny, "Our class captain election today was great fun", "The prime minister spoke about the national election"], { corrections });
check(!same.includes("politics"), "a correction is remembered");
check(!similar.includes("politics"), "and holds for a similar post");
check(real.includes("politics"), "but real politics is still found");

// Topics the user typed, found by meaning.
const own = ["own:gardening"];
const [plants, other] = await topicsOf(["Repotted my roses and watered the tomato seedlings", "The meeting starts at nine tomorrow"], { own });
check(plants.includes("own:gardening"), "a typed topic is found without its word");
check(!other.includes("own:gardening"), "but not everywhere");

console.log(`${total - failed}/${total} AI checks passed`);
process.exit(failed ? 1 : 0);
