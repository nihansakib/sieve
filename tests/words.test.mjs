// Muted words: what must match and, just as important, what must not.
// Run with: node tests/words.test.mjs
import { readFileSync } from "node:fs";

globalThis.SCROLLUMA = {};
(0, eval)(readFileSync(new URL("../content/words.js", import.meta.url), "utf8"));
const { createMatcher } = SCROLLUMA.words;

const MATCH = [
  ["cricket", "আজ ক্রিকেট খেলা"], ["cricket", "ক্রিকেটের খবর"], ["cricket", "Crickets at night"],
  ["ক্রিকেট", "ajke cricket match"], ["নির্বাচন", "nirbachon kobe hobe"], ["nirbachon", "নির্বাচনে কে জিতবে"],
  ["politics", "পলিটিক্স নিয়ে কথা"], ["football", "ফুটবল বিশ্বকাপ"], ["facebook", "ফেসবুকে দেখলাম"],
  ["biye", "ওর বিয়ে কাল"], ["বিয়ে", "or biye kal"], ["hasina", "হাসিনা"], ["trump", "ট্রাম্পের ভাষণ"],
  ["israel", "ইসরায়েল"], ["party", "পার্টি হবে"], ["bank", "ব্যাংক বন্ধ"], ["argentina", "আর্জেন্টিনা জিতেছে"],
  ["messi", "মেসি গোল দিল"], ["awami", "আওয়ামী লীগ"], ["vote", "ভোট দিন"], ["game", "নতুন গেম"],
  ["real madrid", "Real Madrid won"], ["real madrid", "রিয়াল মাদ্রিদ জিতেছে"], ["চাকরি", "chakri dorkar"],
  ["ঢাকা", "dhaka theke"], ["giveaway", "Big GIVEAWAY!"], ["২০২৬", "২০২৬ সালে"],
  ["ভোট", "vote din"], ["note", "নোট বই"], ["kotha", "কথা"], ["gold", "গোল্ডের দাম"], ["jamaat", "জামায়াত"],
];
const KEEP = [
  ["hot", "এটা হতে পারে"], ["party", "আমি পারতে চাই"], ["cat", "কত টাকা"], ["art", "the party started"],
  ["cricket", "critical ticket"], ["real madrid", "a real day in Madrid"], ["ban", "বন অনেক সুন্দর"],
  ["trump", "a trumpet"], ["game", "গ্রামে যাব"], ["vote", "ভাত খাব"], ["বিয়ে", "by the way"],
  ["bank", "বানান ভুল"], ["parker", "নানা প্রকার ফল"], ["sale", "ছেলে এসেছে"], ["কাল", "call me"],
  ["bat", "ভাত খাব"], ["hot", "সে হত"], ["vote", "ভেতরে যাও"], ["real", "রোল নম্বর"], ["kalo", "কাল আসব"], ["boro", "বর এসেছে"],
];

let failed = 0;
for (const [list, want] of [[MATCH, true], [KEEP, false]]) {
  for (const [muted, text] of list) {
    if (Boolean(createMatcher([muted])(text)) === want) continue;
    failed++;
    console.log(`FAIL "${muted}" should ${want ? "" : "not "}match "${text}"`);
  }
}
console.log(`${MATCH.length + KEEP.length - failed}/${MATCH.length + KEEP.length} word checks passed`);
process.exit(failed ? 1 : 0);
