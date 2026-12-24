// The list of toggles in the Facebook tab. The popup and the content script both
// read it, so this is the only place a toggle is declared.
//
// To add one: add an entry here, then a rule for its id in content/content.css.
// `hue` is its colour in the popup's map and list.
globalThis.SCROLLUMA = {
  features: [
    { id: "home-feed", label: "Home feed", hue: 265 },
    { id: "stories", label: "Stories", hue: 80 },
    {
      id: "reels",
      label: "Reels",
      hue: 5,
      children: [
        { id: "reels-feed", label: "In the feed" },
        { id: "reels-tab", label: "Video tab" },
      ],
    },
    {
      id: "ads",
      label: "Ads",
      hue: 40,
      children: [
        { id: "sponsored", label: "Feed, groups and pages" },
        { id: "video-ads", label: "Reels and video breaks" },
        { id: "market-ads", label: "Marketplace" },
        { id: "search-ads", label: "Search results" },
        { id: "sidebar-ads", label: "Right sidebar" },
      ],
    },
    {
      id: "suggested",
      label: "Suggestions",
      hue: 310,
      children: [
        { id: "suggested-posts", label: "Suggested posts" },
        { id: "people", label: "People you may know" },
      ],
    },
    {
      id: "junk",
      label: "Junk posts",
      hue: 115,
      children: [
        { id: "repeated", label: "Copied and repeated posts" },
        { id: "bait", label: "Like, share and comment bait" },
      ],
    },
    {
      id: "meta-ai",
      label: "Meta AI",
      hue: 205,
      children: [
        { id: "meta-ai-search", label: "In search" },
        { id: "meta-ai-sidebar", label: "In sidebars" },
        { id: "meta-ai-posts", label: "On posts" },
      ],
    },
    { id: "comments", label: "Comments", hue: 235 },
    { id: "left-sidebar", label: "Left sidebar", hue: 150 },
    {
      id: "right-sidebar",
      label: "Right sidebar",
      hue: 175,
      children: [{ id: "contacts", label: "Contacts" }],
    },
    {
      id: "nav-tabs",
      label: "Top tabs",
      hue: 285,
      children: [
        { id: "nav-marketplace", label: "Marketplace" },
        { id: "nav-groups", label: "Groups" },
        { id: "nav-gaming", label: "Gaming" },
      ],
    },
  ],

  // What a post can be about. The words for each are in content/topics.js.
  topics: [
    ["cricket", "Cricket"], ["football", "Football"], ["politics", "Politics"], ["news", "News"],
    ["violence", "Crime and accidents"], ["movies", "Movies and drama"], ["music", "Music"],
    ["religion", "Religion"], ["food", "Food and cooking"], ["tech", "Technology"],
    ["education", "Education"], ["jobs", "Jobs"], ["money", "Business and money"],
    ["shopping", "Shopping and offers"], ["health", "Health and fitness"], ["travel", "Travel"],
    ["comedy", "Comedy and memes"], ["fashion", "Fashion and beauty"], ["gaming", "Gaming"],
    ["science", "Science"], ["vehicles", "Cars and bikes"], ["animals", "Animals"],
    ["relationships", "Love and family"],
  ].map(([id, label]) => ({ id, label })),

  kinds: [
    ["video", "Videos"], ["reel", "Reels"], ["photo", "Photos"], ["link", "Links"], ["text", "Text only"],
  ].map(([id, label]) => ({ id: `kind:${id}`, label })),

  // Topics the user typed themselves are stored as "own:arduino".
  tasteName(id) {
    if (id.startsWith("own:")) return id.slice(4);
    return [...this.topics, ...this.kinds].find((item) => item.id === id)?.label ?? id;
  },

  // Words the engine picked up by itself: seen in at least four different posts,
  // and nearly always in posts about the same topic. { topic: [words] }
  learnedWords(vocab) {
    const learned = {};
    for (const [word, counts] of Object.entries(vocab?.words ?? {})) {
      const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
      const [topic, count] = Object.entries(counts).reduce((best, entry) => (entry[1] > best[1] ? entry : best));
      if (topic !== "none" && count >= 4 && count / total >= 0.8) (learned[topic] ??= []).push(word);
    }
    return learned;
  },

  defaults: {
    enabled: true,
    on: { ads: true }, // The ad blocker is on from the start.
    topics: {
      want: [], // Ids of topics, kinds and own words.
      avoid: [],
      others: "show", // For posts that aren't wanted: show, fade, topics or all.
      strictness: "balanced", // careful, balanced or eager.
    },
    follow: {
      panel: true, // Show the latest posts of followed pages above the home feed.
      rest: "show", // Posts by anyone else: show, fade or hide.
    },
    codes: {}, // The user's own search codes: name -> search.
    ai: true, // Let the model in ai/ read posts too.
    limit: 0, // Minutes of feed a day. 0 means no limit.
    hours: { on: false, from: "09:00", to: "17:00" }, // The feed is closed in between.
  },

  // Why the feed is closed right now: "hours", "limit" or null.
  feedPause({ enabled, limit, hours }, usage, now = new Date()) {
    if (!enabled) return null;
    if (hours.on) {
      const time = now.toTimeString().slice(0, 5);
      const { from, to } = hours;
      // 22:00 to 06:00 runs past midnight.
      if (from <= to ? time >= from && time < to : time >= from || time < to) return "hours";
    }
    if (limit && usage?.day === this.today() && usage.seconds >= limit * 60 + usage.extra) return "limit";
    return null;
  },

  // Ids that are in effect, with each parent expanded to its children.
  activeIds({ enabled, on }) {
    if (!enabled) return [];
    const ids = [];
    for (const feature of this.features) {
      if (on[feature.id]) ids.push(feature.id);
      for (const child of feature.children ?? []) {
        if (on[feature.id] || on[child.id]) ids.push(child.id);
      }
    }
    return ids;
  },

  // Local date as YYYY-MM-DD. The "hidden today" counts restart when it changes.
  today: () => new Date().toLocaleDateString("en-CA"),
};
