// Decides what a post is. Nothing here changes the page or sends anything out.
//
// Facebook's class names change constantly and it disguises its ad labels, so
// this relies on things that are hard to disguise: roles, link targets, what a
// label looks like once drawn, and what the text says.
SCROLLUMA.detect = (() => {
  // Facebook numbers its feed posts: a plain div[aria-posinset] (2026, no role=feed any
  // more). aria-posinset on something with a role is a card in a tray of stories or a
  // carousel, not a post. data-scrolluma-post is our own mark, see adoptPosts.
  const NUMBERED = "[aria-posinset]:not([role]), [data-scrolluma-post]";
  const POST = `[role="main"] :is(${NUMBERED}), [role="feed"] > div`;
  const COMMENT =
    '[role="article"][aria-label]:not([aria-posinset]):not([aria-labelledby])';

  const clean = (text) =>
    (text ?? "")
      .normalize("NFC")
      .replace(/[\u200b-\u200f\u00ad]/g, "")
      .replace(/\s+/g, " ")
      .trim();

  // Labels that can only be recognised by their text. Add your language here if
  // a toggle misses something.
  const WORDS = Object.fromEntries(
    Object.entries({
      sponsored: [
        "Sponsored", "স্পনসর্ড", "স্পনসর করা", "प्रायोजित", "مُموَّل", "Publicidad",
        "Patrocinado", "Sponsorisé", "Commandité", "Gesponsert", "Gesponsord",
        "Sponsorizzato", "Sponsorowane", "Sponsorlu", "Bersponsor", "Реклама",
        "Được tài trợ", "赞助内容", "贊助", "広告",
      ],
      suggested: ["Suggested for you", "আপনার জন্য প্রস্তাবিত"],
      follow: ["Follow", "Join", "ফলো করুন", "অনুসরণ করুন", "যোগ দিন"],
      people: ["People you may know", "আপনি চিনতে পারেন"],
      contacts: ["Contacts", "পরিচিতি", "কন্টাক্ট"],
      action: [
        "Shop now", "Learn more", "Sign up", "Send message", "Order now", "Book now",
        "Get offer", "Install now", "Download", "Apply now", "Contact us", "Get quote",
        "Subscribe", "Send WhatsApp message", "এখনই কিনুন", "আরও জানুন", "মেসেজ পাঠান",
      ],
    }).map(([kind, words]) => [kind, new Set(words.map((w) => clean(w).toLowerCase()))]),
  );
  const isWord = (kind, text) => WORDS[kind].has(clean(text).toLowerCase());

  function* textNodes(element) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (clean(walker.currentNode.data)) yield walker.currentNode;
  }

  // The first text pieces of a post: its header, before any comments.
  function headerTexts(post, limit = 40) {
    const texts = [];
    for (const node of textNodes(post)) {
      texts.push(node.data);
      if (texts.length === limit) break;
    }
    return texts;
  }

  // ---- Which elements are posts --------------------------------------------

  function isPost(element) {
    if (!element.matches(POST)) return false;
    // Trays inside a post number their items too, so only the outermost counts.
    return element.matches(NUMBERED)
      ? !element.parentElement.closest(NUMBERED)
      : !element.querySelector(NUMBERED);
  }

  function postOf(element) {
    let post = null;
    for (let el = element.closest(POST); el; el = el.parentElement?.closest(POST)) {
      if (isPost(el)) post = el;
    }
    return post;
  }

  const allPosts = (scope = document) => [...scope.querySelectorAll(POST)].filter(isPost);

  // Where Facebook writes who posted, best first: its profile_name box (2026), a heading
  // (before that), and a bold link, <a><strong>Name</strong></a>, which it has always used.
  const NAME_LINKS = [
    '[data-ad-rendering-role="profile_name"] a[href]',
    ':is(h2, h3, h4, h5, [role="heading"]) a[href]',
    "strong a[href], a[href]:has(strong)",
  ];

  // Who posted it, as a stable key: "/some.page", "/groups/123" or "/profile.php?id=9".
  function author(post) {
    for (const selector of NAME_LINKS) {
      for (const link of post.querySelectorAll(selector)) {
        if (link.closest(COMMENT)) continue;
        const name = clean(link.textContent);
        const url = new URL(link.href, location.href);
        const path = url.pathname.replace(/\/+$/, "").toLowerCase();
        if (!name || !path || url.hash === "#" || !url.hostname.endsWith("facebook.com")) continue;
        const id = path === "/profile.php" ? `?id=${url.searchParams.get("id")}` : "";
        return { key: path + id, name };
      }
    }
    return null;
  }

  // Self-repair. If Facebook stops numbering its posts, find them by shape: the
  // element in the main column whose children most often have an author's name
  // and buttons is the feed. Returns the posts it found.
  function adoptPosts() {
    const main = document.querySelector('[role="main"]');
    if (!main || main.querySelector('[aria-posinset]:not([role]), [role="feed"] > div')) return [];
    const families = new Map(); // parent -> the children that look like posts
    for (const link of main.querySelectorAll(NAME_LINKS.join(", "))) {
      if (link.closest(`${COMMENT}, [role="complementary"], [role="navigation"]`)) continue;
      for (let el = link; el !== main; el = el.parentElement) {
        const family = families.get(el.parentElement) ?? new Set();
        if (el.querySelectorAll('[role="button"]').length >= 2) family.add(el);
        families.set(el.parentElement, family);
      }
    }
    const [feed, members] = [...families].reduce(
      (best, entry) => (entry[1].size > best[1].size ? entry : best),
      [null, new Set()],
    );
    if (members.size < 3) return [];
    // Trays and odd posts have no author, so take everything from the first post on.
    const children = [...feed.children];
    const found = children
      .slice(children.findIndex((child) => members.has(child)))
      .filter((child) => !child.hasAttribute("data-scrolluma-post") && child.querySelector("a, [role='button']"));
    for (const child of found) child.setAttribute("data-scrolluma-post", "");
    return found;
  }

  // ---- Verdicts ------------------------------------------------------------

  // A check answers with null, or with the reason shown in the popup. `clues`
  // are the weak signs it added up, so a correction can teach it.
  const because = (why, clues = []) => ({ why, clues: clues.map(({ id }) => id) });

  let trust = {}; // clue id -> how much the user's corrections say it is worth
  const ENOUGH = 0.99;
  const areConvincing = (clues) =>
    clues.reduce((sum, { id, weight }) => sum + weight * (trust[id] ?? 1), 0) >= ENOUGH;
  const listNames = (clues) => clues.map(({ name }) => name).join(", ");

  // ---- Sponsored -----------------------------------------------------------

  // Reads a label the way an eye does: by where each letter is drawn, ignoring
  // the order in the code and any decoy letters that are invisible or off the line.
  function readVisually(element) {
    const letters = [];
    const range = document.createRange();
    for (const node of textNodes(element)) {
      const text = clean(node.data);
      if ([...text].length > 2) return ""; // Ordinary text, not a split label.
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      const style = getComputedStyle(node.parentElement);
      if (!rect.width || style.visibility === "hidden" || style.opacity === "0") continue;
      letters.push({ text, x: rect.left, y: rect.top + rect.height / 2, height: rect.height });
    }
    if (letters.length < 5 || letters.length > 40) return "";
    const line = letters.map(({ y }) => y).sort((a, b) => a - b)[letters.length >> 1];
    return letters
      .filter(({ y, height }) => Math.abs(y - line) < height / 2)
      .sort((a, b) => a.x - b.x)
      .map(({ text }) => text)
      .join("");
  }

  function editDistance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) {
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
      }
      row = next;
    }
    return row[b.length];
  }

  // One wrong letter is allowed, in case a decoy slips through.
  function looksSponsored(label) {
    const text = clean(label).toLowerCase().replaceAll(" ", "");
    if (text.length < 5) return false;
    const reversed = [...text].reverse().join(""); // Right-to-left languages.
    return [...WORDS.sponsored].some((word) => {
      const target = word.replaceAll(" ", "");
      if (target.length < 5) return false;
      return editDistance(text, target) <= 1 || editDistance(reversed, target) <= 1;
    });
  }

  function hasSponsoredLabel(post) {
    if (post.querySelector('a[href*="/ads/about"]')) return true;
    if (headerTexts(post).some((text) => isWord("sponsored", text))) return true;
    for (const element of post.querySelectorAll("a[aria-label], [aria-labelledby]")) {
      if (isWord("sponsored", element.getAttribute("aria-label"))) return true;
      const id = element.getAttribute("aria-labelledby");
      if (id && isWord("sponsored", document.getElementById(id)?.textContent)) return true;
    }
    for (const use of post.querySelectorAll("svg use")) {
      const href = use.getAttribute("xlink:href") ?? use.getAttribute("href") ?? "";
      if (!href.startsWith("#")) continue;
      if (isWord("sponsored", document.getElementById(href.slice(1))?.textContent)) return true;
    }
    return [...post.querySelectorAll('a[role="link"]')]
      .slice(0, 8)
      .some((link) => looksSponsored(readVisually(link)));
  }

  const inPost = (post, selector) =>
    [...post.querySelectorAll(selector)].filter((element) => !element.closest(COMMENT));

  // Advertisers tag their links to measure campaigns, and those tags survive
  // in the address even when the label is disguised.
  function hasCampaignLink(post) {
    return inPost(post, 'a[href*="/l.php?"]').some((link) => {
      const target = new URL(link.href, location.href).searchParams.get("u");
      if (!URL.canParse(target ?? "")) return false;
      return [...new URL(target).searchParams].some(
        ([key, value]) =>
          /^(ad_?id|ad_?name|adset_?(id|name)|campaign_?id|utm_id|hsa_\w+)$/i.test(key) ||
          (key === "utm_medium" && /paid|cp[cm]|\bads?\b/i.test(value)),
      );
    });
  }

  // No label found: add up the clues. The weights need a campaign link plus at
  // least one more sign, so a friend sharing a tagged link is left alone.
  function adClues(post) {
    if (!hasCampaignLink(post)) return [];
    const clues = [{ id: "ad-campaign", weight: 0.7, name: "campaign link" }];
    if (inPost(post, '[role="button"], a').some((el) => isWord("action", el.textContent))) {
      clues.push({ id: "ad-button", weight: 0.4, name: "sales button" });
    }
    if (inPost(post, "a[attributionsrc]").length) {
      clues.push({ id: "ad-tracking", weight: 0.2, name: "ad tracking" });
    }
    if (!inPost(post, 'a:is([href*="/posts/"], [href*="/permalink"], [href*="story_fbid"])').length) {
      clues.push({ id: "ad-no-post-link", weight: 0.2, name: "no link to the post" });
    }
    return clues;
  }

  function checkSponsored(post) {
    if (hasSponsoredLabel(post)) return because("Has a Sponsored label");
    const clues = adClues(post);
    return areConvincing(clues) ? because(`Unlabelled ad: ${listNames(clues)}`, clues) : null;
  }

  // ---- Suggestions and reels -----------------------------------------------

  function checkSuggested(post) {
    if (headerTexts(post).some((text) => isWord("suggested", text))) return because("Suggested by Facebook");
    // Posts from pages and groups you don't follow carry a Follow or Join button.
    const button = inPost(post, '[role="button"]').some((el) => isWord("follow", el.textContent));
    return button ? because("From someone you don't follow") : null;
  }

  const checkPeople = (post) =>
    headerTexts(post, 5).some((text) => isWord("people", text)) ? because("People you may know") : null;

  const checkReel = (post) =>
    inPost(post, 'a[href*="/reel/"]').length ? because("Reel") : null;

  // ---- Junk posts ----------------------------------------------------------

  function bodyText(post) {
    const read = (element) => clean([...textNodes(element)].map((node) => node.data).join(" "));
    const message = post.querySelector(
      '[data-ad-rendering-role="story_message"], [data-ad-preview="message"], [data-ad-comet-preview="message"]',
    );
    if (message) return read(message);
    return inPost(post, '[dir="auto"]')
      .map(read)
      .reduce((longest, text) => (text.length > longest.length ? text : longest), "");
  }

  const MIN_WORDS = 12; // Short posts ("Happy birthday!") are alike by nature.
  const SKETCH_SIZE = 48;
  const SAME_TEXT = 0.6;
  const MEMORY_SIZE = 400;

  function hash(text) {
    let value = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
    return value >>> 0;
  }

  // A MinHash sketch: every run of three words is hashed and the smallest hashes
  // kept. Two sketches overlap about as much as the two texts do, so a copy is
  // still caught after someone changes a few words.
  function sketch(text) {
    const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    if (words.length < MIN_WORDS) return null;
    const runs = new Set();
    for (let i = 0; i + 2 < words.length; i++) runs.add(hash(words.slice(i, i + 3).join(" ")));
    return [...runs].sort((a, b) => a - b).slice(0, SKETCH_SIZE);
  }

  function overlap(a, b) {
    const inA = new Set(a);
    const inB = new Set(b);
    const smallest = [...new Set([...a, ...b])].sort((x, y) => x - y).slice(0, SKETCH_SIZE);
    return smallest.filter((value) => inA.has(value) && inB.has(value)).length / smallest.length;
  }

  // Posts seen on this page, in memory only. Copies aren't added, so the first
  // one always stays visible.
  let seen = [];
  let firstPost = null;

  function checkRepeated(post) {
    const text = bodyText(post);
    if (!text) return null;
    const position = post.getAttribute("aria-posinset");

    // A new first post means the feed was refreshed: start over.
    if (position === "1" && firstPost?.post !== post) {
      if (firstPost && firstPost.text !== text) seen = [];
      firstPost = { post, text };
    }

    const own = sketch(text);
    if (!own) return null;
    // Facebook rebuilds posts as you scroll. The same position is the same post.
    const others = seen.filter((s) => s.post !== post && (!position || s.position !== position));
    const original = others.find((s) => overlap(s.sketch, own) >= SAME_TEXT);
    if (original) return because(original.name ? `Copy of a post by ${original.name}` : "Copy of an earlier post");

    seen = seen.filter((s) => s.post !== post && (!position || s.position !== position));
    seen.push({ post, position, sketch: own, name: author(post)?.name });
    if (seen.length > MEMORY_SIZE) seen.shift();
    return null;
  }

  // Each pattern is one way of begging for reactions. One alone can be innocent
  // ("please share this"), so it takes a total of 1 to count as bait.
  const BAIT = [
    ["comment-word", 0.6, "asks for a comment", /\b(comment|type|write) ["“'‘]?(yes|amen|done|hi|interested|info|link|price|\d+)\b/],
    ["tag", 0.5, "asks to tag people", /\btag (a|an|your|someone|\d+)\b/],
    ["like-share", 0.5, "asks for likes and shares", /\b(like|follow|react)\b[^.!?]{0,30}\b(and|&|,|\+) ?share\b/],
    ["share", 0.4, "asks for shares", /\bshare (this|if|to|with)\b/],
    ["dont-scroll", 0.6, "don't scroll past", /\b(don'?t|do not|never) (scroll|ignore|skip)\b|\bscroll(ing)? past\b/],
    ["percent", 0.5, "percent of people", /\b\d+% of (people|you)\b/],
    ["first", 0.4, "first to comment", /\bfirst \d+ (people|comments?)\b/],
    ["prize", 0.3, "promises a prize", /\b(free|win|winner|giveaway|prize)\b/],
    ["comment-word", 0.5, "asks for a comment", "কমেন্ট(ে|স)?[^।!?]{0,25}(লিখুন|করুন|লিখে|জানান)"],
    ["share", 0.4, "asks for shares", "শেয়ার (করুন|করে)"],
    ["tag", 0.5, "asks to tag people", "(মেনশন|ট্যাগ) (করুন|করে)"],
    ["dont-scroll", 0.6, "don't scroll past", "এড়িয়ে যাবেন না"],
    ["prize", 0.3, "promises a prize", "ফ্রি|পুরস্কার|গিভওয়ে|উপহার"],
  ].map(([id, weight, name, pattern]) => ({
    id: `bait-${id}`,
    weight,
    name,
    // Bangla letters have two encodings, so patterns get the same clean-up as posts.
    pattern: typeof pattern === "string" ? new RegExp(clean(pattern)) : pattern,
  }));

  function baitClues(post) {
    const text = bodyText(post).toLowerCase().replaceAll("’", "'");
    const found = new Map(); // One per id, in case a post begs in two languages.
    for (const clue of BAIT) if (!found.has(clue.id) && clue.pattern.test(text)) found.set(clue.id, clue);
    return [...found.values()];
  }

  function checkBait(post) {
    const clues = baitClues(post);
    return areConvincing(clues) ? because(`Reaction bait: ${listNames(clues)}`, clues) : null;
  }

  // ---- Subject -------------------------------------------------------------

  // Everything that says what a post is about, and what kind of post it is.
  // Facebook describes pictures for blind people ("May be an image of 2 people,
  // cake and text that says..."), which tells a lot about posts without text.
  function subject(post) {
    const pictures = inPost(post, "img[alt]").map((img) => clean(img.alt)).filter((alt) => alt.length >= 20);
    const links = inPost(post, 'a[href*="/l.php?"]').map((link) => {
      const target = new URL(link.href, location.href).searchParams.get("u");
      const site = URL.canParse(target ?? "") ? new URL(target).hostname.replace(/[.-]/g, " ") : "";
      return `${clean(link.textContent)} ${site}`;
    });
    const has = (selector) => inPost(post, selector).length > 0;
    const kinds = [];
    if (has('a[href*="/reel/"]')) kinds.push("reel", "video");
    else if (has('video, a[href*="/videos/"], a[href*="/watch"]')) kinds.push("video");
    if (pictures.length || has('a[href*="/photo"]')) kinds.push("photo");
    if (links.length) kinds.push("link");
    if (!kinds.length) kinds.push("text");
    return {
      kinds,
      fields: [
        { text: bodyText(post) },
        { text: pictures.join(" ") },
        { text: links.join(" ") },
        // A friend called Shakib isn't about cricket, but "Cricket Fans" is.
        { text: author(post)?.name ?? "", sureOnly: true },
      ],
    };
  }

  // ---- Muted words ---------------------------------------------------------

  let findMuted = () => null;

  function checkMuted(post) {
    const word = findMuted(`${author(post)?.name ?? ""} ${bodyText(post)}`);
    return word ? because(`Muted word: ${word}`) : null;
  }

  // ---- Meta AI and sidebars ------------------------------------------------

  const META_AI = /^(ask )?meta ai\b/i;

  const metaAiButtons = (post) =>
    inPost(post, '[role="button"]').filter((button) => {
      const text = clean(button.getAttribute("aria-label") || button.textContent);
      return text.length <= 80 && META_AI.test(text);
    });

  function metaAiItems(scopes) {
    const items = new Set();
    for (const scope of document.querySelectorAll(scopes)) {
      const hits = [...scope.querySelectorAll('a[href*="meta.ai"], [aria-label*="Meta AI"]')];
      for (const node of textNodes(scope)) {
        if (META_AI.test(clean(node.data))) hits.push(node.parentElement);
      }
      for (const hit of hits) {
        const item =
          hit.closest('li, [role="listitem"], [role="option"], [role="row"]') ??
          hit.closest('a, [role="button"]');
        if (item && item !== scope && scope.contains(item)) items.add(item);
      }
    }
    return items;
  }

  // Splits the right sidebar into its blocks. A block is the largest element
  // around a heading that holds no other heading.
  function sidebarSections() {
    const sections = [];
    for (const sidebar of document.querySelectorAll('[role="complementary"]')) {
      for (const heading of sidebar.querySelectorAll("h2, h3")) {
        let element = heading;
        while (
          element.parentElement !== sidebar &&
          element.parentElement.querySelectorAll("h2, h3").length === 1
        ) {
          element = element.parentElement;
        }
        if (element === heading) continue;
        const title = clean(heading.textContent);
        let kind = "other";
        if (isWord("sponsored", title) || element.querySelector('a[href*="/l.php"], a[attributionsrc]')) {
          kind = "sidebar-ads";
        } else if (isWord("contacts", title) || element.querySelector('a[href*="/messages/"]')) {
          kind = "contacts";
        }
        sections.push({ element, title, kind });
      }
    }
    return sections;
  }

  // ---- Marketplace -----------------------------------------------------------

  // An ad among the listings links to "Why am I seeing this ad?" and to no listing. Its
  // card is the largest box around that link with no listing, seller or title in it.
  // Facebook draws these on the server, so content/ads.js can't take them out of the data.
  function marketAds() {
    const cards = new Set();
    const main = document.querySelector('[role="main"]');
    if (!main) return cards;
    for (const link of main.querySelectorAll('a[href*="/ads/about"]')) {
      let card = link;
      let parent = link.parentElement;
      while (parent && parent !== main && !parent.querySelector('a[href*="/marketplace/item/"], a[href*="/marketplace/profile/"], h1')) {
        card = parent;
        parent = parent.parentElement;
      }
      // Up to the main column with nothing around it: not a grid of listings.
      if (parent && parent !== main && card !== link) cards.add(card);
    }
    return cards;
  }

  // ---- Check-up ------------------------------------------------------------

  // The bare structure of a post: tags, roles and attribute names. No text, no
  // names and no addresses, so it is safe to share when something needs fixing.
  function outline(element, depth = 0, lines = []) {
    if (lines.length >= 80) return lines;
    const role = element.getAttribute("role");
    const names = element.getAttributeNames().filter((n) => !/^(class|style|role|id)$|^data-scrolluma/.test(n));
    const kind = /\/(l\.php|reel|stories|posts|permalink|groups|photo|videos|ads\/about)\b/.exec(
      element.getAttribute("href") ?? "",
    )?.[1];
    const says = [...element.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && clean(n.data));
    const isPlain = !role && !names.length && !says && element.localName === "div";
    if (!isPlain) {
      lines.push(
        "  ".repeat(Math.min(depth, 12)) + element.localName + (role ? `[${role}]` : "") +
          (names.length ? ` (${names.sort().join(" ")})` : "") + (kind ? ` -> ${kind}` : "") + (says ? " text" : ""),
      );
    }
    for (const child of element.children) outline(child, depth + (isPlain ? 0 : 1), lines);
    return lines;
  }

  function checkup() {
    const posts = allPosts();
    const having = (test) => posts.filter(test).length;
    const authors = having((post) => author(post));
    const texts = having((post) => bodyText(post));
    const count = (selector) => document.querySelectorAll(selector).length;
    const checks = [
      ["Posts", posts.length, posts.length > 0],
      ["Posts with a name", authors, authors > 0 && authors >= posts.length / 2],
      ["Posts with text", texts, texts > 0],
      ["Stories", count('[role="main"] [role="region"] a[href*="/stories/"]')],
      ["Top tabs", count('[role="banner"] [role="navigation"] li')],
      ["Left sidebar links", count('[role="navigation"]:not([role="banner"] *) li')],
      ["Right sidebar blocks", sidebarSections().length],
    ].map(([label, found, ok], i) => ({ label, found, ok: ok ?? found > 0, isVital: i < 3 }));
    const repaired = document.querySelector("[data-scrolluma-post]") !== null;
    const report = [
      `Language: ${document.documentElement.lang || "unknown"}`,
      `Self-repair in use: ${repaired ? "yes" : "no"}`,
      ...checks.map(({ label, found, ok }) => `${ok ? "ok     " : "MISSING"} ${label}: ${found}`),
      "",
      "First post:",
      ...(posts.length ? outline(posts[0]) : ["none found"]),
    ].join("\n");
    return { checks, repaired, report };
  }

  return {
    clean, isPost, postOf, allPosts, adoptPosts, author, sidebarSections, metaAiItems, metaAiButtons, marketAds, checkup, subject, hash,
    snippet: (post) => bodyText(post).slice(0, 100),
    cluesOf: (post) => [...adClues(post), ...baitClues(post)].map(({ id }) => id),
    setTrust: (next) => { trust = next; },
    setWords: (words) => { findMuted = SCROLLUMA.words.createMatcher(words); },
    postChecks: {
      sponsored: checkSponsored,
      "suggested-posts": checkSuggested,
      people: checkPeople,
      "reels-feed": checkReel,
      repeated: checkRepeated,
      bait: checkBait,
      muted: checkMuted,
    },
  };
})();
