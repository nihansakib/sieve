// The service worker. It owns everything in chrome.storage.local, so several
// Facebook tabs can report at once without overwriting each other. Pages and
// the popup send messages here and read the results from storage.
importScripts("shared/features.js", "shared/follow.js", "shared/search.js");

const LOG_SIZE = 120;
const VOCAB_SIZE = 4000;
const { host_permissions: FACEBOOK, content_scripts: [SCRIPTS, PAGE_SCRIPTS] } = chrome.runtime.getManifest();

// ---- Storage, one change at a time -----------------------------------------

let queue = Promise.resolve();

function update(key, change) {
  const done = queue.then(async () => {
    const stored = await chrome.storage.local.get(key);
    await chrome.storage.local.set({ [key]: change(stored[key]) });
  });
  queue = done.catch(() => {}); // One failed write must not block the next.
  return done;
}

const addTo = (key, item, same) =>
  update(key, (list = []) => [...list.filter((old) => !same(old)), item]);
const removeFrom = (key, matches) => update(key, (list = []) => list.filter((old) => !matches(old)));

const sameDay = (record, empty) => (record?.day === SCROLLUMA.today() ? record : { day: SCROLLUMA.today(), ...empty });

// ---- Learning ----------------------------------------------------------------

// Clues that led to a wrong decision lose weight and clues that led to a right
// one gain a little. Two mistakes are enough to stop a weak pair of clues.
const MISTAKE = 0.93;
const CONFIRMED = 1.05;
const WRONG_TOPIC = 0.6; // The user said so about these very words.

function learn(clues = [], factor) {
  if (!clues.length) return;
  return update("trust", (trust = {}) => {
    const next = { ...trust };
    for (const clue of clues) {
      next[clue] = Math.min(1.5, Math.max(0.25, (next[clue] ?? 1) * factor));
    }
    return next;
  });
}

// ---- The AI ------------------------------------------------------------------

// The model runs in an invisible page of its own: see ai/offscreen.js.
const AI_PAGE = "ai/offscreen.html";
let opening = null;

async function openAi() {
  const open = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (open.length) return;
  opening ??= chrome.offscreen
    .createDocument({
      url: AI_PAGE,
      reasons: ["WORKERS"],
      justification: "Runs the model that tells what a post is about, on this computer.",
    })
    .finally(() => { opening = null; });
  await opening;
}

async function askAi(message) {
  await openAi();
  const { result, error } = await chrome.runtime.sendMessage({ ...message, to: "ai" });
  if (error) throw new Error(error);
  return result;
}

const CORRECTIONS = 200;

// ---- Messages ----------------------------------------------------------------

const handlers = {
  async hidden({ items }) {
    await update("stats", (stats) => {
      const today = sameDay(stats, { counts: {} });
      const counts = { ...today.counts };
      for (const { name } of items) counts[name] = (counts[name] ?? 0) + 1;
      return { ...today, counts };
    });
    await update("log", (log = []) => {
      const key = (entry) => `${entry.name}|${entry.author?.key}|${entry.text}`;
      // Ad breaks are counted but not listed: the same video comes back again and again.
      const added = items.filter((item) => !item.silent).map(({ silent, ...item }) => ({ ...item, id: crypto.randomUUID(), at: Date.now() }));
      // Newest first. The same post seen again moves up instead of filling the list.
      const entries = new Map();
      for (const entry of [...added.reverse(), ...log]) {
        if (!entries.has(key(entry))) entries.set(key(entry), entry);
      }
      return [...entries.values()].slice(0, LOG_SIZE);
    });
  },

  spent: ({ seconds }) =>
    update("usage", (usage) => {
      const today = sameDay(usage, { seconds: 0, extra: 0 });
      return { ...today, seconds: today.seconds + seconds };
    }),

  moreTime: ({ seconds, limit }) =>
    update("usage", (usage) => {
      const today = sameDay(usage, { seconds: 0, extra: 0 });
      // Count from now, even if the limit was lowered after it was passed.
      return { ...today, extra: Math.max(today.extra, today.seconds - limit * 60) + seconds };
    }),

  async addPick({ pick, clues }) {
    await addTo("picks", pick, () => false);
    if (pick.type !== "author") return;
    await removeFrom("allowed", ({ key }) => key === pick.key);
    await learn(clues, CONFIRMED);
  },
  removePick: ({ id }) => removeFrom("picks", (pick) => pick.id === id),

  addWords: ({ words }) =>
    update("words", (list = []) => {
      const known = new Set(list.map((word) => word.toLowerCase()));
      return [...list, ...words.filter((word) => !known.has(word.toLowerCase()) && known.add(word.toLowerCase()))];
    }),
  removeWord: ({ word }) => removeFrom("words", (old) => old === word),

  // "Always show": trust this author from now on, and learn from the mistake.
  async allow({ author, clues }) {
    await addTo("allowed", author, ({ key }) => key === author.key);
    await removeFrom("picks", (pick) => pick.type === "author" && pick.key === author.key);
    await learn(clues, MISTAKE);
  },
  removeAllowed: ({ key }) => removeFrom("allowed", (author) => author.key === key),

  async wrongTopic({ id, clues }) {
    const { log = [], settings } = { ...(await chrome.storage.local.get("log")), ...(await chrome.storage.sync.get("settings")) };
    const { topic, full } = log.find((entry) => entry.id === id) ?? {};
    await update("log", (log = []) => log.map((entry) => (entry.id === id ? { ...entry, corrected: true } : entry)));
    await learn(clues, WRONG_TOPIC);
    if (!topic || !full || settings?.ai === false) return;
    // The AI remembers what the post means, so similar posts are put right too.
    const vector = await askAi({ type: "remember", text: full });
    await update("corrections", (list = []) => [...list, { topic: topic.id, vector }].slice(-CORRECTIONS));
  },

  // What the AI makes of some posts.
  async think({ texts, own }) {
    const { corrections } = await chrome.storage.local.get("corrections");
    try {
      const result = await askAi({ type: "think", texts, own, corrections });
      await update("ai", (ai) => {
        const today = sameDay(ai, { posts: 0, ms: 0 });
        return { day: today.day, posts: today.posts + texts.length, ms: today.ms + result.ms, error: null };
      });
      return result;
    } catch (error) {
      await update("ai", (ai) => ({ ...sameDay(ai, { posts: 0, ms: 0 }), error: String(error.message ?? error) }));
      throw error;
    }
  },

  // "Hide all politics", offered after hiding one post.
  async avoidTopic({ id, undo }) {
    const { settings } = await chrome.storage.sync.get("settings");
    const current = { ...SCROLLUMA.defaults, ...settings };
    const without = (list) => list.filter((other) => other !== id);
    const { want, avoid } = current.topics;
    const topics = { ...current.topics, want: without(want), avoid: undo ? without(avoid) : [...without(avoid), id] };
    await chrome.storage.sync.set({ settings: { ...current, topics } });
  },

  // A profile is read again when its link is checked again, as it may have become
  // a page, or the first try may have failed.
  follow: ({ page }) =>
    update("follows", (list = []) => {
      const known = list.find(({ key }) => key === page.key);
      const checked = known?.isPage ? known : { ...(known ?? page), isPage: null };
      return [checked, ...list.filter((other) => other !== known)];
    }),

  // Opens what was checked above the home feed, or on its own page when Scrolluma shows
  // nothing in the feed.
  async openChecked({ key, part = "All posts", isInFeed }) {
    const { follows = [] } = await chrome.storage.local.get("follows");
    const page = follows.find((other) => other.key === key);
    if (!page) return;
    if (!isInFeed) return void (await chrome.tabs.create({ url: SCROLLUMA.follow.sections(page).find(({ label }) => label === part).url }));
    await update("opened", () => key);
    const [home] = (await chrome.tabs.query({ url: FACEBOOK }))
      .filter(({ url }) => ["/", "/home.php"].includes(new URL(url).pathname))
      .sort((a, b) => b.active - a.active || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
    const tab = home ?? (await chrome.tabs.create({ url: "https://www.facebook.com/" }));
    const isReady = home && !home.discarded ? null : loaded(tab.id);
    if (home) {
      await chrome.tabs.update(home.id, { active: true });
      await chrome.windows.update(home.windowId, { focused: true });
    }
    await isReady;
    await chrome.tabs.sendMessage(tab.id, { type: "showPage", key, part }, { frameId: 0 }).catch(() => {});
  },

  // The user's own number, which stays on this computer. Only for with: in a search.
  me: ({ id }) => update("me", () => id),

  // What somebody's own page says: the name, and the address Facebook uses itself.
  // A numbered address leads on to one with a name, which the feed uses as well.
  async found({ key, name, address, id }) {
    const now = SCROLLUMA.follow.parse(address).key;
    await update("follows", (list = []) =>
      list.map((page) => {
        if (page.key !== key) return page;
        const aliases = new Set(page.aliases);
        if (now && now !== key) aliases.add(now);
        return { ...page, name: page.name ?? name, id: id ?? page.id, aliases: [...aliases] };
      }),
    );
  },

  async seen({ key }) {
    await update("follows", (list = []) =>
      list.map((page) => (page.key === key && page.posts ? { ...page, seen: page.posts.map(({ id }) => id) } : page)),
    );
    await showState();
  },

  unfollow: ({ key }) => removeFrom("follows", (page) => page.key === key).then(showState),

  // What follow/embed.js read. Posts count as new if they weren't there before.
  async pageRead({ page, isSeen }) {
    await update("follows", (list = []) =>
      list.map((old) => {
        if (old.key !== page.key) return old;
        const aliases = [...new Set([...(old.aliases ?? []), ...(page.aliases ?? [])])];
        const next = { ...old, ...page, aliases };
        if (!page.posts) return next; // Only what it is about.
        next.checkedAt = Date.now();
        // A slow or broken page must not turn a known page into a profile.
        if (!page.isPage && old.isPage) return { ...old, checkedAt: next.checkedAt };
        if (isSeen || !old.checkedAt) next.seen = page.posts.map(({ id }) => id);
        return next;
      }),
    );
    await showState();
  },
  // Whose posts the home feed shows. null for the user's own.
  open: ({ key }) => update("opened", () => key),

  // Facebook changes its pages now and then. Each tab checks by itself whether
  // Scrolluma can still read them, and the toolbar icon warns when it can't.
  async health({ missing, repaired }) {
    await update("health", () => ({ at: Date.now(), missing, repaired }));
    await showState();
  },

  // Counts which words come up with which topic. See SCROLLUMA.learnedWords.
  study: ({ lessons }) =>
    update("vocab", (vocab) => {
      const seen = new Set(vocab?.seen); // The same post must not teach twice.
      const words = { ...vocab?.words };
      for (const { hash, topic, terms } of lessons) {
        if (seen.has(hash)) continue;
        seen.add(hash);
        for (const term of terms) {
          const counts = Object.hasOwn(words, term) ? words[term] : {};
          words[term] = { ...counts, [topic]: (counts[topic] ?? 0) + 1 };
        }
      }
      let kept = Object.entries(words);
      if (kept.length > VOCAB_SIZE) {
        // Make room: forget the rarest words first.
        const total = ([, counts]) => Object.values(counts).reduce((sum, n) => sum + n, 0);
        kept = kept.sort((a, b) => total(b) - total(a)).slice(0, VOCAB_SIZE * 0.75);
      }
      return { seen: [...seen].slice(-1000), words: Object.fromEntries(kept) };
    }),
  // For Facebook tabs that were open before Chrome let the extension in.
  start: () => startInOpenTabs(),

  async forgetWords() {
    await update("vocab", () => null);
    await update("corrections", () => []);
  },

  clearLog: () => update("log", () => []),
};

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (!Object.hasOwn(handlers, message.type)) return;
  handlers[message.type](message).then(
    (result) => respond({ ok: true, result }),
    (error) => respond({ ok: false, error: String(error) }),
  );
  return true; // The answer comes later.
});

const loaded = (id) =>
  new Promise((done) => {
    chrome.tabs.onUpdated.addListener(function listen(tabId, { status }) {
      if (tabId !== id || status !== "complete") return;
      chrome.tabs.onUpdated.removeListener(listen);
      done();
    });
  });

// ---- Shortcuts and the right-click menu --------------------------------------

async function togglePower() {
  const { settings } = await chrome.storage.sync.get("settings");
  const current = { ...SCROLLUMA.defaults, ...settings };
  await chrome.storage.sync.set({ settings: { ...current, enabled: !current.enabled } });
}

// Fails quietly on tabs that aren't Facebook.
const startPicker = (tab, atPointer) =>
  chrome.tabs.sendMessage(tab.id, { type: "pick", atPointer }, { frameId: 0 }).catch(() => {});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "toggle") togglePower();
  if (command === "pick" && tab) startPicker(tab, false);
});

chrome.contextMenus.onClicked.addListener((_info, tab) => startPicker(tab, true));

// ---- Search from the address bar ---------------------------------------------

async function searchContext() {
  const { follows = [], me = null } = await chrome.storage.local.get(["follows", "me"]);
  const { settings } = await chrome.storage.sync.get("settings");
  return { pages: follows, me, own: settings?.codes };
}

// Chrome reads these texts as XML.
const escapeXml = (text) => text.replace(/[<>&'"]/g, (sign) => `&#${sign.charCodeAt(0)};`);

chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const context = await searchContext();
  const { says, error } = SCROLLUMA.search.read(text, context);
  chrome.omnibox.setDefaultSuggestion({ description: escapeXml(text.trim() ? (error ?? says) : "Search Facebook in your own words") });
  suggest(SCROLLUMA.search.ideas(text, context).slice(0, 5).map((idea) => ({ content: idea.text, description: escapeXml(idea.says) })));
});

chrome.omnibox.onInputEntered.addListener(async (text, place) => {
  const { url, page, part, save } = SCROLLUMA.search.read(text, await searchContext());
  const { settings: stored } = await chrome.storage.sync.get("settings");
  const settings = { ...SCROLLUMA.defaults, ...stored };
  if (save) return chrome.storage.sync.set({ settings: { ...settings, codes: { ...settings.codes, [save.name]: save.text } } });
  if (page) {
    const { follows = [], usage } = await chrome.storage.local.get(["follows", "usage"]);
    if (!follows.some(({ key }) => key === page.key)) await handlers.follow({ page });
    const isInFeed = settings.enabled && settings.follow.panel && !SCROLLUMA.feedPause(settings, usage);
    return handlers.openChecked({ key: page.key, part, isInFeed });
  }
  if (!url) return;
  if (place === "currentTab") chrome.tabs.update({ url });
  else chrome.tabs.create({ url, active: place === "newForegroundTab" });
});

// ---- Toolbar icon ------------------------------------------------------------

async function showState() {
  const { settings } = await chrome.storage.sync.get("settings");
  const { health, follows = [] } = await chrome.storage.local.get(["health", "follows"]);
  const news = follows.reduce((sum, page) => sum + SCROLLUMA.follow.newPosts(page).length, 0);
  const isOff = settings?.enabled === false;
  const isBroken = !isOff && health?.missing.length > 0;
  await chrome.action.setBadgeBackgroundColor({ color: isBroken ? "#b3402e" : "#56617f" });
  await chrome.action.setBadgeText({ text: isOff ? "off" : isBroken ? "!" : news ? String(news) : "" });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.settings) showState();
});
chrome.runtime.onStartup.addListener(showState);

// ---- Install and update ------------------------------------------------------

// Chrome only adds content scripts to pages opened later. Adding them here makes
// Scrolluma work in Facebook tabs that are already open, without a refresh.
async function startInOpenTabs() {
  for (const tab of await chrome.tabs.query({ url: FACEBOOK })) {
    if (tab.discarded || tab.url.includes("/adsmanager/")) continue;
    const target = { tabId: tab.id };
    try {
      // The ad blocker first, so it is there when content.js says which switches are on.
      // A copy from before the update keeps the page, and this one steps aside.
      await chrome.scripting.executeScript({ target, files: PAGE_SCRIPTS.js, world: "MAIN" });
      await chrome.scripting.insertCSS({ target, files: SCRIPTS.css });
      await chrome.scripting.executeScript({ target, files: SCRIPTS.js });
    } catch {
      // The tab closed or is showing an error page.
    }
  }
}

// Version a.b.c is older than b.
const isOlder = (a = "0", b) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  const at = x.findIndex((part, i) => part !== (y[i] ?? 0));
  return at >= 0 && x[at] < (y[at] ?? 0);
};

chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  // A warning on the icon came from the version before. This one looks again by itself.
  if (reason === "update") await chrome.storage.local.remove("health");
  // The ad blocker came in 9.2, on from the start. Those updating get it on too.
  if (reason === "update" && isOlder(previousVersion, "9.2.0")) {
    const { settings } = await chrome.storage.sync.get("settings");
    if (settings?.on && !settings.on.ads) {
      const ads = SCROLLUMA.features.find(({ id }) => id === "ads");
      for (const { id } of ads.children) delete settings.on[id];
      settings.on.ads = true;
      await chrome.storage.sync.set({ settings });
    }
  }
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: "pick",
    title: "Hide this with Scrolluma",
    contexts: ["page", "selection", "link", "image", "video", "editable"],
    documentUrlPatterns: FACEBOOK,
  });
  await showState();
  await startInOpenTabs();
});
