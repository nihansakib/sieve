// Runs on facebook.com. It never removes anything from the page: it writes the
// active toggles onto <html data-sieve="...">, tags what detect.js recognises
// with data-sieve-mark, and content.css does the hiding. That is why turning a
// toggle off brings everything back without a reload.
(() => {
  const { detect, picker, topicEngine, follow, followPanel, timelineBar } = SIEVE;
  const root = document.documentElement;
  const RECHECK_MS = 250; // A post keeps changing while it loads and plays.
  const LAYOUT_MS = 300;
  const TICK_SECONDS = 5;
  const PATIENCE_MS = 1500; // A post waits this long for the AI before it is shown.
  const REST_MS = 60000; // After an error, go on without the AI for a while.
  const SEEK_LIMIT = 40; // Stop loading after this many posts without a wanted one.

  // What is in storage, and what follows from it.
  const state = { settings: SIEVE.defaults, picks: [], words: [], allowed: [], usage: null, trust: {}, vocab: null, follows: [], opened: null, me: null };
  let active = new Set();
  let picks = [];
  let allowed = new Set();
  let followed = new Set(); // Every address of the pages followed in Sieve.
  let pause = null;

  const isOn = (...ids) => ids.some((id) => active.has(id));
  const isIdle = () => !active.size && !picks.length;
  const isHome = () => location.pathname === "/" || location.pathname === "/home.php";

  // Everything that changes stored data goes through background.js.
  function send(message) {
    try {
      chrome.runtime.sendMessage(message).catch(() => {});
    } catch {
      stop(); // Sieve was updated or removed, so this copy is cut off.
    }
  }

  // ---- Marks ---------------------------------------------------------------

  const marksOf = (element) => (element.dataset.sieveMark ?? "").split(" ").filter(Boolean);

  function setMarks(element, marks) {
    if (marks.length) element.dataset.sieveMark = marks.join(" ");
    else delete element.dataset.sieveMark;
  }

  function mark(element, name) {
    const marks = marksOf(element);
    if (marks.includes(name)) return false;
    setMarks(element, [...marks, name]);
    return true;
  }

  // Marks exactly these elements, and drops the mark from any others.
  function markOnly(elements, name) {
    for (const old of document.querySelectorAll(`[data-sieve-mark~="${name}"]`)) {
      if (!elements.has(old)) setMarks(old, marksOf(old).filter((m) => m !== name));
    }
    for (const element of elements) mark(element, name);
  }
  const unmarkAll = (name) => markOnly(new Set(), name);

  // ---- Reporting what was hidden -------------------------------------------

  let unsent = [];
  let reportTimer = null;
  const reported = new WeakMap(); // post -> the checks it was reported for

  // Once per post, even if it is brought back and hidden again.
  function report(post, item) {
    const names = reported.get(post) ?? new Set();
    if (names.has(item.name)) return;
    reported.set(post, names.add(item.name));
    unsent.push({ post, item });
    reportTimer ??= setTimeout(sendReport, 500);
  }

  function sendReport() {
    clearTimeout(reportTimer);
    reportTimer = null;
    // A post that was still loading may have turned out to be fine.
    const [items, dropped] = [[], []];
    for (const entry of unsent) {
      if (marksOf(entry.post).includes(entry.item.name)) items.push(entry.item);
      else dropped.push(entry);
    }
    for (const { post, item } of dropped) reported.get(post).delete(item.name);
    unsent = [];
    items.push(...takenAds.splice(0));
    if (items.length) send({ type: "hidden", items });
    study();
  }

  // ---- Ads taken out of Facebook's data -------------------------------------

  // content/ads.js runs in Facebook's own world and takes ads out of its data before they
  // are drawn. It hears from here which ad switches are on, and tells what it took. Ads
  // the server had already drawn stay in the data, so they are found here by who placed
  // them and their place in the feed, and hidden like any other post.
  const AD_KINDS = ["sponsored", "video-ads", "market-ads", "search-ads", "sidebar-ads"];
  const AD_WHY = {
    sponsored: "Ad, taken out before it loaded",
    "video-ads": "Video ad, taken out before it loaded",
    "market-ads": "Marketplace ad, taken out before it loaded",
    "search-ads": "Search ad, taken out before it loaded",
    "sidebar-ads": "Sidebar ad, taken out before it loaded",
  };
  const DRAWN_MS = 60000; // How long a drawn ad is looked for after Facebook sends it.
  let adsTold = null;
  // ads.js from before version 10, still in a tab opened then, talks under the old name.
  const AD_TALK = ["sieve", "scrolluma"];
  let adsHere = false;
  let adsTaken = 0; // This visit, for the report.
  const adsPaused = new Set();
  let takenAds = []; // For the next report.
  let drawnAds = []; // { kind, place, name, page, at }

  function tellAds() {
    const detail = AD_KINDS.filter((kind) => isOn(kind)).join(" ");
    if (detail === adsTold) return;
    adsTold = detail;
    for (const name of AD_TALK) document.dispatchEvent(new CustomEvent(`${name}:ads`, { detail }));
  }

  const shortText = (value, length) => (typeof value === "string" ? value.slice(0, length) : "");

  function onAdsFound(event) {
    let found;
    try {
      found = JSON.parse(event.detail);
    } catch {
      return; // Anything on the page can send this event, so only well-formed news counts.
    }
    if (!found || typeof found !== "object") return;
    const known = (item) => item !== null && typeof item === "object" && AD_KINDS.includes(item.kind);
    const removed = Array.isArray(found.removed) ? found.removed.filter(known) : [];
    adsTaken += removed.length;
    for (const item of removed) {
      const [advertiser, words] = [shortText(item.name, 80), shortText(item.text, 100)];
      takenAds.push({
        name: item.kind,
        why: item.breaks ? "Ad breaks taken out of a video" : AD_WHY[item.kind],
        text: advertiser && words ? `${advertiser}: ${words}` : advertiser || words,
        silent: item.breaks === true, // Counted, but the same video would fill the list.
      });
    }
    for (const sign of Array.isArray(found.paused) ? found.paused : []) adsPaused.add(shortText(sign, 20));
    // Marketplace cards have no author to find them by. checkLayout finds those by their link.
    const drawn = (Array.isArray(found.drawn) ? found.drawn : [])
      .filter((item) => known(item) && item.kind !== "market-ads" && shortText(item.name, 200));
    for (const item of drawn) {
      drawnAds.push({ kind: item.kind, place: Number(item.place) || 0, name: detect.clean(item.name), page: location.pathname, at: performance.now() });
    }
    if (drawn.length) hideDrawnAds();
    if (takenAds.length) reportTimer ??= setTimeout(sendReport, 500);
  }

  function hideDrawnAds() {
    const now = performance.now();
    drawnAds = drawnAds.filter((ad) => ad.page === location.pathname && now - ad.at < DRAWN_MS);
    if (!drawnAds.length) return;
    const posts = detect.allPosts().map((post) => ({ post, author: detect.author(post), place: Number(post.getAttribute("aria-posinset")) || 0 }));
    for (const ad of [...drawnAds]) {
      const theirs = posts.filter(({ author }) => author?.name === ad.name);
      const match = theirs.find(({ place }) => place === ad.place) ?? theirs.find(({ place }) => !place || Math.abs(place - ad.place) <= 2);
      if (!match) continue; // Not drawn yet.
      drawnAds.splice(drawnAds.indexOf(ad), 1);
      if (!isOn(ad.kind) || allowed.has(match.author.key)) continue;
      mark(match.post, ad.kind);
      report(match.post, { name: ad.kind, why: "Ad the page was drawn with", author: match.author, text: detect.snippet(match.post) });
    }
  }

  // ---- Topics --------------------------------------------------------------

  const TOPIC_MARKS = ["unwanted", "others", "unfollowed", "faded", "wanted", "match", "thinking"];
  let taste = null;
  let classify = null; // By words alone.
  let findHints = null; // Also weak signs, for the AI to weigh.
  let learned = {};
  let looks = new WeakMap(); // post -> what it is about, until its content changes

  function setTaste() {
    const { want, avoid, others, strictness } = state.settings.topics;
    const kinds = (list) => list.filter((id) => id.startsWith("kind:")).map((id) => id.slice(5));
    const subjects = (list) => list.filter((id) => !id.startsWith("kind:"));
    taste = {
      others: want.length ? others : "show",
      wantTopics: subjects(want), wantKinds: kinds(want),
      avoidTopics: subjects(avoid), avoidKinds: kinds(avoid),
    };
    const own = [...want, ...avoid].filter((id) => id.startsWith("own:"));
    if (own.join() !== ownTopics.join()) forgetThoughts(); // The AI wasn't asked about these.
    ownTopics = own;
    const options = { trust: state.trust, learned, own };
    classify = topicEngine.createClassifier({ ...options, strictness });
    findHints = topicEngine.createClassifier({ ...options, strictness: "eager" });
    looks = new WeakMap();
  }

  function lookAt(post) {
    const { fields, kinds } = detect.subject(post);
    const thought = ask(fields);
    const key = JSON.stringify([fields, kinds, thought && (thought.answer ? "read" : "reading")]);
    const before = looks.get(post);
    if (before?.key === key) return before;
    const byWords = classify(fields);
    let topics = byWords;
    if (thought?.answer) {
      topics = topicEngine.combine(findHints(fields), thought.answer, state.settings.topics.strictness);
    } else if (thought && before?.thought?.answer) {
      topics = before.topics; // More text has loaded. The old answer will do until the new one is here.
    }
    const look = { key, fields, kinds, thought, byWords, topics };
    looks.set(post, look);
    return look;
  }

  // What to do with a post: null, or { name: the mark, why, clues, topic }.
  function judge(post, author) {
    if (isOn("follow") && followed.has(follow.keyOf(author?.key ?? ""))) return { name: "wanted" };
    const verdict = isOn("topics") ? judgeTopic(post) : null;
    const { rest } = state.settings.follow;
    if (!isOn("follow") || rest === "show" || (verdict && verdict.name !== "faded")) return verdict;
    return rest === "hide" ? { name: "unfollowed", why: "Not by a page in Checking link", clues: [] } : { name: "faded" };
  }

  function judgeTopic(post) {
    const look = lookAt(post);
    const verdict = decide(look);
    const { thought } = look;
    if (!thought || thought.answer || performance.now() - thought.askedAt >= PATIENCE_MS) return verdict;
    // The AI has yet to answer, so don't report anything, and don't show a post
    // that may have to go.
    thought.posts.add(post);
    if (["unwanted", "others"].includes(verdict?.name)) return { name: verdict.name };
    const mayHide = taste.avoidTopics.length || ["topics", "all"].includes(taste.others);
    return mayHide ? { name: "thinking" } : verdict;
  }

  function decide({ topics, kinds }) {
    const explain = (name, why, topic) => ({
      name, why, clues: topic?.clues ?? [],
      topic: topic && !topic.id.startsWith("own:") ? { id: topic.id, label: SIEVE.tasteName(topic.id) } : null,
    });

    const unwanted = topics.find(({ id }) => taste.avoidTopics.includes(id));
    if (unwanted) {
      const reasons = unwanted.words.slice(0, 3);
      if (unwanted.chance) reasons.push(`AI ${Math.round(unwanted.chance * 100)}% sure`);
      return explain("unwanted", `${SIEVE.tasteName(unwanted.id)}: ${reasons.join(", ")}`, unwanted);
    }
    const badKind = kinds.find((kind) => taste.avoidKinds.includes(kind));
    if (badKind) return explain("unwanted", `Kind of post: ${SIEVE.tasteName(`kind:${badKind}`)}`);

    const { wantTopics, wantKinds, others } = taste;
    if (!wantTopics.length && !wantKinds.length) return null;
    const rightTopic = !wantTopics.length || topics.some(({ id }) => wantTopics.includes(id));
    const rightKind = !wantKinds.length || kinds.some((kind) => wantKinds.includes(kind));
    if (rightTopic && rightKind) return { name: others === "show" ? "wanted" : "match" };
    if (others === "show") return null;
    if (others === "fade") return { name: "faded" };
    if (!rightKind) return explain("others", "Not a kind of post you picked");
    if (topics.length) return explain("others", `About ${SIEVE.tasteName(topics[0].id)}, not what you picked`, topics[0]);
    return others === "all" ? explain("others", "Not about anything you picked") : null;
  }

  // ---- The AI --------------------------------------------------------------

  // The model in ai/ reads each post once. What it says is kept here by text:
  // { askedAt, posts, done, finish, answer }, where answer is null until it comes.
  let thoughts = new Map();
  let ownTopics = [];
  let questions = [];
  let isAsking = false;
  let restUntil = 0;

  function forgetThoughts() {
    for (const thought of thoughts.values()) thought.finish();
    thoughts = new Map();
    questions = [];
  }

  // Null if there is nothing to ask, or nobody.
  function ask(fields) {
    const text = fields
      .filter(({ sureOnly }) => !sureOnly)
      .map(({ text }) => text.replace(/^may be an? [\w ]{0,30}? of /i, ""))
      .filter(Boolean).join(". ").slice(0, 600);
    if (!state.settings.ai || text.split(" ").length < 2) return null;
    const known = thoughts.get(text);
    if (known) return known;
    if (performance.now() < restUntil) return null;
    if (thoughts.size >= 1000) thoughts.delete(thoughts.keys().next().value);
    const thought = { askedAt: performance.now(), posts: new Set(), answer: null };
    thought.done = new Promise((resolve) => { thought.finish = resolve; });
    thoughts.set(text, thought);
    questions.push(text);
    setTimeout(sendQuestions);
    setTimeout(() => thought.answer || recheck([thought]), PATIENCE_MS);
    return thought;
  }

  function recheck(answered) {
    const posts = new Set(answered.flatMap(({ posts }) => [...posts]));
    checkPosts([...posts].filter((post) => post.isConnected));
  }

  // A few at a time, so the first posts on the page are never kept waiting.
  async function sendQuestions() {
    if (isAsking || !questions.length) return;
    isAsking = true;
    const texts = questions.splice(0, 6);
    const asked = thoughts;
    let reply = null;
    try {
      reply = await chrome.runtime.sendMessage({ type: "think", texts, own: ownTopics });
    } catch {
      // Sieve was updated or removed. stop() follows with the next message.
    }
    isAsking = false;
    const answered = texts.map((text) => asked.get(text)).filter(Boolean);
    if (reply?.ok) {
      const { answers, wordWeight } = reply.result;
      texts.forEach((text, i) => {
        const thought = asked.get(text);
        if (thought) thought.answer = { ...answers[i], wordWeight };
      });
    } else {
      restUntil = performance.now() + REST_MS;
      for (const text of [...texts, ...questions]) {
        asked.get(text)?.finish();
        asked.delete(text);
      }
      questions = [];
    }
    for (const thought of answered) thought.finish();
    if (asked === thoughts) recheck(answered);
    sendQuestions();
  }

  // Waits until the AI has read these posts, but not for long.
  function letAiRead(posts, limit) {
    const reading = posts.map((post) => lookAt(post).thought?.done);
    return Promise.race([Promise.all(reading), new Promise((resolve) => setTimeout(resolve, limit))]);
  }

  // The engine also learns: names and words that keep coming up with a topic.
  const toStudy = new Set();
  const studied = new WeakSet();

  function study() {
    const lessons = [];
    for (const post of toStudy) {
      const { fields, byWords } = lookAt(post);
      const lesson = topicEngine.lesson(fields[0].text, byWords);
      if (!lesson) continue;
      studied.add(post);
      lessons.push({ hash: detect.hash(fields[0].text), ...lesson });
    }
    toStudy.clear();
    if (lessons.length) send({ type: "study", lessons });
  }

  // With "hide everything else", a feed without a match would load forever. After
  // enough misses in a row, hide what follows, which also hides the load trigger.
  let seekFrom = null; // Where the user said "keep looking".

  function limitSeeking() {
    const isSeeking = (isOn("topics") && ["topics", "all"].includes(taste.others)) ||
      (isOn("follow") && state.settings.follow.rest === "hide");
    if (!isSeeking || !isHome()) return;
    const posts = detect.allPosts();
    let first = posts.length;
    while (first > 0 && posts[first - 1] !== seekFrom && !posts[first - 1].getClientRects().length) first--;
    const misses = posts.length - first;
    const feed = feedElement(posts);
    if (misses < SEEK_LIMIT || !feed) return;
    const children = [...feed.children];
    const rest = children.slice(children.findIndex((child) => child.contains(posts[first])));
    const isNew = !document.querySelector('[data-sieve-mark~="seek-stop"]');
    for (const child of rest) mark(child, "seek-stop");
    if (!isNew) return;
    picker.toast(`No match in the last ${misses} posts, so Sieve stopped loading more.`, {
      label: "Keep looking",
      run() {
        seekFrom = detect.allPosts().at(-1);
        unmarkAll("seek-stop");
      },
    });
  }

  // For the popup: what the posts on the page are about.
  async function feedTopics() {
    const posts = detect.allPosts();
    await letAiRead(posts, 4000);
    const counts = {};
    let unclear = 0;
    for (const post of posts) {
      const { topics } = lookAt(post);
      if (!topics.length) unclear++;
      for (const { id } of topics) counts[id] = (counts[id] ?? 0) + 1;
    }
    return { isHome: isHome(), total: posts.length, unclear, counts };
  }

  // ---- Posts ---------------------------------------------------------------

  const checkedAt = new WeakMap();
  const waiting = new Set();
  let waitTimer = null;

  function checkPosts(posts) {
    if (isOn("home-feed") && isHome()) return; // Nobody sees them anyway.
    const checks = Object.entries(detect.postChecks).filter(([name]) => isOn(name));
    const picked = new Set(picks.filter(({ type }) => type === "author").map(({ key }) => key));
    const judging = isOn("topics", "follow") && isHome();
    // Read everything first and write after, so the page is laid out only once.
    const found = [];
    const outdated = [];
    for (const post of posts) {
      checkedAt.set(post, performance.now());
      const author = detect.author(post);
      if (isOn("meta-ai-posts")) {
        for (const button of detect.metaAiButtons(post)) found.push([button, "meta-ai-posts"]);
      }
      const marks = marksOf(post);
      const describe = (verdict) => ({ ...verdict, author, text: detect.snippet(post) });
      // With the whole text, so the AI can learn if the user says it was wrong.
      const describeTopic = (verdict) => ({ ...describe(verdict), full: lookAt(post).fields[0].text.slice(0, 600) });
      const isAllowed = allowed.has(author?.key);

      // Topics go by text, not layout, so they can change their mind when the
      // rest of a post loads.
      const verdict = judging && !isAllowed ? judge(post, author) : null;
      for (const name of TOPIC_MARKS) {
        if (name !== verdict?.name && marks.includes(name)) outdated.push([post, name]);
      }
      if (verdict) found.push([post, verdict.name, verdict.why && describeTopic(verdict)]);
      if (judging && isOn("topics") && !studied.has(post)) toStudy.add(post);

      if (isAllowed) continue;
      if (picked.has(author?.key)) found.push([post, "author"]);
      for (const [name, check] of checks) {
        // Marks stay once set: a hidden post has no layout, so checking it again
        // could give a different answer and make it flicker.
        const verdict = marks.includes(name) ? null : check(post);
        if (verdict) found.push([post, name, describe({ name, ...verdict })]);
      }
    }
    for (const [post, name] of outdated) setMarks(post, marksOf(post).filter((m) => m !== name));
    for (const [element, name, item] of found) {
      mark(element, name);
      if (item) report(element, item);
    }
    if (toStudy.size) reportTimer ??= setTimeout(sendReport, 500);
    if (drawnAds.length) hideDrawnAds();
    limitSeeking();
  }

  // New posts are checked at once, before they are painted, so an ad never
  // flashes by. Posts that keep changing are checked again now and then.
  function queuePosts(posts) {
    const now = performance.now();
    const ready = [];
    for (const post of posts) {
      if (now - (checkedAt.get(post) ?? -Infinity) >= RECHECK_MS) ready.push(post);
      else waiting.add(post);
    }
    if (ready.length) checkPosts(ready);
    if (waiting.size) {
      waitTimer ??= setTimeout(() => {
        waitTimer = null;
        const posts = [...waiting].filter((post) => post.isConnected);
        waiting.clear();
        checkPosts(posts);
      }, RECHECK_MS);
    }
  }

  // ---- The rest of the page ------------------------------------------------

  // Hiding posts one by one leaves Facebook's "load more" trigger on screen, so
  // it would keep fetching forever. Hide the element that holds all of them.
  function feedElement(posts) {
    let node = posts[0]?.parentElement;
    while (node && !posts.every((post) => node.contains(post))) node = node.parentElement;
    return !node || node.matches('[role="main"]') || node.querySelector('[role="main"]') ? null : node;
  }

  function markFeed() {
    const posts = detect.allPosts();
    const node = feedElement(posts);
    if (!node) return;
    // The composer and stories are regions too. Never hide those with the feed.
    const holdsOtherSections = [...node.querySelectorAll('[role="region"]')].some(
      (region) => !posts.some((post) => post.contains(region)),
    );
    if (!holdsOtherSections) mark(node, "home-feed");
  }

  function showFollowed() {
    const { settings, follows, opened } = state;
    if (!isOn("follow") || !settings.follow.panel || !isHome() || pause) return followPanel.hide();
    followPanel.update(feedElement(detect.allPosts()), follows, {
      onSend: send, opened, onOpen: (key) => send({ type: "open", key }),
    });
  }

  // The user's number, from what Facebook writes in its own page. The search code
  // with: needs it. It is only stored on this computer.
  let isMeKnown = false;
  function learnMe() {
    if (isMeKnown || !state.follows.length) return;
    for (const { textContent } of document.scripts) {
      const id = textContent.match(/"USER_ID":"([1-9]\d*)"/)?.[1];
      if (!id) continue;
      isMeKnown = true;
      if (id !== state.me) send({ type: "me", id });
      return;
    }
  }

  // Whose own page this is, unless it is a part of it such as their photos.
  const ownPage = () => (follow.partOf(location) ? null : follow.parse(location.href).key);

  function showTimeline() {
    const key = isOn("follow") && ownPage();
    const isChecked = key && followed.has(key);
    if (!isChecked) timelineBar.hide();
    const rest = isChecked && timelineBar.show(key, showTimeline);
    if (!rest) return unmarkAll("beside");
    for (const element of rest) mark(element, "beside");
  }

  let layoutTimer = null;

  function checkLayout() {
    clearTimeout(layoutTimer);
    layoutTimer = null;
    showFollowed();
    showTimeline();
    if (isHome()) {
      learnMe();
      const adopted = detect.adoptPosts();
      if (adopted.length) checkPosts(adopted);
      if (isOn("home-feed")) markFeed();
      if (isOn("sidebar-ads", "contacts")) {
        const sections = detect.sidebarSections();
        for (const kind of ["sidebar-ads", "contacts"]) {
          markOnly(new Set(sections.filter((s) => s.kind === kind).map((s) => s.element)), kind);
        }
      }
    }
    if (isOn("market-ads") && location.pathname.startsWith("/marketplace")) {
      const cards = detect.marketAds();
      markOnly(cards, "market-ads");
      for (const card of cards) report(card, { name: "market-ads", why: "Marketplace ad" });
    }
    if (isOn("meta-ai-search")) {
      markOnly(detect.metaAiItems('[role="banner"], [role="search"], [role="listbox"]'), "meta-ai-search");
    }
    if (isOn("meta-ai-sidebar")) {
      markOnly(detect.metaAiItems('[role="navigation"], [role="complementary"]'), "meta-ai-sidebar");
    }
    const blocks = picks.filter(({ type }) => type === "block");
    if (blocks.length) markOnly(picker.findBlocks(blocks), "block");
  }

  // ---- Keeping up with Facebook --------------------------------------------

  function updatePage() {
    const page = isHome() ? "home" : "other";
    if (root.dataset.sievePage !== page) root.dataset.sievePage = page;
  }

  function onMutations(records) {
    updatePage(); // Facebook changes pages without reloading.
    if (isIdle()) return;
    const posts = new Set();
    let layoutChanged = picks.some(({ type }) => type === "block");
    for (const { target, addedNodes } of records) {
      const post = target.isConnected && detect.postOf(target);
      if (post) {
        posts.add(post);
        continue;
      }
      layoutChanged = true;
      for (const node of addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE || !node.isConnected) continue;
        if (detect.isPost(node)) posts.add(node);
        for (const inner of detect.allPosts(node)) posts.add(inner);
      }
    }
    if (posts.size) queuePosts(posts);
    // Facebook swaps the cover while it loads. Right now is before it is painted.
    if (records.some(({ target }) => timelineBar.isAround(target))) showTimeline();
    if (layoutChanged) layoutTimer ??= setTimeout(checkLayout, LAYOUT_MS);
  }

  // ---- Feed time -----------------------------------------------------------

  function tick() {
    const { settings, usage } = state;
    const isReading =
      settings.limit > 0 && settings.enabled && isHome() && !isOn("home-feed") &&
      document.visibilityState === "visible" && document.hasFocus();
    if (isReading) send({ type: "spent", seconds: TICK_SECONDS });
    if (SIEVE.feedPause(settings, usage) !== pause) apply();
    checkHealth();
  }

  // Once per visit, look whether Sieve can still read the page. Give it time to
  // load before calling something missing.
  let healthChecks = 0;
  let isHealthKnown = false;

  // Only the plain home feed says anything about Facebook's look.
  const canJudgeHealth = () =>
    state.settings.enabled && isHome() && !isOn("home-feed") && !state.opened && navigator.onLine;
  const missingIn = ({ checks }) => checks.filter(({ isVital, ok }) => isVital && !ok).map(({ label }) => label);

  function checkHealth() {
    if (isHealthKnown || !canJudgeHealth() || document.visibilityState !== "visible") return;
    const { checks, repaired } = detect.checkup();
    const missing = missingIn({ checks });
    if (missing.length && ++healthChecks < 4) return;
    isHealthKnown = true;
    send({ type: "health", missing, repaired });
  }

  function announcePause() {
    const { limit, hours, on } = state.settings;
    if (!isHome() || on["home-feed"]) return;
    if (pause === "hours") {
      picker.toast(`Quiet hours. Your feed is back at ${hours.to}.`);
    } else {
      picker.toast(`That was today's ${limit} minutes of feed.`, {
        label: "5 more minutes",
        run: () => send({ type: "moreTime", seconds: 300, limit }),
      });
    }
  }

  // ---- Applying changes ----------------------------------------------------

  function apply() {
    const { settings } = state;
    const before = pause;
    pause = SIEVE.feedPause(settings, state.usage);
    active = new Set(SIEVE.activeIds(settings));
    if (pause) active.add("home-feed");
    if (settings.enabled && state.words.length) active.add("muted");
    if (settings.enabled && (settings.topics.want.length || settings.topics.avoid.length)) active.add("topics");
    if (settings.enabled && state.follows.length) active.add("follow");
    picks = settings.enabled ? state.picks : [];
    root.dataset.sieve = [...active].join(" ");
    root.toggleAttribute("data-sieve-picks", picks.length > 0);
    tellAds();
    if (!isIdle()) {
      checkPosts(detect.allPosts());
      checkLayout();
    } else {
      followPanel.hide();
      showTimeline();
    }
    if (pause && pause !== before) announcePause();
  }

  const onStored = {
    settings(value) {
      state.settings = { ...SIEVE.defaults, ...value };
      seekFrom = null;
      unmarkAll("seek-stop");
      setTaste();
    },
    picks(value = []) {
      state.picks = value;
      unmarkAll("author");
      unmarkAll("block");
    },
    words(value = []) {
      state.words = value;
      detect.setWords(value);
      unmarkAll("muted");
    },
    allowed(value = []) {
      state.allowed = value;
      allowed = new Set(value.map(({ key }) => key));
      for (const post of detect.allPosts()) {
        if (allowed.has(detect.author(post)?.key)) setMarks(post, []);
      }
    },
    trust(value = {}) {
      state.trust = value;
      detect.setTrust(value); // For new posts only.
      setTaste();
    },
    vocab(value) {
      const next = SIEVE.learnedWords(value);
      if (JSON.stringify(next) === JSON.stringify(learned)) return;
      learned = next;
      // Posts already looked at keep their verdict, so nothing vanishes mid-read.
      const before = looks;
      setTaste();
      looks = before;
    },
    usage: (value) => { state.usage = value; },
    follows(value = []) {
      state.follows = value;
      followed = new Set(value.flatMap(({ key, aliases = [] }) => [key, ...aliases]));
    },
    opened: (value = null) => { state.opened = value; },
    me: (value = null) => { state.me = value; },
    corrections() {
      forgetThoughts(); // Similar posts may now get another answer.
      looks = new WeakMap();
    },
  };

  function onStorageChange(changes) {
    const keys = Object.keys(changes).filter((key) => key in onStored);
    for (const key of keys) onStored[key](changes[key].newValue);
    if (keys.some((key) => !["usage", "trust", "vocab", "corrections"].includes(key))) apply();
    else if (keys.some((key) => ["trust", "corrections"].includes(key)) && isOn("topics")) checkPosts(detect.allPosts());
    else if (keys.includes("usage") && SIEVE.feedPause(state.settings, state.usage) !== pause) apply();
  }

  // ---- Point and hide ------------------------------------------------------

  let rightClick = null;
  const onRightClick = ({ clientX, clientY }) => { rightClick = [clientX, clientY]; };

  async function addPick(rule, element) {
    const pick = { ...rule, id: crypto.randomUUID() };
    const isPost = detect.isPost(element);
    send({ type: "addPick", pick, clues: isPost ? detect.cluesOf(element) : [] });
    const undo = { label: "Undo", run: () => send({ type: "removePick", id: pick.id }) };
    // Hiding one post is often about its topic, so offer to hide that as well.
    if (isPost) await letAiRead([element], 1000);
    const topic = isPost && lookAt(element).topics.find(({ id }) => !id.startsWith("own:"))?.id;
    if (!topic || state.settings.topics.avoid.includes(topic)) return picker.toast(`Hidden: ${pick.label}`, undo);
    const name = SIEVE.tasteName(topic);
    picker.toast(`Hidden: ${pick.label}`, undo, {
      label: `Hide all ${name}`,
      run() {
        send({ type: "avoidTopic", id: topic });
        picker.toast(`${name} is now hidden from your home feed.`, {
          label: "Undo",
          run: () => send({ type: "avoidTopic", id: topic, undo: true }),
        });
      },
    });
  }

  // For the report: what should be happening here. No names, links or words.
  function describeState() {
    const { settings, follows, opened } = state;
    return [
      `Turned on: ${settings.enabled ? "yes" : "no"}`,
      `Hiding: ${[...active].join(" ") || "nothing"}`,
      `Checked pages: ${follows.length}, open in the feed: ${opened ? followPanel.state() : "no"}`,
      `Ad blocker in Facebook's data: ${adsHere ? `running, ${adsTaken} taken out this visit` : "not running"}` +
        (adsPaused.size ? `, paused for: ${[...adsPaused].join(" ")}` : ""),
    ].join("\n");
  }

  function onMessage(message, _sender, respond) {
    if (message.type === "pick") {
      picker.start(addPick, message.atPointer ? rightClick : null);
      respond({ started: true });
    }
    if (message.type === "showPage") {
      followPanel.ask(message.key, message.part);
      showFollowed();
    }
    if (message.type === "hello") respond({ isRunning: true });
    if (message.type === "checkup") {
      const found = detect.checkup();
      // A check-up by hand on the home feed counts too, so it can take the icon's warning away.
      const isHealthy = canJudgeHealth() && !missingIn(found).length;
      if (canJudgeHealth()) {
        isHealthKnown = true;
        send({ type: "health", missing: missingIn(found), repaired: found.repaired });
      }
      respond({ isHome: isHome(), isHealthy, ...found, report: `${describeState()}\n${found.report}` });
    }
    if (message.type === "topics") {
      feedTopics().then(respond);
      return true; // The answer comes later.
    }
  }

  // ---- Start and stop ------------------------------------------------------

  // The extension was called Nirob until version 9 and Scrolluma until version 10. A
  // copy from then, in a tab that is still open, only listens to its own name and
  // leaves its marks on the page.
  function stepOverOldNames() {
    for (const name of ["nirob", "scrolluma"]) {
      root.dispatchEvent(new Event(`${name}:replace`));
      for (const element of document.querySelectorAll(`${name}-follow, ${name}-timeline, ${name}-layer`)) element.remove();
      const marks = ["", "-mark", "-post", "-page", "-beside", "-picks"].map((part) => `[data-${name}${part}]`);
      for (const element of document.querySelectorAll(marks.join(", "))) {
        for (const key of Object.keys(element.dataset)) if (key.startsWith(name)) delete element.dataset[key];
      }
    }
  }

  // Only one copy may run. After an update, background.js adds the new copy to
  // open tabs, and this event tells the old one to step aside.
  root.dispatchEvent(new Event("sieve:replace"));
  stepOverOldNames();
  root.addEventListener("sieve:replace", stop, { once: true });

  const observer = new MutationObserver(onMutations);
  const ticker = setInterval(tick, TICK_SECONDS * 1000);

  function stop() {
    observer.disconnect();
    clearInterval(ticker);
    for (const timer of [waitTimer, layoutTimer, reportTimer]) clearTimeout(timer);
    removeEventListener("pagehide", sendReport);
    removeEventListener("contextmenu", onRightClick, true);
    for (const name of AD_TALK) {
      document.removeEventListener(`${name}:ads-found`, onAdsFound);
      document.removeEventListener(`${name}:ads-here`, onAdsHere);
    }
    picker.close();
    followPanel.hide();
    timelineBar.hide();
    try {
      chrome.storage.onChanged.removeListener(onStorageChange);
      chrome.runtime.onMessage.removeListener(onMessage);
    } catch {
      // Already cut off from Chrome, which removed them for us.
    }
  }

  const onAdsHere = () => { adsHere = true; };

  updatePage();
  for (const name of AD_TALK) {
    document.addEventListener(`${name}:ads-found`, onAdsFound);
    document.addEventListener(`${name}:ads-here`, onAdsHere);
  }
  addEventListener("pagehide", sendReport);
  addEventListener("contextmenu", onRightClick, true);
  chrome.storage.onChanged.addListener(onStorageChange);
  chrome.runtime.onMessage.addListener(onMessage);
  observer.observe(root, { childList: true, subtree: true });

  Promise.all([
    chrome.storage.sync.get("settings"),
    chrome.storage.local.get(["picks", "words", "allowed", "trust", "usage", "vocab", "corrections", "follows", "opened", "me"]),
  ]).then(([synced, local]) => {
    const stored = { ...local, ...synced };
    state.trust = stored.trust ?? {};
    for (const [key, read] of Object.entries(onStored)) read(stored[key]);
    apply();
  });
})();
