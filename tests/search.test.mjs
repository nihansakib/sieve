// Search codes and the Facebook addresses they become. Run with: node tests/search.test.mjs
import { readFileSync } from "node:fs";

for (const file of ["shared/features.js", "shared/follow.js", "shared/search.js"]) {
  (0, eval)(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
}
const now = new Date(2026, 11, 21);
const pages = [
  { key: "/nasa", name: "NASA - National Aeronautics", url: "https://www.facebook.com/NASA", isPage: true, aliases: ["/profile.php?id=54971236771"] },
  { key: "/karim", name: "Abdul Karim", url: "https://www.facebook.com/karim", isPage: false, id: "100000000000042" },
  { key: "/rahim", url: "https://www.facebook.com/rahim", isPage: false },
];
const read = (text, me = "7") => SCROLLUMA.search.read(text, { pages, me, now });

let total = 0;
let failed = 0;
const same = (name, got, want) => {
  total++;
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  failed++;
  console.log(`FAIL ${name}\n     got ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
};
// An address, taken apart: where, what, and the filters in it.
const parts = (text) => {
  const { url, error } = read(text);
  if (error) return error;
  const { origin, pathname, searchParams } = new URL(url);
  const filters = searchParams.get("filters");
  const inside = filters && Object.fromEntries(Object.entries(JSON.parse(atob(filters))).map(([key, value]) => [key, JSON.parse(value)]));
  return [origin.replace("https://www.", "") + pathname, searchParams.get("q"), ...(inside ? [inside] : [])];
};
const days = (text) => {
  const { args } = parts(text)[2]["rp_creation_time:0"];
  const { start_day, end_day } = JSON.parse(args);
  return `${start_day} ${end_day}`;
};

same("plain words search posts", parts("eid mubarak"), ["facebook.com/search/posts/", "eid mubarak"]);
same("Bangla words", parts("ঈদ মোবারক"), ["facebook.com/search/posts/", "ঈদ মোবারক"]);
same("a phrase stays together", parts('"new moon" dhaka'), ["facebook.com/search/posts/", '"new moon" dhaka']);
same("words with a colon are words", parts("note:this 10:30"), ["facebook.com/search/posts/", "note:this 10:30"]);
for (const kind of ["photos", "videos", "people", "pages", "groups", "events", "places"]) {
  same(`in:${kind}`, parts(`in:${kind} moon`), [`facebook.com/search/${kind}/`, "moon"]);
}
same("newest first", parts("moon sort:new"), ["facebook.com/search/posts/", "moon", { "recent_posts:0": { name: "recent_posts", args: "" } }]);
same("by you", parts("moon by:me")[2], { "rp_author:0": { name: "author_me", args: "" } });
same("by friends", parts("BY:Friends moon")[2], { "rp_author:0": { name: "author_friends_feed", args: "" } });
same("a year, as Facebook writes it", JSON.parse(parts("moon year:2023")[2]["rp_creation_time:0"].args),
  { start_year: "2023", start_month: "2023-1", start_day: "2023-1-1", end_year: "2023", end_month: "2023-12", end_day: "2023-12-31" });
same("a month knows its last day", days("moon month:2024-02"), "2024-2-1 2024-2-29");
same("one day", days("moon day:2023-05-14"), "2023-5-14 2023-5-14");
same("since", days("moon after:2022-06"), "2022-6-1 2026-12-21");
same("until", days("moon before:2010"), "2004-1-1 2010-12-31");
same("between", days("moon after:2020 before:2021-03"), "2020-1-1 2021-3-31");
same("this year ends today", days("moon year:2026"), "2026-1-1 2026-12-21");
same("the last days, over a new month", days("moon last:30"), "2026-11-21 2026-12-21");
same("on a page, by its page number", parts("moon on:nasa"), ["facebook.com/search/posts/", "moon", { "rp_author:0": { name: "author", args: "54971236771" } }]);
const author = (text) => parts(text)[2]["rp_author:0"].args;
same("on a page, by a pasted link", author("moon on:https://www.facebook.com/NASA"), "54971236771");
same("on a profile, by the start of its name", author("moon on:abdulk"), "100000000000042");
same("on a profile with a year", [author("eid on:karim year:2020"), days("eid on:karim year:2020")], ["100000000000042", "2020-1-1 2020-12-31"]);
same("through Google", new URL(read("moon on:nasa year:2023 via:google").url).searchParams.get("q"), "moon site:facebook.com/NASA after:2023-01-01 before:2023-12-31");
same("in plain words", read("moon on:karim year:2020 sort:new").says, "Posts with moon, by Abdul Karim, in 2020, newest first");
same("other dates in plain words", ["month:2023-05", "day:2023-05-14", "last:7", "after:2022", "after:2022 before:2023"].map((date) => read(`moon ${date}`).says.replace("Posts with moon, ", "")),
  ["in 2023-05", "on 2023-05-14", "in the last 7 days", "since 2022", "from 2022-01-01 to 2023-12-31"]);

same("a hashtag", [parts("tag:eid")[0], parts("tag:#ঈদ")[0]], ["facebook.com/hashtag/eid", `facebook.com/hashtag/${encodeURIComponent("ঈদ")}`]);
same("your own likes", new URL(read("my:likes").url).searchParams.get("category_key"), "LIKEDPOSTS");
same("you and somebody else", read("with:karim").url, "https://www.facebook.com/friendship/7/100000000000042/");
same("which needs to know who you are", /while logged in/.test(read("with:karim", null).error), true);
same("things for sale", read("chair in:marketplace city:Dhaka min:500 max:2000 last:5 sort:new").url,
  "https://www.facebook.com/marketplace/dhaka/search/?query=chair&minPrice=500&maxPrice=2000&daysSinceListed=7&sortBy=creation_time_descend");

// Codes that show everything of somebody, in the home feed.
const shown = ({ page, part, url, error }) => error ?? [page?.key, part, url.replace("https://www.facebook.com", "")];
same("all posts of a checked page", shown(read("all:nasa")), ["/nasa", "All posts", "/NASA"]);
same("photos somebody is tagged in", shown(read("tagged:karim")), ["/karim", "Tagged photos", "/karim/photos_of"]);
same("other parts", ["photos", "reels", "about"].map((code) => read(`${code}:karim`).part), ["Photos", "Reels", "About"]);
same("in plain words too", [read("tagged:karim").says, read("about:karim").says], ["Tagged photos of Abdul Karim, in your feed", "About Abdul Karim, in your feed"]);
same("a link that was not checked yet", shown(read("all:https://www.facebook.com/profile.php?id=100058870425845")), ["/profile.php?id=100058870425845", "All posts", "/profile.php?id=100058870425845"]);
same("a word finds everything with it", parts("all:eid mubarak 2023"), ["facebook.com/search/top/", "eid mubarak 2023"]);

// The user's own codes.
const own = { khela: "cricket on:nasa sort:new", nasar: "all:nasa" };
const mine = (text) => SCROLLUMA.search.read(text, { pages, now, own });
same("a code is made", mine("!Moon = moon nasa 2023").save, { name: "moon", text: "moon nasa 2023" });
same("and says what it does", mine("!moon = moon nasa 2023").says, "Saves !moon. Posts with moon, by NASA - National Aeronautics, in 2023");
same("it stands for its search", mine("!khela").url, read("cricket on:nasa sort:new").url);
same("with more words", mine("!KHELA 2023").url, read("cricket on:nasa sort:new year:2023").url);
same("it can show somebody", shown(mine("!nasar")), ["/nasa", "All posts", "/NASA"]);
same("one can be made from another", mine("!notun = !khela 2023").save.text, "cricket on:nasa sort:new 2023");
same("Bangla names", mine("!খেলা = ক্রিকেট").save, { name: "খেলা", text: "ক্রিকেট" });
same("ready searches for it too", SCROLLUMA.search.ideas("!khela", { pages, now, own }).length > 2, true);
same("none while making one", SCROLLUMA.search.ideas("!x = moon", { pages, now, own }), []);
same("mistakes are explained", ["!none", "!x =", "!x = moon year:1999", `!x = ${"moon ".repeat(50)}`].map((text) => mine(text).error?.slice(0, 22)),
  ["You have no !none yet.", "Write a search after !", "year: needs a date suc", "That is too long for a"]);
same("there is a limit", /room for 30/.test(SCROLLUMA.search.read("!x = moon", { own: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`c${i}`, "moon"])) }).error), true);
same("inherited names are no codes", /You have no/.test(mine("!constructor").error), true);

// In the user's own words. The right side is the same search written in codes.
for (const [text, coded] of Object.entries({
  "eid 2023": "eid year:2023", "eid 2023 er": "eid year:2023", "ঈদ ২০২৩ সালের": "ঈদ year:2023", "eid may 2023": "eid month:2023-05", "ঈদ মে ২০২৩": "ঈদ month:2023-05",
  "moon today": "moon day:2026-12-21", "gotokaler khela": "khela day:2026-12-20", "last 10 days moon": "moon last:10", "গত ১০ দিনের খেলা": "খেলা last:10",
  "last week moon": "moon last:7", "goto mash moon": "moon month:2026-11", "last year moon": "moon year:2025", "ei bochor er moon": "er moon year:2026",
  "eid notun": "eid sort:new", "eid chobi": "eid in:photos", "ঈদ ছবি": "ঈদ in:photos", "moon videos": "moon in:videos", "cricket group": "cricket in:groups",
  "nasa moon 2023 latest": "moon on:nasa year:2023 sort:new", "karimer eid": "eid on:karim", "karim er eid": "eid on:karim", "abdul eid": "eid on:karim", "nasa's moon": "moon on:nasa",
  "eid my friends": "eid by:friends", "bondhuder eid": "eid by:friends", "amar post eid": "eid by:me", "my likes": "my:likes", "amar comment": "my:comments",
  "chair marketplace under 2000": "chair in:marketplace max:2000", "phone marketplace e 500 theke 2000 taka notun": "phone in:marketplace min:500 max:2000 sort:new",
  "sofa marketplace 3000 takar niche": "sofa in:marketplace max:3000", "sofa marketplace 3000 er niche last 7 days": "sofa in:marketplace max:3000 last:7",
  // Left alone: words in quotes, ordinary words in the middle, and a search with nothing else in it.
  '"eid 2023"': '"eid 2023"', "new moon": '"new" moon', "video game news": '"video" game news', "2023": '"2023"', "nasa": '"nasa"', "2019 moon year:2023": '"2019" moon year:2023',
  "may flowers": '"may" flowers', "moon 1999": '"moon" 1999',
})) {
  const plain = (value) => value?.replaceAll("%22", "");
  same(`"${text}" means ${coded}`, plain(read(text).url) ?? read(text), plain(read(coded).url) ?? read(coded));
}

const ideas = SCROLLUMA.search.ideas("moon", { pages, now });
same("ready searches while typing", ideas.map(({ text }) => text), ["moon sort:new", "moon on:nasa", "moon on:karim", "moon year:2026", "moon by:friends", "moon in:videos", "moon in:marketplace", "moon via:google"]);
same("each somewhere else", new Set(ideas.map(({ url }) => url)).size, ideas.length);
same("only those that work", SCROLLUMA.search.ideas("moon", { pages: [pages[2]], now }).some(({ text }) => /on:rahim/.test(text)), false);
same("none without words", SCROLLUMA.search.ideas("my:likes", { pages, now }), []);
same("they keep what was understood, and not its words", SCROLLUMA.search.ideas("karim eid 2023 notun", { pages, now }).map(({ text }) => text),
  ["eid year:2023 sort:new on:nasa", "eid year:2023 sort:new by:friends", "eid in:videos", "eid sort:new in:marketplace", "eid on:/karim year:2023 via:google"]);
same("none for a mistake", SCROLLUMA.search.ideas("moon year:1999", { pages, now }), []);

for (const [text, word] of Object.entries({
  "": "Add a word", "year:2023": "Add a word", "moon in:cats": "in: knows", "moon by:nasa": "by: knows", "moon sort:old": "sort: knows new", "moon via:bing": "via: knows",
  "moon year:": "Write something after year:", "moon year:2023 year:2024": "once", "moon year:1999": "year: needs", "moon year:2027": "year: needs", "moon year:2023-05": "year: needs",
  "moon month:2023-13": "month: needs", "moon day:2023-02-30": "day: needs", "moon last:week": "last: needs", "moon after:2024 before:2023": "no day",
  "moon on:unknown": "Check the link of unknown", "moon on:rahim": "Open All posts of rahim", "moon on:nasa by:me": "on: works", "moon in:people year:2023": "Dates, by:",
  "moon in:photos sort:new": "posts only", "moon in:photos year:2023": "posts only",
  "moon likes:karim": "shows nobody", "commented:karim": "shows nobody", "my:friends": "my: knows", "my:likes moon": "alone", "moon tag:eid": "alone", "tag:a-b": "one word",
  "tagged:unknown": "Check the link of unknown", "all:nasa moon": "use on:nasa", "all:eid sort:new": "words only", "with:unknown": "Check the link of unknown", "with:rahim": "Open All posts of rahim", "moon max:20": "in:marketplace only", "chair in:marketplace by:me": "in:marketplace works",
  "chair in:marketplace last:60": "up to 30 days", "chair in:marketplace max:cheap": "max: needs a price", "chair in:marketplace year:2023": "in:marketplace works", "moon by:me via:google": "via:google works",
})) same(`"${text}" is explained`, read(text).error?.includes(word) || read(text), true);

// Every code in the list works, together with a word.
for (const [level, codes] of SCROLLUMA.search.codes(now)) {
  for (const [code] of codes) {
    const text = code.replace(":name", ":nasa");
    const words = SCROLLUMA.search.isAlone(code) ? "" : /^(max|city):/.test(code) ? "moon in:marketplace " : "moon ";
    same(`${level}: ${code}`, read(words + text).error, undefined);
  }
}

console.log(`${total - failed}/${total} search checks passed`);
process.exitCode = failed ? 1 : 0;
