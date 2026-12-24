// The topic engine on everyday sentences in English, Bangla and Banglish.
// Run with: node tests/topics.test.mjs
import { readFileSync } from "node:fs";

for (const file of ["shared/features.js", "content/words.js", "content/topics.js"]) {
  (0, eval)(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
}
const { createClassifier, lesson } = SCROLLUMA.topicEngine;
const classify = createClassifier();
const topicsOf = (text, model = classify) => model([{ text }]).map(({ id }) => id);

// The topic must be found.
const ABOUT = {
  cricket: ["কালকে ক্রিকেটের ফাইনাল, সবাই আসবে", "Kohli hits another century!", "ajke bpl er khela dekhbo", "৩ উইকেটে জিতলো বাংলাদেশ", "#IPL2026 starts tonight"],
  football: ["মেসি আজও গোল করলেন", "Champions League final tonight", "argentina vs brazil match dekhbe ke ke?", "রোনালদোর নতুন রেকর্ড"],
  politics: ["nirbachon kobe hobe keu jane na", "প্রধানমন্ত্রী আজ সংসদে ভাষণ দিলেন", "Trump signs a new order", "বিএনপির সমাবেশ আজ", "deshe rajniti niye keu kotha bolte chay na"],
  news: ["Breaking news: schools closed tomorrow", "সাংবাদিক সম্মেলনে যা বললেন তিনি", "আজকের সংবাদ শিরোনাম"],
  violence: ["সড়ক দুর্ঘটনায় তিনজন নিহত", "Man killed in shooting near station", "পুলিশ দুইজনকে গ্রেপ্তার করেছে"],
  movies: ["নতুন নাটক আসছে ঈদে", "The trailer of the new Marvel movie is out", "শাকিব খানের নতুন সিনেমা", "ei natok ta onek sundor"],
  music: ["নতুন গান রিলিজ হলো", "Best concert of my life", "এই গানটা শুনলে মন ভালো হয়ে যায়", "guitar cover of my favourite song"],
  religion: ["নামাজের সময়সূচি", "Surah Al Mulk before sleep", "পবিত্র কোরআনের আয়াত", "এই হাদিসটি সবার জানা দরকার", "ramadan mubarak to all"],
  food: ["গরুর মাংসের ভর্তা রেসিপি", "Easy chicken biryani at home", "ajke ranna korlam khichuri", "রান্নাঘরে আজ স্পেশাল বিরিয়ানি"],
  tech: ["নতুন আইফোন কেমন হলো", "Learn JavaScript and web development", "ল্যাপটপ কেনার আগে যা জানবেন", "ChatGPT can now do this"],
  education: ["এইচএসসি পরীক্ষার রেজাল্ট কবে", "University admission is open", "porikkha kemon holo tomader?", "বৃত্তি পেলেন ১০০ শিক্ষার্থী"],
  jobs: ["ব্যাংকে নিয়োগ বিজ্ঞপ্তি প্রকাশ", "We are hiring two designers", "chakri khujchen? ekhane dekhun", "৪৬তম বিসিএস প্রিলির প্রস্তুতি"],
  money: ["Bitcoin just hit a new high", "ঘরে বসে ফ্রিল্যান্সিং করে আয়", "শেয়ারবাজারে আজ বড় পতন", "ছোট ব্যবসা শুরু করার উপায়"],
  shopping: ["৫০% ডিসকাউন্ট চলছে, অর্ডার করুন এখনই", "Free delivery all over Dhaka", "Cash on delivery available, inbox for price"],
  health: ["ডায়াবেটিস রোগীর খাবার তালিকা", "10 minute workout for beginners", "ওজন কমানোর সহজ উপায়", "ডেঙ্গু থেকে বাঁচতে যা করবেন"],
  travel: ["কক্সবাজার ভ্রমণের সেরা সময়", "sajek valley te amader tour", "Visa free countries for Bangladeshi passport", "সাজেকের পাহাড়ে এক রাত"],
  comedy: ["এই মিমটা দেখে হাসি থামছে না", "Funny moments caught on camera", "আজকের সেরা জোকস"],
  fashion: ["ঈদের নতুন শাড়ি কালেকশন", "My everyday makeup routine", "Winter outfit ideas", "স্কিনকেয়ার রুটিন কেমন হওয়া উচিত"],
  gaming: ["Free Fire new update is here", "পাবজি খেলতে কে কে আসবে", "Minecraft house build tutorial", "#FreeFire squad needed"],
  science: ["NASA found water on a distant planet", "কৃষ্ণগহ্বর নিয়ে বিজ্ঞানীদের নতুন তথ্য", "Quantum physics explained simply"],
  vehicles: ["নতুন মোটরসাইকেল কিনলাম", "Toyota launches a hybrid car", "ইয়ামাহা বাইকের মাইলেজ কত"],
  animals: ["আমার বিড়ালটা সারাদিন ঘুমায়", "This puppy needs a home", "রাস্তার কুকুরদের খাবার দিন"],
  relationships: ["বন্ধুর বিয়েতে গিয়েছিলাম", "Five years since our wedding", "or breakup hoye geche", "biye korbo na ar"],
};

// Everyday posts with no topic. Words here look or sound like topic words.
const NOTHING = [
  "Happy birthday my friend", "আজ মনটা ভালো নেই", "Good morning everyone", "কেমন আছো সবাই?",
  "অনেক দিন পর দেখা হলো", "I really care about you", "She is later than usual today", "তোমাকে হতে হবে সাহসী",
  "Thank you all for the wishes", "কাল সকালে বৃষ্টি হতে পারে", "ki obostha sobar", "ajke onek gorom",
  "আমাকে একটু সময় দাও", "My goal is to be kind", "Moving on from here", "বাসায় কেউ নেই এখন",
  "Took a long walk in the evening", "ভাত খেয়ে ঘুমাতে যাব", "Feeling tired after a long day", "তুমি আসলে ভালো লাগতো",
  "Can someone lend me an umbrella?", "রাতে দেখা হবে", "barite jabo kalke", "Lost my keys again", "এই ছবিটা গত বছরের",
];

// Topics that must not be found in these.
const NOT_ABOUT = [
  ["violence", "Free Fire new event tonight"], ["cricket", "Sakib is my best friend"],
  ["politics", "Birthday party at my place"], ["music", "আমার প্রাণের বাংলাদেশ"],
  ["football", "My goal this year is to read more"], ["vehicles", "Please take care of yourself"],
  ["animals", "It is raining cats and dogs"], ["fashion", "জামাই আদর চলছে"],
  ["religion", "The sun was bright"], ["food", "food for thought"], ["health", "Heart of the city"],
  // Ordinary words and names that sound like a topic word in the other script.
  ["animals", "This went viral overnight"], ["violence", "Dhaka is busy today"], ["violence", "Dhakay ashlam ajke"],
  ["science", "I read a novel and loved the story"], ["religion", "ajker khabar khub moja"],
  ["religion", "Saiful Islam got a new phone"], ["religion", "নজরুল ইসলাম আসছেন কালকে"], ["tech", "oi dhoroner kotha bolo na"],
  ["travel", "Protein shake with my partner"], ["food", "What a match that was"],
];

let total = 0;
let failed = 0;
const check = (ok, message) => {
  total++;
  if (ok) return;
  failed++;
  console.log(`FAIL ${message}`);
};

for (const [topic, sentences] of Object.entries(ABOUT)) {
  for (const text of sentences) check(topicsOf(text).includes(topic), `${topic} not found in "${text}": got [${topicsOf(text)}]`);
}
for (const text of NOTHING) check(!topicsOf(text).length, `nothing expected in "${text}": ${JSON.stringify(classify([{ text }]))}`);
for (const [topic, text] of NOT_ABOUT) check(!topicsOf(text).includes(topic), `${topic} wrongly found in "${text}"`);
check(Object.keys(ABOUT).length === SCROLLUMA.topics.length, "every topic has sentences");

// An author's name says what a page is about, but a person's name does not.
const byAuthor = (name, text) => classify([{ text }, { text: name, sureOnly: true }]).map(({ id }) => id);
for (const name of ["Saiful Islam", "Islam Jannat", "জান্নাত আক্তার", "Puja Das", "মিম রহমান", "Rana Ahmed"]) {
  check(!byAuthor(name, "Good morning everyone").length, `the name "${name}" is not a topic`);
}
check(byAuthor("ESPN Cricket", "Good morning everyone").includes("cricket"), "a page's name is");
check(topicsOf("ইসলাম শান্তির ধর্ম").includes("religion"), "the religion itself is still found");
check(topicsOf("please take a note", createClassifier({ own: ["own:নোট"] })).includes("own:নোট"), "own topics may match any word by sound");

// Strictness, own topics and corrections.
const hintOnly = "Nice goal by the striker in that match";
check(topicsOf("What a goal", createClassifier({ strictness: "eager" })).includes("football"), "eager takes one hint");
check(!topicsOf("What a goal").length, "balanced does not take one hint");
check(topicsOf(hintOnly).includes("football"), "balanced takes several hints");
check(topicsOf("আরডুইনো দিয়ে প্রজেক্ট", createClassifier({ own: ["own:arduino"] })).includes("own:arduino"), "own topic across scripts");
const corrected = createClassifier({ trust: { "topic:politics:trump": 0.6, "topic:politics:ট্রাম্প": 0.6 } });
check(!topicsOf("My trump card is patience", corrected).includes("politics"), "a correction weakens the word");
check(topicsOf("Trump wins the election", corrected).includes("politics"), "but not the topic");

// Learning: a new name, always seen with cricket words, becomes a hint.
const vocab = { words: {} };
const study = (text) => {
  const taught = lesson(text, classify([{ text }]));
  for (const term of taught?.terms ?? []) {
    const counts = (vocab.words[term] ??= {});
    counts[taught.topic] = (counts[taught.topic] ?? 0) + 1;
  }
};
for (const n of ["first", "second", "third", "fourth"]) study(`Cricket: Zubayer Karimov took a wicket in the ${n} innings, brilliant`);
for (const n of ["Dhaka", "Khulna", "Sylhet", "Bogura"]) study(`Brilliant weather around ${n} this morning, stay cheerful neighbours`);
const learned = SCROLLUMA.learnedWords(vocab);
check(learned.cricket?.includes("zubayer") && learned.cricket.includes("karimov"), `learns names: ${JSON.stringify(learned)}`);
check(!learned.cricket?.includes("brilliant"), "does not learn words used everywhere");
check(topicsOf("Zubayer Karimov is back", createClassifier({ learned })).includes("cricket"), "uses what it learned");

console.log(`${total - failed}/${total} topic checks passed`);
process.exit(failed ? 1 : 0);
