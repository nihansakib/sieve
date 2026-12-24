// Shows somebody from Checking link in the home feed, in place of the user's own
// posts, and a bar above it to choose whose posts to see. It also looks, now and then
// and one at a time, whether pages have new posts.
SCROLLUMA.followPanel = (() => {
  const { follow, createTimeline, createStream } = SCROLLUMA;
  const { partOf } = follow;
  const CHECK_MS = 30 * 60 * 1000;
  const PROFILE_CHECK_MS = 24 * 60 * 60 * 1000; // Profiles rarely become pages.
  const LOAD_MS = 20000;
  const LATE_MS = 12000;
  const MISSING_MS = 3000;
  const CLICK_MS = 2000; // Facebook takes a moment to change its page.
  const SIZE = { width: 500, height: 600 }; // For Facebook's embed, which tells what is new.
  const ALL = "All posts";

  const STYLE = `
    :host { all: initial; display: block; margin: 0 0 16px; scroll-margin-top: 72px; }
    * { box-sizing: border-box; }
    .panel { --bg: #fff; --text: #18203a; --muted: #56617f; --line: #d5dbea; color: var(--text); font: 500 15px/1.35 system-ui, sans-serif; }
    .dark { --bg: #252728; --text: #e9ebf2; --muted: #b0b5c3; --line: #3d4043; }
    .bar { overflow: hidden; border-radius: 10px; background: var(--bg); box-shadow: 0 1px 2px rgb(0 0 0 / 0.2); }
    .pages, .parts { display: flex; overflow-x: auto; scrollbar-width: none; }
    .pages { gap: 6px; padding: 8px 10px; }
    .parts { gap: 2px; padding: 0 10px; border-top: 1px solid var(--line); }
    button { flex: none; height: 34px; line-height: 1.2; padding: 0 12px; border: 0; border-radius: 8px; background: none;
      color: var(--muted); font: inherit; font-weight: 600; white-space: nowrap; cursor: pointer; }
    button:hover, a:hover { color: var(--text); }
    button:focus-visible, a:focus-visible { outline: 2px solid #e0a63c; outline-offset: -2px; border-radius: 8px; }
    .pages button[aria-pressed="true"] { background: var(--text); color: var(--bg); }
    .pages span { display: inline-block; vertical-align: middle; }
    .pages span:first-child { max-width: 190px; overflow: hidden; text-overflow: ellipsis; }
    .new { margin-left: 7px; padding: 1px 7px; border-radius: 99px; background: #e0a63c; color: #1b1405; font-size: 12.5px; }
    .new:empty { display: none; }
    .parts button { height: 38px; border-radius: 0; font-size: 14px; }
    .parts button[aria-pressed="true"] { box-shadow: inset 0 -2px var(--text); color: var(--text); }
    .parts a { flex: none; margin-left: auto; padding: 0 12px; color: var(--muted); font-size: 14px; font-weight: 600; line-height: 38px; text-decoration: none; }
    .view { position: relative; min-height: 240px; }
    .view:has(.ready) .wait { visibility: hidden; }
    .wait { position: absolute; inset: 0 0 auto; margin: 0; padding: 72px 24px; color: var(--muted); text-align: center; }
    .own { display: block; position: sticky; top: 56px; width: calc(100% + 16px); margin: 0 -8px; border: 0; opacity: 0; pointer-events: none; }
    .own.ready { opacity: 1; pointer-events: auto; }
    .checker { position: absolute; width: ${SIZE.width}px; height: ${SIZE.height}px; border: 0; visibility: hidden; pointer-events: none; }
    .view.refused { min-height: 0; }
    .view.refused .own { display: none; }
    .view.refused .wait { position: static; padding: 24px; }
    [hidden] { display: none !important; }`;

  // Inside the frame, Facebook's top bar is there a second time. The cover holds the
  // tabs and keeps its width: Facebook moves tabs without room into a menu. The posts
  // get as wide as the ones in the home feed. The frame is a little wider than that,
  // or Facebook gives them no round corners.
  const INSIDE = `
    html { overflow: hidden !important; }
    [role="main"] { box-sizing: border-box; padding-inline: 8px !important; }
    [role="banner"], [data-scrolluma-beside="other"] { display: none !important; }
    [data-scrolluma-beside="cover"] { height: 0 !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important; }
    [data-scrolluma-beside="cover"], [data-scrolluma-beside="cover"] * { visibility: hidden !important; }
    [data-scrolluma-beside="around"] { width: 100% !important; max-width: none !important; margin-inline: 0 !important; padding-inline: 0 !important; }`;

  let host = null;
  let root = null;
  let pages = [];
  let selected = null; // The key of the page that is open.
  let part = null; // Which part of it: a label from follow.sections.
  let asked = null; // { key, part } of a page that was just checked, and still has to come into view.
  let checked = null; // The same, until it is known whether Facebook lets it be shown here.
  let keeper = null; // Looks after the frame with a part of somebody's own page.
  let open = null; // Tells which page should be open, or null for the user's own feed.
  let send = null;
  let checking = null; // { key, frame, timer }
  const failed = new Set(); // Not tried again until the next visit.

  const find = (selector) => root.querySelector(selector);

  function create() {
    host = document.createElement("scrolluma-follow");
    root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>${STYLE}</style>
      <section class="panel" aria-label="Checking link">
        <div class="bar">
          <div class="pages" role="group" aria-label="Whose posts to show"></div>
          <div class="parts"><div role="group" aria-label="What to show" style="display: contents"></div><a target="_blank">Open on Facebook</a></div>
        </div>
        <div class="view"></div>
      </section>`;
  }

  // ---- Their own page in a frame ---------------------------------------------

  // Whose page an address is, whichever way it is written.
  const ownerOf = ({ href }) => follow.parse(href).key;

  // Facebook doesn't show a numbered address in a frame, except in this form. The
  // name in it can be anything.
  function frameAddress({ url }) {
    const { pathname, searchParams } = new URL(url);
    const number = searchParams.get("id");
    return location.origin + (number ? `/p/x-${number}/` : pathname); // Frames must be on the same site.
  }

  // Facebook lets the page with all posts be shown in a frame on Facebook, and only
  // that one. Its own tabs work in there, so the other parts are reached by clicking
  // those. This leaves only the part that was asked for, and opens other links in a
  // tab instead of the small frame.
  function keep(frame, address, { onFound, onRefused }) {
    const stream = createStream(frame.parentElement, frame);
    let doc = null;
    let observer = null;
    let tidying = null;
    let isKnown = false;
    let goal = "";
    let started = 0;
    let waitUntil = 0; // Before the next click.
    let missing = 0; // Since when there has been no way to the goal.
    let canRestart = false; // Loading again helps if the frame has been used already.
    // "late" shows the frame as it is, "missing" means that there is no such part, and
    // "refused" that Facebook doesn't let this page be shown in a frame.
    const me = { timeline: null, state: "loading" };

    function setState(state) {
      me.state = state;
      frame.classList.toggle("ready", state === "ready" || state === "late");
      draw();
    }

    // The tabs lead to a name even if the page was opened by its number.
    function linkTo(part) {
      const tabs = [...doc.querySelectorAll('[role="main"] [role="tablist"] a[href]')];
      const owners = new Set([doc.location, ...tabs].map(ownerOf).filter(Boolean));
      const links = part ? [...doc.querySelectorAll('[role="main"] a[href]')] : tabs;
      return links.find((link) => partOf(link) === part && owners.has(ownerOf(link)));
    }

    // Clicks the tab that leads to the goal. Tagged photos are behind Photos. In a
    // narrow frame only the page with all posts has every tab, and after a while
    // Facebook can take the links off them, so then it starts again from that page.
    function goOn() {
      if (Date.now() < waitUntil) return;
      const at = partOf(doc.location);
      const link = linkTo(goal) ?? (goal === "photos_of" && at !== "photos" ? linkTo("photos") : null);
      if (link) {
        waitUntil = Date.now() + CLICK_MS;
        missing = 0;
        link.click();
      } else if (canRestart && !(goal === "photos_of" && at === "photos")) {
        canRestart = false;
        waitUntil = Infinity;
        frame.src = address;
      } else if ((at || me.timeline.hasPosts()) && Date.now() - (missing ||= Date.now()) > MISSING_MS) setState("missing");
    }

    function tidy() {
      clearTimeout(tidying);
      tidying = null;
      if (!doc.location) return; // The frame is on its way to another page.
      if (partOf(doc.location) !== goal) return goOn();
      const { timeline } = me;
      const rest = goal ? timeline.cover() : timeline.around({ isStrict: true });
      for (const element of rest) element.setAttribute("data-scrolluma-beside", element.querySelector("h1") ? "cover" : "other");
      for (const element of goal ? [] : timeline.holders()) element.setAttribute("data-scrolluma-beside", "around");
      if (me.state !== "ready" && (goal ? timeline.isCoverGone() : timeline.hasPosts())) {
        // The top bar is hidden, and so is the room for it.
        const top = doc.querySelector('[role="main"]').getBoundingClientRect().top + doc.scrollingElement.scrollTop;
        if (top > 0 && top < 100) doc.documentElement.style.marginTop = `-${top}px`;
        setState("ready");
        stream.measure();
      }
      const name = follow.nameFrom(doc.title);
      if (!isKnown && !goal && me.state === "ready" && name) {
        isKnown = true;
        onFound({ name, address: (linkTo("") ?? doc.location).href, id: findId() });
      }
    }

    // Their number, which Facebook's search needs. Yours is in the page as well, so
    // it only counts next to their name.
    function findId() {
      const owner = follow.shortName({ key: ownerOf(doc.location) ?? "" });
      if (/^\d+$/.test(owner)) return owner;
      for (const { textContent } of doc.scripts) {
        for (const [, id, vanity] of textContent.matchAll(/"userID":"(\d+)"[^{}]{0,80}?"userVanity":"([^"]+)"/g)) {
          if (vanity.toLowerCase() === owner) return id;
        }
      }
      return null;
    }

    function onClick(event) {
      const link = event.isTrusted && event.target.closest?.("a[href]");
      if (!link || link.getAttribute("href").startsWith("#")) return;
      const url = new URL(link.href, doc.URL);
      const isHere = url.pathname === doc.location.pathname && ["id", "sk"].every((name) =>
        url.searchParams.get(name) === new URLSearchParams(doc.location.search).get(name));
      if (!/^https?:$/.test(url.protocol) || isHere) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      window.open(url.href, "_blank", "noopener");
    }

    function detach() {
      observer?.disconnect();
      clearTimeout(tidying);
      me.timeline?.end();
      tidying = null;
    }

    // A frame gets a new document when it loads, and when Facebook leads it on.
    function look() {
      if (me.state === "loading" && Date.now() - started > LATE_MS) setState("late"); // Better what is there than nothing.
      const now = frame.contentDocument; // null for the browser's own error page.
      if (!now && frame.isConnected && me.state !== "refused") {
        setState("refused");
        onRefused();
      }
      if (now?.documentElement && now !== doc && now.URL !== "about:blank") {
        detach();
        doc = now;
        waitUntil = missing = 0;
        const style = doc.createElement("style");
        style.textContent = INSIDE;
        doc.documentElement.append(style);
        me.timeline = createTimeline(doc, { onChange: draw });
        stream.attach(doc);
        doc.addEventListener("click", onClick, { capture: true });
        observer = new MutationObserver((records) => {
          // At once when something can come next to the posts, before it is painted.
          if (records.some(({ target }) => me.timeline.isAround(target))) tidy();
          else tidying ??= setTimeout(tidy, 200);
          stream.measure();
        });
        observer.observe(doc, { childList: true, subtree: true });
        tidy();
      } else if (doc && me.state === "loading") tidying ??= setTimeout(tidy, 0);
    }
    const looking = setInterval(() => {
      look();
      stream.measure(); // The page around it can also change without scrolling.
    }, 150);

    me.go = (part) => {
      goal = part;
      started = Date.now();
      waitUntil = missing = 0;
      canRestart = Boolean(doc);
      me.timeline?.stop();
      setState("loading");
      if (doc) tidy();
    };
    me.end = () => {
      clearInterval(looking);
      stream.end();
      detach();
    };
    return me;
  }

  // ---- What is open ----------------------------------------------------------

  function close() {
    keeper?.end();
    keeper = selected = part = null;
    find(".view").replaceWith(Object.assign(document.createElement("div"), { className: "view" }));
  }

  function show(page, label = ALL) {
    if (selected !== page.key) {
      close();
      selected = page.key;
      const frame = document.createElement("iframe");
      frame.className = "own";
      frame.title = follow.nameOf(page);
      frame.src = frameAddress(page);
      const wait = document.createElement("p");
      wait.className = "wait";
      wait.setAttribute("role", "status");
      find(".view").append(wait, frame);
      keeper = keep(frame, frame.src, { onFound: (found) => send({ type: "found", key: page.key, ...found }), onRefused: openRefused });
    }
    part = label;
    keeper.go(partOf(new URL(follow.sections(page).find((section) => section.label === label).url)));
    send({ type: "seen", key: page.key });
    draw();
  }

  // After a check, a page that Facebook keeps out of frames opens in a tab instead.
  function openRefused() {
    if (checked === null || checked !== selected || keeper?.state !== "refused") return;
    send({ type: "openChecked", key: checked, isInFeed: false });
    checked = null;
  }

  // ---- Drawing ---------------------------------------------------------------

  // This runs often, so buttons stay in place: a new one would lose the click or
  // the keyboard focus that is on the old one.
  function drawButtons(box, items, create) {
    const old = [...box.children];
    const buttons = items.map(({ id }) => old.find(({ dataset }) => dataset.id === id) ?? create(id));
    items.forEach(({ isOn }, i) => buttons[i].setAttribute("aria-pressed", isOn));
    if (buttons.length !== old.length || buttons.some((button, i) => button !== old[i])) box.replaceChildren(...buttons);
    return buttons;
  }

  function createButton(id, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.id = id;
    button.addEventListener("click", onClick);
    return button;
  }

  // Only when it changes, or a screen reader would read it out again.
  const write = (element, text) => element.textContent !== text && (element.textContent = text);

  const pageOf = (key) => pages.find((page) => page.key === key);

  function createTab(key) {
    const tab = createButton(key, () => {
      if (key === selected) show(pageOf(key)); // Back to all posts.
      else open(key || null);
    });
    const badge = document.createElement("span");
    badge.className = "new";
    tab.append(document.createElement("span"), badge);
    return tab;
  }

  function createPart(label) {
    const button = createButton(label, () => show(pageOf(selected), label));
    button.textContent = label;
    return button;
  }

  function draw() {
    if (!root) return;
    find(".panel").hidden = !pages.length;
    find(".panel").classList.toggle("dark", document.documentElement.classList.contains("__fb-dark-mode"));
    const [mine, ...tabs] = drawButtons(find(".pages"), ["", ...pages.map(({ key }) => key)].map((id) => ({ id, isOn: id === (selected ?? "") })), createTab);
    mine.firstChild.textContent = "My feed";
    pages.forEach((page, i) => {
      const [name, badge] = tabs[i].children;
      const count = follow.newPosts(page).length;
      name.textContent = tabs[i].title = follow.nameOf(page);
      badge.textContent = count ? `${count} new` : "";
    });

    const page = pageOf(selected);
    find(".parts").hidden = find(".view").hidden = !page;
    // Hides the user's own posts, see content.css.
    host.toggleAttribute("data-open", Boolean(page) && keeper.state !== "refused");
    if (!page) return;
    const sections = follow.sections(page);
    drawButtons(find(".parts [role]"), sections.map(({ label }) => ({ id: label, isOn: label === part })), createPart);
    find(".view").classList.toggle("refused", keeper.state === "refused");
    write(find(".wait"), {
      missing: `Facebook shows no ${part.toLowerCase()} for ${follow.nameOf(page)}.`,
      refused: `Facebook shows ${follow.nameOf(page)} only on its own page.`,
    }[keeper.state] ?? "Loading from Facebook");
    find("a").href = sections.find(({ label }) => label === part).url;
  }

  // ---- Looking for new posts -------------------------------------------------

  function stopChecking() {
    clearTimeout(checking?.timer);
    checking?.frame.remove();
    checking = null;
  }

  function checkNext() {
    const isDue = ({ key, isPage, checkedAt = 0 }) =>
      !failed.has(key) &&
      Date.now() - checkedAt > (isPage === false ? PROFILE_CHECK_MS : CHECK_MS);
    const current = checking && pageOf(checking.key);
    if (checking && !(current && isDue(current))) stopChecking();
    const page = pages.find(isDue);
    if (checking || !page || !host.isConnected) return;
    const frame = document.createElement("iframe");
    frame.className = "checker";
    frame.src = follow.embedUrl(page, { ...SIZE, isShown: page.key === selected });
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    const timer = setTimeout(() => {
      failed.add(page.key);
      stopChecking();
      checkNext();
    }, LOAD_MS);
    checking = { key: page.key, frame, timer };
    root.append(frame);
  }

  // ---- From outside ----------------------------------------------------------

  // Puts the bar in front of `feed`, or updates it, with the posts of `opened` below it.
  function update(feed, follows, { opened, onOpen, onSend }) {
    if (!host) create();
    open = onOpen;
    send = onSend;
    // Frames start again when they move, so an open one only moves when Facebook took it away.
    const isInPlace = selected ? host.parentElement?.contains(feed) : host.parentElement === feed?.parentElement;
    if (feed && !isInPlace) feed.before(host);
    if (!host.isConnected) return;
    pages = follows;
    const page = pageOf(opened);
    if (selected && selected !== page?.key) close();
    const isAsked = page && asked?.key === page.key;
    if (page && (isAsked || !selected)) show(page, isAsked ? asked.part : ALL);
    if (isAsked) {
      checked = page.key;
      asked = null;
      host.scrollIntoView();
      openRefused();
    }
    draw();
    checkNext();
  }

  function hide() {
    if (!host) return;
    stopChecking();
    close();
    host.remove();
    host = root = null;
  }

  // For the check-up's report.
  const state = () => (host?.isConnected ? (keeper?.state ?? "closed") : "no place found for it");

  return { update, hide, state, ask: (key, part = ALL) => (asked = { key, part }) };
})();
