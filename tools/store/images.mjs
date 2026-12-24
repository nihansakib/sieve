// Makes the pictures for the README, the Chrome Web Store and GitHub's social
// preview from the real popup, after it has worked on the test page in tests/.
// Nothing here talks to the real Facebook, and every count in them is real.
//
//   cd tests && npm ci && npx playwright install chromium && cd ..
//   node tools/store/images.mjs
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { chromium } = createRequire(new URL("../../tests/package.json", import.meta.url))("playwright");

const ROOT = join(import.meta.dirname, "..", "..");
const DOCS = join(ROOT, "docs");
const ID = createHash("sha256").update(ROOT).digest("hex").slice(0, 32)
  .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
const POPUP = `chrome-extension://${ID}/popup/popup.html`;
const fixture = await readFile(join(ROOT, "tests", "fixture.html"), "utf8");

// Facebook's page plugin, the way follow/embed.js reads it (see tests/browser.test.mjs).
const NASA = { name: "NASA", id: "54971236771", posts: [
  "Astronomers have found a planet that orbits two suns",
  "The Hubble telescope photographed a dark nebula between the stars",
  "One month remains to send your name to Titan, the largest moon of Saturn"] };
function embed(href) {
  if (new URL(href).pathname.toLowerCase() !== "/nasa") return "<!doctype html><body></body>";
  const link = `<a href="https://www.facebook.com/${NASA.id}?ref=embed_page"></a>`;
  const post = (text, i) => `<div>${link}<div><div><span dir="auto">${NASA.name}</span></div><div><span dir="auto">${i + 1}d</span></div></div>
    <span dir="auto"><span>${text}</span></span><div><span dir="auto">1.2K</span></div></div>`;
  return `<!doctype html><meta charset="utf-8" /><body dir="ltr"><div><div style="height: 400px">${link}<span dir="auto">${NASA.name}</span>
    <span dir="auto">followers <span>28M</span></span></div>${NASA.posts.map(post).join("")}<div style="height: 900px"></div></div></body>`;
}

// ---- The popup, as it looks after a visit to Facebook -------------------------

async function takePopups() {
  const profile = await mkdtemp(join(tmpdir(), "sieve-images-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, viewport: { width: 340, height: 540 }, deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`, "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  await context.route(/^https?:/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/plugins/page.php") {
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: embed(url.searchParams.get("href")) });
    }
    return url.hostname === "www.facebook.com"
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture })
      : route.abort();
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  await worker.evaluate(() => chrome.storage.sync.set({ settings: {
    ...SIEVE.defaults,
    on: { ...SIEVE.defaults.on, stories: true, suggested: true, junk: true, "meta-ai": true },
    topics: { ...SIEVE.defaults.topics, want: ["cricket", "food"], avoid: ["politics", "violence"] },
  } }));

  const fb = await context.newPage();
  await fb.setViewportSize({ width: 1200, height: 900 });
  await fb.goto("https://www.facebook.com/");
  await fb.waitForFunction(() => document.documentElement.dataset.sieve !== undefined);
  await fb.waitForTimeout(1500); // Counts and the list of hidden posts are saved in batches.

  const popup = await context.newPage();
  await popup.addInitScript(() => (window.close = () => {}));
  await popup.goto(POPUP);
  await popup.evaluate(() => document.fonts.ready);
  const shot = async (name, tab, theme, then = async () => {}) => {
    await popup.evaluate((theme) => localStorage.setItem("theme", theme), theme);
    await popup.reload();
    await popup.evaluate(() => document.fonts.ready);
    if (tab === "Checking link") await popup.getByRole("tab", { name: tab }).click();
    else await popup.getByRole("tab", { name: tab, exact: true }).click();
    await then();
    await popup.mouse.move(1, 1);
    await popup.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    const path = join(DOCS, "images", `popup-${name}.png`);
    await popup.screenshot({ path });
    return path;
  };

  const shots = {};
  shots.hide = await shot("hide", "Hide", "dark");
  shots.topics = await shot("topics", "Topics", "light");
  shots.activity = await shot("activity", "Activity", "dark");
  await popup.getByRole("tab", { name: "Checking link" }).click();
  await popup.getByLabel("Check a page or profile").fill("https://www.facebook.com/nasa");
  await popup.getByRole("button", { name: "Check", exact: true }).click();
  await popup.getByText("Last post").first().waitFor({ timeout: 15000 });
  await popup.bringToFront();
  shots.follow = await shot("follow", "Checking link", "light", async () => {
    await popup.getByText("Search Facebook", { exact: true }).click();
    await popup.getByLabel("Search Facebook", { exact: true }).fill("cricket world cup");
  });

  await context.close();
  await rm(profile, { recursive: true, force: true });
  return shots;
}

// ---- Pictures made from them --------------------------------------------------

const dataUrl = async (path, type) => `data:${type};base64,${(await readFile(path)).toString("base64")}`;

async function compose(shots) {
  const font = await dataUrl(join(ROOT, "popup", "fonts", "schibsted-grotesk.woff2"), "font/woff2");
  const logo = await dataUrl(join(ROOT, "icons", "logo.svg"), "image/svg+xml");
  const popups = Object.fromEntries(await Promise.all(Object.entries(shots).map(async ([name, path]) => [name, await dataUrl(path, "image/png")])));
  const browser = await chromium.launch({ channel: "chromium", headless: true });
  const page = await browser.newPage();

  const style = `
    @font-face { font-family: "Schibsted Grotesk"; src: url(${font}) format("woff2"); font-weight: 400 900; }
    * { box-sizing: border-box; }
    body { margin: 0; overflow: hidden; color: #fff; font-family: "Schibsted Grotesk", sans-serif;
      background: radial-gradient(circle at 88% 8%, rgb(243 200 112 / 0.13), transparent 34%),
        radial-gradient(circle at 12% 100%, rgb(243 200 112 / 0.08), transparent 40%),
        linear-gradient(135deg, #262d55, #0b0e21 70%); }
    .frame { display: flex; align-items: center; height: 100vh; }
    .text { flex: 1; }
    .brand { display: flex; align-items: center; gap: 0.5em; font-weight: 700; }
    h1 { margin: 0; font-weight: 800; letter-spacing: -0.02em; line-height: 1.06; text-wrap: balance; }
    p { margin: 0; color: #d9dcf0; line-height: 1.4; text-wrap: pretty; }
    .shot { flex: none; border-radius: 22px; overflow: hidden; box-shadow: 0 30px 80px rgb(0 0 0 / 0.45), 0 0 0 1px rgb(255 255 255 / 0.1); }
    .shot img { display: block; width: 100%; }`;
  const render = async (path, width, height, body) => {
    await page.setViewportSize({ width, height });
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${style}</style><body>${body}</body>`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path, type: "png" });
  };
  const brand = (size) => `<div class="brand" style="font-size: ${size}px"><img src="${logo}" style="width: ${size * 1.9}px"> Sieve</div>`;
  const slide = (shot, title, text, { width = 1280, height = 800, scale = 1.27 } = {}) => `
    <div class="frame" style="padding: 0 ${width * 0.075}px; gap: ${width * 0.06}px">
      <div class="text">
        ${brand(28)}
        <h1 style="font-size: 58px; margin: 44px 0 24px">${title}</h1>
        <p style="font-size: 25px">${text}</p>
      </div>
      <div class="shot" style="width: ${340 * scale}px"><img src="${popups[shot]}"></div>
    </div>`;

  // Chrome Web Store: up to five screenshots of 1280 × 800.
  const slides = [
    ["hide", "Facebook, without the noise", "Block ads and hide the feed, Stories, Reels, Meta AI and more. One switch for each."],
    ["topics", "See the topics you care about", "An AI on your computer reads posts in English, Bangla and Banglish. Pick what to see more of and what to hide."],
    ["follow", "Check any page in your feed", "Paste the link of a public page or profile, and its posts show up in your home feed. Or search Facebook in your own words."],
    ["activity", "See what was hidden, and why", "Bring anything back with one click. Nothing you see on Facebook leaves your browser."],
  ];
  await mkdir(join(DOCS, "store"), { recursive: true });
  for (const [i, [shot, title, text]] of slides.entries()) {
    await render(join(DOCS, "store", `screenshot-${i + 1}.png`), 1280, 800, slide(shot, title, text));
  }
  // The store's small promo tile, 440 × 280, and its marquee, 1400 × 560.
  await render(join(DOCS, "store", "promo-small.png"), 440, 280, `
    <div class="frame" style="flex-direction: column; justify-content: center; gap: 18px; text-align: center">
      <img src="${logo}" style="width: 84px">
      <h1 style="font-size: 40px">Sieve</h1>
      <p style="font-size: 18px; margin-top: -8px">Facebook, without the noise</p>
    </div>`);
  await render(join(DOCS, "store", "marquee.png"), 1400, 560,
    slide("hide", "Facebook, without the noise", "Block ads and hide what you don't want to see. Everything runs on your computer.", { width: 1400, height: 560, scale: 0.88 }));
  // GitHub's social preview: 1280 × 640.
  await render(join(DOCS, "social-preview.png"), 1280, 640,
    slide("hide", "Sieve for Facebook", "Block ads and hide the parts you don't want to see: feed, stories, reels, Meta AI and more.", { height: 640, scale: 1.04 }));
  await browser.close();
}

await mkdir(join(DOCS, "images"), { recursive: true });
await compose(await takePopups());
console.log(`Pictures saved in ${DOCS}`);
