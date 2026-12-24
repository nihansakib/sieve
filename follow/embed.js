// Runs inside Facebook's page embed, but only where Scrolluma put it. Reads which
// posts it shows, so Scrolluma can say what is new and what the page is mostly about.
(() => {
  const params = new URLSearchParams(location.search);
  const key = params.get("scrolluma");
  const isShown = params.get("shown") === "1";
  const homes = [new URL(chrome.runtime.getURL("/")).origin, "https://www.facebook.com", "https://web.facebook.com"];
  if (!key || !homes.includes(location.ancestorOrigins[0])) return;

  const GIVE_UP_MS = 10000;
  const EMPTY_MS = 2000;
  const SETTLE_MS = 400;
  const SETTLE_LIMIT_MS = 1500;
  const { topicEngine, follow } = SCROLLUMA;
  const textOf = (element) => element.textContent.replace(/\s+/g, " ").trim();

  function hash(text) {
    let value = 5381;
    for (let i = 0; i < text.length; i++) value = (Math.imul(value, 33) ^ text.charCodeAt(i)) >>> 0;
    return value.toString(36);
  }

  // Facebook starts with a large cover. This starts at the posts, unless the user
  // has scrolled by then; the cover is still there above them.
  let place = 0;
  function startAt(post) {
    const canScroll = (box) => box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY);
    let box = post.parentElement;
    while (box && !canScroll(box)) box = box.parentElement;
    const top = box ? box.getBoundingClientRect().top : 0;
    box ??= document.scrollingElement;
    if (box.scrollTop !== place) return;
    box.scrollTop += post.getBoundingClientRect().top - top;
    place = box.scrollTop;
  }

  // The page's name is the first text, and comes back above each of its posts. A
  // post is the largest element around a name that holds no other name.
  function read() {
    const texts = [...document.querySelectorAll('[dir="auto"]')].filter((element) => textOf(element));
    const name = texts[0] && textOf(texts[0]);
    const names = texts.filter((element) => textOf(element) === name && !element.querySelector('[dir="auto"]'));
    let first = null;
    const posts = names.slice(1).map((element) => {
      let post = element;
      while (post.parentElement && names.filter((other) => post.parentElement.contains(other)).length === 1) post = post.parentElement;
      first ??= post;
      const inside = texts.filter((text) => post.contains(text) && text !== element).map(textOf);
      const text = inside.slice(1).reduce((longest, next) => (next.length > longest.length ? next : longest), "");
      const picture = [...post.querySelectorAll("img")].at(-1)?.src;
      const isWords = /\p{L}/u.test(text);
      return {
        id: hash(isWords ? text.slice(0, 200) : picture ? new URL(picture, location.href).pathname : text),
        time: inside[0] ?? "",
        text: isWords ? text.slice(0, 600) : "",
      };
    });
    const aliases = [...document.querySelectorAll("a[href]")]
      .filter((link) => /[?&]ref=embed_page/.test(link.search))
      .map((link) => follow.parse(link.href).key)
      .filter(Boolean); // Some lead to a story.
    return { name, posts, first, aliases: [...new Set(aliases)] };
  }

  // The topics most of its posts are about, at most two.
  async function findTopics(posts) {
    const texts = posts.map(({ text }) => text).filter(Boolean);
    const { settings } = await chrome.storage.sync.get("settings");
    const classify = topicEngine.createClassifier();
    let found = texts.map((text) => classify([{ text }]));
    if (texts.length && settings?.ai !== false) {
      const findHints = topicEngine.createClassifier({ strictness: "eager" });
      const reply = await chrome.runtime.sendMessage({ type: "think", texts, own: [] }).catch(() => null);
      if (reply?.ok) {
        const { answers, wordWeight } = reply.result;
        found = answers.map((answer, i) =>
          topicEngine.combine(findHints([{ text: texts[i] }]), { ...answer, wordWeight }, "balanced"));
      }
    }
    const counts = new Map();
    for (const [topic] of found) if (topic) counts.set(topic.id, (counts.get(topic.id) ?? 0) + 1);
    return [...counts].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([id]) => id);
  }

  async function report() {
    observer.disconnect();
    removeEventListener("load", onLoad);
    clearTimeout(checkingEmpty);
    clearTimeout(settling);
    clearTimeout(givingUp);
    const { name, posts, first, aliases } = read();
    if (isShown && first) startAt(first);
    const page = { key, name, aliases, posts, isPage: Boolean(name) };
    await chrome.runtime.sendMessage({ type: "pageRead", page, isSeen: isShown });
    const about = await findTopics(posts);
    await chrome.runtime.sendMessage({ type: "pageRead", page: { key, about } });
  }

  // Wait until the posts are there and no more are being added. Some pages never
  // stop changing, so not for long.
  let settling = null;
  let lastMoment = Infinity;
  const onChange = () => {
    const { first } = read();
    if (!first) return;
    if (isShown) startAt(first);
    lastMoment = Math.min(lastMoment, Date.now() + SETTLE_LIMIT_MS);
    clearTimeout(settling);
    settling = setTimeout(report, Math.max(0, Math.min(SETTLE_MS, lastMoment - Date.now())));
  };
  const observer = new MutationObserver(onChange);
  const givingUp = setTimeout(report, GIVE_UP_MS);
  observer.observe(document, { childList: true, subtree: true });
  onChange();

  // The name comes with the embed itself, so without one it stays empty.
  let checkingEmpty = null;
  const onLoad = () => {
    checkingEmpty = setTimeout(() => read().name || report(), EMPTY_MS);
  };
  if (document.readyState === "complete") onLoad();
  else addEventListener("load", onLoad, { once: true });
})();
