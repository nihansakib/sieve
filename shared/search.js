// Search in the user's own words, or with short codes such as year:2023. Both become
// one of Facebook's own addresses, so they only find what Facebook shows the user
// anyway. Facebook doesn't document these addresses, so all of them are in this file.
SCROLLUMA.search = (() => {
  const FACEBOOK = "https://www.facebook.com";
  const FIRST_YEAR = 2004; // When Facebook began.
  const KINDS = ["posts", "photos", "videos", "people", "pages", "groups", "events", "places", "marketplace"];
  const WRITERS = {
    me: ["author_me", "you"],
    friends: ["author_friends_feed", "your friends"],
    groups: ["my_groups_and_pages_posts", "your groups and pages"],
    public: ["merged_public_posts", "anyone, public"],
  };
  // Parts of the user's own activity log.
  const MINE = {
    likes: ["LIKEDPOSTS", "Posts you liked or reacted to"],
    comments: ["COMMENTSCLUSTER", "Your comments, with the posts they are on"],
    activity: ["ALL", "Everything you did on Facebook"],
  };
  // Parts of somebody's page that open in the home feed.
  const SHOWN = { all: "All posts", tagged: "Tagged photos", photos: "Photos", reels: "Reels", about: "About" };
  const MAX_OWN = 30; // They are kept with the settings, which Chrome wants small.
  const MAX_LENGTH = 200;
  const DATES = ["year", "month", "day", "after", "before", "last"];
  const NAMES = ["in", "by", "on", "sort", "via", "tag", "my", "with", "min", "max", "city", ...Object.keys(SHOWN), ...DATES];
  const LISTED_DAYS = [1, 7, 30]; // What Marketplace can filter by.

  // From simple to advanced, as the popup lists them.
  const codes = (now = new Date()) => {
    const year = now.getFullYear();
    return [
      ["Shows everything", [
        ["all:name", "All posts of one page or profile, in your feed. A link works too"],
        ["all:eid", "Everything on Facebook with a word: posts, people, videos, groups"],
        ["tagged:name", "Photos somebody is tagged in, in your feed"],
        ["photos:name", "Their photos. reels: and about: work too"],
        ["!khela = cricket sort:new", "Makes your own code. Then !khela is enough"],
      ]],
      ["Beginner", [
        ["in:photos", "Photos. Also videos, people, pages, groups, events, places"],
        ["sort:new", "Newest first"],
        [`year:${year - 1}`, "From one year"],
        ["last:7", "From the last 7 days"],
        ["tag:eid", "Everything with one hashtag"],
      ]],
      ["Intermediate", [
        ["by:me", "Written by you"],
        ["by:friends", "Written by your friends"],
        ["by:groups", "From your groups and pages"],
        [`month:${year}-01`, "From one month"],
        [`day:${year}-01-31`, "From one day"],
        ["in:marketplace", "Things for sale. Goes with sort:new and last:7"],
        ["max:2000", "Marketplace: at most this price. min: works too"],
        ["city:dhaka", "Marketplace: in one city"],
      ]],
      ["Advanced", [
        ["on:name", "Only by one page or profile from your list"],
        [`after:${year - 3}-06`, "Since a year, month or day"],
        [`before:${year - 1}-03-15`, "Until a year, month or day"],
        ["via:google", "Public posts through Google, also without a login"],
        ["my:likes", "Posts you liked yourself"],
        ["my:comments", "Posts you commented on yourself"],
        ["with:name", "What you and somebody from your list share: posts, photos and comments"],
      ]],
    ];
  };

  const pad = (number) => String(number).padStart(2, "0");
  const dayText = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const daysAgo = (now, days) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);

  // The first and last day of "2023", "2023-05" or "2023-05-14".
  function readDate(text, now) {
    const [, year, month, day] = text.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/) ?? [];
    if (!year || year < FIRST_YEAR || year > now.getFullYear()) return null;
    const from = new Date(year, (month ?? 1) - 1, day ?? 1);
    const to = day ? from : month ? new Date(year, month, 0) : new Date(year, 11, 31);
    // JavaScript turns the 31st of April into the 1st of May.
    const isReal = (!month || from.getMonth() === month - 1) && (!day || from.getDate() === Number(day));
    return isReal ? { from: dayText(from), to: dayText(to), parts: [year, month, day].filter(Boolean).length } : null;
  }

  // ---- The user's own words ----------------------------------------------------

  const MONTHS = [
    "january|jan|জানুয়ারি|জানুয়ারি", "february|feb|ফেব্রুয়ারি|ফেব্রুয়ারি", "march|mar|মার্চ", "april|apr|এপ্রিল", "may|মে", "june|jun|জুন",
    "july|jul|জুলাই", "august|aug|আগস্ট", "september|sep|sept|সেপ্টেম্বর", "october|oct|অক্টোবর", "november|nov|নভেম্বর", "december|dec|ডিসেম্বর",
  ];
  const LAST = "(?:last|past|goto|gato|গত)";
  const THIS = "(?:this|ei|এই)";
  const WEEK = "(?:week|soptah[eo]?r?|shoptah[eo]?r?|সপ্তাহ(?:ে|ের)?)";
  const MONTH = "(?:month|mash?(?:er|e)?|মাস(?:ে|ের)?)";
  const YEAR = "(?:year|bochor(?:er|e)?|bosor(?:er|e)?|বছর(?:ে|ের)?)";
  const OF = "(?:\\s+(?:er|r|এর|sal|saler|সাল|সালের))?";
  const phrase = (text) => new RegExp(`(?<=^|\\s)${text}(?=\\s|$)`, "i");

  // Dates, in English, Bangla, or Bangla in Latin letters. The first that fits counts.
  const DATE_PHRASES = [
    [phrase(`${LAST}\\s+(\\d{1,4})\\s+(?:days?|din(?:er|e)?|দিন(?:ে|ের)?)`), ([, days]) => ({ last: days })],
    [phrase("(?:today|ajke|ajker|আজ|আজকে|আজকের)"), (_, now) => ({ day: dayText(now) })],
    [phrase("(?:yesterday|gotokal(?:er)?|gatokal(?:er)?|গতকাল(?:ের)?)"), (_, now) => ({ day: dayText(daysAgo(now, 1)) })],
    [phrase(`${LAST}\\s+${WEEK}`), () => ({ last: "7" })],
    [phrase(`${LAST}\\s+${MONTH}`), (_, now) => ({ month: dayText(new Date(now.getFullYear(), now.getMonth() - 1, 1)).slice(0, 7) })],
    [phrase(`${THIS}\\s+${MONTH}`), (_, now) => ({ month: dayText(now).slice(0, 7) })],
    [phrase(`${LAST}\\s+${YEAR}`), (_, now) => ({ year: String(now.getFullYear() - 1) })],
    [phrase(`${THIS}\\s+${YEAR}`), (_, now) => ({ year: String(now.getFullYear()) })],
    ...MONTHS.map((names, i) => [phrase(`(?:${names})\\s+(20\\d{2})${OF}`), ([, year]) => ({ month: `${year}-${pad(i + 1)}` })]),
    [phrase(`(20\\d{2})${OF}`), ([, year]) => ({ year })],
  ];
  const PRICE_PHRASES = [
    [phrase("(\\d+)\\s*(?:-|to|theke|থেকে)\\s*(\\d+)(?:\\s+(?:takar?|tk|টাকার?))?"), ([, min, max]) => ({ min, max })],
    [phrase("(?:under|below|max)\\s+(\\d+)(?:\\s+(?:takar?|tk|টাকার?))?"), ([, max]) => ({ max })],
    [phrase("(\\d+)(?:\\s+(?:takar?|tk|টাকার?))?(?:\\s*(?:er|r|এর|র))?\\s+(?:niche|modhye|moddhe|নিচে|মধ্যে)"), ([, max]) => ({ max })],
  ];
  // These are also ordinary words, so they only count at the end: "eid photos".
  const ENDINGS = [
    [phrase("(?:newest|latest|notun|new|নতুন|সর্বশেষ)$"), { sort: "new" }],
    [phrase("(?:photos?|pics?|chh?obi|ছবি)$"), { in: "photos" }],
    [phrase("(?:videos?|ভিডিও)$"), { in: "videos" }],
    [phrase("(?:groups?|গ্রুপ)$"), { in: "groups" }],
  ];
  const MARKET = phrase("(?:in\\s+)?(?:marketplace|মার্কেটপ্লেস)(?:\\s+(?:e|te|এ))?");
  const FRIENDS = phrase("(?:by\\s+)?(?:my\\s+friends|(?:amar\\s+)?bondhuder|(?:আমার\\s+)?বন্ধুদের)(?:\\s+(?:posts?|পোস্ট))?");
  const OWN = [
    [phrase("(?:my|amar|আমার)\\s+(?:likes?|liked\\s+posts?|লাইক)"), { my: "likes" }],
    [phrase("(?:my|amar|আমার)\\s+(?:comments?|কমেন্ট)"), { my: "comments" }],
    [phrase("(?:my|amar|আমার)\\s+(?:posts?|পোস্ট)"), { by: "me" }],
  ];

  // Turns what is plainly meant as a filter into codes. Written codes and words in
  // quotes stay as they are. Returns the words that are left, and the codes.
  function understand(words, written, { pages, now }) {
    const found = { ...written };
    const has = (...names) => names.some((name) => found[name]);
    const quoted = words.filter((word) => word.startsWith('"'));
    let text = words.filter((word) => !word.startsWith('"'))
      .map((word) => (/^[০-৯]+$/.test(word) ? word.replace(/./g, (digit) => "০১২৩৪৫৬৭৮৯".indexOf(digit)) : word)).join(" ");

    // The filter only counts if words to look for are left, so "2023" alone is a word.
    function take(pattern, toCodes, isWhole = false) {
      const match = text.match(pattern);
      const rest = match && text.replace(pattern, " ").replace(/\s+/g, " ").trim();
      if (!match || (!rest && !quoted.length && !isWhole)) return false;
      text = rest;
      Object.assign(found, typeof toCodes === "function" ? toCodes(match, now) : toCodes);
      return true;
    }

    if (!has("my", "by")) OWN.some(([pattern, code]) => take(pattern, code, Boolean(code.my)));
    if (has("my", "with", "tag", ...Object.keys(SHOWN))) return { words: [...quoted, ...text.split(" ").filter(Boolean)], found };
    if (!has("in", "on", "by")) take(MARKET, { in: "marketplace" });
    const isMarket = found.in?.toLowerCase() === "marketplace";
    if (isMarket && !has("min", "max")) PRICE_PHRASES.some(([pattern, toCodes]) => take(pattern, toCodes));
    if (!has("in", "on", "by")) take(FRIENDS, { by: "friends" });
    if (!has("in", "on", "by")) {
      for (const page of pages) {
        const names = [SCROLLUMA.follow.shortName(page), page.name?.split(" ")[0]].filter((name) => name?.length > 3);
        const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        if (names.length && take(phrase(`(?:${escaped.join("|")})(?:r|er|র|ের|'s|\\s+er|\\s+এর)?`), { on: page.key })) break;
      }
    }
    if (!has(...DATES) && (!has("in") || isMarket)) {
      // Marketplace only knows how many days ago.
      for (const [pattern, toCodes] of DATE_PHRASES.slice(0, isMarket ? 1 : undefined)) if (take(pattern, toCodes)) break;
    }
    // "eid 2023 video notun" has two of these.
    for (let i = 0; i < 2; i++) {
      for (const [pattern, code] of ENDINGS) {
        const isKind = Boolean(code.in);
        const clashes = isKind ? has("in", "on", "by", "sort", "via", ...DATES) : has("sort", "via") || (has("in") && !isMarket);
        if (!clashes && take(pattern, code)) break;
      }
    }
    return { words: [...quoted, ...text.split(" ").filter(Boolean)], found };
  }

  // ---- Addresses ---------------------------------------------------------------

  function findPage(text, pages) {
    const word = text.toLowerCase();
    const { key } = SCROLLUMA.follow.parse(text);
    return pages.find((page) => page.key === word || [page.key, ...(page.aliases ?? [])].includes(key)) ??
      pages.find((page) => page.name?.toLowerCase().replaceAll(" ", "").startsWith(word));
  }

  function readLink(text) {
    if (!/(facebook|fb)\.com\//i.test(text)) return null;
    const { error, ...page } = SCROLLUMA.follow.parse(text);
    return error ? null : page;
  }

  const numberOf = ({ key, aliases = [], id }) =>
    id ?? [key, ...aliases].map((address) => address.match(/^\/profile\.php\?id=(\d+)$/)?.[1]).find(Boolean);

  function filtersFor({ writer, author, from, to, isNewest }) {
    const filters = {};
    const add = (key, name, args = "") => (filters[`${key}:0`] = JSON.stringify({ name, args }));
    if (isNewest) add("recent_posts", "recent_posts");
    if (author) add("rp_author", "author", author);
    if (writer) add("rp_author", WRITERS[writer][0]);
    if (from) {
      const plain = (text, count) => text.split("-").slice(0, count).map(Number).join("-");
      const side = (name, text) => ({ [`${name}_year`]: plain(text, 1), [`${name}_month`]: plain(text, 2), [`${name}_day`]: plain(text, 3) });
      add("rp_creation_time", "creation_time", JSON.stringify({ ...side("start", from), ...side("end", to) }));
    }
    return Object.keys(filters).length ? btoa(JSON.stringify(filters)) : null;
  }

  // The days that are asked for: { from, to }, {} for any day, or { error }.
  function readDays(found, now) {
    if (!DATES.some((name) => found[name])) return {};
    let from = `${FIRST_YEAR}-01-01`;
    let to = dayText(now);
    const example = { year: "2023", month: "2023-05", day: "2023-05-14", after: "2023, 2023-05 or 2023-05-14", before: "2023, 2023-05 or 2023-05-14" };
    for (const [name, count] of [["year", 1], ["month", 2], ["day", 3], ["after", 0], ["before", 0]]) {
      if (!found[name]) continue;
      const date = readDate(found[name], now);
      if (!date || (count && date.parts !== count)) return { error: `${name}: needs a date such as ${example[name]}` };
      if (name !== "before" && date.from > from) from = date.from;
      if (name !== "after" && date.to < to) to = date.to;
    }
    if (found.last) {
      const days = Number(found.last);
      if (!Number.isInteger(days) || days < 1 || days > 9999) return { error: "last: needs a number of days, such as last:7" };
      const start = dayText(daysAgo(now, days));
      if (start > from) from = start;
    }
    return from > to ? { error: "These dates leave no day to search" } : { from, to };
  }

  function market(query, found) {
    const others = Object.keys(found).filter((name) => !["in", "min", "max", "city", "last", "sort"].includes(name));
    if (others.length) return { error: "in:marketplace works with min:, max:, city:, last: and sort: only" };
    const prices = { min: found.min, max: found.max };
    for (const [name, price] of Object.entries(prices)) if (price && !/^\d+$/.test(price)) return { error: `${name}: needs a price, such as ${name}:2000` };
    const days = found.last && LISTED_DAYS.find((days) => days >= Number(found.last));
    if (found.last && !(days && Number(found.last) > 0)) return { error: "In Marketplace, last: goes up to 30 days" };
    if (found.city && !/^[a-z0-9-]+$/i.test(found.city)) return { error: "city: needs one word in English, such as city:dhaka" };
    const params = new URLSearchParams({ query });
    if (found.min) params.set("minPrice", found.min);
    if (found.max) params.set("maxPrice", found.max);
    if (days) params.set("daysSinceListed", days);
    if (found.sort) params.set("sortBy", "creation_time_descend");
    const says = [
      `For sale: ${query}`, found.city && `in ${found.city}`, found.min && `from ${found.min}`, found.max && `up to ${found.max}`,
      days && `listed in the last ${days === 1 ? "day" : `${days} days`}`, found.sort && "newest first",
    ].filter(Boolean).join(", ");
    return { url: `${FACEBOOK}/marketplace/${found.city ? `${found.city.toLowerCase()}/` : ""}search/?${params}`, says };
  }

  // Takes a text apart into { words, found }, the words to look for and the codes, or { error }.
  function split(text, { pages = [], now = new Date() }) {
    const plain = [];
    const written = {};
    for (const token of text.match(/"[^"]*"?|\S+/g) ?? []) {
      const [, name, value] = token.match(/^([a-z]+):(.*)$/i) ?? [];
      const code = name?.toLowerCase();
      if (/^(likes?|liked|comments?|commented)$/.test(code)) {
        return { error: "Facebook shows nobody what somebody else liked or commented on. For your own, use my:likes or my:comments" };
      }
      if (!NAMES.includes(code)) plain.push(token);
      else if (!value) return { error: `Write something after ${name}:` };
      else if (written[code]) return { error: `Use ${name}: once` };
      else written[code] = value;
    }
    return understand(plain, written, { pages, now });
  }

  function describeDays(found, { from, to }) {
    const names = DATES.filter((name) => found[name]);
    if (!names.length) return null;
    if (from === to) return `on ${from}`;
    const [name] = names;
    if (names.length > 1) return `from ${from} to ${to}`;
    const starts = { year: "in", month: "in", after: "since", before: "until", last: "in the last" };
    return `${starts[name]} ${found[name]}${name === "last" ? " days" : ""}`;
  }

  // Returns { url, says } or { error }. `says` is the search in plain words.
  function build({ words, found, error: mistake }, { pages = [], me = null, now = new Date() }) {
    if (mistake) return { error: mistake };
    const query = words.join(" ");
    const isAlone = (name) => !words.length && Object.keys(found).every((other) => other === name);

    if (found.my) {
      const mine = MINE[found.my.toLowerCase()];
      if (!mine) return { error: `my: knows ${Object.keys(MINE).join(", ")}` };
      if (!isAlone("my")) return { error: "my: works alone, without other words" };
      return { url: `${FACEBOOK}/me/allactivity/?${new URLSearchParams({ activity_history: false, category_key: mine[0], manage_mode: false, should_load_landing_page: false })}`, says: mine[1] };
    }
    if (found.tag) {
      const tag = found.tag.replace(/^#/, "");
      if (!isAlone("tag")) return { error: "tag: works alone, without other words" };
      if (!/^[\p{L}\p{M}\p{N}_]+$/u.test(tag)) return { error: "tag: needs one word, such as tag:eid" };
      return { url: `${FACEBOOK}/hashtag/${encodeURIComponent(tag)}`, says: `Everything with #${tag}` };
    }
    const shown = Object.keys(SHOWN).find((name) => found[name]);
    if (shown) {
      const wanted = found[shown];
      const page = findPage(wanted, pages) ?? readLink(wanted);
      if (!page && shown === "all") {
        const { on, all, ...rest } = found;
        if (Object.keys(rest).length) return { error: "all: works with words only" };
        const query = [wanted, ...words].join(" ");
        return { url: `${FACEBOOK}/search/top/?${new URLSearchParams({ q: query })}`, says: `Everything with ${query}: posts, people, videos, groups and more` };
      }
      if (!page) return { error: `Check the link of ${wanted} first, or write ${shown}: with the link` };
      const name = SCROLLUMA.follow.nameOf(page);
      if (!isAlone(shown)) return { error: `${shown}:${wanted} works alone. To search their posts, use on:${wanted}` };
      const part = SHOWN[shown];
      const { url } = SCROLLUMA.follow.sections(page).find(({ label }) => label === part);
      return { url, page: { key: page.key, url: page.url }, part, says: `${shown === "about" ? "About" : `${part} of`} ${name}, in your feed` };
    }
    const wanted = found.with ?? found.on;
    const page = wanted && findPage(wanted, pages);
    if (wanted && !page) return { error: `Check the link of ${wanted} first, then ${found.with ? "with" : "on"}: finds it` };
    const name = page && SCROLLUMA.follow.nameOf(page);
    const number = page && numberOf(page);
    if (found.with) {
      if (!isAlone("with")) return { error: "with: works alone, without other words" };
      if (!number) return { error: `Open All posts of ${name} once, so Scrolluma learns its number` };
      if (!me) return { error: "Open your Facebook feed once while logged in, so Scrolluma knows who you are" };
      return { url: `${FACEBOOK}/friendship/${me}/${number}/`, says: `What you and ${name} share: posts, photos and comments` };
    }

    const kind = found.in?.toLowerCase() ?? "posts";
    if (!KINDS.includes(kind)) return { error: `in: knows ${KINDS.join(", ")}` };
    const writer = found.by?.toLowerCase();
    if (writer && !Object.hasOwn(WRITERS, writer)) return { error: `by: knows ${Object.keys(WRITERS).join(", ")}. For one page, use on:` };
    if (found.sort && found.sort.toLowerCase() !== "new") return { error: "sort: knows new" };
    if (found.via && found.via.toLowerCase() !== "google") return { error: "via: knows google" };
    if (!query) return { error: "Add a word to look for" };
    if (kind === "marketplace") return market(query, found);
    if (found.min || found.max || found.city) return { error: "min:, max: and city: work with in:marketplace only" };
    const { from, to, error } = readDays(found, now);
    if (error) return { error };

    const says = [
      `${kind[0].toUpperCase()}${kind.slice(1)} with ${query}`,
      page && `by ${name}`,
      writer && `by ${WRITERS[writer][1]}`,
      describeDays(found, { from, to }),
      found.sort && "newest first",
      found.via && "through Google",
    ].filter(Boolean).join(", ");

    if (found.via) {
      if (found.in || writer || found.sort) return { error: "via:google works with words, dates and on: only" };
      const site = `site:facebook.com${page ? new URL(page.url).pathname.replace("/profile.php", "") : ""}`;
      const dates = from ? ` after:${from} before:${to}` : "";
      return { url: `https://www.google.com/search?${new URLSearchParams({ q: `${query} ${site}${dates}` })}`, says };
    }
    if (page && (writer || kind !== "posts")) return { error: "on: works with posts, dates and sort: only" };
    // Facebook took these filters away from photos and videos in 2025.
    if (kind !== "posts" && (from || writer || found.sort)) return { error: "Dates, by: and sort: work with posts only" };
    if (page && !number) return { error: `Open All posts of ${name} once, so Scrolluma learns its number` };

    const params = new URLSearchParams({ q: query });
    const filters = filtersFor({ writer, author: number, from, to, isNewest: Boolean(found.sort) });
    if (filters) params.set("filters", filters);
    return { url: `${FACEBOOK}/search/${kind}/?${params}`, says };
  }

  // Puts in what the user's own code stands for: "!khela 2023".
  function expand(text, own) {
    const [, name, rest] = text.trim().match(/^!([\p{L}\p{M}\p{N}_]+)(.*)$/su) ?? [];
    if (!name) return { text };
    const code = name.toLowerCase();
    return Object.hasOwn(own, code) ? { text: `${own[code]}${rest}` } : { error: `You have no !${code} yet. Make it with !${code} = your search` };
  }

  // `me` is the user's own number, for with:, and `own` holds the user's own codes.
  // A search can also be { page, part } to show in the home feed, or { save } a code.
  function read(text, context = {}) {
    const { own = {} } = context;
    const [, name, meaning] = text.trim().match(/^!([\p{L}\p{M}\p{N}_]+)\s*=\s*(.*)$/su) ?? [];
    const { error, text: whole } = expand(name ? meaning : text, own);
    if (error) return { error };
    if (!name) return build(split(whole, context), context);
    const code = name.toLowerCase();
    if (!whole) return { error: `Write a search after !${code} =` };
    if (whole.length > MAX_LENGTH) return { error: "That is too long for a code" };
    if (!Object.hasOwn(own, code) && Object.keys(own).length >= MAX_OWN) return { error: `There is room for ${MAX_OWN} codes. Remove one first` };
    const { error: mistake, says } = build(split(whole, context), context);
    return mistake ? { error: mistake } : { save: { name: code, text: whole }, says: `Saves !${code}. ${says}` };
  }

  // Ready searches to choose from while typing: the same words, looked for in other
  // places. Only those that work and lead somewhere else.
  function ideas(text, context = {}) {
    const { pages = [], now = new Date() } = context;
    const whole = expand(text, context.own ?? {});
    if (whole.error || /^\s*!\S+\s*=/.test(text)) return [];
    const asked = split(whole.text, context);
    const first = build(asked, context);
    if (first.error || first.page || !asked.words.length || asked.found.all) return [];
    const keep = (...names) => Object.fromEntries(Object.entries(asked.found).filter(([name]) => names.includes(name)));
    const others = [
      { ...asked.found, sort: "new" },
      ...pages.slice(0, 3).map(({ key }) => ({ ...keep("sort", ...DATES), on: key.startsWith("/profile.php") ? `facebook.com${key}` : key.slice(1) })),
      ...(Object.keys(keep(...DATES)).length ? [] : [{ ...asked.found, year: String(now.getFullYear()) }]),
      { ...keep("sort", ...DATES), by: "friends" },
      { in: "videos" },
      { ...keep("sort", "last", "min", "max", "city"), in: "marketplace" },
      { ...keep("on", ...DATES), via: "google" },
    ];
    const seen = new Set([first.url]);
    return others.flatMap((found) => {
      const { url, says } = build({ words: asked.words, found }, context);
      const text = [...asked.words, ...Object.entries(found).map(([name, value]) => `${name}:${value}`)].join(" ");
      // The address bar only passes on the text, so that has to mean the same.
      if (!url || seen.has(url) || read(text, context).url !== url) return [];
      seen.add(url);
      return [{ text, url, says }];
    });
  }

  // Codes that need no other words.
  const isAlone = (code) => /^(!|(my|with|tag|all|tagged|photos|reels|about):)/i.test(code);

  return { read, ideas, codes, isAlone };
})();
