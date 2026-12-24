// Pages and profiles followed inside Scrolluma, under "Checking link". Their public posts come from the page
// embed Facebook offers to any website, so nothing is collected from the user's
// account. A followed page is
//   { key, url, name, aliases, isPage, posts: [{ id, time, text }], seen, about, checkedAt }
// where isPage is null until its embed has been read, and false for profiles that
// Facebook doesn't embed.
SCROLLUMA.follow = (() => {
  const HOSTS = /^((www|web|m|mbasic|touch|[a-z]{2}-[a-z]{2})\.)?(facebook|fb)\.com$/;
  // First parts of addresses that aren't somebody's name.
  const PLACES = new Set(
    `ads bookmarks business checkpoint dialog events friends fundraisers games gaming hashtag help home.php
    l.php live login login.php marketplace media memories messages notifications photo photo.php photos plugins
    policies privacy r.php recover reel reels saved search settings sharer sharer.php stories tr video.php videos
    watch`.split(/\s+/),
  );
  const ERRORS = {
    other: "That is not a Facebook page or profile link.",
    group: "That is a group. Paste the link of a page or profile.",
    post: "That link is for one post or video. Paste the link of the page itself.",
    share: "Share links don't say which page they are from. Open the link, go to the page, then come back here.",
  };

  // Facebook writes the same page as /1234 and /profile.php?id=1234.
  const keyOf = (path) => {
    const id = path.match(/^\/(\d+)$/)?.[1];
    return id ? `/profile.php?id=${id}` : path.toLowerCase();
  };
  function found(name) {
    const key = keyOf(`/${name}`);
    return { key, url: `https://www.facebook.com${key.startsWith("/profile.php") ? key : `/${name}`}` };
  }

  // Reads a pasted link or name: { key, url } or { error }.
  function parse(text) {
    text = text.trim();
    if (/^@?[\p{L}\p{M}\p{N}.]{3,}$/u.test(text) && !/\.(com|me)$/i.test(text)) return found(text.replace("@", ""));
    const address = /^https?:\/\//i.test(text) ? text : `https://${text}`;
    if (!URL.canParse(address)) return { error: ERRORS.other };
    const { hostname, pathname, searchParams } = new URL(address);
    if (!HOSTS.test(hostname.toLowerCase())) return { error: ERRORS.other };
    const [first = "", ...rest] = pathname.split("/").filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    const place = first.toLowerCase();
    const id = searchParams.get("id");
    if (["profile.php", "permalink.php", "story.php"].includes(place)) return /^\d+$/.test(id ?? "") ? found(id) : { error: ERRORS.post };
    if (place === "groups") return { error: ERRORS.group };
    if (place === "share") return { error: ERRORS.share };
    if (["people", "pages", "p"].includes(place)) {
      const number = rest.join("/").match(/(\d{5,})\/?$/)?.[1];
      return number ? found(number) : { error: ERRORS.other };
    }
    if (place === "pg") return rest[0] ? found(rest[0]) : { error: ERRORS.other };
    if (PLACES.has(place)) return { error: /^(photo|video|reel|watch|stories|live)/.test(place) ? ERRORS.post : ERRORS.other };
    return /^[\p{L}\p{M}\p{N}._-]{2,}$/u.test(first) ? found(first) : { error: ERRORS.other };
  }

  // Which part of somebody's page an address is: "" for all posts, or "photos_of".
  // It comes after /name, /p/Name-123 or /people/Name/123, or is in the search.
  function partOf({ pathname, search }) {
    const rest = pathname.replace(/^\/(p\/[^/]+|people\/[^/]+\/[^/]+|[^/]+)/, "");
    const [name = new URLSearchParams(search).get("sk") ?? "", item] = rest.split("/").filter(Boolean);
    if (name === "posts" && item) return "post";
    return { posts: "", reels_tab: "reels", photos_by: "photos" }[name] ?? name;
  }

  // `isShown` is for an embed the user looks at, so its posts are no longer new.
  function embedUrl({ key, url }, { width, height, isShown }) {
    const params = new URLSearchParams({
      href: url, tabs: "timeline", width, height, small_header: true, hide_cover: true, adapt_container_width: true,
      scrolluma: key, shown: isShown ? 1 : 0, // For follow/embed.js. Facebook ignores these.
    });
    return `https://www.facebook.com/plugins/page.php?${params}`;
  }

  // Facebook's own pages about somebody. It shows there what the user may see, and
  // the timeline when somebody has no such page.
  const SECTIONS = { "All posts": "", "Tagged photos": "photos_of", Photos: "photos", Reels: "reels_tab", About: "about" };
  const sections = ({ url }) =>
    Object.entries(SECTIONS).map(([label, part]) => ({ label, url: part ? url + (url.includes("?") ? `&sk=${part}` : `/${part}`) : url }));

  const newPosts = ({ posts = [], seen = [] }) => posts.filter(({ id }) => !seen.includes(id));
  const nameOf = (page) => page.name ?? shortName(page);

  // What on: takes in a search.
  const shortName = ({ key }) => key.replace(/^\/(profile\.php\?id=)?/, "");
  // The name in a title such as "(3) Some Page | Facebook".
  const nameFrom = (title = "") => {
    const name = title.replace(/^\(\d+\+?\) /, "").split(" | ")[0].trim();
    return /^(facebook)?$/i.test(name) ? null : name;
  };

  return { parse, keyOf, partOf, embedUrl, sections, newPosts, nameOf, shortName, nameFrom };
})();
