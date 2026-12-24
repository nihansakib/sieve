// "Point and hide": the user points at something, and Scrolluma remembers what it
// means (whose post it is, its name, where it links) instead of its class names,
// so the rule keeps working when Facebook changes its code.
SCROLLUMA.picker = (() => {
  const { clean, isPost, postOf, author, sidebarSections } = SCROLLUMA.detect;

  const LANDMARKS =
    '[role="banner"], [role="main"], [role="navigation"], [role="complementary"], [role="dialog"]';
  const BLOCKS = 'li, [role="listitem"], [role="option"], [role="row"], [role="region"], [role="article"], form';
  const CONTROLS = 'a, [role="button"], [role="link"], [role="tab"]';

  // ---- Fingerprints --------------------------------------------------------

  const landmarkOf = (element) =>
    element.parentElement?.closest(LANDMARKS)?.getAttribute("role") ?? "page";

  // Digits change all the time ("3 unread"), so they are not part of a name.
  const words = (text, limit = 12) =>
    (clean(text).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
      .filter((word) => !/^\d+$/.test(word))
      .slice(0, limit);

  function roleTrail(element) {
    const trail = [];
    for (let el = element.parentElement; el && !el.matches(LANDMARKS); el = el.parentElement) {
      const role = el.getAttribute("role");
      if (role) trail.push(role);
    }
    return trail.join(" ");
  }

  function fingerprint(element, title) {
    const role = element.getAttribute("role");
    const print = {
      kind: title ? "section" : role ? `[role="${CSS.escape(role)}"]` : element.localName,
      landmark: landmarkOf(element),
      trail: roleTrail(element),
    };
    const name = words(title || element.getAttribute("aria-label"));
    if (name.length) return { ...print, name };

    // Nameless: go by where it links and what it says.
    const links = [element, ...element.querySelectorAll("a[href]")]
      .filter((el) => el.matches("a[href]"))
      .map((link) => new URL(link.href, location.href))
      .filter((url) => url.pathname !== "/l.php" && url.pathname !== "/")
      .map((url) => url.pathname.replace(/\/+$/, "") + (url.searchParams.get("id") ?? ""));
    return { ...print, links: [...new Set(links)].slice(0, 6), text: words(element.textContent) };
  }

  const isRecognisable = (print) =>
    Boolean(print.name?.length || print.links?.length || print.text?.length);

  function wordMatch(a = [], b = []) {
    if (!a.length || !b.length) return 0;
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    // "Notifications" and "Notifications, 3 unread" are the same thing.
    if (long.length - short.length <= 1 && short.every((word, i) => word === long[i])) return 1;
    return (2 * short.filter((word) => long.includes(word)).length) / (a.length + b.length);
  }

  function linkMatch(a, b = []) {
    const shared = a.filter((link) => b.includes(link)).length;
    return shared / (new Set([...a, ...b]).size || 1);
  }

  // 0 to 1. The position counts a little, so a moved element is still found.
  function similarity(rule, print) {
    const parts = [[0.5, rule.trail === print.trail ? 1 : 0]];
    if (rule.name) parts.push([3, wordMatch(rule.name, print.name)]);
    if (rule.links?.length) parts.push([2, linkMatch(rule.links, print.links)]);
    if (rule.text?.length) parts.push([2, wordMatch(rule.text, print.text)]);
    const total = parts.reduce((sum, [weight]) => sum + weight, 0);
    return parts.reduce((sum, [weight, value]) => sum + weight * value, 0) / total;
  }

  const SAME_THING = 0.8;

  function findBlocks(rules) {
    const found = new Set();
    const candidates = new Map(); // kind -> [{ element, print }], shared between rules
    for (const rule of rules) {
      if (!candidates.has(rule.kind)) {
        const elements =
          rule.kind === "section"
            ? sidebarSections().map(({ element, title }) => [element, title])
            : [...document.querySelectorAll(rule.kind)].map((element) => [element]);
        candidates.set(rule.kind, elements.map(([element, title]) => ({
          element, print: fingerprint(element, title),
        })));
      }
      for (const { element, print } of candidates.get(rule.kind)) {
        if (print.landmark === rule.landmark && similarity(rule, print) >= SAME_THING) {
          found.add(element);
        }
      }
    }
    return found;
  }

  // ---- What the pointer can land on ----------------------------------------

  // Everything sensible around the pointer, from small to large.
  function choicesAt(start) {
    const post = postOf(start);
    const sections = new Map(sidebarSections().map(({ element, title }) => [element, title]));
    const choices = [];
    for (let el = start; el && el !== document.body; el = el.parentElement) {
      if (el.matches(LANDMARKS) || el.querySelector('[role="main"], [aria-posinset]')) {
        if (el !== post) break;
      }
      if (el === post) {
        const by = author(post);
        if (by) choices.push({ element: el, main: true, rule: { type: "author", key: by.key, label: `Posts from ${by.name}` } });
        break;
      }
      const title = sections.get(el);
      const isBlock = Boolean(title) || el.matches(BLOCKS);
      if (!isBlock && !el.matches(CONTROLS)) continue;
      const print = fingerprint(el, title);
      if (!isRecognisable(print)) continue;
      const label = clean(title || el.getAttribute("aria-label") || el.textContent);
      choices.push({
        element: el,
        main: isBlock && !post,
        rule: { type: "block", ...print, label: label.length > 48 ? `${label.slice(0, 47)}…` : label },
      });
    }
    return choices;
  }

  // ---- On-page interface ---------------------------------------------------

  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .shield { position: fixed; inset: 0; z-index: 2147483646; cursor: crosshair; outline: none; }
    .box { position: fixed; z-index: 2147483646; border: 2px solid #ff9a6c; border-radius: 10px;
      background: rgb(255 154 108 / .16); pointer-events: none;
      transition: left 90ms ease-out, top 90ms ease-out, width 90ms ease-out, height 90ms ease-out; }
    .bar { position: fixed; z-index: 2147483647; left: 50%; bottom: 24px; transform: translateX(-50%);
      display: flex; align-items: center; gap: 16px; max-width: min(560px, calc(100vw - 32px));
      padding: 12px 18px; border-radius: 14px; background: #141a2b; color: #eef1fa;
      box-shadow: 0 10px 32px rgb(8 12 26 / .4); font: 500 14px/1.4 system-ui, sans-serif; }
    .name { overflow: hidden; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
    .hint { flex: none; color: #a3adca; }
    button { flex: none; padding: 6px 12px; border: 0; border-radius: 8px; background: #eef1fa;
      color: #141a2b; font: inherit; font-weight: 650; cursor: pointer; }
    button:focus-visible { outline: 2px solid #ff9a6c; outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) { .box { transition: none; } }`;

  let close = null;

  function openLayer(html) {
    close?.();
    const host = document.createElement("scrolluma-layer");
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.innerHTML = `<style>${STYLE}</style>${html}`;
    document.documentElement.append(host);
    const cleanUps = [() => host.remove()];
    close = () => {
      cleanUps.forEach((run) => run());
      close = null;
    };
    return { host, find: (selector) => shadow.querySelector(selector), onClose: (run) => cleanUps.push(run) };
  }

  // `point` is where to look first, for when the mouse is already on something.
  function start(onPick, point = null) {
    const layer = openLayer(`
      <div class="shield" tabindex="-1"></div>
      <div class="box" hidden></div>
      <div class="bar" role="status">
        <span class="name">Point at anything on the page</span>
        <span class="hint">↑ larger, ↓ smaller, Esc to cancel</span>
      </div>`);
    const shield = layer.find(".shield");
    const box = layer.find(".box");
    const name = layer.find(".name");
    let choices = [];
    let index = -1;
    let pointer = point;

    function draw() {
      const choice = choices[index];
      box.hidden = !choice;
      name.textContent = choice ? `Hide “${choice.rule.label}”` : "Point at anything on the page";
      if (!choice) return;
      const { left, top, width, height } = choice.element.getBoundingClientRect();
      Object.assign(box.style, {
        left: `${left - 4}px`, top: `${top - 4}px`, width: `${width + 8}px`, height: `${height + 8}px`,
      });
    }

    function look() {
      if (!pointer) return;
      const under = document.elementsFromPoint(...pointer).find((el) => el !== layer.host);
      const next = under ? choicesAt(under) : [];
      // Moving inside the same thing keeps the size picked with the arrow keys.
      const kept = next.findIndex(({ element }) => element === choices[index]?.element);
      choices = next;
      index = kept >= 0 ? kept : Math.max(next.findIndex(({ main }) => main), next.length ? 0 : -1);
      draw();
    }

    shield.addEventListener("pointermove", (event) => {
      pointer = [event.clientX, event.clientY];
      look();
    });
    shield.addEventListener("click", () => {
      const choice = choices[index];
      if (!choice) return;
      close();
      onPick(choice.rule, choice.element);
    });

    const onKey = (event) => {
      const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
      if (event.key !== "Escape" && !step) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!step) return close();
      if (index < 0) return;
      index = Math.min(Math.max(index + step, 0), choices.length - 1);
      draw();
    };
    addEventListener("keydown", onKey, true);
    addEventListener("scroll", look, true);
    layer.onClose(() => {
      removeEventListener("keydown", onKey, true);
      removeEventListener("scroll", look, true);
    });
    shield.focus();
    look();
  }

  // A short message at the bottom of the page, with one optional button.
  function toast(text, ...actions) {
    const layer = openLayer(`
      <div class="bar" role="status"><span class="name"></span>${'<button type="button"></button>'.repeat(actions.length)}</div>`);
    layer.find(".name").textContent = text;
    actions.forEach((action, i) => {
      const button = layer.find(`button:nth-of-type(${i + 1})`);
      button.textContent = action.label;
      button.addEventListener("click", () => {
        close();
        action.run();
      });
    });
    const timer = setTimeout(close, actions.length ? 10000 : 6000);
    layer.onClose(() => clearTimeout(timer));
  }

  return { start, toast, findBlocks, close: () => close?.() };
})();
