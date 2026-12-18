# Dual Subtitles for YouTube

A free, open-source Manifest V3 Chrome extension for language learners that displays original and translated subtitles together on YouTube videos—with clause-flowing alignment, 1-click vocabulary saving, and automatic German grammar lookup. No accounts, no subscriptions, and no API keys required.

## Screenshots

![Dual Subtitles on YouTube](store-assets/screenshot-1-dual-subtitles.png)

| 1-Click Vocabulary & German Grammar | Settings & Learner Controls |
| :---: | :---: |
| ![Vocabulary Tab](store-assets/screenshot-2-vocabulary.png) | ![Settings Tab](store-assets/screenshot-3-settings.png) |

## Features

- **Dual Subtitle Overlay:** Displays the original subtitle on top and its translation right below inside the YouTube video player (works in default, theater, and fullscreen modes).
- **Clause-Flowing Alignment:** Splits translations along commas, clauses, and natural phrase boundaries so the translation flows frame-by-frame with the spoken language instead of freezing for a full sentence or leaving empty/punctuation-only frames.
- **Built-in Translation Engines (Zero Setup):**
  - **Smart Built-in (default):** Uses a native human-written subtitle track when available → YouTube's built-in translation → Chrome's on-device `Translator` API as fallback.
  - **YouTube Built-in:** Native tracks or YouTube auto-translate.
  - **Chrome On-Device AI:** Runs locally via Chrome's built-in `Translator` API (Chrome 138+ desktop) with one-click language-pack download.
- **1-Click Vocabulary & German Grammar:**
  - Click any word in the top subtitle line to save it instantly.
  - Automatically enriches saved words via free public Wiktionary lookups with **part of speech** (Noun, Verb, Adjective, etc.), **gender & color-coded article** (`der` / `die` / `das`), **plural**, **Perfekt & Präteritum** verb forms, inflected-form lemma resolution (e.g., *auskennt* → *auskennen*), and a **usage example sentence**.
  - Saved words are subtly underlined across all future videos in that language.
  - Browse, search, filter by part of speech, or export to an **Anki/Excel-ready UTF-8 CSV** in the extension's **Vocabulary** tab.
- **Language-Learner Controls:**
  - In-player toggle button right next to YouTube's CC button.
  - **Practice mode:** Blur the translation until you hover over the subtitle box.
  - **Auto-pause on hover:** Pause the video automatically while hovering over a difficult sentence.
  - Customizable subtitle size, vertical position, translation color, and line order.

## Installation (Load Unpacked in Chrome)

1. Clone or download this repository (or download the latest release `.zip` and unzip it).
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** and select the project folder.
5. Open any YouTube video with subtitles (for example, a German video with CC).
6. Use the extension icon in Chrome's toolbar (or the Dual Subtitles button next to CC in the YouTube player) to adjust settings or open your **Vocabulary** tab.

## Packaging a Release ZIP

To build a clean `.zip` package for GitHub Releases or Chrome Web Store upload:

```bash
./scripts/package.sh
```

The package is written to `dist/dual-subtitles-for-youtube-v<version>.zip` and excludes Git metadata, documentation, and dev files.

## Project Structure

```text
├── manifest.json              # Chrome Extension Manifest V3 config
├── icons/                     # 16×16, 48×48, and 128×128 PNG icons
├── shared/
│   ├── defaults.js            # Default settings and supported language list
│   └── vocab-store.js         # Local vocabulary storage and CSV export
├── content/
│   ├── page-bridge.js         # MAIN-world YouTube caption track & timedtext bridge
│   ├── subtitle-parser.js     # json3/XML parser and clause-flowing subtitle aligner
│   ├── translator.js          # YouTube track + Chrome on-device Translator integration
│   ├── grammar-lookup.js      # Wiktionary grammar & usage example parser
│   ├── overlay.js             # Shadow DOM dual-subtitle overlay & player toggle button
│   └── content.js             # Main YouTube controller and SPA navigation handler
├── popup/
│   ├── popup.html             # Settings & Vocabulary popup UI
│   ├── popup.css
│   └── popup.js
├── scripts/
│   └── package.sh             # Builds a clean release ZIP in dist/
├── PRIVACY.md                 # Privacy policy
└── LICENSE                    # MIT License
```

## Privacy

This extension requires no account and collects no analytics, tracking, or watch history. Preferences sync via Chrome Storage, saved vocabulary stays locally on your device, and clicking a word only sends that single word to Wiktionary's public API for grammar lookup. See [PRIVACY.md](PRIVACY.md) for full details.

## Disclaimer

This project is an independent open-source tool and is not affiliated with, endorsed by, or sponsored by YouTube or Google.

## License

Released under the [MIT License](LICENSE).
