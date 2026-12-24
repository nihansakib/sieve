// Takes Facebook's ads out of its data before Facebook draws them.
//
// This file runs in Facebook's own world (manifest "world": "MAIN"), before any of
// Facebook's scripts, because that is where the data is: every answer passes through
// JSON.parse, and fetched ones through XMLHttpRequest first. It keeps nothing, sends
// nothing anywhere, and talks to content.js through two events on the document:
//   sieve:ads        content.js says which ad switches are on, as "sponsored video-ads ..."
//   sieve:ads-found  this file says what it took out, as JSON
// Until content.js has said anything, every ad switch counts as on, as it is by default.
//
// How Facebook marks an ad in its data (seen live October to December 2026, as tracked by
// SysAdminDoc's facebook-ublock-filters and HushFacebookWeb, both MIT):
//   posts         a story carrying ad data under a field Facebook renames every few weeks
//                 (sponsored_data, th_dat_spo, pso_tad_rens, qrz_ctx_seg), typed SponsoredData
//                 or the misspelt SposnoredDaat; the "Sponsored" label section
//                 (CometStorySponsoredLabelStrategy); or the feed's own category for the
//                 edge, SPONSORED, plain or hashed with the post's id
//   right column  an AdsSideFeedUnit in the column's list of boxes
//   Marketplace   a MarketplaceFeedAdStory
//   search        a result whose role ends in _ADS
//   video         the ad breaks planned inside a video (instream_video_ad_breaks...)
// An ad's story is taken off its edge, which keeps its cursor, so Facebook can still load
// the next page of the feed.
//
// Facebook looks for ad blockers. It parses a decoy of bare objects carrying ad fields and
// checks they come back whole, so only real records (objects with a __typename) are ever
// touched. It checks that JSON.parse still prints as native code, and it takes a fresh
// JSON.parse from a new blank frame, so those frames get the same hooks. Its switches come
// in <script id="envjson">, and the ones the filter list names are taken out.
(() => {
  // Already here, from before an update. Until version 10 that copy went by the old
  // name, Scrolluma, and content.js still talks to it under that name.
  const KEY = Symbol.for("sieve.ads");
  if (window[KEY] || window[Symbol.for("scrolluma.ads")]) return;
  Object.defineProperty(window, KEY, { value: true });

  const KINDS = ["sponsored", "sidebar-ads", "video-ads", "market-ads", "search-ads"];
  const AD_FIELDS = ["sponsored_data", "th_dat_spo", "pso_tad_rens", "qrz_ctx_seg"];
  const AD_TYPES = new Set(["SponsoredData", "SposnoredDaat"]);
  const LABEL = "CometStorySponsoredLabelStrategy";
  const SIDE_AD = "AdsSideFeedUnit";
  const MARKET_AD = "MarketplaceFeedAdStory";
  const GHL_SWITCHES = [
    "v9k2mt7q", "d3hf9km2", "r4wt7kmj", "p9fk3wmn", "w6jt4rnq", "k7q3nv9d", "z2ht6xqp", "r7c2m9xk",
    "b3xk8fqm", "q4v7nx3k", "m8r3kp6w", "t5nd8vqc", "x8kf2pw6", "c6mw9qtk", "j6dw4ztx", "w8kq3zmt",
    "b7xr2qnf", "f2yq8vnd", "h4npx7qw", "n5tq2wjb", "k8pq2mnb", "q9k7m2x", "ubzald07",
  ];
  // A document without any of these can't hold an ad or a switch, and is left as it is.
  // That is nearly every call, so it costs one search of the text.
  const MARKERS = new RegExp([
    `"(?:${AD_FIELDS.join("|")})":\\s*\\{`,
    `"(?:${[...AD_TYPES, LABEL, SIDE_AD, MARKET_AD, "lbl_adv_iden", "SPONSORED", ...GHL_SWITCHES].join("|")})"`,
    '_ADS"',
    '"cat_sensitive":\\s*\\{\\s*"enc":\\s*"',
    '"instream_video_ad_breaks',
    '"post_roll_ad_break":\\s*\\{',
  ].join("|"));
  const LINE_LIMIT = 8 * 1024 * 1024; // Longer answers go through untouched, unread.
  // Once this many feed stories have come on a page, a sign of an ad that matches more than
  // this share of them, alone, is more likely Facebook putting a renamed field on ordinary
  // posts than a feed of ads. That sign then stops taking posts on this page.
  const GUARD_MIN = 12;
  const GUARD_SHARE = 0.6;

  // Taken now, before Facebook wraps any of them.
  const doc = document;
  const where = location;
  const MainEvent = CustomEvent;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const later = setTimeout.bind(window);
  const nativeStringify = JSON.stringify;

  let on = new Set(KINDS);
  doc.addEventListener("sieve:ads", (event) => {
    if (typeof event.detail !== "string") return;
    on = new Set(event.detail.split(" ").filter((kind) => KINDS.includes(kind)));
    dispatch.call(doc, new MainEvent("sieve:ads-here")); // So the report can say it runs.
  });

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const isRecord = (value) => isObject(value) && typeof value.__typename === "string";
  const isEdge = (value) => "node" in value && "cursor" in value;

  // ---- Telling an ad -------------------------------------------------------

  const isAdData = (value) =>
    isObject(value) && (AD_TYPES.has(value.__typename) || (typeof value.lbl_adv_iden === "string" && value.lbl_adv_iden !== ""));

  // Ad data on the story itself, under whatever name it has this month.
  function hasAdData(node) {
    for (const field of AD_FIELDS) if (node[field] != null) return true;
    for (const key in node) if (isAdData(node[key])) return true;
    return false;
  }

  // The "Sponsored" label anywhere in the story's own sections. A shared post and the
  // posts inside a story speak for themselves, so a friend sharing an ad is no ad.
  function hasLabel(node) {
    const stack = [node];
    while (stack.length) {
      const value = stack.pop();
      if (value.__typename === LABEL) return true;
      for (const key in value) {
        const child = value[key];
        if (child === null || typeof child !== "object" || key === "attached_story") continue;
        if (!Array.isArray(child) && isEdge(child)) continue;
        stack.push(child);
      }
    }
    return false;
  }

  // Facebook's category for a feed edge. On Home it comes hashed: the hex SHA-256 of the
  // hex SHA-256 of the post's id followed by the category's place in Facebook's list, which
  // is 5 for SPONSORED.
  const categories = new Map(); // hash -> whether it says SPONSORED, as each comes twice
  function isSponsoredCategory(edge) {
    if (edge.category === "SPONSORED") return true;
    const sensitive = edge.cat_sensitive;
    if (!isObject(sensitive)) return false;
    if (sensitive.cat === "SPONSORED") return true;
    const { enc } = sensitive;
    const id = edge.node?.post_id;
    if (typeof enc !== "string" || id == null) return false;
    let isAd = categories.get(enc);
    if (isAd === undefined) {
      if (categories.size > 4000) categories.clear();
      isAd = sha256(`${sha256(String(id))}5`) === enc;
      categories.set(enc, isAd);
    }
    return isAd;
  }

  const isSideAd = (value) =>
    isObject(value) &&
    (value.__typename === SIDE_AD ||
      ["item_collection", "ads"].some((key) => {
        const list = value[key]?.nodes;
        return Array.isArray(list) && list.some((item) => typeof item?.sponsored_data?.ad_id === "string");
      }));

  // What the page is, for an ad that only says it is an ad.
  function pageKind(query = "") {
    const path = where.pathname;
    if (/Video|Reel|Watch/.test(query) || /^\/(?:reel|reels|watch|videos?)(?:\/|$)|\/videos\//.test(path)) return "video-ads";
    if (/Search/.test(query) || /^\/search(?:\/|$)/.test(path)) return "search-ads";
    if (/Marketplace/.test(query) || /^\/marketplace(?:\/|$)/.test(path)) return "market-ads";
    return "sponsored";
  }

  // ---- The guard -------------------------------------------------------------

  const guard = { page: "", stories: new Set(), alone: { data: 0, label: 0, category: 0 }, paused: new Set() };

  function guardPage() {
    if (guard.page === where.pathname) return;
    guard.page = where.pathname;
    guard.stories.clear();
    guard.alone = { data: 0, label: 0, category: 0 };
    guard.paused.clear();
  }

  function countStory(edge) {
    const node = edge.node;
    const isStory = "cat_sensitive" in edge || "category" in edge || node?.__typename === "Story";
    if (isStory && "cursor" in edge && guard.stories.size < 5000) guard.stories.add(node?.post_id ?? node?.id ?? edge.cursor);
  }

  // Whether to take a story that one sign alone calls an ad.
  function trustAlone(sign, found) {
    if (guard.paused.has(sign)) return false;
    guard.alone[sign] += 1;
    const stories = guard.stories.size;
    if (stories >= GUARD_MIN && guard.alone[sign] > stories * GUARD_SHARE) {
      guard.paused.add(sign);
      found.paused.push(sign);
      return false;
    }
    return true;
  }

  // ---- Cleaning one document -------------------------------------------------

  // Who placed a story and the start of its text, for Sieve's list of what it hid.
  function describe(node) {
    let name = "";
    let text = "";
    const stack = [node];
    for (let seen = 0; stack.length && seen < 3000 && !(name && text); seen++) {
      const value = stack.pop();
      if (!name && Array.isArray(value.actors)) name = value.actors.find((actor) => typeof actor?.name === "string")?.name ?? "";
      if (!text && typeof value.message?.text === "string") text = value.message.text;
      for (const key in value) {
        const child = value[key];
        if (child !== null && typeof child === "object" && key !== "attached_story" && key !== "feedback") stack.push(child);
      }
    }
    return { name, text: text.replace(/\s+/g, " ").trim().slice(0, 100) };
  }

  const idOf = (node) => String(node.post_id ?? node.id ?? "");

  // Which switch an edge's ad belongs to, or null when it isn't one.
  function judge(edge, query, found, has) {
    const node = edge.node;
    if (!isRecord(node)) return null; // Bare objects are Facebook's decoy.
    if (node.__typename === MARKET_AD) return "market-ads";
    if (typeof node.role === "string" && node.role.endsWith("_ADS")) return "search-ads";
    const signs = [];
    if (hasAdData(node)) signs.push("data");
    if (isSponsoredCategory(edge)) signs.push("category");
    if (has.label && "cursor" in edge && signs.length < 2 && hasLabel(node)) signs.push("label");
    if (!signs.length) return null;
    if (signs.length === 1 && !trustAlone(signs[0], found)) return null;
    return pageKind(query);
  }

  // What a document's text says may be in it, so the rest is never looked for. One pass
  // over the text: each search of a big answer costs about as much as the whole pass, and
  // the words are picked to start with letters that are rare in Facebook's data.
  const HINT_OF = {
    SponsoredLabel: "label", AdsSideFeedUnit: "side", sponsored_data: "side",
    MarketplaceFeedAdStory: "market", instream_video_ad_breaks: "video", post_roll_ad_break: "video",
  };
  const HINTS = new RegExp(Object.keys(HINT_OF).join("|"), "g");
  function hints(text) {
    const has = { label: false, side: false, market: false, video: false };
    let left = 4;
    HINTS.lastIndex = 0;
    for (let match; left && (match = HINTS.exec(text)); ) {
      const name = HINT_OF[match[0]];
      if (!has[name]) {
        has[name] = true;
        left--;
      }
    }
    return has;
  }

  // Edits a parsed document in place and returns what it took out. fetched says it came
  // straight from the network. Otherwise it may be data the server already drew the page
  // from: React checks the page against it, so a story drawn that way is left in and
  // reported, and content.js hides it on the page instead.
  function clean(root, fetched, query = "", has = hints(nativeStringify(root))) {
    const found = { removed: [], drawn: [], paused: [] };
    if (!on.size) return found;
    if (isObject(root)) for (const key of GHL_SWITCHES) if (Object.hasOwn(root, key)) delete root[key];
    guardPage();

    // A fetched answer is {data, extensions}, sometimes wrapped once more in a box of one key.
    const box = isObject(root) && Object.keys(root).length === 1 ? Object.values(root)[0] : null;
    const isAnswer = (value) => isObject(value) && "data" in value && "extensions" in value;
    const answered = fetched || isAnswer(root) || isAnswer(box);
    const drawn = new Map(); // edge -> its place in the drawn feed
    const stack = [root];
    const drawnStack = [false]; // Beside it: whether each value is in data the page was drawn from.

    while (stack.length) {
      const value = stack.pop();
      const isDrawn = drawnStack.pop();
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i--) {
          const item = value[i];
          if (has.market && isRecord(item) && item.__typename === MARKET_AD && on.has("market-ads")) {
            value.splice(i, 1);
            found.removed.push({ kind: "market-ads", id: idOf(item), ...describe(item) });
          } else if (item !== null && typeof item === "object") {
            stack.push(item);
            drawnStack.push(isDrawn);
          }
        }
        continue;
      }

      if ("node" in value) {
        countStory(value);
        const kind = judge(value, query, found, has);
        if (kind && on.has(kind)) {
          const node = value.node;
          if (drawn.has(value)) {
            found.drawn.push({ kind, id: idOf(node), place: drawn.get(value), ...describe(node) });
          } else {
            found.removed.push({ kind, id: idOf(node), ...describe(node) });
            delete value.node;
            delete value.rendering_strategy; // A search ad keeps its story here too.
          }
          continue;
        }
        // Ads are edges of their own, never inside an ordinary post, except the breaks
        // planned inside its videos.
        if (value.node?.__typename === "Story" && !has.video && "cursor" in value) continue;
      }

      if (has.side && on.has("sidebar-ads")) {
        for (const list of ["nodes", "paneTiles"]) {
          const items = value[list];
          if (!Array.isArray(items) || !items.some(isSideAd)) continue;
          value[list] = items.filter((item) => !isSideAd(item));
          for (const item of items.filter(isSideAd)) found.removed.push({ kind: "sidebar-ads", id: String(item.id ?? ""), name: "", text: "" });
        }
      }

      if (has.video && on.has("video-ads")) {
        const breaks = value.instream_video_ad_breaks_comet;
        if (isObject(breaks) && ("mid_rolls" in breaks || "pre_roll" in breaks)) {
          value.instream_video_ad_breaks_comet = null;
          found.removed.push({ kind: "video-ads", id: `breaks:${value.id ?? ""}`, breaks: true });
        }
        if ("instream_video_ad_breaks" in value && "post_roll_ad_break" in value &&
          ((Array.isArray(value.instream_video_ad_breaks) && value.instream_video_ad_breaks.length) || isObject(value.post_roll_ad_break))) {
          value.instream_video_ad_breaks = [];
          value.post_roll_ad_break = null;
          found.removed.push({ kind: "video-ads", id: `breaks:${value.id ?? ""}`, breaks: true });
        }
      }

      // Inline data holds the answer the page was drawn from, with no path, and parts
      // streamed in after it, each with a path, which React draws itself.
      const drawsPage = !answered && value !== root && isObject(value.data) && "extensions" in value && !("path" in value);
      for (const key in value) {
        const child = value[key];
        if (child === null || typeof child !== "object") continue;
        const inDrawn = isDrawn || drawsPage;
        if (key === "edges" && Array.isArray(child)) {
          // The whole page of stories counts before any of them is judged.
          for (const edge of child) if (isObject(edge)) countStory(edge);
          if (inDrawn) {
            child.forEach((edge, i) => {
              if (isObject(edge) && "node" in edge && edge.node?.__typename !== "SearchRenderable") drawn.set(edge, i + 1);
            });
          }
        }
        stack.push(child);
        drawnStack.push(inDrawn);
      }
    }
    return found;
  }

  // ---- Telling content.js ----------------------------------------------------

  const seen = new Set(); // Each ad is counted once, however often its data comes.
  let pending = { removed: [], drawn: [], paused: [] };
  let flushTimer = 0;

  function note(found) {
    let isNew = found.paused.length > 0;
    for (const part of ["removed", "drawn"]) {
      for (const item of found[part]) {
        const key = `${part}|${item.kind}|${item.id}`;
        if (item.id && item.id !== "breaks:" && seen.has(key)) continue;
        if (seen.size > 5000) seen.clear();
        seen.add(key);
        pending[part].push(item);
        isNew = true;
      }
    }
    pending.paused.push(...found.paused);
    if (isNew && !flushTimer) flushTimer = later(flush, 50);
  }

  function flush() {
    flushTimer = 0;
    const detail = nativeStringify({ ...pending, page: where.pathname });
    pending = { removed: [], drawn: [], paused: [] };
    dispatch.call(doc, new MainEvent("sieve:ads-found", { detail }));
  }

  function tidy(value, text, fetched, query) {
    if (!on.size || value === null || typeof value !== "object" || text.length < 20 || !MARKERS.test(text)) return false;
    try {
      const found = clean(value, fetched, query, hints(text));
      note(found);
      return found.removed.length > 0;
    } catch {
      return false; // Facebook gets what it sent rather than nothing.
    }
  }

  // ---- Hooks -------------------------------------------------------------------

  const natives = new WeakMap(); // our function -> the native one it stands in for

  function replace(owner, name, value, kind = "value") {
    const before = Object.getOwnPropertyDescriptor(owner, name);
    if (!before) return;
    natives.set(value, before[kind]);
    Object.defineProperty(owner, name, { ...before, [kind]: value });
  }

  const getter = (name, get) => Object.getOwnPropertyDescriptor({ get [name]() { return get(this); } }, name).get;

  // A frame keeps its window object when it loads another page, so the mark goes on the
  // page's own window. Reading it throws for another site's frame, which is left alone.
  function install(win, isOwn = false) {
    try {
      if (!win || (!isOwn && win[KEY])) return;
      if (!isOwn) Object.defineProperty(win, KEY, { value: true });
      hookToString(win);
      hookParse(win);
      hookXhr(win);
      hookFrames(win);
    } catch {
      // A frame that went away or belongs to another site.
    }
  }

  // Our functions print the way the ones they replace do.
  function hookToString(win) {
    const nativeToString = win.Function.prototype.toString;
    const toString = {
      toString() {
        return nativeToString.call(natives.get(this) ?? this);
      },
    }.toString;
    replace(win.Function.prototype, "toString", toString);
  }

  function hookParse(win) {
    const nativeParse = win.JSON.parse;
    const parse = {
      parse(text, reviver) {
        const value = nativeParse.apply(this, arguments);
        // A reviver saw every value as it was built, so the result must stay as it was.
        if (reviver === undefined && typeof text === "string") tidy(value, text, false, "");
        return value;
      },
    }.parse;
    replace(win.JSON, "parse", parse);
  }

  // Facebook's GraphQL answers come in lines, one JSON document each, while the request is
  // still loading. Each finished line is cleaned once, and what the page reads only grows,
  // so its own place in the text stays right.
  function lineReader(parse, query) {
    let read = 0;
    let rest = "";
    let out = "";
    let isDone = false;

    function cleanLine(line) {
      const body = line.startsWith("for (;;);") ? line.slice(9) : line;
      const first = body.trimStart()[0];
      if ((first !== "{" && first !== "[") || line.length > LINE_LIMIT || !MARKERS.test(body)) return line;
      let value;
      try {
        value = parse(body);
      } catch {
        return line;
      }
      return tidy(value, body, true, query()) ? line.slice(0, line.length - body.length) + nativeStringify(value) : line;
    }

    return (raw, done) => {
      if (typeof raw !== "string") return raw;
      if (raw.length < read) { read = 0; rest = ""; out = ""; isDone = false; } // Sent again.
      if (raw.length > read) {
        rest += raw.slice(read);
        read = raw.length;
        const end = rest.lastIndexOf("\n");
        if (end >= 0) {
          out += rest.slice(0, end).split("\n").map((line) => {
            const cr = line.endsWith("\r") ? "\r" : "";
            return cleanLine(cr ? line.slice(0, -1) : line) + cr;
          }).join("\n") + "\n";
          rest = rest.slice(end + 1);
        }
        if (rest.length > LINE_LIMIT) { out += rest; rest = ""; }
      }
      if (done && !isDone) {
        isDone = true;
        if (rest) out += cleanLine(rest);
        rest = "";
      }
      return out;
    };
  }

  function friendlyName(body) {
    try {
      if (typeof body === "string") return body.includes("fb_api_req_friendly_name") ? new URLSearchParams(body).get("fb_api_req_friendly_name") ?? "" : "";
      return typeof body?.get === "function" ? String(body.get("fb_api_req_friendly_name") ?? "") : "";
    } catch {
      return "";
    }
  }

  function hookXhr(win) {
    const proto = win.XMLHttpRequest?.prototype;
    if (!proto) return;
    const nativeParse = natives.get(win.JSON.parse) ?? win.JSON.parse;
    const parse = (text) => nativeParse.call(win.JSON, text);
    const requests = new WeakMap(); // request -> { name, read }
    const tidied = new WeakSet();
    const { open, send } = proto;

    replace(proto, "open", {
      open(method, url) {
        try {
          requests.delete(this);
          if (/^\/api\/graphql\/?$/.test(new URL(String(url), where.href).pathname)) {
            const request = { name: "" };
            request.read = lineReader(parse, () => request.name);
            requests.set(this, request);
          }
        } catch {
          // An address the browser will refuse anyway.
        }
        return open.apply(this, arguments);
      },
    }.open);

    replace(proto, "send", {
      send(body) {
        const request = requests.get(this);
        if (request) request.name = friendlyName(body);
        return send.apply(this, arguments);
      },
    }.send);

    for (const name of ["responseText", "response"]) {
      const get = Object.getOwnPropertyDescriptor(proto, name)?.get;
      if (!get) continue;
      replace(proto, name, getter(name, (xhr) => {
        const raw = get.call(xhr);
        const request = requests.get(xhr);
        if (!request || !on.size) return raw;
        try {
          const type = xhr.responseType;
          if (type === "" || type === "text") return request.read(raw, xhr.readyState === 4);
          if (type === "json" && raw !== null && typeof raw === "object" && !tidied.has(raw)) {
            tidied.add(raw);
            tidy(raw, nativeStringify(raw), true, request.name);
          }
        } catch {
          // Facebook gets what the browser has.
        }
        return raw;
      }), "get");
    }
  }

  // A frame made by the page is checked as soon as anything reaches into it.
  function hookFrames(win) {
    const frame = win.HTMLIFrameElement?.prototype;
    if (!frame) return;
    const windowOf = Object.getOwnPropertyDescriptor(frame, "contentWindow")?.get;
    if (windowOf) {
      replace(frame, "contentWindow", getter("contentWindow", (element) => {
        const inner = windowOf.call(element);
        install(inner);
        return inner;
      }), "get");
    }
    const documentOf = Object.getOwnPropertyDescriptor(frame, "contentDocument")?.get;
    if (documentOf) {
      replace(frame, "contentDocument", getter("contentDocument", (element) => {
        const inner = documentOf.call(element);
        install(inner?.defaultView);
        return inner;
      }), "get");
    }
    const visit = (node) => {
      try {
        if (node?.nodeType !== 1 || !node.isConnected) return;
        if (node.localName === "iframe") install(windowOf?.call(node));
        else if (node.firstElementChild) for (const inner of node.getElementsByTagName("iframe")) install(windowOf?.call(inner));
      } catch {
        // Nothing to reach.
      }
    };
    const proto = win.Node.prototype;
    const { appendChild, insertBefore } = proto;
    replace(proto, "appendChild", {
      appendChild(node) {
        const result = appendChild.apply(this, arguments);
        visit(node);
        return result;
      },
    }.appendChild);
    replace(proto, "insertBefore", {
      insertBefore(node) {
        const result = insertBefore.apply(this, arguments);
        visit(node);
        return result;
      },
    }.insertBefore);
  }

  // ---- SHA-256, for Facebook's hashed feed categories ------------------------

  const K = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const encoder = new TextEncoder();
  const rotate = (x, n) => (x >>> n) | (x << (32 - n));
  const hex = (n) => (n >>> 0).toString(16).padStart(8, "0");
  const w = new Int32Array(64);
  let block = new Uint8Array(192);

  function sha256(text) {
    const bytes = /[^\x00-\x7f]/.test(text) ? encoder.encode(text) : null;
    const size = bytes ? bytes.length : text.length;
    const length = (size + 72) & ~63;
    if (block.length < length) block = new Uint8Array(length);
    const data = block;
    if (bytes) data.set(bytes);
    else for (let i = 0; i < size; i++) data[i] = text.charCodeAt(i);
    data[size] = 0x80;
    data.fill(0, size + 1, length);
    const bits = size * 8;
    data[length - 4] = bits >>> 24;
    data[length - 3] = bits >>> 16;
    data[length - 2] = bits >>> 8;
    data[length - 1] = bits;
    let [h0, h1, h2, h3, h4, h5, h6, h7] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    for (let at = 0; at < length; at += 64) {
      for (let i = 0; i < 16; i++) {
        const j = at + i * 4;
        w[i] = (data[j] << 24) | (data[j + 1] << 16) | (data[j + 2] << 8) | data[j + 3];
      }
      for (let i = 16; i < 64; i++) {
        const x = w[i - 15];
        const y = w[i - 2];
        w[i] = (w[i - 16] + (rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)) + w[i - 7] + (rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10))) | 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g;
        g = f;
        f = e;
        e = (d + t1) | 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0;
      h1 = (h1 + b) | 0;
      h2 = (h2 + c) | 0;
      h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0;
      h5 = (h5 + f) | 0;
      h6 = (h6 + g) | 0;
      h7 = (h7 + h) | 0;
    }
    return hex(h0) + hex(h1) + hex(h2) + hex(h3) + hex(h4) + hex(h5) + hex(h6) + hex(h7);
  }

  install(window, true);
})();
