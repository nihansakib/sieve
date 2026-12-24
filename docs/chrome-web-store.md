# Publishing on the Chrome Web Store

Everything the Chrome Web Store asks for, ready to copy. The pictures are in [docs/store](store), made from the real popup by `node tools/store/images.mjs`.

## Before the first upload

1. Sign in at the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) with the Google account that should own Scrolluma, and pay the one-time registration fee.
2. Download `scrolluma-<version>.zip` from the [latest release](https://github.com/nihansakib/scrolluma/releases/latest). Upload it as it is: don't unzip it.

## Store listing

**Name** (from manifest.json): Scrolluma for Facebook

**Summary** (from manifest.json): Block Facebook ads and hide the parts you don't want to see: feed, stories, reels, Meta AI and more.

**Category:** Social Networking

**Language:** English

**Description:**

```text
Scrolluma makes Facebook calmer. It blocks ads and hides the parts of Facebook you switch off, and everything runs on your own computer.

AD BLOCKER
Takes ads out of what Facebook sends before they reach the page: in the feed, groups, pages, Reels, video breaks, Marketplace, search results and the right sidebar. It is on from the start.

HIDE WHAT YOU DON'T WANT
One switch each for the home feed, Stories, Reels, suggested posts, People you may know, Meta AI, comments, the sidebars and the top tabs. Or use Point and hide: click anything on Facebook to hide it.

JUNK POSTS
Hides copied and repeated posts, and bait like "comment Amen if you agree".

TOPICS
Tell Scrolluma what you want to see and what you don't. An AI model that runs on your computer reads posts in English, Bangla and Banglish.

RULES
Muted words, a daily limit for the feed, and quiet hours.

CHECKING LINK
Paste the link of a public page or profile, and its posts show up in your home feed. Or search Facebook in your own words, from the popup or the address bar.

ACTIVITY
See what was hidden and why, and bring anything back with one click. A check-up tells you when Facebook has changed and Scrolluma needs an update.

PRIVATE BY DESIGN
No server, no account, no analytics. Nothing you see on Facebook leaves your browser.

Scrolluma is not made by or connected with Meta or Facebook. It is open source: https://github.com/nihansakib/scrolluma
```

**Pictures:**

| Field | File |
| --- | --- |
| Screenshots (1280 × 800) | `docs/store/screenshot-1.png` to `screenshot-4.png`, in that order |
| Small promo tile (440 × 280) | `docs/store/promo-small.png` |
| Marquee promo tile (1400 × 560) | `docs/store/marquee.png` |
| Store icon (128 × 128) | `icons/icon-128.png` |

**Official URL / homepage:** https://github.com/nihansakib/scrolluma

**Support URL:** https://github.com/nihansakib/scrolluma/issues

## Privacy practices

**Single purpose:**

```text
Scrolluma changes how Facebook looks to the user: it blocks Facebook ads and hides the parts of Facebook the user switches off.
```

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| `storage` | Keeps the user's settings, the list of what was hidden, and today's counts. |
| `contextMenus` | Adds "Hide this with Scrolluma" to the right-click menu on Facebook. |
| `scripting` | Starts Scrolluma in Facebook tabs that were already open when it was installed or updated, so they work without a refresh. |
| `offscreen` | Runs the bundled AI model, which sorts posts by topic, in an offscreen document instead of the Facebook tab. |
| Host permission `facebook.com` | Scrolluma only works on Facebook: it reads Facebook pages to find ads and the parts the user hides, and hides them. |

**Remote code:** No, I am not using remote code. All code, including the AI model and its WebAssembly engine, is in the package.

**Data usage:** Scrolluma doesn't collect or send any user data: it reads Facebook pages inside the browser and keeps settings in browser storage. Leave every data type unticked, and tick the three statements at the end.

**Privacy policy URL:** https://github.com/nihansakib/scrolluma/blob/main/PRIVACY.md

## Updating

Change `version` in manifest.json, add the version to CHANGELOG.md, and push a tag like `v9.2.2`. GitHub makes the release and its zip. Then upload that zip in the Developer Dashboard under **Package → Upload new package**, and submit it for review.

## Other stores

Microsoft Edge Add-ons takes the same zip, with no registration fee: https://partner.microsoft.com/dashboard/microsoftedge
