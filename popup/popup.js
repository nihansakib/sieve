const $ = (id) => document.getElementById(id);

// ---- Theme (kept in localStorage so the popup opens in the right colours) ---

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("theme", theme);
}

setTheme(localStorage.getItem("theme") ?? "dark");
$("theme").addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

// ---- Size ----------------------------------------------------------------------

// Chrome gives a popup at most 600 of its own pixels in height. With the browser
// zoomed in, or little room on the screen, that can be fewer than the popup's 540
// CSS pixels. Then it takes the height it got, so the buttons at the bottom stay in
// view and only the lists scroll. Small heights are skipped: Chrome is still
// working out the size then, and the popup would stay that small.
const HEIGHT = 540; // As in popup.css.

function fitHeight() {
  const { body } = document;
  if (innerHeight < 240 || innerHeight >= HEIGHT) {
    body.style.height = "";
    body.classList.remove("short");
    return;
  }
  body.style.height = `${innerHeight}px`;
  body.classList.toggle("short", innerHeight < 470);
}
addEventListener("resize", fitHeight);
fitHeight();

// ---- Tabs: the two parts at the top, and the views inside Facebook ----------

function setUpTabs(list) {
  const tabs = [...list.querySelectorAll('[role="tab"]')];

  function open(tab) {
    for (const other of tabs) {
      const selected = other === tab;
      other.setAttribute("aria-selected", selected);
      other.tabIndex = selected ? 0 : -1;
      $(other.getAttribute("aria-controls")).hidden = !selected;
    }
    localStorage.setItem(list.id, tab.id);
    $("reset").hidden = $("panel-hide").hidden; // It only turns off the switches there.
  }

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener("click", () => open(tab));
    tab.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      const next = tabs[(index + step + tabs.length) % tabs.length];
      open(next);
      next.focus();
    });
  }
  open(tabs.find((tab) => tab.id === localStorage.getItem(list.id)) ?? tabs[0]);
  return open;
}

setUpTabs($("tabs"));
const openView = setUpTabs($("views"));

// ---- State -------------------------------------------------------------------

let settings = structuredClone(SCROLLUMA.defaults);
// Written by background.js; the popup only reads it.
const local = { picks: [], words: [], allowed: [], log: [], stats: null, usage: null, vocab: null, ai: null, health: null, corrections: [], follows: [], me: null };
const send = (message) => chrome.runtime.sendMessage(message);

const feedPause = () => SCROLLUMA.feedPause(settings, local.usage);

// Every toggle by id: its own entry, its parent (if any) and its colour.
const toggles = new Map();
for (const feature of SCROLLUMA.features) {
  toggles.set(feature.id, { ...feature, name: feature.label });
  for (const child of feature.children ?? []) {
    toggles.set(child.id, {
      ...child, parent: feature, hue: feature.hue, name: `${feature.label}: ${child.label}`,
    });
  }
}

const isHidden = (id) =>
  Boolean(settings.on[id] || settings.on[toggles.get(id).parent?.id]);

function setHidden(id, hide) {
  const { parent, children = [] } = toggles.get(id);
  // A parent speaks for its children, so their own choices are cleared.
  for (const child of children) delete settings.on[child.id];
  if (!hide && parent && settings.on[parent.id]) {
    // Bring back just this one: the rest of the group stays hidden.
    delete settings.on[parent.id];
    for (const child of parent.children) settings.on[child.id] = true;
  }
  if (hide) settings.on[id] = true;
  else delete settings.on[id];
  save();
}

function save() {
  $("notice").textContent = "";
  render();
  chrome.storage.sync.set({ settings });
}

// ---- List --------------------------------------------------------------------

const rows = new Map(); // toggle id -> { input, count, some }

function createElement(tag, className, text = "") {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function createRow(id) {
  const { label, name, hue, children } = toggles.get(id);
  const row = createElement("div", "row");
  row.style.setProperty("--hue", hue);

  const input = createElement("input", "switch");
  input.type = "checkbox";
  input.id = `switch-${id}`;
  input.setAttribute("role", "switch");
  input.setAttribute("aria-label", `Hide ${name}`);
  input.addEventListener("change", () => setHidden(id, input.checked));

  const text = createElement("label", "", label);
  text.htmlFor = input.id;
  const count = createElement("span", "count");
  row.append(createElement("span", "swatch"), text, count, input);

  const spotlight = (on) => () => showOnMap(on ? [id, ...(children ?? []).map((c) => c.id)] : []);
  row.addEventListener("pointerenter", spotlight(true));
  row.addEventListener("pointerleave", spotlight(false));
  rows.set(id, { row, input, count });
  return row;
}

function createGroup(feature) {
  const row = createRow(feature.id);
  if (!feature.children) return [row];

  const children = createElement("div", "children");
  children.id = `children-${feature.id}`;
  children.append(...feature.children.map((child) => createRow(child.id)));

  const expand = createElement("button", "expand");
  expand.type = "button";
  expand.setAttribute("aria-controls", children.id);
  expand.setAttribute("aria-label", `Options for ${feature.label}`);
  const some = createElement("span", "some");
  expand.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m7 10 5 5 5-5"/></svg>';
  expand.prepend(some);
  rows.get(feature.id).some = some;

  const setOpen = (open) => {
    children.hidden = !open;
    expand.setAttribute("aria-expanded", open);
  };
  expand.addEventListener("click", () => setOpen(children.hidden));
  setOpen(false);

  row.lastElementChild.before(expand);
  return [row, children];
}

// ---- Topics ------------------------------------------------------------------

const OTHER_LIST = { want: "avoid", avoid: "want" };
const KIND_NAMES = {
  "kind:video": "videos", "kind:reel": "reels", "kind:photo": "photos", "kind:link": "links", "kind:text": "text posts",
};
const isKind = (id) => id.startsWith("kind:");
const joinOr = new Intl.ListFormat("en", { type: "disjunction" });

function setTopics(change) {
  settings.topics = { ...settings.topics, ...change };
  save();
}

// Something can't be wanted and unwanted at once, so adding it moves it.
function addTaste(list, ids) {
  const other = OTHER_LIST[list];
  setTopics({
    [list]: [...new Set([...settings.topics[list], ...ids])],
    [other]: settings.topics[other].filter((id) => !ids.includes(id)),
  });
}

for (const list of ["want", "avoid"]) {
  const select = $(`${list}-add`);
  const form = $(`${list}-own`);
  const group = (label, items) => {
    const element = document.createElement("optgroup");
    element.label = label;
    element.append(...items.map((item) => new Option(item.label, item.id)));
    return element;
  };
  select.append(
    new Option("Choose a topic or kind of post", ""),
    group("Topics", SCROLLUMA.topics),
    group("Kind of post", SCROLLUMA.kinds),
    new Option("Write your own", "own"),
  );
  select.addEventListener("change", () => {
    const { value } = select;
    select.value = "";
    form.hidden = value !== "own";
    if (value === "own") form.elements[0].focus();
    else if (value) addTaste(list, [value]);
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const words = splitWords(form.elements[0].value);
    if (words.length) addTaste(list, words.map((word) => `own:${word}`));
    form.reset();
  });
}
$("others").addEventListener("change", () => setTopics({ others: $("others").value }));
$("strictness").addEventListener("change", () => setTopics({ strictness: $("strictness").value }));
$("ai").addEventListener("change", () => {
  settings.ai = $("ai").checked;
  save();
});
$("forget").addEventListener("click", () => send({ type: "forgetWords" }));

function findOnFacebook(id) {
  const { want } = settings.topics;
  const where = want.includes("kind:video") || want.includes("kind:reel") ? "videos" : want.includes("kind:photo") ? "photos" : "posts";
  chrome.tabs.create({ url: `https://www.facebook.com/search/${where}/?q=${encodeURIComponent(SCROLLUMA.tasteName(id))}` });
}

function createTasteChip(list, id) {
  const name = SCROLLUMA.tasteName(id);
  const chip = createElement("li", "");
  chip.append(createElement("span", "grow", name));
  if (list === "want" && !isKind(id)) {
    const find = createElement("button", "find");
    find.type = "button";
    find.title = `Find ${name} on Facebook`;
    find.setAttribute("aria-label", find.title);
    find.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';
    find.addEventListener("click", () => findOnFacebook(id));
    chip.append(find);
  }
  const remove = createElement("button", "", "\u00d7");
  remove.type = "button";
  remove.setAttribute("aria-label", `Remove ${name}`);
  remove.addEventListener("click", () => setTopics({ [list]: settings.topics[list].filter((other) => other !== id) }));
  chip.append(remove);
  return chip;
}

function describeWant({ want, others }) {
  if (!want.length) return "Pick what interests you, then choose what happens to the rest.";
  const names = want.filter((id) => !isKind(id)).map((id) => SCROLLUMA.tasteName(id));
  const kinds = want.filter(isKind).map((id) => KIND_NAMES[id]);
  const what = `${kinds.length ? joinOr.format(kinds) : "posts"}${names.length ? ` about ${joinOr.format(names)}` : ""}`;
  if (others === "show") return `Outlines ${what} in your home feed.`;
  if (others === "fade") return `Keeps ${what} clear and fades the rest.`;
  if (others === "all") return `Shows only ${what}. The rest of your home feed is hidden.`;
  return `Shows ${what}, and posts without a clear topic, such as friends' photos.`;
}

function describeAvoid({ avoid }) {
  if (!avoid.length) return "These are hidden from your home feed, even if you also want something in them.";
  const names = avoid.filter((id) => !isKind(id)).map((id) => SCROLLUMA.tasteName(id));
  const kinds = avoid.filter(isKind).map((id) => KIND_NAMES[id]);
  return `Hides ${joinOr.format([...kinds, ...(names.length ? [`anything about ${joinOr.format(names)}`] : [])])}.`;
}

function describeAi() {
  if (!settings.ai) return "Off. Topics are found by known words only.";
  const today = local.ai?.day === SCROLLUMA.today() ? local.ai : null;
  if (today?.error) return `The AI is not working, so topics are found by known words only. Reason: ${today.error}`;
  const about = "Works inside Chrome. Your posts never leave this computer.";
  if (!today?.posts) return about;
  return `${about} ${today.posts} ${today.posts === 1 ? "post" : "posts"} read today, ${Math.round(today.ms / today.posts)} ms each.`;
}

function renderTopics() {
  const { topics } = settings;
  for (const [list, counted] of [["want", "others"], ["avoid", "unwanted"]]) {
    $(list).replaceChildren(...topics[list].map((id) => createTasteChip(list, id)));
    for (const option of $(`${list}-add`).options) option.disabled = topics[list].includes(option.value);
    const count = countToday(counted);
    $(`${list}-count`).textContent = count ? `${count} hidden today` : "";
  }
  $("others").value = topics.others;
  $("others").disabled = !topics.want.length;
  $("strictness").value = topics.strictness;
  $("want-summary").textContent = describeWant(topics);
  $("avoid-summary").textContent = describeAvoid(topics);

  $("ai").checked = settings.ai;
  $("ai-state").textContent = describeAi();

  const learned = Object.entries(SCROLLUMA.learnedWords(local.vocab))
    .map(([id, words]) => `${SCROLLUMA.tasteName(id)}: ${words.slice(0, 8).join(", ")}.`);
  const { length } = local.corrections;
  if (length) learned.push(`${length} ${length === 1 ? "correction" : "corrections"} from you.`);
  $("forget").hidden = !learned.length;
  $("learned").textContent = learned.join(" ") ||
    "Nothing yet. It notices names that keep coming up with a topic, and remembers when you say it was wrong.";
}

// What the open Facebook page is about, with a shortcut to keep or avoid it.
function showFeedTopics(answer) {
  $("feed-topics-section").hidden = !answer?.isHome || !answer.total;
  if (!answer) return;
  const found = Object.entries(answer.counts).sort((a, b) => b[1] - a[1]);
  $("feed-topics").replaceChildren(
    ...found.map(([id, count]) => {
      const name = SCROLLUMA.tasteName(id);
      const row = createElement("li", "row");
      row.append(createElement("span", "grow", name), createElement("span", "count", count === 1 ? "1 post" : `${count} posts`));
      for (const [list, text, label] of [["want", "Want", `I want to see ${name}`], ["avoid", "Avoid", `I don't want to see ${name}`]]) {
        const button = createElement("button", "link", text);
        button.type = "button";
        button.setAttribute("aria-label", label);
        button.addEventListener("click", () => addTaste(list, [id]));
        row.append(button);
      }
      return row;
    }),
  );
  $("feed-unclear").textContent = `${answer.unclear} of ${answer.total} posts have no clear topic.`;
}

async function loadFeedTopics() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  showFeedTopics(await chrome.tabs.sendMessage(tab.id, { type: "topics" }, { frameId: 0 }).catch(() => null));
}
$("view-topics").addEventListener("click", loadFeedTopics);

// ---- Rules -------------------------------------------------------------------

// "a, b" as a list, without empty parts.
function splitWords(text) {
  return text.split(/[,\n]/).map((word) => word.trim()).filter((word) => /[\p{L}\p{N}]/u.test(word));
}

// A line of text with one button.
function createItem(text, buttonText, buttonLabel, onClick) {
  const item = createElement("li", "row");
  const label = createElement("span", "grow", text);
  label.title = text;
  const button = createElement("button", "link", buttonText);
  button.type = "button";
  button.setAttribute("aria-label", buttonLabel);
  button.addEventListener("click", onClick);
  item.append(label, button);
  return item;
}

function renderRules() {
  $("words").replaceChildren(
    ...local.words.map((word) => {
      const chip = createElement("li", "");
      const remove = createElement("button", "", "\u00d7");
      remove.type = "button";
      remove.setAttribute("aria-label", `Stop muting ${word}`);
      remove.addEventListener("click", () => send({ type: "removeWord", word }));
      chip.append(createElement("span", "grow", word), remove);
      return chip;
    }),
  );
  const muted = countToday("muted");
  $("muted-count").textContent = muted ? `${muted} today` : "";

  const { limit, hours } = settings;
  const usage = local.usage?.day === SCROLLUMA.today() ? local.usage : { seconds: 0, extra: 0 };
  $("limit").value = limit;
  $("spent").hidden = !limit;
  const total = limit + Math.round(usage.extra / 60);
  $("spent-text").textContent = `${Math.floor(usage.seconds / 60)} of ${total} minutes used today`;
  $("more-time").hidden = feedPause() !== "limit";
  $("hours").checked = hours.on;
  $("hours-range").hidden = !hours.on;
  // Leave a time alone while it is being typed.
  for (const edge of ["from", "to"]) if (document.activeElement !== $(edge)) $(edge).value = hours[edge];

  $("no-picks").hidden = local.picks.length > 0;
  $("picks").replaceChildren(
    ...local.picks.map(({ id, label }) =>
      createItem(label, "Show", `Show ${label} again`, () => send({ type: "removePick", id })),
    ),
  );
  $("allowed-section").hidden = !local.allowed.length;
  $("allowed").replaceChildren(
    ...local.allowed.map(({ key, name }) =>
      createItem(name, "Remove", `Stop always showing ${name}`, () => send({ type: "removeAllowed", key })),
    ),
  );
}

$("word-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const words = splitWords($("word").value);
  if (words.length) send({ type: "addWords", words });
  $("word").value = "";
});

$("limit").addEventListener("change", () => {
  settings.limit = Number($("limit").value);
  save();
});
$("more-time").addEventListener("click", () => send({ type: "moreTime", seconds: 300, limit: settings.limit }));

function saveHours() {
  settings.hours = {
    on: $("hours").checked,
    from: $("from").value || settings.hours.from,
    to: $("to").value || settings.hours.to,
  };
  save();
}
for (const id of ["hours", "from", "to"]) $(id).addEventListener("change", saveHours);

// ---- Activity ----------------------------------------------------------------

const MUTED_HUE = 345;

function renderLog() {
  const allowed = new Set(local.allowed.map(({ key }) => key));
  $("no-log").hidden = local.log.length > 0;
  $("clear-log").hidden = !local.log.length;
  $("log").replaceChildren(
    ...local.log.map(({ id, at, name, why, clues, author, text, topic, corrected }) => {
      const entry = createElement("li", "entry");
      entry.style.setProperty("--hue", toggles.get(name)?.hue ?? MUTED_HUE);
      const time = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      entry.append(
        createElement("span", "swatch"),
        createElement("span", "who", author?.name ?? "Unknown author"),
        createElement("span", "help", time),
        createElement("span", "why", why),
      );
      if (text) entry.append(createElement("span", "said", text));
      const actions = createElement("div", "actions");
      const addAction = (label, ariaLabel, message) => {
        const button = createElement("button", "link", label);
        button.type = "button";
        button.setAttribute("aria-label", ariaLabel);
        button.addEventListener("click", () => send(message));
        actions.append(button);
      };
      const isAllowed = allowed.has(author?.key);
      if (author && !isAllowed) addAction("Always show", `Always show ${author.name}`, { type: "allow", author, clues });
      if (topic && !corrected) {
        addAction(`Not ${topic.label.toLowerCase()}`, `This is not about ${topic.label}`, { type: "wrongTopic", id, clues });
      }
      if (isAllowed) entry.append(createElement("span", "why help", "Always shown now"));
      if (corrected) entry.append(createElement("span", "why help", `Learned: not ${topic.label.toLowerCase()}`));
      if (actions.childElementCount) entry.append(actions);
      return entry;
    }),
  );
}

$("clear-log").addEventListener("click", () => send({ type: "clearLog" }));

function renderHealth() {
  if (!local.health) {
    $("health").textContent = "Scrolluma also checks this by itself when you open Facebook.";
    return;
  }
  const { at, missing, repaired } = local.health;
  const when = new Date(at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  $("health").textContent = missing.length
    ? `Checked by itself ${when}: ${missing.join(", ").toLowerCase()} not found. Run the check-up and send the report.`
    : `Checked by itself ${when}: everything can be read${repaired ? ", using self-repair" : ""}.`;
}

// Asks the Facebook tab in front. Explains itself if there is none.
async function askPage(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const answer = await chrome.tabs.sendMessage(tab.id, message, { frameId: 0 });
    $("notice").textContent = "";
    return answer;
  } catch {
    $("notice").textContent = "Open Facebook in this tab first, then try again.";
    return null;
  }
}

let report = "";

function showCheckup({ isHome, checks, repaired, report: details }) {
  const missing = checks.filter(({ ok }) => !ok).length;
  $("checkup-summary").textContent = !isHome
    ? "Run this on the Facebook home page for a useful answer."
    : missing
      ? `${missing} of ${checks.length} parts not found. The report shows what changed, without names or text.`
      : `Scrolluma can read this page${repaired ? ", using self-repair" : ""}.`;
  $("checks").replaceChildren(
    ...checks.map(({ label, found, ok }) => {
      const line = createElement("li", ok ? "" : "missing", label);
      line.append(createElement("span", "", ok ? String(found) : "Not found"));
      return line;
    }),
  );
  report = `Scrolluma ${chrome.runtime.getManifest().version}\n${navigator.userAgent}\n${details}`;
  $("copy-report").textContent = "Copy report";
  $("checkup-result").hidden = false;
}

$("checkup").addEventListener("click", async () => {
  const answer = await askPage({ type: "checkup" });
  if (!answer) return;
  showCheckup(answer);
  if (answer.isHealthy) $("trouble").replaceChildren();
});
$("copy-report").addEventListener("click", async () => {
  await navigator.clipboard.writeText(report);
  $("copy-report").textContent = "Copied";
});

// ---- Checking link -----------------------------------------------------------

const { follow } = SCROLLUMA;
const listAnd = new Intl.ListFormat("en");
let shownPage = null; // The key of the page whose posts are open in the popup.

const knownPage = (page) => local.follows.find(({ key, aliases = [] }) => [key, ...aliases].includes(page.key));

async function checkPage(page, part) {
  const known = knownPage(page) ?? page;
  shownPage = known.key;
  await send({ type: "follow", page: known });
  await openOnFacebook(known, part);
}

// The popup closes by itself when another tab opens, so nothing here may depend on
// the page being read first.
async function openOnFacebook({ key }, part) {
  await send({ type: "openChecked", key, part, isInFeed: settings.enabled && settings.follow.panel && !feedPause() });
  window.close();
}

$("follow-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const { error, ...page } = follow.parse($("follow-link").value);
  $("follow-error").textContent = error ?? "";
  if (error) return;
  $("follow-form").reset();
  checkPage(page);
});

// A pasted link needs no click on the button.
$("follow-link").addEventListener("paste", () => {
  setTimeout(() => /\b(facebook|fb)\.com\//i.test($("follow-link").value) && $("follow-form").requestSubmit());
});

// Saves the copying and pasting when the page is already open.
async function offerOpenPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const page = follow.parse(tab?.url ?? "");
  $("follow-open").hidden = !page.key || Boolean(knownPage(page));
  if (!page.key) return;
  const name = follow.nameFrom(tab.title) ?? follow.nameOf(page);
  $("follow-open").textContent = `Check ${name}, open in this tab`;
  $("follow-open").onclick = () => checkPage(page);
}

function describePage({ isPage, posts = [] }) {
  if (isPage === null) return "Looking for its posts";
  if (!isPage) return "Profile";
  return posts[0]?.time ? `Last post ${posts[0].time}` : "No posts yet";
}

function createFollow(page) {
  const name = follow.nameOf(page);
  const row = createElement("li", "row");
  row.dataset.key = page.key;
  const open = createElement("button", "grow open", name);
  open.type = "button";
  open.setAttribute("aria-pressed", page.key === shownPage);
  open.addEventListener("click", () => {
    shownPage = page.key;
    renderFollow();
  });
  const count = follow.newPosts(page).length;
  const remove = createElement("button", "link", "Remove");
  remove.type = "button";
  remove.setAttribute("aria-label", `Remove ${name}`);
  remove.addEventListener("click", () => {
    $("follow-link").focus(); // This button goes away.
    send({ type: "unfollow", key: page.key });
  });
  row.append(open, createElement("span", count ? "count new" : "count", count ? `${count} new` : describePage(page)), remove);
  return row;
}

function describeRest({ panel, rest }) {
  const others = { show: "Their posts are outlined in your feed.", fade: "Posts by anyone else are faded.", hide: "Your feed shows only their posts." }[rest];
  return panel ? others : `${others} Their latest posts are only shown here.`;
}

function renderPage() {
  const isOpen = !$("panel-follow").hidden;
  // One that has not been read yet is opened, which reads it.
  shownPage ??= local.follows.find(({ isPage }) => isPage === null)?.key;
  const page = local.follows.find(({ key }) => key === shownPage);
  $("follow-latest").hidden = !page;
  if (!page || !isOpen) return $("follow-posts").replaceChildren();
  $("follow-name").textContent = follow.nameOf(page);
  const topics = (page.about ?? []).map((id) => SCROLLUMA.tasteName(id));
  $("follow-about").textContent =
    page.isPage === false
      ? "All posts opens in your feed. Posts by this profile are also outlined when they come up there."
      : topics.length ? `Mostly about ${listAnd.format(topics)}.` : "";
  $("follow-sections").replaceChildren(
    ...follow.sections(page).map(({ label, url }) => {
      const link = createElement("a", "link", label);
      link.href = url;
      link.target = "_blank";
      if (url === page.url) {
        link.addEventListener("click", (event) => {
          event.preventDefault();
          openOnFacebook(page);
        });
      }
      return link;
    }),
  );
  const search = createElement("button", "link", "Search");
  search.type = "button";
  search.addEventListener("click", () => insertCode(`on:${follow.shortName(page)}`));
  $("follow-sections").append(search);
  // Facebook's own page about the user and one friend.
  const both = page.isPage === false && SCROLLUMA.search.read(`with:${page.key}`, searchContext());
  if (both.url) {
    const link = createElement("a", "link", "You and them");
    Object.assign(link, { href: both.url, target: "_blank" });
    $("follow-sections").append(link);
  }
  if (page.isPage === false) return $("follow-posts").replaceChildren();
  const url = follow.embedUrl(page, { width: 328, height: 440, isShown: true });
  if ($("follow-posts").firstElementChild?.src === url) return; // Don't load it again.
  const frame = document.createElement("iframe");
  frame.credentialless = true; // The popup is cross-origin isolated, for the AI. Public posts need no login.
  frame.src = url;
  frame.title = `Posts by ${follow.nameOf(page)}`;
  $("follow-posts").replaceChildren(frame);
}

function renderFollow() {
  const { follows } = local;
  $("no-follows").hidden = follows.length > 0;
  $("follow-feed").hidden = !follows.length;
  const rows = follows.map(createFollow);
  const focused = document.activeElement.closest("#follows .row")?.dataset.key;
  $("follows").replaceChildren(...rows);
  rows.find(({ dataset }) => dataset.key === focused)?.querySelector(".open").focus();
  renderCodes();
  $("follow-panel").checked = settings.follow.panel;
  $("follow-rest").value = settings.follow.rest;
  $("follow-summary").textContent = describeRest(settings.follow);
  renderPage();
}

function setFollow(change) {
  settings.follow = { ...settings.follow, ...change };
  save();
}
$("follow-panel").addEventListener("change", () => setFollow({ panel: $("follow-panel").checked }));
$("follow-rest").addEventListener("change", () => setFollow({ rest: $("follow-rest").value }));
$("tabs").addEventListener("click", () => {
  renderPage();
  offerOpenPage();
});

// ---- Search codes ------------------------------------------------------------

const searchContext = () => ({ pages: local.follows, me: local.me, own: settings.codes });
const readSearch = () => SCROLLUMA.search.read($("search-text").value, searchContext());

function showSearch() {
  const text = $("search-text").value;
  const { says, error } = readSearch();
  $("search-says").textContent = text.trim() ? (error ?? says) : "";
  $("search-ideas").replaceChildren(
    ...SCROLLUMA.search.ideas(text, searchContext()).slice(0, 5).map((idea) => {
      const link = createElement("a", "idea", idea.says);
      link.href = idea.url;
      link.target = "_blank";
      const row = createElement("li");
      row.append(link);
      return row;
    }),
  );
}

function insertCode(code) {
  const input = $("search-text");
  $("search").open = true;
  const [name] = code.split(":");
  // The same code again replaces the old one, and some work alone.
  const { isAlone } = SCROLLUMA.search;
  const rest = isAlone(code) ? [] : input.value.split(/\s+/).filter((word) => word && !isAlone(word) && !word.toLowerCase().startsWith(`${name}:`));
  if (["min", "max", "city"].includes(name) && !rest.includes("in:marketplace")) rest.push("in:marketplace");
  input.value = [...rest, code].join(" ");
  input.focus();
  // The part after the colon is an example, ready to be typed over.
  const start = input.value.length - code.length + (code.startsWith("!") ? 1 : name.length + 1);
  input.setSelectionRange(start, input.value.length);
  showSearch();
}

// The user's own codes, on top of the others.
function renderCodes() {
  const rows = Object.entries(settings.codes).map(([name, text]) => {
    const row = createElement("li");
    const use = createElement("button", "code", `!${name}`);
    use.type = "button";
    use.addEventListener("click", () => {
      $("search-text").value = `!${name}`;
      $("search-text").focus();
      showSearch();
    });
    const remove = createElement("button", "link", "Remove");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove !${name}`);
    remove.addEventListener("click", () => {
      const { [name]: _, ...others } = settings.codes;
      settings.codes = others;
      $("search-text").focus(); // This button goes away.
      save();
    });
    row.append(use, createElement("span", "help", text), remove);
    return row;
  });
  $("own-codes").hidden = !rows.length;
  $("own-codes").querySelector("ul").replaceChildren(...rows);
}

for (const [level, codes] of SCROLLUMA.search.codes()) {
  const list = createElement("ul");
  for (const [code, text] of codes) {
    const button = createElement("button", "code", code);
    button.type = "button";
    button.addEventListener("click", () => insertCode(code));
    const row = createElement("li");
    row.append(button, createElement("span", "help", text));
    list.append(row);
  }
  $("search-codes").append(createElement("h3", "", level), list);
}

$("search-text").addEventListener("input", showSearch);
$("search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const { url, page, part, save: own } = readSearch();
  if (own) {
    settings.codes = { ...settings.codes, [own.name]: own.text };
    save();
    $("search-text").value = `!${own.name}`;
    showSearch();
    $("search-codes").open = true;
  } else if (page) checkPage(page, part);
  else if (url) chrome.tabs.create({ url });
  else showSearch();
  if (!$("search-text").value.trim()) $("search-says").textContent = "Add a word to look for";
});

// ---- Map ---------------------------------------------------------------------

const map = $("map");
const parts = [...map.querySelectorAll("[data-part]")];
for (const part of parts) part.style.setProperty("--hue", toggles.get(part.dataset.part).hue);

// The closest hidden thing around a part: the part itself, or what contains it.
const quietAround = (part) => part.closest(".quiet");

const PAUSES = { hours: "quiet hours", limit: "limit reached" };

function showOnMap(ids) {
  map.classList.toggle("spotting", ids.length > 0);
  for (const part of parts) part.classList.toggle("spot", ids.includes(part.dataset.part));
  const [id] = ids;
  if (!settings.enabled) $("caption").textContent = "Scrolluma is off. Facebook looks normal.";
  else if (!id) $("caption").textContent = "Click a part or flip a switch to hide it";
  else if (id === "home-feed" && feedPause()) $("caption").textContent = `Home feed: ${PAUSES[feedPause()]}`;
  else $("caption").textContent = `${toggles.get(id).name}: ${isHidden(id) ? "hidden" : "showing"}`;
}

map.addEventListener("pointerover", (event) => {
  const part = event.target.closest("[data-part]");
  showOnMap(part ? [(quietAround(part) ?? part).dataset.part] : []);
});
map.addEventListener("pointerleave", () => showOnMap([]));
map.addEventListener("click", (event) => {
  const part = event.target.closest("[data-part]");
  if (!part || !settings.enabled) return;
  const quiet = quietAround(part);
  // Closed by the clock, not by a switch: that is changed under Rules.
  if (quiet?.dataset.part === "home-feed" && !isHidden("home-feed")) return openView($("view-rules"));
  setHidden((quiet ?? part).dataset.part, !quiet);
  showOnMap([(quiet ?? part).dataset.part]);
});

// ---- Rendering ---------------------------------------------------------------

const countToday = (id) => (local.stats?.day === SCROLLUMA.today() ? local.stats.counts[id] : 0) ?? 0;

function render() {
  const pause = feedPause();
  for (const [id, { input, count, some }] of rows) {
    const { children = [] } = toggles.get(id);
    input.checked = isHidden(id);
    const total = [id, ...children.map((c) => c.id)].reduce((sum, i) => sum + countToday(i), 0);
    count.textContent = total ? `${total} today` : "";
    if (some) {
      const on = children.filter((child) => isHidden(child.id)).length;
      some.textContent = on && !settings.on[id] ? `${on} of ${children.length}` : "";
    }
  }
  if (pause && !isHidden("home-feed")) rows.get("home-feed").count.textContent = PAUSES[pause];
  for (const part of parts) {
    const { part: id } = part.dataset;
    part.classList.toggle("quiet", settings.enabled && (isHidden(id) || (id === "home-feed" && pause !== null)));
  }
  document.body.classList.toggle("off", !settings.enabled);
  $("power").setAttribute("aria-pressed", settings.enabled);
  $("features").disabled = $("pick").disabled = !settings.enabled;
  $("reset").disabled = !Object.keys(settings.on).length;
  renderTopics();
  renderRules();
  renderLog();
  renderHealth();
  renderFollow();
  showOnMap([]);
}

// ---- Buttons -----------------------------------------------------------------

$("power").addEventListener("click", () => {
  settings.enabled = !settings.enabled;
  save();
});

$("reset").addEventListener("click", () => {
  settings.on = {};
  save();
});

$("pick").addEventListener("click", async () => {
  if (await askPage({ type: "pick" })) window.close();
});

// ---- When Facebook looks untouched -------------------------------------------

const FACEBOOK = /^https:\/\/(www|web)\.facebook\.com\//;

function showTrouble(text, buttonText, run) {
  const button = createElement("button", "", buttonText);
  button.type = "button";
  button.addEventListener("click", run);
  $("trouble").replaceChildren(createElement("span", "", text), button);
}

// Says at once why nothing happens on Facebook, with the way to solve it.
async function findTrouble() {
  const access = { origins: ["https://www.facebook.com/*"] };
  if (!(await chrome.permissions.contains(access))) {
    return showTrouble("Chrome keeps Scrolluma out of Facebook.", "Allow", async () => {
      if (!(await chrome.permissions.request(access))) return;
      await send({ type: "start" });
      $("trouble").replaceChildren();
    });
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!FACEBOOK.test(tab?.url) || tab.url.includes("/adsmanager/")) return showHealth();
  const isRunning = () => chrome.tabs.sendMessage(tab.id, { type: "hello" }, { frameId: 0 }).then(Boolean, () => false);
  if (tab.status === "loading" || (await isRunning())) return showHealth();
  await send({ type: "start" });
  if (await isRunning()) return showHealth();
  showTrouble("Scrolluma isn't running in this tab yet.", "Refresh Facebook", () => {
    chrome.tabs.reload(tab.id);
    window.close();
  });
}

// The red ! on the icon: the last look at Facebook's home page missed something.
function showHealth() {
  const missing = local.health?.missing ?? [];
  if (!missing.length || !settings.enabled) return;
  showTrouble(`Scrolluma couldn't read ${missing.join(", ").toLowerCase()} on Facebook's home page.`, "Check now", () => {
    openView($("view-activity"));
    $("checkup").click();
  });
}

// ---- Start -------------------------------------------------------------------

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.settings) {
    settings = { ...structuredClone(SCROLLUMA.defaults), ...changes.settings.newValue };
  }
  for (const key of Object.keys(local)) {
    if (area === "local" && changes[key]) local[key] = changes[key].newValue;
  }
  render();
});

chrome.commands.getAll().then((commands) => {
  const keys = (name) => commands.find((command) => command.name === name)?.shortcut;
  if (keys("pick")) $("pick").title = `Shortcut: ${keys("pick")}`;
  if (keys("toggle")) $("power").title = `Shortcut: ${keys("toggle")}`;
});

Promise.all([chrome.storage.sync.get("settings"), chrome.storage.local.get(local)]).then(
  ([synced, stored]) => {
    settings = { ...settings, ...synced.settings };
    Object.assign(local, stored);
    $("features").append(...SCROLLUMA.features.flatMap(createGroup));
    render();
    loadFeedTopics();
    offerOpenPage();
    findTrouble();
  },
);
