// Links people may paste under Follow. Run with: node tests/follow.test.mjs
import { readFileSync } from "node:fs";

for (const file of ["shared/features.js", "shared/follow.js"]) {
  (0, eval)(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
}
const { parse, keyOf, partOf, embedUrl, sections, newPosts, nameOf } = SCROLLUMA.follow;

let total = 0;
let failed = 0;
const check = (ok, message) => {
  total++;
  if (ok) return;
  failed++;
  console.log(`FAIL ${message}`);
};

const PAGES = {
  "/nasa": [
    "https://www.facebook.com/NASA", "https://www.facebook.com/NASA/", "facebook.com/nasa", "www.facebook.com/NASA?mibextid=abc", "@NASA",
    "NASA", "  https://m.facebook.com/NASA/posts/pfbid02abc?__tn__=x ", "https://web.facebook.com/NASA/photos", "http://fb.com/NASA",
    "https://www.facebook.com/pg/NASA/posts/", "https://bn-in.facebook.com/NASA", "HTTPS://WWW.FACEBOOK.COM/NASA#about",
  ],
  "/profile.php?id=100012345678901": [
    "https://www.facebook.com/profile.php?id=100012345678901", "https://www.facebook.com/profile.php?id=100012345678901&sk=about",
    "https://www.facebook.com/100012345678901", "https://www.facebook.com/people/Some-One/100012345678901/",
    "https://www.facebook.com/p/Some-Shop-100012345678901/", "https://www.facebook.com/pages/Some-Shop/100012345678901",
    "https://www.facebook.com/permalink.php?story_fbid=pfbid0x&id=100012345678901",
  ],
  "/some.page-1": ["https://www.facebook.com/some.page-1"],
  "/প্রথমআলো": ["https://www.facebook.com/%E0%A6%AA%E0%A7%8D%E0%A6%B0%E0%A6%A5%E0%A6%AE%E0%A6%86%E0%A6%B2%E0%A7%8B"],
};
for (const [key, links] of Object.entries(PAGES)) {
  for (const link of links) check(parse(link).key === key, `"${link}" gave ${JSON.stringify(parse(link))}`);
}

const NOT_PAGES = {
  group: ["https://www.facebook.com/groups/123456/", "facebook.com/groups/some.group/posts/1"],
  post: ["https://www.facebook.com/reel/123", "https://www.facebook.com/watch/?v=1", "https://www.facebook.com/photo/?fbid=1", "https://www.facebook.com/story.php?story_fbid=1"],
  Share: ["https://www.facebook.com/share/1AbCdEf/", "https://www.facebook.com/share/p/1AbCdEf/"],
  "not a Facebook": [
    "", "   ", "https://example.com/NASA", "https://facebook.com.evil.example/NASA", "https://evil.example/facebook.com/NASA", "https://www.facebook.com/",
    "https://www.facebook.com/marketplace/", "https://www.facebook.com/login.php?next=x", "javascript:alert(1)", "hello there", "https://notfacebook.com/NASA",
    "https://www.facebook.com/<script>",
  ],
};
for (const [word, links] of Object.entries(NOT_PAGES)) {
  for (const link of links) check(parse(link).error?.includes(word), `"${link}" gave ${JSON.stringify(parse(link))}, want an error with "${word}"`);
}

check(keyOf("/54971236771") === "/profile.php?id=54971236771", "a bare number is the same page as its profile.php address");

for (const [path, part] of Object.entries({
  "/NASA": "", "/NASA/": "", "/NASA/posts/": "", "/NASA/posts/123": "post", "/NASA/photos_of": "photos_of", "/NASA/reels_tab": "reels",
  "/profile.php?id=1000": "", "/profile.php?id=1000&sk=photos": "photos",
  "/people/Some-Shop/100058870425845/": "", "/people/Some-Shop/100058870425845/?sk=reels_tab": "reels",
  "/p/x-100058870425845/": "", "/p/Some-Shop-100058870425845/": "",
})) check(partOf(new URL(path, "https://www.facebook.com")) === part, `the part of the page in ${path}`);
check(parse("https://www.facebook.com/NASA").url === "https://www.facebook.com/NASA", "the address keeps its capitals");
const url = new URL(embedUrl(parse("https://www.facebook.com/profile.php?id=100012345678901&x=1"), { width: 340, height: 500, isShown: true }));
check(url.origin + url.pathname === "https://www.facebook.com/plugins/page.php", "embeds come from Facebook");
check(url.searchParams.get("href") === "https://www.facebook.com/profile.php?id=100012345678901" && url.searchParams.get("shown") === "1", `embed address: ${url}`);
const tagged = (link) => sections(parse(link)).find(({ label }) => label === "Tagged photos").url;
check(tagged("facebook.com/NASA") === "https://www.facebook.com/NASA/photos_of", "a section of a named page");
check(tagged("facebook.com/profile.php?id=100012345678901") === "https://www.facebook.com/profile.php?id=100012345678901&sk=photos_of", "a section of a numbered page");
check(sections(parse("facebook.com/NASA"))[0].url === "https://www.facebook.com/NASA", "all posts are on the page itself");
check(newPosts({ posts: [{ id: "a" }, { id: "b" }], seen: ["b"] }).map(({ id }) => id).join() === "a", "new posts are those not seen");
check(newPosts({}).length === 0, "a page that was never read has no new posts");
check(nameOf({ key: "/nasa" }) === "nasa" && nameOf({ key: "/nasa", name: "NASA" }) === "NASA", "a page has a name before it was read");

console.log(`${total - failed}/${total} follow checks passed`);
process.exit(failed ? 1 : 0);
