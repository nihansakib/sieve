// Loads the extension in a real Chromium and checks it against fixture.html.
// Nothing here talks to the real Facebook.
//
//   cd tests && npm install && npm run setup && npm test
//
// Optional arguments: the extension folder, and a folder for screenshots.
import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

const EXT = resolve(process.argv[2] ?? join(import.meta.dirname, ".."));
const SHOTS = process.argv[3];
const HOME = "https://www.facebook.com/";
// Chrome derives an unpacked extension's id from its path.
const ID = createHash("sha256").update(EXT).digest("hex").slice(0, 32)
  .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
const POPUP = `chrome-extension://${ID}/popup/popup.html`;

const fixture = await readFile(join(import.meta.dirname, "fixture.html"), "utf8");
const PAGES = {
  normal: fixture,
  // After a "redesign": new classes, wrappers and names.
  redesigned: fixture
    .replace(`<div data-t="side-birthday">Nadia's birthday</div>`, `<div class="x9f"><div class="x1"><div data-t="side-birthday">Rafi and 3 others have birthdays</div></div></div>`)
    .replace('<li data-t="left-friends"><a href="/friends/">Friends</a></li>', '<li class="q" data-t="left-friends"><div class="z"><a class="k" href="/friends/?ref=new"><b>Friends</b></a></div></li>'),
  // Facebook as of late 2026: who posted is in a profile_name box or a bold link, not a
  // heading, and the text in a story_message box. Reading only headings put a red !
  // on the icon.
  modern: (() => {
    let n = 0;
    return fixture
      .replace(/<h4><a role="link" href="([^"]+)">([^<]+)<\/a><\/h4>/g, (_, href, name) => n++ % 2
        ? `<span><a role="link" href="${href}"><strong><span>${name}</span></strong></a></span>`
        : `<div data-ad-rendering-role="profile_name"><span><a role="link" href="${href}"><span>${name}</span></a></span></div>`)
      .replace(/<div dir="auto">([^<]*)<\/div>/g, '<div data-ad-rendering-role="story_message"><div dir="auto">$1</div></div>');
  })(),
  // After Facebook stops numbering its posts.
  profile: await readFile(new URL("profile.html", import.meta.url), "utf8"),
  empty: '<!doctype html><html lang="en"><body><div role="main"></div></body></html>',
  unnumbered: fixture.replace(/ aria-posinset="\d+" (data-t="[^"]+")>/g, ' $1><div role="button">Like</div><div role="button">Share</div>'),
  // Marketplace: listings, and an ad among them that links to "Why am I seeing this ad?".
  market: `<!doctype html><html lang="en"><body><div role="main"><h1>Marketplace</h1><div id="grid">${
    ["Bicycle", "Desk", "Phone"].map((name, i) => `<div><div data-t="listing-${i}"><a href="/marketplace/item/10${i}/"><span>${name}</span><span>৳${i + 1}000</span></a></div></div>`).join("")
  }<div><div data-t="market-ad"><a href="https://l.facebook.com/l.php?u=https%3A%2F%2Fshop.example%2F">Shoes</a><a href="/ads/about/?id=5">Why this ad?</a></div></div></div></div></body></html>`,
};

// Facebook's data, in the shapes content/ads.js reads (see tests/ads.test.mjs).
const AD_DATA = { __typename: "SposnoredDaat", ad_id: "6100" };
const fbStory = (id, name, extra = {}) => ({ __typename: "Story", post_id: id, actors: [{ __typename: "Page", name }], message: { text: `Post ${id}` }, ...extra });
const fbFeed = (...nodes) => ({ data: { viewer: { news_feed: { edges: nodes.map((node, i) => ({ node, cursor: `c${i}` })) } } }, extensions: {} });
const GRAPHQL = [fbFeed(fbStory("31", "Karim")), { path: ["viewer", "news_feed", "edges", 1], data: { node: fbStory("32", "Shoe Shop", { th_dat_spo: AD_DATA }), cursor: "c32" }, extensions: {} }]
  .map((doc) => JSON.stringify(doc)).join("\r\n");

const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: Boolean(ok), detail });
const same = (name, got, want) =>
  check(name, isDeepStrictEqual(got, want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);

// Facebook's page embed, with the parts follow/embed.js reads. Other addresses get
// an empty one, as Facebook does for private profiles.
const EMBEDS = {
  nasa: { name: "NASA", id: "54971236771", posts: [
    "Astronomers have found a planet that orbits two suns", "The Hubble telescope photographed a dark nebula between the stars",
    "One month remains to send your name to Titan, the largest moon of Saturn"] },
  bbcnews: { name: "BBC News", id: "228735667216", posts: ["Live updates from our correspondent, according to officials"] },
};
function embed(href) {
  const page = EMBEDS[new URL(href).pathname.slice(1).toLowerCase()];
  if (!page) return "<!doctype html><body></body>";
  const link = `<a href="https://www.facebook.com/${page.id}?ref=embed_page"></a>`;
  const post = (text, i) => `<div>${link}<div><div><span dir="auto">${page.name}</span></div><div><span dir="auto">${i + 1}d</span></div></div>
    <span dir="auto"><span>${text}</span></span><div><span dir="auto">1.2K</span></div></div>`;
  return `<!doctype html><meta charset="utf-8" /><body dir="ltr"><div><div style="height: 400px">${link}<span dir="auto">${page.name}</span>
    <span dir="auto">followers <span>28M</span></span></div>${page.posts.map(post).join("")}<div style="height: 900px"></div></div></body>`;
}

const WITH_DEFAULTS = ["toggles", "adBlocker"];

async function withBrowser(suite) {
  const profile = await mkdtemp(join(tmpdir(), "sieve-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, viewport: { width: 340, height: 540 },
    // The resolver rule keeps every request off the real internet, also those of
    // tabs that open before Playwright can answer for them.
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  context.setDefaultTimeout(10000);
  await context.route(/^https?:/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/plugins/page.php") {
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: embed(url.searchParams.get("href")) });
    }
    // A numbered profile: 42 is Karim, and 43 can't be shown in a frame at all.
    const number = url.pathname.match(/^\/(?:p\/x-|people\/Someone\/)(\d+)\/$/)?.[1] ?? (url.pathname === "/profile.php" && url.searchParams.get("id"));
    if (/^1000000000000(42|43)$/.test(number)) {
      const isRefused = !url.pathname.startsWith("/p/") || number.endsWith("43");
      return route.fulfill({ contentType: "text/html; charset=utf-8", headers: isRefused ? { "x-frame-options": "DENY" } : {}, body: PAGES.profile });
    }
    // Facebook lets only the page with all posts be shown in a frame.
    if (/^\/karim(\/|$)/.test(url.pathname) && !url.searchParams.has("page")) {
      const headers = url.pathname.split("/")[2] ? { "x-frame-options": "DENY" } : { "content-security-policy": "frame-ancestors 'self'" };
      return route.fulfill({ contentType: "text/html; charset=utf-8", headers, body: PAGES.profile });
    }
    if (url.pathname === "/api/graphql/") return route.fulfill({ contentType: "text/html; charset=utf-8", body: GRAPHQL });
    return url.hostname === "www.facebook.com"
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body: PAGES[url.searchParams.get("page") ?? "normal"] })
      : route.abort();
  });
  // The ad blocker is on from the start. Most suites were written for a Sieve that
  // hides nothing until asked, so they start with every switch off.
  if (!WITH_DEFAULTS.includes(suite.name)) {
    const worker = await getWorker(context);
    await worker.evaluate(() => chrome.storage.sync.set({ settings: { ...SIEVE.defaults, on: {} } }));
  }
  const errors = [];
  context.on("weberror", (e) => errors.push(String(e.error())));
  // One mock profile can't be shown in a frame, which Chromium reports as an error.
  context.on("console", (m) => m.type() === "error" && !/^Refused to display/.test(m.text()) && errors.push(m.text()));
  try {
    await suite(context);
  } catch (error) {
    check(`${suite.name} finished`, false, String(error.stack));
  } finally {
    same(`${suite.name}: no page errors`, errors, []);
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
}

// ---- Helpers -----------------------------------------------------------------

const getWorker = async (context) => context.serviceWorkers()[0] ?? context.waitForEvent("serviceworker");

async function openPopup(context) {
  const page = await context.newPage();
  await page.addInitScript(() => (window.close = () => (window.wasClosed = true))); // The tests still need it.
  await page.goto(POPUP);
  await page.locator("#switch-home-feed").waitFor({ state: "attached" });
  return page;
}

async function openFacebook(context, page = "normal") {
  const fb = await context.newPage();
  await fb.setViewportSize({ width: 1200, height: 900 });
  await fb.goto(`${HOME}?page=${page}`);
  await fb.waitForFunction(() => document.documentElement.dataset.sieve !== undefined);
  return fb;
}

const hidden = (page) => page.evaluate(() =>
  [...document.querySelectorAll("[data-t]")].filter((e) => !e.getClientRects().length).map((e) => e.dataset.t).sort());

// Waits until exactly these parts are hidden.
async function becomes(page, name, want) {
  want = [...want].sort();
  try {
    await page.waitForFunction((want) => JSON.stringify(
      [...document.querySelectorAll("[data-t]")].filter((e) => !e.getClientRects().length).map((e) => e.dataset.t).sort(),
    ) === JSON.stringify(want), want, { timeout: 5000 });
    check(name, true);
  } catch {
    same(name, await hidden(page), want);
  }
}

// Reads a value again and again until it is right. (waitForFunction is not used
// for this, because it can take the promise of an async test for a yes.)
async function eventually(name, read, isRight, limit = 15000) {
  const end = Date.now() + limit;
  let value;
  do {
    value = await read();
    if (isRight(value)) return check(name, true);
    await new Promise((done) => setTimeout(done, 50));
  } while (Date.now() < end);
  check(name, false, `last value: ${JSON.stringify(value)}`);
}
const readLocal = (popup, key) => popup.evaluate(async (key) => (await chrome.storage.local.get(key))[key] ?? null, key);

// Changes settings and waits for the page. The attribute and the first scan
// happen in one task, so seeing the attribute means the page is settled.
async function set(popup, fb, on, enabled = true) {
  const want = await popup.evaluate(async (settings) => {
    await chrome.storage.sync.set({ settings });
    return SIEVE.activeIds(settings).join(" ");
  }, { enabled, on });
  await fb.waitForFunction((w) => document.documentElement.dataset.sieve === w, want);
}

const addPost = (fb, position, name, author, body) =>
  fb.evaluate(([position, name, author, body]) => document.querySelector("#feed").insertAdjacentHTML("beforeend",
    `<div><div aria-posinset="${position}" data-t="${name}"><h4><a role="link" href="/${author.toLowerCase().replaceAll(" ", ".")}">${author}</a></h4>${body}</div></div>`),
  [position, name, author, body]);

// The popup is a tab in these tests, so find the Facebook tab by asking each one.
const askFacebook = (popup, message) => popup.evaluate(async (message) => {
  for (const tab of await chrome.tabs.query({ url: "https://www.facebook.com/*" })) {
    try { return await chrome.tabs.sendMessage(tab.id, message); } catch {}
  }
  return null;
}, message);

async function pointAt(fb, name) {
  const at = await fb.evaluate((n) => {
    const el = document.querySelector(`[data-t="${n}"]`);
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return [r.left + Math.min(20, r.width / 2), r.top + r.height / 2];
  }, name);
  return at;
}

// Presses a button in Sieve's message on the page (its shadow root is closed).
const all = (n) => [n, ...(n.children ?? []).flatMap(all), ...(n.shadowRoots ?? []).flatMap(all)];
async function nodesIn(cdp, layer) {
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  const host = all(root).find((n) => n.nodeName === layer);
  return host ? all(host) : [];
}
const PARTS = new Set(["All posts", "Tagged photos", "Photos", "Reels", "About"]);
const timelineText = async (cdp) => (await nodesIn(cdp, "SIEVE-TIMELINE")).map((n) => n.nodeValue).filter(Boolean).join(" ");

async function buttonsIn(cdp, layer) {
  return (await nodesIn(cdp, layer)).filter((n) => n.nodeName === "BUTTON")
    .map((n) => ({ nodeId: n.nodeId, id: n.backendNodeId, label: all(n).map((part) => part.nodeValue).filter(Boolean).join(" ") }));
}

async function pressToastButton(context, fb, label, layer = "SIEVE-LAYER") {
  const cdp = await context.newCDPSession(fb);
  const buttons = await buttonsIn(cdp, layer);
  const button = label ? buttons.find((n) => n.label === label) : buttons[0];
  if (!button) throw new Error(`no button "${label}" among: ${buttons.map((n) => n.label)}`);
  const { model } = await cdp.send("DOM.getBoxModel", { nodeId: button.nodeId });
  const [x1, y1, , , x2, y2] = model.content;
  await fb.mouse.click((x1 + x2) / 2, (y1 + y2) / 2);
}

// ---- What each toggle must hide: exactly this, nothing else --------------------

const left = ["left-ai", "left-friends", "left-group-shortcut", "left-groups", "left-market", "left-reels"];
const EXPECT = {
  "home-feed": [
    "heading", "sentinel", "friend", "friend-ai", "friend-body", "friend-comment", "friend-commentbox", "friend-like",
    "ad-link", "ad-svg", "ad-scrambled", "ad-visual", "ad-campaign", "sug-follow", "sug-text", "people", "reel-tray",
    "reel-post", "shared-link", "story-first", "story-copy", "wish-1", "wish-2", "bait-en", "bait-bn", "plea",
    "sport-bn", "vote-latin",
  ],
  stories: ["stories"],
  "reels-feed": ["reel-tray", "reel-post"],
  "reels-tab": ["nav-watch", "left-reels"],
  sponsored: ["ad-link", "ad-svg", "ad-scrambled", "ad-visual", "ad-campaign"],
  "suggested-posts": ["sug-follow", "sug-text"],
  people: ["people"],
  repeated: ["story-copy"],
  bait: ["bait-en", "bait-bn"],
  "meta-ai-search": ["search-ai"],
  "meta-ai-sidebar": ["left-ai", "side-contact-ai"],
  "meta-ai-posts": ["friend-ai"],
  comments: ["friend-comment", "friend-commentbox"],
  "left-sidebar": left,
  "right-sidebar": ["side-ad", "side-birthday", "side-contact", "side-contact-ai"],
  "sidebar-ads": ["side-ad"],
  "video-ads": [],
  "market-ads": [],
  "search-ads": [],
  contacts: ["side-contact", "side-contact-ai"],
  "nav-marketplace": ["nav-market", "left-market"],
  "nav-groups": ["nav-groups", "left-groups"],
  "nav-gaming": ["nav-gaming"],
};
const group = (...ids) => ids.flatMap((id) => EXPECT[id]);
EXPECT.reels = group("reels-feed", "reels-tab");
EXPECT.suggested = group("suggested-posts", "people");
EXPECT.junk = group("repeated", "bait");
EXPECT["meta-ai"] = group("meta-ai-search", "meta-ai-sidebar", "meta-ai-posts");
EXPECT["nav-tabs"] = group("nav-marketplace", "nav-groups", "nav-gaming");
EXPECT.ads = group("sponsored", "video-ads", "market-ads", "search-ads", "sidebar-ads");

// ---- Suites ------------------------------------------------------------------

async function toggles(context) {
  const popup = await openPopup(context);
  const fb = await openFacebook(context);
  await becomes(fb, "only ads are hidden by default", EXPECT.ads);

  const ids = await popup.evaluate(() => SIEVE.features.flatMap((f) => [f.id, ...(f.children ?? []).map((c) => c.id)]));
  same("every toggle has an expectation", [...ids].sort(), Object.keys(EXPECT).sort());

  await set(popup, fb, { sponsored: true });
  await popup.waitForFunction(() => document.querySelector("#switch-sponsored").closest(".row").querySelector(".count").textContent === "5 today");
  check("popup counts hidden ads live", true);
  await set(popup, fb, {});

  for (const id of ids) {
    await fb.reload(); // Fresh marks, so each toggle is tested alone.
    await set(popup, fb, { [id]: true });
    same(`toggle ${id}`, await hidden(fb), [...EXPECT[id]].sort());
    await set(popup, fb, {});
    same(`toggle ${id} off restores`, await hidden(fb), []);
  }

  await set(popup, fb, Object.fromEntries(ids.map((id) => [id, true])), false);
  same("power off hides nothing", await hidden(fb), []);

  await set(popup, fb, { sponsored: true });
  await addPost(fb, 30, "late-ad", "Late", '<a href="/ads/about/">i</a>');
  await addPost(fb, 31, "late-ok", "Ok", "");
  await becomes(fb, "late ad goes, late normal post stays", [...EXPECT.sponsored, "late-ad"]);

  await set(popup, fb, { "left-sidebar": true, "home-feed": true });
  await fb.evaluate(() => { history.pushState({}, "", "/groups/1"); document.body.append(document.createElement("i")); });
  await fb.waitForFunction(() => document.documentElement.dataset.sievePage === "other");
  same("other pages keep menu and posts", await hidden(fb), []);
}

// Today's Facebook, where the icon showed a red ! because names weren't found.
async function today(context) {
  const popup = await openPopup(context);
  const worker = await getWorker(context);
  const badge = () => popup.evaluate(() => chrome.action.getBadgeText({}));
  const found = (answer) => Object.fromEntries(answer.checks.map(({ label, found }) => [label, found]));
  const before = await openFacebook(context);
  const old = await askFacebook(popup, { type: "checkup" });
  await before.close();
  const fb = await openFacebook(context, "modern");
  const look = await askFacebook(popup, { type: "checkup" });
  same("every part is found", look.checks.filter(({ ok }) => !ok).map(({ label }) => label), []);
  same("as many posts, names and texts as with headings", found(look), found(old));
  same("story cards in their tray are not posts", found(look).Posts, 21);
  check("without self-repair", !look.repaired);
  await eventually("the icon has no warning", () => readLocal(popup, "health"), (health) => health?.missing.length === 0);
  same("no ! on the icon", await badge(), "");

  for (const id of Object.keys(EXPECT)) {
    await fb.reload();
    await set(popup, fb, { [id]: true });
    same(`today: ${id}`, await hidden(fb), [...EXPECT[id]].sort());
    await set(popup, fb, {});
  }

  // An ad the server drew into the page, with today's name box.
  await set(popup, fb, { sponsored: true });
  await fb.evaluate(() => document.querySelector("#feed").insertAdjacentHTML("beforeend",
    '<div><div aria-posinset="22" data-t="drawn-ad"><div data-ad-rendering-role="profile_name"><a href="/shoe.shop"><strong>Shoe Shop</strong></a></div><div dir="auto">New shoes</div></div></div>'));
  await fb.evaluate((text) => JSON.parse(text), JSON.stringify({ require: [["RelayPrefetchedStreamCache", "next", [], ["adp_CometNewsFeedQuery", { __bbox: { complete: true,
    result: fbFeed(...Array.from({ length: 21 }, (_, i) => fbStory(`d${i}`, "Someone")), fbStory("d22", "Shoe Shop", { th_dat_spo: AD_DATA })) } }]]] }));
  await becomes(fb, "a drawn ad is found by today's name box", [...EXPECT.sponsored, "drawn-ad"]);

  // A warning from before: the popup says what it means, and a check-up takes it away.
  await worker.evaluate(async () => {
    await chrome.storage.local.set({ health: { at: Date.now(), missing: ["Posts with a name"], repaired: false } });
    await showState();
  });
  same("an old warning shows on the icon", await badge(), "!");
  await fb.bringToFront();
  await popup.reload();
  const trouble = popup.locator("#trouble");
  await trouble.getByText("couldn't read posts with a name on Facebook's home page").waitFor();
  check("the popup says what the ! means", true);
  await trouble.getByRole("button", { name: "Check now" }).click();
  await eventually("the check-up takes the warning away", badge, (text) => text === "");
  same("and the popup's", await trouble.innerText(), "");
}

async function pointAndHide(context) {
  const popup = await openPopup(context);
  const fb = await openFacebook(context);
  const worker = await getWorker(context);
  const picks = () => popup.evaluate(async () => (await chrome.storage.local.get("picks")).picks ?? []);
  const start = async () => {
    check("picker starts", (await askFacebook(popup, { type: "pick" }))?.started);
    await fb.bringToFront();
  };
  const pick = async (name, before = async () => {}) => {
    const at = await pointAt(fb, name);
    await fb.mouse.move(...at);
    await before();
    await fb.mouse.click(...at);
  };

  await start();
  await pick("sug-follow");
  await becomes(fb, "picking a post hides its author", ["sug-follow"]);
  await addPost(fb, 30, "funny-later", "Funny Page", "");
  await becomes(fb, "later posts by that author are hidden", ["sug-follow", "funny-later"]);
  await pressToastButton(context, fb);
  await becomes(fb, "undo brings them back", []);
  same("undo removes the rule", await picks(), []);

  await start();
  await pick("side-birthday");
  await becomes(fb, "picking a sidebar block", ["side-birthday"]);

  // The right-click menu starts on the thing that was clicked.
  const at = await pointAt(fb, "left-friends");
  await fb.evaluate(([clientX, clientY]) =>
    document.elementFromPoint(clientX, clientY).dispatchEvent(new MouseEvent("contextmenu", { clientX, clientY, bubbles: true })), at);
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "https://www.facebook.com/*" });
    await startPicker(tab, true);
  });
  await fb.locator("sieve-layer").waitFor({ state: "attached" });
  await fb.mouse.click(...at);
  await becomes(fb, "right-click hides only that menu item", ["side-birthday", "left-friends"]);
  await fb.goto(`${HOME}?page=redesigned`);
  await becomes(fb, "picks survive a page redesign", ["side-birthday", "left-friends"]);

  await start();
  await pick("friend-like", () => fb.keyboard.press("ArrowDown"));
  await becomes(fb, "arrow down picks the smaller thing", ["side-birthday", "left-friends", "friend-like"]);
  await start();
  await fb.mouse.move(...(await pointAt(fb, "plea")));
  await fb.keyboard.press("Escape");
  same("escape closes the picker", await fb.locator("sieve-layer").count(), 0);
  same("escape adds nothing", (await picks()).length, 3);

  await popup.bringToFront();
  await popup.getByRole("tab", { name: "Rules" }).click();
  await popup.getByRole("button", { name: "Show Birthdays again" }).click();
  await becomes(fb, "popup removes a pick", ["left-friends", "friend-like"]);
  await popup.getByRole("button", { name: "Sieve on or off" }).click();
  await becomes(fb, "power off suspends picks", []);
}

async function rules(context) {
  const popup = await openPopup(context);
  const fb = await openFacebook(context);
  const view = (name) => popup.getByRole("tab", { name, exact: true }).click();

  // Muted words, typed in one script and found in the other.
  await view("Rules");
  await popup.getByLabel("Words to mute").fill("cricket, নির্বাচন, , cricket");
  await popup.getByRole("button", { name: "Mute", exact: true }).click();
  await becomes(fb, "muted words work across scripts", ["sport-bn", "vote-latin"]);
  same("words are stored once", await popup.evaluate(async () => (await chrome.storage.local.get("words")).words), ["cricket", "নির্বাচন"]);
  // Reports go out twice a second, so give them time before the rules change.
  await eventually("both muted posts are reported", () => readLocal(popup, "stats"), (stats) => stats?.counts.muted === 2);
  await popup.getByRole("button", { name: "Stop muting নির্বাচন" }).click();
  await becomes(fb, "removing a word brings posts back", ["sport-bn"]);

  // The reason is shown, and "Always show" overrules it.
  await view("Activity");
  await popup.getByText("Muted word: cricket").waitFor();
  check("activity gives the reason", true);
  same("each hidden post is counted once", await popup.evaluate(async () => (await chrome.storage.local.get("stats")).stats.counts.muted), 2);
  await popup.getByRole("button", { name: "Always show Asif" }).click();
  await becomes(fb, "always show beats a muted word", []);
  await view("Rules");
  await popup.getByRole("button", { name: "Stop always showing Asif" }).click();
  await becomes(fb, "removing it applies the word again", ["sport-bn"]);
  await popup.getByRole("button", { name: "Stop muting cricket" }).click();

  // Learning: after two corrections this weak pair of clues is no longer enough.
  const weakAd = (n) => `<a href="/shop${n}/posts/1">1h</a><a href="https://l.facebook.com/l.php?u=https%3A%2F%2Fs${n}.example%2F%3Futm_medium%3Dcpc">s${n}</a><div role="button">Learn more</div>`;
  await set(popup, fb, { sponsored: true });
  await view("Activity");
  for (const n of [1, 2]) {
    await addPost(fb, 40 + n, `weak-${n}`, `Blog ${n}`, weakAd(n));
    await becomes(fb, `weak ad ${n} is hidden`, [...EXPECT.sponsored, `weak-${n}`]);
    await popup.getByRole("button", { name: `Always show Blog ${n}` }).click();
    await becomes(fb, `correction ${n} shows it`, EXPECT.sponsored);
  }
  await eventually("two corrections lower the trust", () => readLocal(popup, "trust"), (trust) => trust?.["ad-button"] < 0.9);
  await addPost(fb, 43, "weak-3", "Blog 3", weakAd(3));
  await addPost(fb, 44, "sure-ad", "Shop Z", '<a href="/ads/about/">i</a>');
  await becomes(fb, "it learned: weak clues stay visible, real ads still go", [...EXPECT.sponsored, "sure-ad"]);
  await popup.getByRole("button", { name: "Clear" }).click();
  await popup.getByText("Posts Sieve hides show up here").waitFor();
  await set(popup, fb, {});
  await fb.reload();

  // Daily limit.
  const usage = (value) => popup.evaluate(async (value) => chrome.storage.local.set({ usage: { day: SIEVE.today(), extra: 0, ...value } }), value);
  await view("Rules");
  await popup.getByLabel("Daily limit").selectOption("10");
  await fb.bringToFront();
  await eventually("reading time is counted", () => readLocal(popup, "usage"), (usage) => usage?.seconds >= 5);
  await usage({ seconds: 600 });
  await becomes(fb, "feed closes at the limit", EXPECT["home-feed"]);
  await popup.getByText("10 of 10 minutes used today").waitFor();
  await pressToastButton(context, fb);
  await becomes(fb, "five more minutes opens it", []);
  await usage({ seconds: 900, extra: 300 });
  await becomes(fb, "and it closes again after those", EXPECT["home-feed"]);
  await popup.bringToFront();
  await popup.getByRole("button", { name: "5 more minutes" }).click();
  await becomes(fb, "the popup can extend it too", []);
  await popup.getByLabel("Daily limit").selectOption("0");

  // Quiet hours.
  await popup.getByRole("switch", { name: "Quiet hours" }).click();
  await popup.getByLabel("Quiet hours start").fill("00:00");
  await popup.getByLabel("Quiet hours end").fill("23:59");
  await popup.getByLabel("Quiet hours end").blur();
  await becomes(fb, "feed is closed in quiet hours", EXPECT["home-feed"]);
  await popup.getByRole("switch", { name: "Quiet hours" }).click();
  await becomes(fb, "and open outside them", []);
  same("quiet hours run past midnight", await popup.evaluate(() => {
    const at = (time) => SIEVE.feedPause({ ...SIEVE.defaults, hours: { on: true, from: "22:00", to: "06:00" } }, null, new Date(`2026-01-05T${time}:00`));
    return ["21:59", "22:00", "03:00", "06:00"].map(at);
  }), [null, "hours", "hours", null]);
}

async function topics(context) {
  const popup = await openPopup(context);
  const fb = await openFacebook(context);
  const view = (name) => popup.getByRole("tab", { name, exact: true }).click();
  const want = (value) => popup.getByLabel("Add something to see").selectOption(value);
  const avoid = (value) => popup.getByLabel("Add something to avoid").selectOption(value);
  const others = (value) => popup.getByLabel("Everything else").selectOption(value);
  const remove = (name) => popup.getByRole("button", { name: `Remove ${name}`, exact: true }).click();
  const stored = () => popup.evaluate(async () => (await chrome.storage.sync.get("settings")).settings.topics);
  const feed = EXPECT["home-feed"].filter((name) => !["heading", "sentinel"].includes(name));
  const styleOf = (name, property) => fb.evaluate(([n, p]) =>
    getComputedStyle(document.querySelector(`[data-t="${n}"]`))[p], [name, property]);

  // By words alone. The suite "ai" is about the two together.
  await view("Topics");
  await popup.getByRole("switch", { name: "Read posts with AI" }).click();

  // What to see.
  await want("cricket");
  await eventually("a wanted post is outlined", () => styleOf("sport-bn", "outlineStyle"), (v) => v === "solid");
  same("nothing is hidden by default", await hidden(fb), []);
  await others("fade");
  await eventually("other posts fade", () => styleOf("wish-1", "opacity"), (v) => v === "0.25");
  same("the wanted one does not", await styleOf("sport-bn", "opacity"), "1");
  await others("topics");
  await becomes(fb, "hide other topics keeps posts without a topic", ["vote-latin", "sug-follow"]);
  await others("all");
  await becomes(fb, "hide all of it leaves only cricket", feed.filter((name) => name !== "sport-bn"));

  // Posts that load bit by bit, and pictures without text.
  await addPost(fb, 30, "slow", "Slow Loader", '<div dir="auto" id="slow-text"></div>');
  await becomes(fb, "an empty post waits out of sight", [...feed.filter((name) => name !== "sport-bn"), "slow"]);
  await fb.evaluate(() => { document.querySelector("#slow-text").textContent = "Kohli hits another century tonight"; });
  await becomes(fb, "and appears once its text is there", feed.filter((name) => name !== "sport-bn"));
  await addPost(fb, 31, "picture", "Photo Page", '<img width="50" height="50" alt="May be an image of 3 people, people playing cricket and text" />');
  await becomes(fb, "a picture is judged by its description", feed.filter((name) => name !== "sport-bn"));

  // On other pages, such as a friend's profile, nothing is filtered.
  await fb.evaluate(() => { history.pushState({}, "", "/karim"); document.body.append(document.createElement("i")); });
  await becomes(fb, "only the home feed is filtered", []);
  await fb.goto(HOME);

  // A feed without matches must not load forever.
  await becomes(fb, "still set after a reload", feed.filter((name) => name !== "sport-bn"));
  for (let i = 0; i < 45; i++) await addPost(fb, 100 + i, `dull-${i}`, `Person ${i}`, `<div dir="auto">Nothing special number ${i}</div>`);
  const sentinel = () => fb.evaluate(() => document.querySelector('[data-t="sentinel"]').getClientRects().length > 0);
  await eventually("loading stops after many misses", sentinel, (shown) => !shown);
  await pressToastButton(context, fb);
  await eventually("keep looking starts it again", sentinel, Boolean);
  await fb.goto(HOME);

  // What not to see, in the same way.
  await remove("Cricket");
  await becomes(fb, "without wishes everything is back", []);
  await avoid("politics");
  await becomes(fb, "an unwanted topic is hidden", ["vote-latin"]);
  await avoid("kind:reel");
  await becomes(fb, "and an unwanted kind of post", ["vote-latin", "reel-tray", "reel-post"]);
  await avoid("own");
  await popup.getByLabel("Your own topic to avoid").fill("wallet");
  await popup.getByLabel("Your own topic to avoid").press("Enter");
  await becomes(fb, "and something typed in", ["vote-latin", "reel-tray", "reel-post", "story-first", "story-copy"]);
  await want("politics");
  same("wanting it moves it over", [(await stored()).want, (await stored()).avoid], [["politics"], ["kind:reel", "own:wallet"]]);
  await avoid("politics");
  await remove("Reels");
  await remove("wallet");

  // Correcting the engine.
  await view("Activity");
  await popup.getByText("Politics: nirbachon").first().waitFor();
  await popup.getByRole("button", { name: "This is not about Politics" }).first().click();
  await becomes(fb, "a correction brings the post back", []);
  await popup.getByText("Learned: not politics").first().waitFor();
  await addPost(fb, 40, "surely-politics", "Deshi", '<div dir="auto">The prime minister spoke about the election</div>');
  await becomes(fb, "real politics is still hidden", ["surely-politics"]);

  // Learning a new name from cricket posts, once per post.
  await view("Topics");
  await remove("Politics");
  await want("cricket");
  await others("all");
  const lessons = ["Dhaka", "Khulna", "Barishal", "Rangpur"].map((city, i) => [60 + i, `lesson-${i}`, `Fan ${i}`,
    `<div dir="auto">Cricket in ${city}: Zubayer Karimov took another wicket and the innings ended</div>`]);
  const count = async () => (await readLocal(popup, "vocab"))?.words.zubayer?.cricket;
  for (const lesson of lessons) await addPost(fb, ...lesson);
  await eventually("it counts who comes up with cricket", count, (n) => n === 4);
  await popup.getByText("Cricket: ").filter({ hasText: "zubayer" }).waitFor();
  check("and shows what it learned", true);
  await fb.goto(HOME);
  for (const lesson of lessons.slice(0, 2)) await addPost(fb, ...lesson);
  await addPost(fb, 70, "new-lesson", "Fan 9", '<div dir="auto">Cricket again: Zubayer bowled, two wickets before lunch, spectators cheering</div>');
  await eventually("a post seen before teaches nothing new", count, (n) => n === 5);
  await addPost(fb, 71, "by-name", "Fan 10", '<div dir="auto">Zubayer Karimov is back</div>');
  await becomes(fb, "a post is now recognised by the name alone", feed.filter((name) => name !== "sport-bn"));
  await popup.getByRole("button", { name: "Forget" }).click();
  await popup.getByText("Nothing yet.").waitFor();

  // The list of what is in the feed, and the search.
  const answer = await askFacebook(popup, { type: "topics" });
  check("it can tell what is in the feed", answer.isHome && answer.counts.comedy === 1 && answer.counts.cricket >= 3, JSON.stringify(answer));
  await popup.evaluate((answer) => showFeedTopics(answer), answer);
  await popup.getByRole("button", { name: "I don't want to see Comedy and memes" }).click();
  same("one click from that list", (await stored()).avoid, ["comedy"]);
  const opened = await popup.evaluate(() => new Promise((done) => {
    chrome.tabs.create = ({ url }) => done(url);
    document.querySelector('[aria-label="Find Cricket on Facebook"]').click();
  }));
  same("find opens a Facebook search", opened, "https://www.facebook.com/search/posts/?q=Cricket");
}

async function ai(context) {
  const popup = await openPopup(context);
  const worker = await getWorker(context);
  const fb = await openFacebook(context);
  const view = (name) => popup.getByRole("tab", { name, exact: true }).click();
  const say = (position, name, text) => addPost(fb, position, name, `Person ${position}`, `<div dir="auto">${text}</div>`);
  const pages = () => worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length);

  same("the AI is not loaded before it is needed", await pages(), 0);
  await view("Topics");
  await popup.getByLabel("Add something to avoid").selectOption("politics");
  await becomes(fb, "words and AI agree on the posts that were there", ["vote-latin"]);

  // Posts without any word from the lists.
  await say(30, "march", "Thousands marched in the capital demanding that the government step down");
  await say(31, "dinner", "Tried the new ramen place in Banani, the broth is unreal");
  await becomes(fb, "the AI understands a post without known words", ["vote-latin", "march"]);
  await eventually("and shows the others", () => fb.evaluate(() =>
    document.querySelectorAll('[data-sieve-mark~="thinking"]').length), (n) => n === 0);
  same("one copy of the model is enough", await pages(), 1);
  await eventually("the popup says it works", () => popup.locator("#ai-state").textContent(), (text) => /posts read today/.test(text));

  // A correction holds for similar posts too, now and after a reload.
  await say(32, "class", "The election of class captain was so much fun today");
  await becomes(fb, "a post that only looks like politics", ["vote-latin", "march", "class"]);
  await view("Activity");
  await popup.getByText(/Politics: .*AI \d+% sure/).first().waitFor();
  check("activity says the AI decided", true);
  await popup.locator(".entry", { hasText: "class captain" }).getByRole("button", { name: "This is not about Politics" }).click();
  await eventually("the AI remembers the correction", () => readLocal(popup, "corrections"), (list) => list?.length === 1);
  await eventually("the post is back", () => hidden(fb), (names) => !names.includes("class"));
  await say(33, "class-too", "Our class captain election today was great fun");
  await say(34, "minister", "The prime minister spoke about the national election");
  await eventually("real politics is hidden, the similar post is not", () => hidden(fb),
    (names) => names.includes("minister") && !names.includes("class-too") && !names.includes("class"));

  // The model closes when it is idle, and comes back by itself.
  await worker.evaluate(() => chrome.offscreen.closeDocument());
  await say(35, "parliament", "Parliament was in uproar after the speaker threw out the bill");
  await eventually("the AI starts again by itself", () => hidden(fb), (names) => names.includes("parliament"));

  // Hiding one post offers its whole topic.
  await fb.goto(HOME);
  await say(40, "noodles", "Tried the new ramen place in Banani, the broth is unreal");
  await eventually("the AI has read the new post", () => askFacebook(popup, { type: "topics" }), (answer) => answer.counts.food >= 1);
  await askFacebook(popup, { type: "pick" });
  await fb.bringToFront();
  const at = await pointAt(fb, "noodles");
  await fb.mouse.move(...at);
  await fb.mouse.click(...at);
  await fb.waitForFunction(() => document.querySelector("sieve-layer"));
  await eventually("the offer names the topic", async () => {
    try { await pressToastButton(context, fb, "Hide all Food and cooking"); return true; } catch (error) { return String(error); }
  }, (value) => value === true);
  await eventually("and avoids it from then on", () => popup.evaluate(async () =>
    (await chrome.storage.sync.get("settings")).settings.topics.avoid), (avoid) => isDeepStrictEqual(avoid, ["politics", "food"]));
  await say(41, "curry", "Slow cooked beef with rice and a bit of lemon, best dinner this week");
  await eventually("later posts about it are hidden", () => hidden(fb), (names) => names.includes("curry"));

  // Without the AI, known words still work, and nothing stays out of sight.
  // Posts that are still being read would report a success after the failure, so
  // one more question waits for those to finish.
  await worker.evaluate(async () => {
    const real = askAi;
    askAi = () => Promise.reject(new Error("out of memory"));
    await real({ type: "think", texts: ["the last one"], own: [], corrections: [] });
    await update("ai", (ai) => ai);
  });
  await fb.goto(HOME);
  await say(50, "march-again", "Crowds marched again, demanding that the government step down");
  await becomes(fb, "known words still work when the AI fails", ["vote-latin"]);
  await eventually("no post waits for an AI that fails", () => fb.evaluate(() =>
    document.querySelectorAll('[data-sieve-mark~="thinking"]').length), (n) => n === 0);
  await view("Topics");
  await eventually("the popup says why", () => popup.locator("#ai-state").textContent(), (text) => text.includes("Reason: out of memory"));
  await popup.getByRole("switch", { name: "Read posts with AI" }).click();
  await popup.getByText("Off. Topics are found by known words only.").waitFor();
  check("and it can be turned off", true);

  // The check-up that runs by itself.
  const badge = () => popup.evaluate(() => chrome.action.getBadgeText({}));
  await eventually("a healthy page is noticed", () => readLocal(popup, "health"), (health) => health?.missing.length === 0);
  same("without a warning", await badge(), "");
  await fb.goto(`${HOME}?page=empty`);
  await eventually("a page it can't read gives a warning", badge, (text) => text === "!", 30000);
  await view("Activity");
  await popup.getByText("posts, posts with a name, posts with text not found").waitFor();
  check("and the popup explains it", true);
  await fb.goto(HOME);
  await eventually("the warning goes away by itself", badge, (text) => text === "");
}

async function follow(context) {
  const popup = await openPopup(context);
  const fb = await openFacebook(context);
  const cdp = await context.newCDPSession(fb);
  const worker = await getWorker(context);
  const tabs = (url) => worker.evaluate(async (url) => (await chrome.tabs.query({ url })).map(({ active }) => active), url);
  const isClosed = () => popup.evaluate(() => {
    const was = Boolean(window.wasClosed);
    window.wasClosed = false;
    return was;
  });
  const paste = async (link) => {
    await popup.getByLabel("Check a page or profile").fill(link);
    await popup.getByRole("button", { name: "Check", exact: true }).click();
  };
  const row = (name) => popup.locator("#follows li", { hasText: name });
  const follows = () => readLocal(popup, "follows");
  const page = async (key) => (await follows())?.find((item) => item.key === key);
  const badge = () => popup.evaluate(() => chrome.action.getBadgeText({}));
  // Whose posts the home feed shows, or null for the user's own.
  const inFeed = async () => {
    const isReady = (await nodesIn(cdp, "SIEVE-FOLLOW")).some((n) => n.nodeName === "IFRAME" && n.attributes.includes("own ready"));
    const frame = fb.frames().find((item) => item.parentFrame() && !/plugins/.test(item.url()));
    return isReady && frame ? new URL(frame.url()).pathname.toLowerCase() : null;
  };
  const choose = (label) => pressToastButton(context, fb, label, "SIEVE-FOLLOW");
  const panelPlace = () => fb.evaluate(() => document.querySelector("sieve-follow")?.nextElementSibling?.id ?? null);
  const avoid = (topics) => popup.evaluate(async (avoid) => {
    const { settings } = await chrome.storage.sync.get("settings");
    await chrome.storage.sync.set({ settings: { ...SIEVE.defaults, ...settings, ai: false, topics: { ...SIEVE.defaults.topics, avoid } } });
  }, topics);

  // Pasting links.
  await popup.getByRole("tab", { name: "Checking link" }).click();
  await paste("https://www.facebook.com/groups/123/");
  check("a wrong link is explained", /That is a group/.test(await popup.getByRole("alert").textContent()));
  await paste("https://www.facebook.com/NASA/posts/123");
  await popup.getByRole("button", { name: "Remove NASA" }).waitFor();
  same("the message is gone", await popup.getByRole("alert").textContent(), "");
  await popup.frameLocator("#follow-posts iframe").getByText("orbits two suns").waitFor();
  check("its posts open in the popup", true);
  await popup.getByText("Mostly about Science.").waitFor();
  check("the AI says what it is about", true);
  const nasa = await page("/nasa");
  same("what was read", [nasa.name, nasa.isPage, nasa.posts.length, nasa.posts[0].time, nasa.aliases], ["NASA", true, 3, "1d", ["/profile.php?id=54971236771"]]);
  await paste("facebook.com/nasa");
  same("the same page is followed once", (await follows()).length, 1);
  await paste("https://www.facebook.com/profile.php?id=54971236771");
  await popup.frameLocator("#follow-posts iframe").getByText("orbits two suns").waitFor();
  same("also under its other address", (await follows()).length, 1);

  // The panel above the feed.
  check("the popup closes", await isClosed());
  same("the home feed is in front, without new tabs", await tabs(`${HOME}*`), [true]);
  await eventually("the panel is right above the feed", panelPlace, (id) => id === "feed");
  await eventually("and scrolled to", () => fb.evaluate(() => Math.round(document.querySelector("sieve-follow").getBoundingClientRect().top)), (top) => top === 72);
  const panelButtons = async () => (await buttonsIn(cdp, "SIEVE-FOLLOW")).filter(({ label }) => !PARTS.has(label));
  await eventually("with their posts", inFeed, (path) => path === "/nasa");
  await becomes(fb, "in place of the user's own", EXPECT["home-feed"]);
  await choose("My feed");
  await becomes(fb, "the user's own feed is one click away", []);
  same("without theirs", await inFeed(), null);
  await fb.reload();
  await eventually("and stays when Facebook is opened again", panelPlace, (id) => id === "feed");
  await becomes(fb, "with nothing hidden", []);
  same("and nothing loaded", await inFeed(), null);
  await choose("NASA");
  await eventually("and theirs are one click away too", inFeed, (path) => path === "/nasa");

  // A page that is open in the tab, and new posts while something else is shown.
  await popup.evaluate(() => {
    chrome.tabs.query = async () => [{ url: "https://www.facebook.com/BBCNews?x=1", title: "(3) BBC News | Facebook" }];
    return offerOpenPage();
  });
  await popup.getByRole("button", { name: "Check BBC News, open in this tab" }).click();
  await eventually("following takes one click", async () => (await page("/bbcnews"))?.isPage, (isPage) => isPage === true);
  same("old posts are not new", await badge(), "");
  await eventually("the panel has a button for each page", panelButtons, (buttons) => buttons.map(({ label }) => label).join() === "My feed,BBC News,NASA");
  await eventually("what was just checked is open", inFeed, (path) => path === "/bbcnews");
  await choose("NASA");
  await eventually("another page can be chosen there", inFeed, (path) => path === "/nasa");
  const before = await panelButtons();
  await popup.getByRole("button", { name: "NASA", exact: true }).click();
  await popup.frameLocator("#follow-posts iframe").getByText("orbits two suns").waitFor();
  EMBEDS.bbcnews.posts.unshift("Bridge reopens to traffic after repairs, the ministry says");
  await popup.evaluate(async () => {
    const { follows } = await chrome.storage.local.get("follows");
    await chrome.storage.local.set({ follows: follows.map((page) => ({ ...page, checkedAt: 1 })) }); // Long ago.
  });
  await row("BBC News").getByText("1 new").waitFor();
  check("a new post is noticed by itself", true);
  await eventually("the panel says so too", async () => (await panelButtons()).map(({ label }) => label).join(), (labels) => labels === "My feed,BBC News 1 new,NASA");
  same("with the same buttons, so no click or focus is lost", (await panelButtons()).map(({ id }) => id), before.map(({ id }) => id));
  await eventually("the toolbar icon counts it", badge, (text) => text === "1");
  await popup.getByRole("button", { name: "BBC News", exact: true }).click();
  await eventually("looking at it clears the count", badge, (text) => text === "");

  // A profile without an embed: its posts stand out in the feed instead.
  await paste("https://www.facebook.com/karim");
  await popup.getByText("All posts opens in your feed").waitFor({ timeout: 6000 });
  check("a private profile is explained soon", true);
  EMBEDS.karim = { name: "Karim", id: "100000000000042", posts: ["Now a page", "With posts"] };
  await paste("https://www.facebook.com/karim");
  await popup.frameLocator("#follow-posts iframe").getByText("Now a page").waitFor();
  check("checking its link again reads it again", true);
  await popup.locator("#follows").getByRole("button", { name: /^Remove Karim/ }).click();
  delete EMBEDS.karim;
  await paste("https://www.facebook.com/karim");
  await popup.getByText("All posts opens in your feed").waitFor();
  await eventually("a profile takes the place of the feed too", inFeed, (path) => path === "/karim");
  await choose("My feed");
  const outline = () => fb.evaluate(() => getComputedStyle(document.querySelector('[data-t="friend"]')).outlineStyle);
  await eventually("its posts are outlined", outline, (style) => style === "solid");
  await popup.getByLabel("Posts by anyone else").selectOption("hide");
  const others = EXPECT["home-feed"].filter((name) => !/^friend|^heading$|^sentinel$/.test(name));
  await becomes(fb, "a feed with only followed people", others);
  await avoid(["politics"]);
  await addPost(fb, 40, "his-politics", "Karim", '<div dir="auto">The prime minister spoke about the election</div>');
  await addPost(fb, 41, "page-politics", "54971236771", '<div dir="auto">The prime minister spoke about the election</div>');
  await addPost(fb, 42, "her-politics", "Tania", '<div dir="auto">The prime minister spoke about the election</div>');
  await becomes(fb, "followed people are never hidden by topic, under any address", [...others, "her-politics"]);
  await fb.reload();
  await popup.getByLabel("Posts by anyone else").selectOption("fade");
  await becomes(fb, "fading hides only unwanted topics", ["vote-latin"]);

  // With the whole feed hidden, only the panel is left.
  await popup.evaluate(async () => {
    const { settings } = await chrome.storage.sync.get("settings");
    await chrome.storage.sync.set({ settings: { ...settings, on: { "home-feed": true } } });
  });
  await becomes(fb, "the feed can be hidden", EXPECT["home-feed"]);
  same("and the panel stays", await panelPlace(), "feed");
  await popup.evaluate(async () => {
    const { settings } = await chrome.storage.sync.get("settings");
    await chrome.storage.sync.set({ settings: { ...settings, on: {}, topics: SIEVE.defaults.topics } });
  });
  await popup.getByRole("switch", { name: "Show them in place of my feed" }).click();
  await eventually("the panel can be turned off", panelPlace, (id) => id === null);

  for (const name of ["NASA", "BBC News", "Karim Ali"]) await popup.getByRole("button", { name: `Remove ${name}` }).click();
  await popup.getByText("Their posts then show in your Facebook feed").waitFor();
  await becomes(fb, "without followed pages the feed is back", []);
  const fading = () => fb.evaluate(() =>
    getComputedStyle(document.querySelector('[data-t="wish-1"]')).opacity);
  await eventually("and nothing is faded", fading, (opacity) => opacity === "1");
}

// Profiles with a number instead of a name in their address.
async function numbered(context) {
  const popup = await openPopup(context);
  const fb = await openFacebook(context);
  const cdp = await context.newCDPSession(fb);
  const nodes = () => nodesIn(cdp, "SIEVE-FOLLOW");
  const panel = async () => (await nodes()).map((n) => n.nodeValue).filter(Boolean).join(" ");
  const isShown = async () => (await nodes()).some((n) => n.nodeName === "IFRAME" && n.attributes.includes("own ready"));
  const own = () => fb.frames().find((item) => item.parentFrame() && /^\/(p|karim)\//.test(new URL(item.url()).pathname));
  const text = async () => (await isShown()) && own()?.evaluate(() => document.querySelector("#content").innerText).catch(() => "");
  const paste = async (number) => {
    await popup.getByLabel("Check a page or profile").fill(`https://www.facebook.com/profile.php?id=${number}`);
    await popup.getByRole("button", { name: "Check", exact: true }).click();
  };

  await popup.getByRole("tab", { name: "Checking link" }).click();
  await paste("100000000000042");
  await eventually("a numbered profile opens in the feed", text, (words) => /Post number 1/.test(words || ""));
  const known = async () => (await readLocal(popup, "follows")).find(({ key }) => key.endsWith("42"));
  await eventually("and the feed knows it by its name as well", known, (page) => page.name === "Karim Ali" && page.aliases.includes("/karim"));
  await pressToastButton(context, fb, "Photos", "SIEVE-FOLLOW");
  await eventually("its photos open too", text, (words) => /This is photos/.test(words || ""));

  const opened = context.waitForEvent("page");
  await paste("100000000000043");
  const tab = await opened;
  const addresses = () => popup.evaluate(async () => (await chrome.tabs.query({})).map(({ url }) => url));
  await eventually("one that Facebook keeps out of frames opens in a tab", addresses, (urls) => urls.includes(`${HOME}profile.php?id=100000000000043`));
  await eventually("and the panel says so", panel, (words) => /only on its own page/.test(words));
  await becomes(fb, "with the user's own feed below it", []);
  await tab.setViewportSize(fb.viewportSize());
  await tab.goto(`${HOME}profile.php?id=100000000000043`); // The mock pages don't reach a tab that the extension opened.
  await becomes(tab, "with only the posts there", ["cover", "intro"]);
  await tab.goto(`${HOME}people/Someone/100000000000043/`);
  await becomes(tab, "also under the address with a name and a number", ["cover", "intro"]);
  await fb.bringToFront();
  const count = context.pages().length;
  await pressToastButton(context, fb, "Photos", "SIEVE-FOLLOW");
  await fb.waitForTimeout(700);
  same("but clicking around in the panel opens no more tabs", context.pages().length, count);
}

// All posts of somebody, above the home feed and on their own page.
async function ownPage(context) {
  const popup = await openPopup(context);
  const fb = await openFacebook(context);
  const cdp = await context.newCDPSession(fb);
  const page = async (key) => (await readLocal(popup, "follows"))?.find((item) => item.key === key);
  const panel = async () => (await nodesIn(cdp, "SIEVE-FOLLOW")).map((n) => n.nodeValue).filter(Boolean).join(" ");
  const press = (label) => pressToastButton(context, fb, label, "SIEVE-FOLLOW");
  const frame = () => fb.frames().find((item) => item.parentFrame() && new URL(item.url()).pathname.startsWith("/karim"));
  const inFrame = async (run) => (await frame()?.evaluate(run).catch(() => null)) ?? null;
  const seen = () => inFrame(() => [...document.querySelectorAll('[data-t], [role="banner"]')]
    .filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.dataset.t !== "post").map((e) => e.dataset.t ?? "banner").sort().join());
  const text = () => inFrame(() => document.querySelector("#content").innerText);
  const count = () => inFrame(() => document.querySelectorAll('[data-t="post"]').length);
  const isShown = () => nodesIn(cdp, "SIEVE-FOLLOW").then((nodes) => nodes.some((n) => n.nodeName === "IFRAME" && n.attributes.includes("own ready")));

  await popup.getByRole("tab", { name: "Checking link" }).click();
  await popup.getByLabel("Check a page or profile").evaluate((input) => {
    input.value = "https://www.facebook.com/karim";
    input.dispatchEvent(new ClipboardEvent("paste"));
  });
  await eventually("pasting a link is enough to open it in the feed", isShown, Boolean);
  same("with only the posts", await seen(), "loader");
  same("and the room of the top bar is used", await inFrame(() => document.querySelector('[role="main"]').getBoundingClientRect().top), 0);
  await eventually("its name and number are learned", () => page("/karim"), (item) => item?.name === "Karim Ali" && item.id === "100000000000042");
  await inFrame(() => { window.wasHere = true; });

  // Scrolling the home feed itself, with the mouse over their posts.
  const wheel = async (y) => {
    await fb.mouse.wheel(0, y);
    await fb.waitForTimeout(150);
  };
  // Where a post is in the window, and where it should be: below the bar and the posts before it.
  const place = async (number) => {
    // The wheel scrolls smoothly, and these are several measurements.
    for (let last = null, now; (now = await fb.evaluate(() => document.querySelector("sieve-follow").getBoundingClientRect().bottom)) !== last; last = now) await fb.waitForTimeout(200);
    const bottom = await fb.evaluate(() => document.querySelector("sieve-follow").getBoundingClientRect().bottom);
    const box = await frame().locator('[data-t="post"]').nth(number - 1).boundingBox();
    const [top, height] = await frame().evaluate((i) => [document.querySelectorAll('[data-t="post"]')[i].getBoundingClientRect().top + scrollY, document.scrollingElement.scrollHeight], number - 1);
    return Math.round(box.y - (bottom - height + top));
  };
  await fb.mouse.move(600, 600);
  await wheel(100);
  same("the posts move with the page", await place(2), 0);
  await wheel(700);
  same("also when the bar is gone", await place(4), 0);
  check("without a scrollbar of their own", await inFrame(() => getComputedStyle(document.documentElement).overflowY === "hidden" && scrollY > 0));
  await eventually("older posts load on the way down, to the very first", async () => { await wheel(1500); return count(); }, (posts) => posts === 30, 20000);
  await eventually("the last post can be reached", async () => { await wheel(1500); return (await frame().locator('[data-t="post"]').last().boundingBox()).y; }, (y) => y < 600);
  same("and is where it belongs", await place(30), 0);

  // Facebook opens comments on top of the page.
  await wheel(-1300);
  await fb.waitForTimeout(500); // The wheel scrolls smoothly.
  const before = [await fb.evaluate(() => scrollY), await inFrame(() => scrollY)];
  await frame().locator("[data-comment]").nth(25).evaluate((button) => button.click());
  await fb.waitForTimeout(900);
  const dialog = await frame().getByRole("dialog").boundingBox();
  check("a dialog fits in the window", dialog.y >= 56 && dialog.y + dialog.height <= 900, JSON.stringify(dialog));
  await wheel(-400);
  await frame().getByRole("button", { name: "Close" }).evaluate((button) => button.click());
  await eventually("and closing it leads back to the same place", async () => [await fb.evaluate(() => scrollY), await inFrame(() => scrollY)].join(), (now) => now === before.join());
  // Facebook may lay out its page in other ways, where sticky doesn't work or
  // something else than the window scrolls.
  for (const [name, style] of [["clipped", "overflow: hidden"], ["in a scrolling box", "height: 100vh; overflow-y: auto"]]) {
    await fb.evaluate((style) => {
      scrollTo(0, 0);
      const main = document.querySelector('[role="main"]');
      main.style.cssText = style;
      main.scrollTop = 0;
    }, style);
    await wheel(900);
    await wheel(900);
    await fb.waitForTimeout(500);
    const box = await fb.evaluate(() => document.querySelector("sieve-follow").getBoundingClientRect().top);
    check(`it scrolls on a page that is ${name}`, box < -600, box);
    same(`with the posts in place when ${name}`, await place(6), 0);
  }
  await fb.evaluate(() => document.querySelector('[role="main"]').removeAttribute("style"));
  await fb.evaluate(() => scrollTo(0, 0));
  await eventually("back to the newest", () => inFrame(() => scrollY), (y) => y === 0);

  await press("Photos");
  await eventually("another part opens without loading the page again", () => inFrame(() => window.wasHere && document.querySelector("#content").innerText), (words) => /This is photos/.test(words));
  for (const [label, part] of [["Photos", "photos"], ["Tagged photos", "photos_of"], ["About", "about"]]) {
    await press(label);
    await eventually(`${label} open in the feed as well`, async () => (await isShown()) && (await text()), (words) => new RegExp(`This is ${part}$`).test(words || ""));
    same(`${label} without the cover`, await seen(), "");
  }
  await press("All posts");
  await eventually("all posts in between", async () => (await isShown()) && (await count()), (posts) => posts >= 4);
  await inFrame(() => document.querySelectorAll('[role="tablist"] a').forEach((tab) => tab.removeAttribute("href")));
  await press("About");
  await eventually("a part opens after Facebook took the links off the tabs", async () => (await isShown()) && (await text()), (words) => /This is about$/.test(words || ""));
  await press("Reels");
  await eventually("a part that isn't there is explained", panel, (words) => /Facebook shows no reels for Karim Ali/.test(words), 9000);
  await press("All posts");
  await eventually("and back to all posts", async () => (await isShown()) && (await count()), (posts) => posts >= 4);
  const opened = context.waitForEvent("page");
  const [x, y] = await frame().locator('a[href="/karim/posts/1"]').boundingBox().then((box) => [box.x + 4, box.y + 4]);
  await fb.mouse.click(x, y);
  await (await opened).close();
  check("links open in a tab", /^\/karim\/?$/.test(new URL(frame().url()).pathname));

  // The same in a tab of its own.
  const bar = async (label) => pressToastButton(context, fb, label, "SIEVE-TIMELINE");
  const barSays = async () => (await buttonsIn(cdp, "SIEVE-TIMELINE")).map(({ label }) => label).join();
  const postCount = () => fb.locator('[data-t="post"]').count();
  const scrolled = () => fb.evaluate(() => scrollY);
  await fb.goto(`${HOME}karim?page=profile`);
  await becomes(fb, "only the posts are left", ["cover", "intro"]);
  check("a cover that is swapped is never painted", await fb.evaluate(() => new Promise((done) => {
    const cover = document.querySelector('[data-t="cover"]');
    const next = cover.cloneNode(true);
    next.removeAttribute("data-sieve-mark");
    cover.replaceWith(next);
    requestAnimationFrame(() => done(next.getClientRects().length === 0));
  })));
  same("with the newest first", [await postCount(), await scrolled()], [4, 0]);
  await bar("Load older posts");
  await eventually("older posts load by themselves", postCount, (count) => count >= 12);
  await fb.mouse.wheel(0, -900);
  await eventually("scrolling up stops it", barSays, (labels) => labels.startsWith("Load older posts"));
  const some = await postCount();
  check("before the end", some < 30, some);
  await bar("Load older posts");
  await eventually("it goes on to the very first post", postCount, (count) => count === 30);
  await eventually("and says so when there are no more", () => timelineText(cdp), (text) => /No older posts to show/.test(text), 25000);
  await becomes(fb, "the rest of the page stays away", ["cover", "intro"]);
  await bar("Back to newest");
  await eventually("back to the newest", scrolled, (y) => y === 0);
  await bar("Whole page");
  await becomes(fb, "the whole page can be shown", []);
  await bar("Only posts");
  await becomes(fb, "and only the posts again", ["cover", "intro"]);
  await fb.evaluate(() => history.pushState(null, "", "/karim/photos?page=profile"));
  await fb.evaluate(() => document.body.append(document.createElement("p")));
  await becomes(fb, "their photos page is left alone", []);
  same("without the buttons", await barSays(), "");
  await fb.goto(`${HOME}rahim?page=profile`);
  await fb.waitForFunction(() => document.documentElement.dataset.sieve?.includes("follow"));
  await becomes(fb, "and so is anybody who was not checked", []);


  // Search codes.
  await popup.evaluate(() => { chrome.tabs.create = async ({ url }) => { window.opened = url; }; });
  const search = popup.getByLabel("Search Facebook");
  await popup.getByText("Search Facebook", { exact: true }).click();
  await popup.getByText("Search codes, from simple to advanced").click();
  await popup.getByRole("button", { name: "on:name" }).click();
  await popup.keyboard.type("karim");
  await popup.getByRole("button", { name: /^year:/ }).click();
  await popup.keyboard.type("2020 eid");
  same("codes are put in, ready to type over", await search.inputValue(), "on:karim year:2020 eid");
  await popup.getByText("Posts with eid, by Karim Ali, in 2020", { exact: true }).waitFor();
  check("and explained in plain words", true);
  await popup.locator("#search-form").getByRole("button", { name: "Search" }).click();
  check("the search opens on Facebook", (await popup.evaluate(() => window.opened)).startsWith("https://www.facebook.com/search/posts/?q=eid&filters="));
  await search.fill("eid year:1990");
  await popup.getByText("year: needs a date such as 2023").waitFor();
  check("a wrong code is explained", true);
  await search.fill("karimer eid 2023 notun");
  await popup.getByText("Posts with eid, by Karim Ali, in 2023, newest first", { exact: true }).waitFor();
  check("ordinary words are understood", true);
  await search.fill("moon");
  same("ready searches appear while typing", await popup.locator("#search-ideas a").allTextContents(),
    ["Posts with moon, newest first", "Posts with moon, by Karim Ali", `Posts with moon, in ${new Date().getFullYear()}`, "Posts with moon, by your friends", "Videos with moon"]);
  await popup.getByRole("button", { name: "city:dhaka" }).click();
  same("a code brings what it needs", await search.inputValue(), "moon in:marketplace city:dhaka");
  await popup.getByRole("button", { name: "my:likes" }).click();
  same("and some work alone", await search.inputValue(), "my:likes");
  await eventually("the user and a friend have a page as well", () => popup.getByRole("link", { name: "You and them" }).getAttribute("href", { timeout: 500 }).catch(() => ""), (url) => url === `${HOME}friendship/7/100000000000042/`);

  // Codes that show somebody in the home feed, and the user's own codes.
  const submit = () => popup.locator("#search-form").getByRole("button", { name: "Search" }).click();
  await fb.goto(HOME);
  await search.fill("tagged:karim");
  await popup.getByText("Tagged photos of Karim Ali, in your feed", { exact: true }).waitFor();
  await submit();
  await eventually("tagged: opens their tagged photos in the feed", async () => (await isShown()) && (await text()), (words) => /This is photos_of$/.test(words || ""));
  await search.fill("!khela = all:karim");
  await submit();
  await eventually("an own code is made", () => search.inputValue(), (value) => value === "!khela");
  same("and listed", await popup.locator("#own-codes li").allInnerTexts().then((rows) => rows.map((row) => row.split(/\s+/).join(" "))), ["!khela all:karim Remove"]);
  await submit();
  await eventually("it opens all their posts in the feed", async () => (await isShown()) && (await count()), (posts) => posts >= 4);
  await popup.getByRole("button", { name: "Remove !khela" }).click();
  await popup.locator("#own-codes").waitFor({ state: "hidden" });
  check("and can be removed", !(await popup.evaluate(async () => (await chrome.storage.sync.get("settings")).settings.codes.khela)));
  await popup.getByRole("button", { name: "all:name" }).click();
  await popup.keyboard.type("eid");
  same("all: is ready to type over", await search.inputValue(), "all:eid");

  // Chrome's address bar.
  const typed = await (await getWorker(context)).evaluate(async () => {
    const said = [];
    chrome.omnibox.setDefaultSuggestion = ({ description }) => said.push(description);
    chrome.tabs.update = async ({ url }) => said.push(url);
    const suggested = await new Promise((done) => chrome.omnibox.onInputChanged.dispatch('karim er "eid & moon"', done));
    chrome.omnibox.onInputEntered.dispatch("tag:eid", "currentTab");
    await new Promise((done) => setTimeout(done, 200));
    chrome.omnibox.onInputEntered.dispatch("photos:karim", "currentTab");
    return { said, suggested };
  });
  same("the address bar understands it too", typed.said, ["Posts with &#34;eid &#38; moon&#34;, by Karim Ali", `${HOME}hashtag/eid`]);
  check("with ready searches", typed.suggested.length > 0 && typed.suggested.every(({ content, description }) => content && description), JSON.stringify(typed.suggested));
  await eventually("and shows somebody in the feed", async () => (await isShown()) && (await text()), (words) => /This is photos$/.test(words || ""));
}

async function backend(context) {
  let popup = await openPopup(context);
  const worker = await getWorker(context);
  const fb = await openFacebook(context, "unnumbered");

  // Self-repair: the same results without Facebook's numbering.
  for (const id of ["sponsored", "suggested", "junk", "reels-feed", "home-feed"]) {
    await set(popup, fb, { [id]: true });
    await becomes(fb, `self-repair: ${id}`, EXPECT[id]);
    await fb.reload();
  }
  const broken = await askFacebook(popup, { type: "checkup" });
  check("check-up notices the repair", broken.repaired && broken.checks.every(({ ok }) => ok), JSON.stringify(broken.checks));
  check("report has no names or text", !/karim|shop|wallet|birthday|friends/i.test(broken.report), broken.report);
  check("report has the structure", /First post:\n.*\n.*a\[link\] \(href\) text/s.test(broken.report), broken.report);

  // Many reports at once: none may be lost.
  await popup.evaluate(async () => {
    await chrome.storage.local.set({ stats: null, log: [] });
    await Promise.all(Array.from({ length: 50 }, (_, i) =>
      chrome.runtime.sendMessage({ type: "hidden", items: [{ name: "bait", why: "x", clues: [], author: null, text: `post ${i}` }] })));
  });
  const { stats, log } = await popup.evaluate(() => chrome.storage.local.get(["stats", "log"]));
  same("50 reports at once are all counted", [stats.counts.bait, log.length], [50, 50]);
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "hidden", items: [{ name: "bait", why: "x", clues: [], author: null, text: "post 7" }] }));
  same("a post seen again is listed once", await popup.evaluate(async () => {
    const { log } = await chrome.storage.local.get("log");
    return [log.length, log[0].text];
  }), [50, "post 7"]);

  // The shortcut's switch, and the toolbar badge.
  await fb.goto(HOME);
  await set(popup, fb, { stories: true });
  await worker.evaluate(() => togglePower());
  await becomes(fb, "shortcut turns Sieve off", []);
  await eventually("icon says off", () => popup.evaluate(() => chrome.action.getBadgeText({})), (text) => text === "off");
  await popup.waitForFunction(() => document.querySelector("#power").getAttribute("aria-pressed") === "false");
  check("an open popup follows along", true);
  await worker.evaluate(() => togglePower());
  await becomes(fb, "and on again", EXPECT.stories);

  // An update must not need a page refresh, and must not leave two copies running.
  // Chrome only lets unpacked extensions restart in developer mode, which anyone
  // who used "Load unpacked" has on.
  const settingsPage = await context.newPage();
  await settingsPage.goto("chrome://extensions");
  await settingsPage.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await settingsPage.close();
  // A tab can still hold a copy from when the extension was called Nirob or Scrolluma.
  await fb.evaluate(() => {
    window.oldWasStopped = [];
    for (const name of ["nirob", "scrolluma"]) {
      const old = document.createElement(`${name}-follow`);
      old.setAttribute("data-open", "");
      document.querySelector("#feed").before(old);
      document.documentElement.setAttribute(`data-${name}`, "follow");
      document.documentElement.setAttribute(`data-${name}-page`, "home");
      document.querySelector("#feed").setAttribute(`data-${name}-mark`, "feed");
      document.documentElement.addEventListener(`${name}:replace`, () => window.oldWasStopped.push(name));
    }
    // Scrolluma's ad blocker stays in the page and is told the switches under its name.
    document.addEventListener("scrolluma:ads", (event) => (window.oldAdsTold = event.detail));
  });
  // A warning from the copy before goes with the update. The new one looks again.
  await worker.evaluate(async () => {
    await chrome.storage.local.set({ health: { at: Date.now(), missing: ["Posts"], repaired: false } });
    await showState();
  });
  same("before an update the icon warns", await popup.evaluate(() => chrome.action.getBadgeText({})), "!");
  const stopped = new Promise((done) => worker.once("close", done));
  await worker.evaluate(() => chrome.runtime.reload()).catch(() => {});
  await stopped;
  popup = null;
  for (let tries = 0; !popup && tries < 40; tries++) {
    popup = await openPopup(context).catch(() => null); // Blocked until the extension is back.
    if (!popup) await new Promise((done) => setTimeout(done, 250));
  }
  await popup.evaluate(() => chrome.storage.local.set({ stats: null, log: [] }));
  await eventually("the new copy answers in the open tab", () => askFacebook(popup, { type: "checkup" }), Boolean);
  await eventually("and the old warning is gone", () => popup.evaluate(() => chrome.action.getBadgeText({})), (text) => text === "");
  await popup.evaluate(() => chrome.storage.sync.set({ settings: { enabled: true, on: { sponsored: true } } }));
  await becomes(fb, "open tabs keep working after an update", EXPECT.sponsored);
  await eventually("the new copy reports", () => readLocal(popup, "stats"), (stats) => stats?.counts.sponsored >= 5);
  // A second copy would have counted everything twice by the time this arrives.
  await addPost(fb, 50, "after-update", "Last Shop", '<a href="/ads/about/">i</a>');
  await eventually("a later ad is reported", () => readLocal(popup, "log"), (log) => log?.some(({ author }) => author?.name === "Last Shop"));
  same("only one copy is running", (await readLocal(popup, "stats")).counts.sponsored, 6);
  same("copies under the old names step aside too", await fb.evaluate(() => [window.oldWasStopped,
    document.querySelectorAll("nirob-follow, [data-nirob], [data-nirob-mark], scrolluma-follow, [data-scrolluma], [data-scrolluma-page], [data-scrolluma-mark]").length]),
    [["nirob", "scrolluma"], 0]);
  same("and the old ad blocker hears the switches", await fb.evaluate(() => typeof window.oldAdsTold), "string");

  // The popup says why nothing happens. It has to be opened with Facebook in front.
  const troubleWith = async (page) => {
    await page.bringToFront();
    await popup.reload();
    await popup.waitForTimeout(700);
    return popup.locator("#trouble").innerText();
  };
  same("no trouble on a page that works", await troubleWith(fb), "");
  const report = (await askFacebook(popup, { type: "checkup" })).report;
  check("report says what should happen", /^Turned on: yes\nHiding: sponsored\nChecked pages: 0, open in the feed: no\n/.test(report), report);
  const dead = await context.newPage();
  await dead.route(/^https?:/, (route) => route.abort());
  await dead.goto(HOME).catch(() => {});
  // Slow machines can take longer than one look for the tab to settle, so look again.
  await eventually("a tab without the extension is noticed", () => troubleWith(dead), (text) => /isn't running in this tab.*Refresh Facebook/s.test(text));
  await dead.close();
  const access = await context.newPage();
  await access.goto("chrome://extensions");
  const allow = (hostAccess) => access.evaluate(async (hostAccess) => {
    const [{ id }] = await chrome.developerPrivate.getExtensionsInfo();
    await chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, hostAccess });
  }, hostAccess);
  await allow("ON_CLICK");
  await eventually("missing access to Facebook is noticed", () => troubleWith(fb), (text) => /out of Facebook.*Allow/s.test(text));
  if (SHOTS) await popup.screenshot({ path: join(SHOTS, "popup-trouble.png") });
  await allow("ON_ALL_SITES");
  await eventually("and gone once it is allowed", () => troubleWith(fb), (text) => text === "");
}

async function popupLooks(context) {
  const p = await openPopup(context);
  const sw = (name) => p.getByRole("switch", { name, exact: true });
  const stored = () => p.evaluate(async () => {
    const { enabled, on } = (await chrome.storage.sync.get("settings")).settings;
    return { enabled, on };
  });
  const shot = async (name) => {
    if (!SHOTS) return;
    await p.mouse.move(1, 1);
    await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    await p.screenshot({ path: join(SHOTS, `popup-${name}.png`) });
  };
  const fits = async (name) => check(`${name} fits the popup`, await p.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight &&
    [...document.querySelectorAll(".scroll")].every((el) => el.scrollWidth <= el.clientWidth)));
  await p.evaluate(() => document.fonts.ready);
  check("bundled font loads", await p.evaluate(() => [...document.fonts].every((f) => f.status === "loaded")));
  await shot("default");
  await fits("hide view");
  // The tests stay off the internet, so the request is what is checked.
  const asked = context.waitForEvent("request", (request) => request.isNavigationRequest() && request.url().includes("nihansakib"));
  const opened = context.waitForEvent("page");
  await p.getByRole("link", { name: "by Nihan Sakib" }).click();
  same("the maker's name opens their website", (await asked).url(), "https://nihansakib.com/");
  const site = await opened;
  check("in a tab of its own", site !== p);
  await site.close();

  await p.getByRole("button", { name: "Options for Meta AI" }).click();
  await sw("Hide Meta AI").click();
  check("parent turns children on", await sw("Hide Meta AI: In search").isChecked());
  await sw("Hide Meta AI: In search").click();
  same("turning one child off keeps its siblings", await stored(), { enabled: true, on: { "meta-ai-sidebar": true, "meta-ai-posts": true } });
  await sw("Hide Meta AI").click();
  await sw("Hide Meta AI").click();
  same("parent off clears the group", await stored(), { enabled: true, on: {} });

  const part = (id) => p.locator(`#map [data-part="${id}"]`);
  await part("stories").click();
  check("map click flips the switch", await sw("Hide Stories").isChecked());
  await part("stories").click();
  check("second map click brings it back", !(await sw("Hide Stories").isChecked()));
  await sw("Hide Home feed").click();
  await part("sponsored").click({ position: { x: 40, y: 8 } });
  same("click inside a hidden feed shows the feed", await stored(), { enabled: true, on: {} });

  await p.evaluate(async () => {
    const day = SIEVE.today();
    const at = new Date(2026, 0, 5, 14, 32).getTime();
    const who = (name) => ({ key: `/${name.toLowerCase().replaceAll(" ", ".")}`, name });
    await chrome.storage.local.set({
      stats: { day, counts: { sponsored: 14, "suggested-posts": 6, repeated: 3, bait: 2, muted: 4 } },
      usage: { day, seconds: 1200, extra: 0 },
      words: ["cricket", "নির্বাচন", "real madrid"],
      picks: [{ id: "a", type: "author", key: "/funny.page", label: "Posts from Funny Page" }],
      allowed: [who("Mitu")],
      log: [
        { id: "1", at, name: "sponsored", why: "Unlabelled ad: campaign link, sales button", clues: ["ad-campaign"], author: who("Shop E"), text: "New shoes are here" },
        { id: "2", at, name: "muted", why: "Muted word: cricket", clues: [], author: who("Asif"), text: "কালকে ক্রিকেটের ফাইনাল, সবাই আসবে তো? মাঠে দেখা হবে সন্ধ্যা সাতটায়" },
        { id: "3", at, name: "repeated", why: "Copy of a post by Page One", clues: [], author: who("Page Two"), text: "Yesterday my uncle found a lost wallet near the new train station" },
        { id: "4", at, name: "bait", why: "Reaction bait: asks for a comment, don't scroll past", clues: [], author: who("Mitu"), text: "99% of people will scroll past this" },
      ],
    });
  });
  await p.getByRole("tab", { name: "Topics", exact: true }).click();
  await shot("topics-empty");
  for (const value of ["cricket", "food", "kind:video"]) await p.getByLabel("Add something to see").selectOption(value);
  await p.getByLabel("Everything else").selectOption("all");
  for (const value of ["politics", "violence"]) await p.getByLabel("Add something to avoid").selectOption(value);
  await p.getByLabel("Add something to avoid").selectOption("own");
  await p.evaluate(() => showFeedTopics({ isHome: true, total: 31, unclear: 12, counts: { politics: 9, cricket: 6, shopping: 4, religion: 1 } }));
  await fits("topics view");
  await shot("topics");
  await p.locator("#panel-topics").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await shot("topics-end");
  await p.locator("#panel-topics").evaluate((el) => el.scrollTo(0, 0));
  await p.getByRole("button", { name: "Switch between light and dark" }).click();
  await shot("topics-light");
  await p.getByRole("button", { name: "Switch between light and dark" }).click();
  await p.getByRole("tab", { name: "Hide", exact: true }).click();
  for (const id of ["stories", "sponsored", "sidebar-ads"]) await part(id).click();
  await sw("Hide Meta AI: In search").click();
  await sw("Hide Junk posts").click();
  const on = { stories: true, sponsored: true, "sidebar-ads": true, "meta-ai-search": true, junk: true };
  same("saved", await stored(), { enabled: true, on });
  await p.reload();
  // The switch sits folded into its group, out of the accessibility tree until opened.
  const adSwitch = p.getByRole("switch", { name: "Hide Ads: Feed, groups and pages", exact: true, includeHidden: true });
  await adSwitch.waitFor({ state: "attached" });
  check("kept after reopening", await adSwitch.isChecked());
  await shot("on");

  const view = (name) => p.getByRole("tab", { name, exact: true }).click();
  await view("Rules");
  await p.getByLabel("Daily limit").selectOption("20");
  await sw("Quiet hours").click();
  await p.getByText("20 of 20 minutes used today").waitFor();
  check("switch button is only on the hide view", !(await p.getByRole("button", { name: "Turn all off" }).isVisible()));
  await shot("rules");
  await fits("rules view");
  await sw("Quiet hours").click();
  await view("Hide");
  check("map shows the feed closed by the limit", await part("home-feed").evaluate((el) => el.classList.contains("quiet")));
  await shot("limit");
  await part("home-feed").click({ position: { x: 5, y: 5 } });
  check("clicking it leads to the rules", await p.getByLabel("Daily limit").isVisible());
  await view("Activity");
  await p.evaluate(() => showCheckup({ isHome: true, repaired: false, report: "x", checks: [
    { label: "Posts", found: 9, ok: true }, { label: "Stories", found: 0, ok: false }] }));
  await shot("activity");
  await fits("activity view");

  await p.getByRole("button", { name: "Switch between light and dark" }).click();
  await shot("activity-light");
  await view("Rules");
  await shot("rules-light");
  await view("Hide");
  await p.getByRole("button", { name: "Point and hide" }).click();
  await p.getByText("Open Facebook in this tab first").waitFor();
  check("point and hide explains itself off Facebook", true);
  await p.getByRole("button", { name: "Sieve on or off" }).click();
  check("power off locks toggles", await sw("Hide Home feed").isDisabled());
  same("power off keeps choices", await stored(), { enabled: false, on });
  check("old notice is cleared", !(await p.locator("#notice").textContent()));
  await shot("off");
  await p.getByRole("button", { name: "Sieve on or off" }).click();
  await p.getByRole("button", { name: "Turn all off" }).click();
  same("turn all off", await stored(), { enabled: true, on: {} });

  await p.getByRole("tab", { name: "Facebook" }).press("ArrowRight");
  check("arrow key opens second tab", await p.getByLabel("Check a page or profile").isVisible() && !(await sw("Hide Stories").isVisible()));
  await shot("follow-empty");
  await p.getByLabel("Check a page or profile").fill("https://www.facebook.com/NASA");
  await p.getByRole("button", { name: "Check", exact: true }).click();
  await p.getByText("Mostly about Science.").waitFor();
  await fits("checking link tab");
  check("the tabs fit in the header", await p.locator("#tabs").evaluate((tabs) => tabs.scrollWidth <= tabs.clientWidth));
  await shot("follow");
  await p.getByLabel("Check a page or profile").fill("https://www.facebook.com/karim");
  await p.getByRole("button", { name: "Check", exact: true }).click();
  await p.getByText("All posts opens in your feed").waitFor();
  await fits("a checked profile");
  await shot("follow-profile");

  // Zoomed in to 125% and 150%, Chrome gives the popup this much room.
  for (const height of [480, 400]) {
    await p.setViewportSize({ width: 340, height });
    await p.getByRole("tab", { name: "Facebook" }).click();
    for (const name of ["Hide", "Topics", "Rules", "Activity"]) {
      await view(name);
      await fits(`${name.toLowerCase()} view at ${height} high`);
    }
    await view("Hide");
    check(`switches and buttons in view at ${height} high`, await p.evaluate(() =>
      document.querySelector("#features").clientHeight >= 100 &&
      document.querySelector("footer").getBoundingClientRect().bottom <= innerHeight));
    await shot(`short-${height}`);
    await p.getByRole("tab", { name: "Checking link" }).click();
    await fits(`checking link at ${height} high`);
  }
  await p.setViewportSize({ width: 340, height: 540 });
  await p.getByRole("tab", { name: "Facebook" }).click();
  check("the map is back with room for it", await p.locator("#map").isVisible());
}

async function adBlocker(context) {
  const popup = await openPopup(context);
  const fb = await openFacebook(context);
  const parse = (doc) => fb.evaluate((text) => JSON.parse(text), JSON.stringify(doc));
  const report = async () => (await askFacebook(popup, { type: "checkup" }))?.report ?? "";
  await eventually("the blocker runs in Facebook's world", report, (text) => /Ad blocker in Facebook's data: running, 0 taken out/.test(text));

  // What Facebook's own code would see.
  same("Facebook's decoy comes back whole", await parse({ node: { s: { __typename: "SponsoredData" } } }), { node: { s: { __typename: "SponsoredData" } } });
  same("JSON.parse looks native to Facebook", await fb.evaluate(() => [JSON.parse.toString(), Function.prototype.toString.call(JSON.parse), JSON.parse.name]),
    ["function parse() { [native code] }", "function parse() { [native code] }", "parse"]);
  const fetched = await parse(fbFeed(fbStory("1", "Karim"), fbStory("2", "Shoe Shop", { th_dat_spo: AD_DATA })));
  same("an ad leaves a fetched feed", fetched.data.viewer.news_feed.edges.map((e) => e.node?.post_id ?? null), ["1", null]);
  same("a new blank frame's JSON.parse is caught too", await fb.evaluate((text) => {
    const frame = document.createElement("iframe");
    document.body.append(frame); // Not appendChild: the frame is reached through contentWindow.
    const edges = frame.contentWindow.JSON.parse(text).data.viewer.news_feed.edges;
    frame.remove();
    return edges.map((e) => e.node?.post_id ?? null);
  }, JSON.stringify(fbFeed(fbStory("3", "Shoe Shop", { pso_tad_rens: AD_DATA })))), [null]);
  same("and its toString looks native", await fb.evaluate(() => {
    const frame = document.createElement("iframe");
    document.body.appendChild(frame);
    const [text, parseText] = [frame.contentWindow.Function.prototype.toString.toString(), frame.contentWindow.JSON.parse.toString()];
    frame.remove();
    return [text, parseText];
  }), ["function toString() { [native code] }", "function parse() { [native code] }"]);
  const xhr = await fb.evaluate(() => new Promise((done) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/graphql/");
    request.onload = () => done(request.responseText);
    request.send("fb_api_req_friendly_name=CometNewsFeedPaginationQuery");
  }));
  const lines = xhr.split("\r\n").map((line) => JSON.parse(line));
  same("a GraphQL answer loses its ad on the way in", [lines[0].data.viewer.news_feed.edges[0].node.post_id, "node" in lines[1].data], ["31", false]);

  // Data the server drew the page from: the post stays in it and is hidden on the page.
  await addPost(fb, 22, "drawn-ad", "Shoe Shop", "<div>New shoes are here</div>");
  await addPost(fb, 23, "drawn-friend", "Nadia", "<div>New shoes for my brother</div>");
  const inline = { require: [["RelayPrefetchedStreamCache", "next", [], ["adp_CometNewsFeedQuery", { __bbox: { complete: true,
    result: fbFeed(...Array.from({ length: 21 }, (_, i) => fbStory(`d${i}`, "Someone")), fbStory("d22", "Shoe Shop", { th_dat_spo: AD_DATA }), fbStory("d23", "Nadia")) } }]]] };
  const kept = await parse(inline);
  same("a drawn ad stays in Facebook's data", kept.require[0][3][1].__bbox.result.data.viewer.news_feed.edges[21].node.post_id, "d22");
  await becomes(fb, "and its post is hidden on the page", [...EXPECT.ads, "drawn-ad"]);

  await eventually("the ads taken out are counted", () => readLocal(popup, "stats"), (stats) => stats?.counts.sponsored >= 9);
  await eventually("and listed by who placed them", () => readLocal(popup, "log"),
    (log) => log?.some((entry) => entry.why === "Ad, taken out before it loaded" && /^Shoe Shop: Post (2|3|32)$/.test(entry.text)));
  check("the report says so", /Ad blocker in Facebook's data: running, [1-9]\d* taken out/.test(await report()), await report());

  // Switched off, Facebook gets its data as it sent it.
  await set(popup, fb, {});
  same("with ads off, the data is left alone", (await parse(fbFeed(fbStory("5", "Shoe Shop", { th_dat_spo: AD_DATA })))).data.viewer.news_feed.edges[0].node.post_id, "5");
  await set(popup, fb, { sponsored: true });
  same("one ad switch on, only its ads go", await parse({ data: { a: { edges: [{ node: fbStory("6", "Shop", { th_dat_spo: AD_DATA }), cursor: "a" }] },
    b: { edges: [{ node: { __typename: "MarketplaceFeedAdStory", id: "m" }, cursor: "b" }] } }, extensions: {} })
    .then((doc) => [doc.data.a.edges[0].node?.post_id ?? null, doc.data.b.edges[0].node?.id ?? null]), [null, "m"]);

  // Marketplace draws its ads on the server, so they are found on the page.
  const market = await context.newPage();
  await market.goto(`${HOME}marketplace/?page=market`);
  await market.waitForFunction(() => document.documentElement.dataset.sieve !== undefined);
  await set(popup, market, { ads: true });
  await becomes(market, "a Marketplace ad card is hidden, the listings stay", ["market-ad"]);
  await set(popup, market, { sponsored: true });
  await becomes(market, "and comes back with its switch off", []);
}

async function speed(context) {
  const popup = await openPopup(context);
  const fb = await openFacebook(context);
  await popup.evaluate(() => chrome.storage.local.set({ words: ["cricket", "নির্বাচন", "politics", "real madrid", "giveaway"] }));
  await popup.evaluate(() => chrome.storage.sync.set({ settings: {
    enabled: true, topics: { want: ["cricket"], avoid: ["politics"], others: "topics", strictness: "balanced" }, on: Object.fromEntries(SIEVE.features.filter((f) => f.id !== "home-feed").map((f) => [f.id, true])) } }));
  await fb.waitForFunction(() => /\bsponsored\b.*\bmuted\b.*\btopics\b/.test(document.documentElement.dataset.sieve));
  const { ms, flashed, lost } = await fb.evaluate(() => new Promise((done) => {
    let seed = 7; // Fixed, so every run checks the same posts.
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const html = Array.from({ length: 200 }, (_, i) => {
      const words = Array.from({ length: 40 }, () => `w${Math.floor(random() * 9973)}`).join(" ");
      const ad = i % 5 === 0;
      return `<div><div aria-posinset="${100 + i}" class="bulk ${ad ? "bulk-ad" : ""}"><h4><a role="link" href="/u${i}">User ${i}</a></h4>${ad ? '<a role="link" href="#"><span style="display:inline-flex;flex-direction:row-reverse">' + [..."derosnopS"].map((c) => `<span>${c}</span>`).join("") + "</span></a>" : ""}<div dir="auto">${words}</div></div></div>`;
    }).join("");
    setTimeout(() => {
      const from = performance.now();
      document.querySelector("#feed").insertAdjacentHTML("beforeend", html);
      requestAnimationFrame(() => {
        const ms = performance.now() - from;
        const shown = (selector) => [...document.querySelectorAll(selector)].filter((e) => e.getClientRects().length).length;
        done({ ms, flashed: shown(".bulk-ad"), lost: 160 - shown(".bulk:not(.bulk-ad)") });
      });
    });
  }));
  console.log(`200 new posts checked in ${ms.toFixed(0)} ms with everything on`);
  same("ads are gone before the first paint", flashed, 0);
  same("no normal post lost", lost, 0);
  // GitHub's machines are about twice as slow as a laptop.
  check("fast enough", ms < (process.env.CI ? 900 : 400), `${ms} ms`);
}

// Each suite has its own browser and profile, so they can't affect each other.
// Three at a time keeps the computer responsive.
// ONLY=rules,backend runs just those.
const only = process.env.ONLY?.split(",");
const suites = [ai, follow, ownPage, numbered, toggles, today, topics, rules, backend, pointAndHide, popupLooks, adBlocker].filter((s) => !only || only.includes(s.name));
await Promise.all(Array.from({ length: 3 }, async () => {
  while (suites.length) await withBrowser(suites.shift());
}));
if (!only) await withBrowser(speed); // Alone, so nothing competes for the processor.

const failed = results.filter((r) => !r.ok);
for (const { name, detail } of failed) console.log(`FAIL ${name}\n     ${detail}`);
console.log(`${results.length - failed.length}/${results.length} browser checks passed`);
process.exit(failed.length ? 1 : 0);
