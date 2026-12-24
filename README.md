<p align="center"><img src="icons/logo.svg" width="96" alt=""></p>

<h1 align="center">Scrolluma for Facebook</h1>

<p align="center">Block Facebook ads and hide the parts you don't want to see: feed, stories, reels, Meta AI and more.</p>

<p align="center">
  <a href="https://github.com/nihansakib/scrolluma/actions/workflows/test.yml"><img src="https://github.com/nihansakib/scrolluma/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="https://github.com/nihansakib/scrolluma/releases/latest"><img src="https://img.shields.io/github/v/release/nihansakib/scrolluma" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

Scrolluma is a Chrome extension for Facebook on the web. It hides what you switch off, takes ads out of the data Facebook sends before they reach the page, and sorts your feed by topic with an AI model that runs on your own computer.

<p align="center">
  <img src="docs/images/popup-hide.png" width="200" alt="The Hide tab: a switch for each part of Facebook, with today's counts">
  <img src="docs/images/popup-topics.png" width="200" alt="The Topics tab: topics to see and topics to hide">
  <img src="docs/images/popup-follow.png" width="200" alt="The Checking link tab: a checked page and a search of Facebook">
  <img src="docs/images/popup-activity.png" width="200" alt="The Activity tab: what was hidden lately and why">
</p>

## What it does

- **Ad blocker.** Removes ads from the feed, groups, pages, Reels, video breaks, Marketplace, search results and the right sidebar. It is on from the start.
- **Hide parts of Facebook.** Home feed, Stories, Reels, suggested posts, People you may know, Meta AI, comments, the sidebars and the top tabs. Each one is a switch.
- **Junk posts.** Hides copied and repeated posts, and "comment Amen if you agree" bait.
- **Topics.** Tell it what you want to see and what you don't. An AI model reads posts in English, Bangla and Banglish (Bangla in Latin letters), on your computer.
- **Rules.** Muted words, a daily limit for the feed, and quiet hours.
- **Point and hide.** Click anything on Facebook to hide it from then on.
- **Checking link.** Paste the link of a public page or profile and its posts show up in your home feed, like the posts you normally see.
- **Activity.** What was hidden and why, and a check-up that tells you if Facebook changed its page and Scrolluma can't read part of it.

## Install

1. Download `scrolluma-<version>.zip` from the [latest release](https://github.com/nihansakib/scrolluma/releases/latest) and unzip it.
2. Open `chrome://extensions` in Chrome, Edge, Brave or Opera.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the unzipped folder.
5. Open Facebook. The Scrolluma icon in the toolbar opens its settings.

To update, unzip the new version over the old folder and click the reload button on Scrolluma's card in `chrome://extensions`. Your settings stay.

Shortcuts: <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd> turns Scrolluma on or off, and <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> starts point and hide. Typing `scrolluma` and a space in the address bar searches Facebook in your own words.

## Privacy

The full [privacy policy](PRIVACY.md) says what Scrolluma keeps and where. In short:

- Scrolluma only runs on `facebook.com`. It asks for no other sites.
- Everything stays in your browser. There is no server, no account and no analytics.
- The AI model is part of the extension and runs on your computer. Posts are never sent anywhere to be read.
- Settings sync through your browser's own sync. What was hidden, and the counts, stay on this computer.
- It doesn't track what anyone likes or comments on.

The permissions it asks for:

| Permission | Why |
| --- | --- |
| `storage` | Keep your settings and the activity list |
| `scripting` | Start in Facebook tabs that were already open when it was installed or updated |
| `contextMenus` | "Hide this with Scrolluma" on the right-click menu |
| `offscreen` | Run the AI model outside the Facebook tab |
| Access to `facebook.com` | Read and hide parts of Facebook pages |

## If something stops working

Facebook changes its pages now and then. Scrolluma checks by itself whether it can still read them, and shows a red **!** on its icon when it can't. Open the popup, go to **Activity → Run check-up → Copy report**, and [open an issue](https://github.com/nihansakib/scrolluma/issues/new/choose) with the report. It holds no names and no post text. A security problem goes through [private reporting](SECURITY.md) instead.

## Development

There is no build step: the folder is the extension. Load it unpacked, change a file, and reload it in `chrome://extensions`.

```sh
cd tests
npm ci
npx playwright install chromium
npm test
```

`npm test` runs the unit tests with Node and then loads the extension in Chromium against the Facebook-like pages in `tests/`. The tests never reach the real internet. `node tests/live.mjs` is the exception: it checks Checking link against real public Facebook pages, so run it when Facebook may have changed.

| Folder | What is in it |
| --- | --- |
| `background.js` | The service worker: storage, the toolbar icon, menus and updates |
| `content/` | What runs in Facebook: finding posts (`detect.js`), hiding them (`content.js`, `content.css`), the ad blocker (`ads.js`), topics, point and hide, Checking link |
| `popup/` | The settings window |
| `shared/` | Code for both: the list of switches, Checking link, search |
| `ai/` | The on-device AI model and ONNX Runtime Web |
| `follow/` | Reads posts from Facebook's page plugin for Checking link |
| `tools/ai/` | Rebuilds the AI model and measures its accuracy |
| `tests/` | Unit tests, browser tests and their test pages |
| `tools/store/` | Makes the pictures in `docs/` from the real popup |
| `docs/` | Screenshots, store pictures and [what the Chrome Web Store asks for](docs/chrome-web-store.md) |

Releases are made by pushing a tag that matches the version in `manifest.json`, for example `v9.2.1`, after adding that version to [CHANGELOG.md](CHANGELOG.md). GitHub Actions runs the tests, packs the zip and publishes the release with the changelog's notes. After a change to the popup, `node tools/store/images.mjs` remakes the pictures.

## License

[MIT](LICENSE). The AI model (from [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small)) and ONNX Runtime Web are MIT licensed, see [ai/LICENSES.txt](ai/LICENSES.txt). The Schibsted Grotesk font is under the SIL Open Font License, see [popup/fonts/LICENSE.txt](popup/fonts/LICENSE.txt).

Scrolluma is not made by or connected with Meta or Facebook.
