// Somebody's own Facebook page, where Facebook has all their posts. This finds what
// is around the posts, and loads older ones for as long as the user wants. `doc` is
// the page itself, or the one in the frame above the home feed.
SCROLLUMA.createTimeline = (doc, { onChange, isButton = () => false }) => {
  const POST = '[aria-posinset]:not([role]), [role="article"]'; // A numbered card with a role is in a tray.
  const STEP_MS = 700; // Between two loads, at the pace of somebody scrolling.
  const NUDGE_MS = 2500;
  const WAIT_MS = 12000; // Without anything new for so long, the end is reached.
  const MAX_STEPS = 60; // Very long pages get heavy. The button goes on from there.

  let column = null; // What holds the posts.
  let run = null; // The loading that is going on.
  let hasEnded = false;

  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const page = () => doc.scrollingElement;
  const main = () => doc.querySelector('[role="main"]');

  // Stays the same once found: Facebook empties posts that are far away, which
  // would make the column look smaller than it is.
  function findColumn() {
    const posts = [...(main()?.querySelectorAll(POST) ?? [])].filter((post) => !post.parentElement.closest(POST));
    if (column?.isConnected && (!posts.length || column.contains(posts[0]))) return column;
    column = null;
    if (posts.length < 2) return null; // Still loading.
    column = posts[0].parentElement;
    while (!column.contains(posts.at(-1))) column = column.parentElement;
    return column;
  }

  // What is above or next to the posts. What comes after them stays, because
  // reaching that is what makes Facebook load more. The box to write a post and
  // Facebook's own filters are in the same column, and stay unless `isStrict`.
  function around({ isStrict = false } = {}) {
    if (!findColumn()) return [];
    const { left, right, width } = column.getBoundingClientRect();
    const rest = [];
    for (let element = column; element !== main() && main().contains(element); element = element.parentElement) {
      for (let other = element.previousElementSibling; other; other = other.previousElementSibling) {
        const box = other.getBoundingClientRect();
        const isInColumn = box.width <= width + 2 && box.left < right && box.right > left;
        if (box.width && box.height && (isStrict || !isInColumn)) rest.push(other);
      }
    }
    return rest;
  }

  // The column and what it is in.
  function holders() {
    const found = [];
    for (let element = findColumn(); element && element !== main(); element = element.parentElement) found.push(element);
    return found;
  }

  // The cover with the name, on a part of the page that has no posts.
  function cover() {
    for (let element = main()?.querySelector("h1"); element && element !== main(); element = element.parentElement) {
      for (let next = element.nextElementSibling; next; next = next.nextElementSibling) {
        if (next.getBoundingClientRect().height > 200) return [element];
      }
    }
    return [];
  }

  const isCoverGone = () => Boolean(main()) && ![...main().querySelectorAll("h1")].some((title) => title.checkVisibility({ visibilityProperty: true }));

  // Whether a change in `element` can put something next to the posts.
  const isAround = (element) => Boolean(column?.isConnected) && element !== column && element.contains(column);

  async function hasGrown(height, mine) {
    for (let waited = 0; waited < WAIT_MS && run === mine; ) {
      if (page().scrollHeight > height) return true;
      await sleep(200);
      if (doc.hidden) continue; // Facebook loads nothing then.
      waited += 200;
      if (waited % NUDGE_MS < 200) {
        page().scrollBy(0, -500);
        await sleep(100);
      }
      if (run === mine) page().scrollTo(0, page().scrollHeight);
    }
    return false;
  }

  async function load() {
    const mine = (run = {});
    hasEnded = false;
    onChange();
    for (let step = 0; step < MAX_STEPS && run === mine; step++) {
      const height = page().scrollHeight;
      page().scrollTo(0, height);
      if (!(await hasGrown(height, mine))) {
        if (run === mine) hasEnded = true;
        break;
      }
      await sleep(STEP_MS);
    }
    if (run === mine) stop();
  }

  function stop() {
    if (!run) return;
    run = null;
    onChange();
  }

  // Whoever scrolls up or clicks a post wants to read.
  const UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);
  function onUser(event) {
    const isPress = event.type === "pointerdown" && !isButton(event); // The buttons do their own work.
    if (isPress || event.deltaY < 0 || UP_KEYS.has(event.key)) stop();
  }
  const USER_EVENTS = ["wheel", "keydown", "pointerdown"];
  for (const type of USER_EVENTS) doc.addEventListener(type, onUser, { capture: true, passive: true });

  return {
    around, holders, cover, isCoverGone, isAround, stop,
    hasPosts: () => Boolean(findColumn()),
    toggle: () => (run ? stop() : load()),
    toNewest() {
      stop();
      page().scrollTo(0, 0);
    },
    buttonText: () => (run ? "Stop" : "Load older posts"),
    status: () => (run ? "Loading older posts" : hasEnded ? "No older posts to show" : ""),
    end() {
      run = null;
      for (const type of USER_EVENTS) doc.removeEventListener(type, onUser, { capture: true });
    },
  };
};

// The same on somebody's own page in a tab, with buttons at the bottom.
SCROLLUMA.timelineBar = (() => {
  const STYLE = `
    :host { all: initial; }
    .bar { position: fixed; z-index: 2147483640; left: 50%; bottom: 24px; transform: translateX(-50%);
      display: flex; align-items: center; gap: 6px; max-width: calc(100vw - 32px); padding: 8px; border-radius: 14px;
      background: #141a2b; color: #eef1fa; box-shadow: 0 10px 32px rgb(8 12 26 / .4); font: 500 14px/1.4 system-ui, sans-serif; }
    .status { padding: 0 8px; }
    .status:empty { display: none; }
    button { flex: none; padding: 7px 12px; border: 0; border-radius: 8px; background: none; color: #c3cbe2;
      font: inherit; font-weight: 650; cursor: pointer; }
    button:hover { color: #fff; }
    button:focus-visible { outline: 2px solid #ff9a6c; outline-offset: 2px; }
    .older { background: #eef1fa; color: #141a2b; }
    .older:hover { color: #141a2b; }`;

  let host = null;
  let find = null;
  let timeline = null;
  let shownKey = null;
  let isWhole = false; // Whether the rest of the page is shown as well.

  function draw() {
    find(".older").textContent = timeline.buttonText();
    find(".whole").textContent = isWhole ? "Only posts" : "Whole page";
    if (find(".status").textContent !== timeline.status()) find(".status").textContent = timeline.status();
  }

  function create(onChange) {
    host = document.createElement("scrolluma-timeline");
    const root = host.attachShadow({ mode: "closed" });
    find = (selector) => root.querySelector(selector);
    root.innerHTML = `<style>${STYLE}</style>
      <div class="bar" role="group" aria-label="Posts">
        <span class="status" role="status"></span>
        <button class="older" type="button"></button>
        <button class="newest" type="button">Back to newest</button>
        <button class="whole" type="button"></button>
      </div>`;
    timeline = SCROLLUMA.createTimeline(document, { onChange: draw, isButton: (event) => event.composedPath().includes(host) });
    find(".older").addEventListener("click", timeline.toggle);
    find(".newest").addEventListener("click", timeline.toNewest);
    find(".whole").addEventListener("click", () => {
      isWhole = !isWhole;
      draw();
      onChange();
    });
    document.documentElement.append(host);
    draw();
  }

  // Returns what to hide as well, or null when the whole page is wanted.
  function show(key, onChange) {
    if (key !== shownKey) hide();
    shownKey = key;
    if (!host) create(onChange);
    return isWhole ? null : timeline.around();
  }

  function hide() {
    shownKey = null;
    if (!host) return;
    timeline.end();
    host.remove();
    host = find = timeline = null;
    isWhole = false;
  }

  return { show, hide, isAround: (element) => Boolean(timeline?.isAround(element)) };
})();
