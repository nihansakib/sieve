// Tries Checking link on Facebook's real page embed, without a login. It opens two
// public pages, so it needs the internet and is not part of `npm test`.
//   node live.mjs <extension folder> <screenshot folder>
// The news feed around the panel is the made-up page from fixture.html.
import { chromium } from "playwright";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [EXT, SHOTS] = process.argv.slice(2);
const HOME = "https://www.facebook.com/";
const LINKS = [`${HOME}NASA`, `${HOME}zuck`];
const LIMIT_MS = 40000;
const LOOK = `<style>
  body { margin: 0; background: #f2f4f7; font: 15px system-ui; }
  [role=main] { width: 590px; margin: 20px auto; }
  #feed [aria-posinset] { margin: 0 0 16px; padding: 14px; border-radius: 10px; background: #fff; }
  [role=banner], #left, [role=complementary], [aria-label="Stories"] { display: none; }
</style>`;

const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), "scrolluma-")), {
  channel: "chromium", headless: true, viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
const fixture = LOOK + (await readFile(join(EXT, "tests/fixture.html"), "utf8"));
await context.route(HOME, (route) => route.fulfill({ contentType: "text/html", body: fixture }));

const popup = await context.newPage();
await popup.goto(new URL("popup/popup.html", worker.url()).href);
await popup.evaluate(async (links) => {
  for (const link of links) await chrome.runtime.sendMessage({ type: "follow", page: SCROLLUMA.follow.parse(link) });
}, LINKS);
const fb = await context.newPage();
await fb.goto(HOME);

const end = Date.now() + LIMIT_MS;
let follows;
do {
  await new Promise((done) => setTimeout(done, 200));
  ({ follows } = await popup.evaluate(() => chrome.storage.local.get("follows")));
} while (follows.some(({ isPage }) => isPage === null) && Date.now() < end);

for (const { key, name, isPage, posts } of follows) console.log(key, isPage ? `${name}: ${posts.length} posts` : "FAIL: no posts");
if (SHOTS) {
  await fb.waitForLoadState("networkidle").catch(() => {});
  await fb.screenshot({ path: join(SHOTS, "live-panel.png") });
}

// The home feed with somebody's posts in it, scrolled with the wheel.
await fb.addStyleTag({ content: '[role="banner"] { display: block; position: fixed; inset: 0 0 auto; height: 56px; overflow: hidden }' });
await popup.evaluate((link) => chrome.runtime.sendMessage({ type: "openChecked", key: SCROLLUMA.follow.parse(link).key, isInFeed: true }), LINKS[0]);
const inFeed = () => fb.frames().find((frame) => frame.parentFrame() && new URL(frame.url()).pathname.startsWith("/NASA"));
const countPosts = async () => (await inFeed()?.evaluate(() => {
  document.querySelector('[role="dialog"] [aria-label="Close"]')?.click(); // Facebook's invitation to log in.
  return document.querySelectorAll('[role="main"] [aria-posinset], [role="main"] [role="article"]:not([role="article"] *)').length;
}).catch(() => 0)) ?? 0;
await fb.waitForTimeout(3500);
const atFirst = await countPosts();
await fb.mouse.move(640, 600);
for (let i = 0; i < 12; i++) {
  await fb.mouse.wheel(0, 300);
  await fb.waitForTimeout(250);
}
const later = await countPosts();
const doesLoad = atFirst > 0 && later > atFirst;
console.log(`in the home feed ${atFirst} posts, and ${later} after scrolling`, doesLoad ? "" : "FAIL: no more were loaded");
if (SHOTS) await fb.screenshot({ path: join(SHOTS, "live-feed.png") });

// Their own pages. Without a login, Facebook shows the first few posts only.
const isLeft = await Promise.all(LINKS.map(async (link) => {
  const own = await context.newPage();
  await own.goto(link, { waitUntil: "domcontentloaded" });
  // The cover, with the name in an h1, is gone and at least two posts have their text.
  const isDone = await own.waitForFunction(() => {
    const isSeen = (element) => element.getClientRects().length > 0;
    const main = document.querySelector('[role="main"]');
    const posts = [...(main?.querySelectorAll('[role="article"]') ?? [])].filter((post) => isSeen(post) && post.textContent.trim().length > 40);
    const cover = main?.querySelector("h1"); // Comes later than the posts.
    return posts.length > 1 && cover && !isSeen(cover);
  }, null, { timeout: 20000 }).then(() => true, () => false);
  console.log(new URL(link).pathname, isDone ? "only its posts are left" : "FAIL: the page was not tidied");
  if (SHOTS) {
    await own.keyboard.press("Escape"); // Facebook's invitation to log in.
    await own.screenshot({ path: join(SHOTS, `live-own${new URL(link).pathname.replace("/", "-")}.png`) });
  }
  return isDone;
}));
await context.close();
process.exitCode = doesLoad && isLeft.every(Boolean) && follows.every(({ isPage, posts }) => isPage && posts.length) ? 0 : 1;
