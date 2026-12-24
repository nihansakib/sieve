// The ad blocker's data side (content/ads.js), run in a separate JavaScript world the way
// Chrome runs it in Facebook's page. The shapes below are Facebook's, as seen live in
// late 2026; the posts in them are made up.
// Run with: node tests/ads.test.mjs
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../content/ads.js", import.meta.url), "utf8");
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: Boolean(ok), detail });
const same = (name, got, want) => check(name, isDeepStrictEqual(got, want), `got ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`);
const plainCopy = (value) => JSON.parse(JSON.stringify(value)); // Out of the other world's arrays.
const settle = () => new Promise((done) => setTimeout(done, 80));

// A stand-in for the browser's XMLHttpRequest: the body arrives in parts. Each world gets
// its own, as each window has its own.
const makeRequest = () => class FakeRequest {
  open(method, url) { this.url = url; this.body = ""; this.readyState = 1; this.responseType = ""; }
  send() { this.readyState = 2; }
  arrive(part, done = false) { this.body += part; this.readyState = done ? 4 : 3; }
  get responseText() { return this.body; }
  get response() { return this.responseType === "json" ? JSON.parse(this.body) : this.body; }
};

function load(path = "/", before = "") {
  const document = new EventTarget();
  const context = vm.createContext({
    document, location: { pathname: path, href: `https://www.facebook.com${path}` },
    CustomEvent, EventTarget, TextEncoder, URL, URLSearchParams, setTimeout, XMLHttpRequest: makeRequest(),
  });
  vm.runInContext("globalThis.window = globalThis;" + before, context);
  vm.runInContext(SOURCE, context);
  const json = vm.runInContext("JSON", context); // The world's own, as the page sees it.
  const found = [];
  document.addEventListener("sieve:ads-found", (event) => found.push(JSON.parse(event.detail)));
  return {
    context, json, found,
    parse: (value) => JSON.parse(JSON.stringify(json.parse(typeof value === "string" ? value : JSON.stringify(value)))),
    say: (kinds) => document.dispatchEvent(new CustomEvent("sieve:ads", { detail: kinds })),
    removed: () => found.flatMap((report) => report.removed),
    drawn: () => found.flatMap((report) => report.drawn),
  };
}

const sha = (text) => createHash("sha256").update(text).digest("hex");
const category = (postId, place) => ({ enc: sha(sha(postId) + place), cat: null });
const story = (id, extra = {}) => ({ __typename: "Story", post_id: id, id: `S:${id}`, th_dat_spo: null, actors: [{ __typename: "User", name: `Friend ${id}` }], message: { text: `Post ${id}` }, ...extra });
const feed = (...edges) => ({ data: { viewer: { news_feed: { edges } } }, extensions: { is_final: true } });
const edge = (node, cursor = `c${node.post_id}`, more = {}) => ({ node, cursor, cat_sensitive: category(node.post_id, 1), ...more });
const AD_DATA = { __typename: "SposnoredDaat", ad_id: "6100", client_token: "t" };
const LABEL = { comet_sections: { context_layout: { story: { comet_sections: { metadata: [{ __typename: "CometFeedStoryAudienceStrategy" }, { __typename: "CometStorySponsoredLabelStrategy" }] } } } } };
const adStory = (id, extra) => story(id, { actors: [{ __typename: "Page", name: "Shoe Shop" }], message: { text: "New shoes are here, 50% off" }, ...extra });

// ---- The decoy and other things that must stay ---------------------------------

{
  const { parse, found } = load();
  const decoys = [
    { node: { s: { __typename: "SponsoredData" } } },
    { node: { th_dat_spo: { __typename: "SponsoredData", ad_id: "1" }, ...LABEL }, cursor: "x" },
    { node: { sponsored_data: { ad_id: "1" } }, cursor: "y", cat_sensitive: { enc: null, cat: "SPONSORED" } },
  ];
  for (const [i, decoy] of decoys.entries()) same(`Facebook's decoy ${i + 1} comes back whole`, parse(decoy), decoy);
  const plain = feed(edge(story("1")), edge(story("2")));
  same("a feed without ads is untouched", parse(plain), plain);
  const shared = feed(edge(story("3", { attached_story: adStory("4", { th_dat_spo: AD_DATA, ...LABEL }) })));
  same("a friend sharing an ad keeps the post", parse(shared), shared);
  same("a reviver's result is left as it was", JSON.parse(JSON.stringify(load().json.parse(JSON.stringify(feed(edge(adStory("5", { th_dat_spo: AD_DATA })))), (k, v) => v))).data.viewer.news_feed.edges[0].node.post_id, "5");
  let error = null;
  try { load().json.parse("{bad"); } catch (e) { error = e; }
  check("broken JSON still throws a SyntaxError", error?.name === "SyntaxError");
  await settle();
  same("nothing was reported for them", found.flatMap((r) => r.removed), []);
}

// ---- Posts in the feed ---------------------------------------------------------

{
  const { parse, removed } = load();
  const answer = parse(feed(edge(story("1")), edge(adStory("2", { th_dat_spo: AD_DATA })), edge(story("3"))));
  const edges = answer.data.viewer.news_feed.edges;
  same("an ad's story leaves the feed", edges.map((e) => e.node?.post_id ?? null), ["1", null, "3"]);
  same("its edge keeps the cursor, so the feed still pages", edges[1].cursor, "c2");
  await settle();
  same("it is reported with who placed it", removed(), [{ kind: "sponsored", id: "2", name: "Shoe Shop", text: "New shoes are here, 50% off" }]);
}

{
  const { parse } = load();
  const ids = (doc) => parse(doc).data.viewer.news_feed.edges.map((e) => e.node?.post_id ?? null);
  same("ad data under each of Facebook's field names", ["sponsored_data", "th_dat_spo", "pso_tad_rens", "qrz_ctx_seg"].map((field) => ids(feed(edge(adStory("9", { [field]: { ad_id: "1" } })))))[0], [null]);
  for (const field of ["sponsored_data", "th_dat_spo", "pso_tad_rens", "qrz_ctx_seg"]) {
    same(`ad data under ${field}`, ids(feed(edge(story("1")), edge(adStory("9", { [field]: { ad_id: "1" } })))), ["1", null]);
  }
  same("ad data under a name Facebook hasn't used yet", ids(feed(edge(adStory("9", { zq_new_name: AD_DATA })), edge(story("1")))), [null, "1"]);
  same("an advertiser label id under a new name", ids(feed(edge(adStory("9", { zq_new_name: { lbl_adv_iden: "77" } })))), [null]);
  same("the Sponsored label alone", ids(feed(edge(story("1")), edge(adStory("9", LABEL)))), ["1", null]);
  same("Facebook's own plain category", ids(feed(edge(adStory("9"), "c9", { cat_sensitive: { enc: null, cat: "SPONSORED" } }))), [null]);
  same("the older category field", ids(feed(edge(adStory("9"), "c9", { category: "SPONSORED" }))), [null]);
  same("the hashed category", ids(feed(edge(story("1")), edge(adStory("9"), "c9", { cat_sensitive: category("9", 5) }))), ["1", null]);
  same("a hashed category for another post id is no ad", ids(feed(edge(adStory("9"), "c9", { cat_sensitive: category("8", 5) }))), ["9"]);
  same("a reel row's plain category is no ad", ids(feed(edge(story("1"), "c1", { cat_sensitive: { enc: null, cat: "FB_SHORTS" } }))), ["1"]);
}

{
  // A streamed part of the feed: one edge, with its place as a path.
  const { parse } = load();
  const part = { label: "CometNewsFeed_viewer$stream$CometNewsFeed_viewer_news_feed", path: ["viewer", "news_feed", "edges", 4], data: edge(adStory("9", { pso_tad_rens: AD_DATA })), extensions: {} };
  same("an ad streamed in on its own loses its story", "node" in parse(part).data, false);
}

// ---- Data the page was drawn from ---------------------------------------------

{
  const { parse, removed, drawn } = load();
  const inline = { require: [["ScheduledServerJS", "handle", null, [{ __bbox: { require: [
    ["RelayPrefetchedStreamCache", "next", [], ["adp_CometNewsFeedQuery", { __bbox: { complete: false, result: feed(edge(story("1")), edge(adStory("2", { th_dat_spo: AD_DATA }))) } }]],
    ["RelayPrefetchedStreamCache", "next", [], ["adp_CometNewsFeedQuery", { __bbox: { complete: true, result: { path: ["viewer", "news_feed", "edges", 2], data: edge(adStory("3", { th_dat_spo: AD_DATA })), extensions: {} } } }]],
  ] } }]]] };
  const after = parse(inline);
  const first = after.require[0][3][0].__bbox.require[0][3][1].__bbox.result.data.viewer.news_feed.edges;
  const later = after.require[0][3][0].__bbox.require[1][3][1].__bbox.result.data;
  same("an ad the server drew stays in its data", first.map((e) => e.node.post_id), ["1", "2"]);
  same("an ad streamed in after it is taken out", "node" in later, false);
  await settle();
  same("the drawn ad is reported with its place, for the page to hide", drawn(), [{ kind: "sponsored", id: "2", place: 2, name: "Shoe Shop", text: "New shoes are here, 50% off" }]);
  same("the streamed one as taken out", removed().map((r) => r.id), ["3"]);
  same("a fetched answer in a box of one key isn't drawn", "node" in parse({ q7z: feed(edge(adStory("4", { th_dat_spo: AD_DATA }))) }).q7z.data.viewer.news_feed.edges[0], false);
}

// ---- The rest of Facebook ----------------------------------------------------

{
  const { parse, removed } = load();
  const column = { data: { viewer: { auxColumnUnits: { nodes: [
    { __typename: "AdsSideFeedUnit", id: "side1", ads: { nodes: [{ sponsored_data: { ad_id: "1" } }] } },
    { __typename: "FriendingRequestsSideFeedUnit", id: "side2" },
    { __typename: "RenamedUnit", id: "side3", item_collection: { nodes: [{ sponsored_data: { ad_id: "5" } }] } },
  ] }, sdieFede: { paneTiles: [{ __typename: "AdsSideFeedUnit", id: "side4" }, { __typename: "BirthdaysUnit", id: "side5" }] } } }, extensions: {} };
  const after = parse(column).data.viewer;
  same("the right column keeps everything but its ads", after.auxColumnUnits.nodes.map((n) => n.id), ["side2"]);
  same("also in its renamed list", after.sdieFede.paneTiles.map((n) => n.id), ["side5"]);

  const market = { data: { viewer: { marketplace_feed_stories: { edges: [
    { node: { __typename: "MarketplaceFeedListingStoryObject", id: "m1" }, cursor: "1" },
    { node: { __typename: "MarketplaceFeedAdStory", id: "m2" }, cursor: "2" },
  ] }, upsell_stories: [{ __typename: "MarketplaceFeedAdStory", id: "m3" }, { __typename: "MarketplaceUpsell", id: "m4" }] } }, extensions: {} };
  const shop = parse(market).data.viewer;
  same("Marketplace ads leave the grid", shop.marketplace_feed_stories.edges.map((e) => e.node?.id ?? null), ["m1", null]);
  same("and the lists beside it", shop.upsell_stories.map((s) => s.id), ["m4"]);

  const search = { data: { serpResponse: { results: { edges: [
    { node: { __typename: "SearchRenderable", role: "TOP_PUBLIC_POSTS" }, rendering_strategy: { view_model: { story: story("1") } } },
    { node: { __typename: "SearchRenderable", role: "SEARCH_ADS" }, rendering_strategy: { view_model: { story: adStory("2") } } },
  ] } } }, extensions: {} };
  const results = parse(search).data.serpResponse.results.edges;
  same("a search ad goes with its story", results.map((e) => Object.keys(e).sort().join()), ["node,rendering_strategy", ""]);

  const video = { data: { video: { id: "v1", instream_video_ad_breaks_comet: { mid_rolls: [{ offset: 60 }], pre_roll: null } } }, extensions: {} };
  same("the ad breaks inside a video are cancelled", parse(video).data.video.instream_video_ad_breaks_comet, null);
  const fetched = { data: { video: { id: "v2", scrubber: { instream_video_ad_breaks: [{ ad: 1 }], post_roll_ad_break: { ad: 2 } } } }, extensions: {} };
  same("and the ads fetched for a break", parse(fetched).data.video.scrubber, { instream_video_ad_breaks: [], post_roll_ad_break: null });
  await settle();
  same("each is reported under its own switch", removed().map((r) => r.kind), ["sidebar-ads", "sidebar-ads", "sidebar-ads", "market-ads", "market-ads", "search-ads", "video-ads", "video-ads"]);
}

{
  const { parse, removed } = load("/reel/123");
  const reels = { data: { viewer: { video_feed_unit_feed: { edges: [{ node: adStory("7", { sponsored_data: { __typename: "SposnoredDaat", ad_attachment_type: "video_ad" } }), cursor: "r" }] } } }, extensions: {} };
  same("an ad between reels is taken out", "node" in parse(reels).data.viewer.video_feed_unit_feed.edges[0], false);
  await settle();
  same("under the video switch", removed().map((r) => r.kind), ["video-ads"]);
}

// ---- Switches -----------------------------------------------------------------

{
  const { parse, say } = load();
  const mixed = () => ({ data: { viewer: { news_feed: { edges: [edge(adStory("1", { th_dat_spo: AD_DATA }))] },
    marketplace: { edges: [{ node: { __typename: "MarketplaceFeedAdStory", id: "m" }, cursor: "m" }] } } }, extensions: {} });
  const left = (doc) => [doc.data.viewer.news_feed.edges[0].node?.post_id ?? null, doc.data.viewer.marketplace.edges[0].node?.id ?? null];
  say("");
  same("with every ad switch off, nothing is touched", left(parse(mixed())), ["1", "m"]);
  say("sponsored");
  same("feed ads only", left(parse(mixed())), [null, "m"]);
  say("market-ads sponsored");
  same("both", left(parse(mixed())), [null, null]);
  say("");
  same("Facebook's own switches stay too", parse({ v9k2mt7q: true, keep: 1 }), { v9k2mt7q: true, keep: 1 });
  say("sponsored");
  same("Facebook's ad blocker checks are switched off", parse({ v9k2mt7q: true, q9k7m2x: { a: 1 }, ubzald07: 0, keep: 1 }), { keep: 1 });
}

// ---- The guard against a renamed field on ordinary posts ----------------------

{
  const { parse, found } = load();
  // Facebook starts sending a field the blocker reads on every post. Only that sign says ad.
  const page = Array.from({ length: 20 }, (_, i) => edge(story(String(i), { pso_tad_rens: { ad_id: "x" } })));
  const left = parse(feed(...page)).data.viewer.news_feed.edges.filter((e) => e.node).length;
  check("the guard stops a sign that would empty the feed", left >= 7, `${left} of 20 left`);
  const more = parse(feed(...Array.from({ length: 5 }, (_, i) => edge(story(`n${i}`, { pso_tad_rens: { ad_id: "x" } })))));
  same("and keeps it stopped on this page", more.data.viewer.news_feed.edges.filter((e) => e.node).length, 5);
  const sure = parse(feed(edge(adStory("real", { pso_tad_rens: AD_DATA }), "cr", { cat_sensitive: category("real", 5) })));
  same("an ad two signs agree on still goes", sure.data.viewer.news_feed.edges[0].node, undefined);
  await settle();
  same("the pause is reported", found.flatMap((r) => r.paused), ["data"]);
}

// ---- Looking native ---------------------------------------------------------------

{
  const { context } = load();
  const run = (code) => vm.runInContext(code, context);
  same("JSON.parse prints as native code", run("JSON.parse.toString()"), "function parse() { [native code] }");
  same("so does toString itself", run("Function.prototype.toString.toString()"), "function toString() { [native code] }");
  same("and through call", run("Function.prototype.toString.call(JSON.parse)"), "function parse() { [native code] }");
  same("name, length and no prototype, as native", plainCopy(run("[JSON.parse.name, JSON.parse.length, 'prototype' in JSON.parse]")), ["parse", 2, false]);
  same("the property is as it was", plainCopy(run("Object.entries(Object.getOwnPropertyDescriptor(JSON, 'parse')).filter(([k]) => k !== 'value')")), [["writable", true], ["enumerable", false], ["configurable", true]]);
  same("other functions print as before", run("(function own(a) { return a; }).toString()"), "function own(a) { return a; }");
  const getter = run("Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseText').get");
  same("the request's getter keeps its name", getter.name, "get responseText");
  let error = null;
  try { run("Function.prototype.toString.call({})"); } catch (e) { error = e; }
  check("toString still refuses what isn't a function", error?.name === "TypeError");
  // Loading it twice, as after an update, hooks nothing twice.
  vm.runInContext(SOURCE, context);
  same("a second copy steps aside", run("JSON.parse.toString()"), "function parse() { [native code] }");
}

// ---- Answers fetched with XMLHttpRequest ----------------------------------------

{
  const { context, removed } = load();
  const run = (code) => vm.runInContext(code, context);
  const request = run("new XMLHttpRequest()");
  request.open("POST", "/api/graphql/");
  request.send("fb_api_req_friendly_name=CometNewsFeedPaginationQuery&variables=%7B%7D");
  const lines = [feed(edge(story("1"))), { path: ["viewer", "news_feed", "edges", 1], data: edge(adStory("2", { th_dat_spo: AD_DATA })), extensions: {} },
    { path: ["viewer", "news_feed", "edges", 2], data: edge(story("3")), extensions: {} }].map((doc) => JSON.stringify(doc));
  const body = lines.join("\r\n") + "\r\n";
  const reads = [];
  for (let at = 0; at < body.length; at += 97) {
    request.arrive(body.slice(at, at + 97), at + 97 >= body.length);
    reads.push(request.responseText);
  }
  check("what the page reads only ever grows", reads.every((read, i) => i === 0 || read.startsWith(reads[i - 1])));
  const final = reads.at(-1).split("\r\n").filter(Boolean).map((line) => JSON.parse(line));
  same("every line arrives", final.length, 3);
  same("the ad's line lost its story", "node" in final[1].data, false);
  same("the other lines are byte for byte as sent", [reads.at(-1).split("\r\n")[0], reads.at(-1).split("\r\n")[2]], [lines[0], lines[2]]);
  same("response says the same as responseText", request.response, request.responseText);
  await settle();
  same("it is reported once, though the page parses it again", (run(`JSON.parse(${JSON.stringify(JSON.stringify(final[1]))})`), await settle(), removed().map((r) => r.id)), ["2"]);

  const other = run("new XMLHttpRequest()");
  other.open("GET", "/ajax/bz");
  other.arrive(lines[1], true);
  same("other addresses are left alone", other.responseText, lines[1]);
  const json = run("new XMLHttpRequest()");
  json.open("POST", "https://www.facebook.com/api/graphql/");
  json.responseType = "json";
  json.arrive(lines[1], true);
  same("a JSON answer is cleaned too", "node" in json.response.data, false);
}

// ---- Speed ----------------------------------------------------------------------

{
  const { json } = load();
  const big = JSON.stringify(feed(...Array.from({ length: 400 }, (_, i) => edge(story(String(i), { comet_sections: { content: { story: { message: { text: "word ".repeat(400) } } } } })))));
  const small = JSON.stringify({ a: 1, b: "two", c: [3] });
  // The best of five rounds, so another program on the computer doesn't decide it.
  const time = (parse, text, times) => Math.min(...[1, 2, 3, 4, 5].map(() => {
    const start = performance.now();
    for (let i = 0; i < times; i++) parse(text);
    return (performance.now() - start) / times;
  }));
  const plain = vm.runInContext("JSON", vm.createContext({}));
  const native = (text) => plain.parse(text);
  const hooked = (text) => json.parse(text);
  time(hooked, big, 5); time(native, big, 5);
  const [bigNative, bigHooked] = [time(native, big, 20), time(hooked, big, 20)];
  const [smallNative, smallHooked] = [time(native, small, 30000), time(hooked, small, 30000)];
  console.log(`speed: a ${(big.length / 1e6).toFixed(1)} MB feed page ${bigNative.toFixed(2)} -> ${bigHooked.toFixed(2)} ms, a small call ${(smallNative * 1e3).toFixed(2)} -> ${(smallHooked * 1e3).toFixed(2)} µs`);
  // About 1.6 times on a quiet computer. Other tests running beside it can make it more.
  check("a big feed page costs at most three plain parses", bigHooked < bigNative * 3 + 1, `${bigHooked.toFixed(2)} vs ${bigNative.toFixed(2)} ms`);
  check("a small call stays under 2 µs", smallHooked < 0.002, `${(smallHooked * 1e3).toFixed(2)} µs`);
}

// ---- After an update -------------------------------------------------------------

{
  // A copy from before the update keeps the page, also one from when the extension was
  // called Scrolluma. Two copies would both take apart every answer.
  for (const name of ["sieve", "scrolluma"]) {
    const { context } = load("/", `window[Symbol.for("${name}.ads")] = true; globalThis.before = JSON.parse;`);
    same(`a copy already there as ${name} keeps the page`, vm.runInContext("JSON.parse === before", context), true);
  }
  const { context } = load("/", "globalThis.before = JSON.parse;");
  same("a page without a copy gets one", vm.runInContext("JSON.parse === before", context), false);
}

const failed = results.filter((r) => !r.ok);
for (const { name, detail } of failed) console.log(`FAIL ${name}\n    ${detail}`);
console.log(`${results.length - failed.length}/${results.length} ad checks passed`);
process.exit(failed.length ? 1 : 0);
