# Chrome Web Store Listing — Dual Subtitles for YouTube

> Last Updated: 2026-12-18

## Store Listing

**Extension Name** [REQUIRED]
Dual Subtitles for YouTube

**Short Description** [REQUIRED]
Show original and translated subtitles on YouTube with 1-click vocabulary saving and German grammar lookup.

**Detailed Description** [REQUIRED]
Watch YouTube videos in a foreign language with both the original subtitles and a synced translation displayed together right on the video.

Key features:
Display two subtitle languages simultaneously in default, theater, and fullscreen modes.
Natural clause-by-clause subtitle flow that splits translations along commas and phrase boundaries so the translation moves in sync with the speaker instead of freezing or dropping out on long sentences.
Works out of the box with zero sign-up and zero API keys using YouTube's built-in subtitle tracks and Chrome's on-device translation.
Click any word in the top subtitle line to save it to your personal Vocabulary tab in one click.
Automatic German grammar lookup for saved words, including color-coded articles (der, die, das), plural forms, part of speech, Perfekt and Präteritum verb forms, base-form resolution, and a usage example sentence.
Saved words stay subtly underlined across all future videos in the same language to reinforce recall.
Search, filter by part of speech, and export your vocabulary list as an Anki-ready CSV file.
Learner-friendly controls: blur the translation until hover (practice mode), auto-pause the video while hovering subtitles, swap line order, and customize font size, vertical position, and translation color.

How to use:
1. Open any YouTube video that has subtitles (for example, a German video with CC).
2. Dual subtitles appear automatically—toggle them anytime using the Dual Subtitles button next to YouTube's CC button or from the extension icon.
3. Open the extension popup to choose your target language, switch translation modes, or customize display settings.
4. Click any unfamiliar word in the top subtitle line to save it, then open the Vocabulary tab in the popup to review or export your saved words.

Privacy:
No account required, no analytics, and no tracking. Your display preferences sync with your Chrome profile, your vocabulary list stays privately on your device, and clicking a word only looks up that single word on Wiktionary for grammar and example sentences.

Support:
Report issues or request features on the project's GitHub repository.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Displays synchronized dual-language subtitles on YouTube videos and lets learners save clicked subtitle words with grammar details to a local vocabulary list.

**Primary Language** [REQUIRED]
English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 PNG | ✅ Ready | `store-assets/screenshot-1-dual-subtitles.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | `store-assets/screenshot-2-vocabulary.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | `store-assets/screenshot-3-settings.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG | ✅ Ready | `store-assets/promo-tile-small.png` |

### Screenshot Notes
- **Screenshot 1:** A German YouTube video playing with crisp dual subtitles (German on top with a saved word subtly underlined, soft-gold English translation right below) and the Dual Subtitles button visible next to CC.
- **Screenshot 2:** The extension popup open on the **Vocabulary** tab showing saved German words with color-coded `der`/`die`/`das` articles, `Perfekt` chips, meanings, and usage example sentences.
- **Screenshot 3:** The extension popup open on the **Settings** tab showing target language, translation engine choice, practice-mode blur toggle, and font controls.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Saves user display and language preferences (`chrome.storage.sync`) and stores the user's personal saved vocabulary list locally on the device (`chrome.storage.local`). |
| `https://www.youtube.com/*` | host_permissions | Reads available subtitle tracks on YouTube watch pages and renders the synchronized dual-subtitle overlay and toggle button inside the YouTube video player. |
| `https://de.wiktionary.org/*` | host_permissions | Queries public German Wiktionary entries only when the user clicks a subtitle word to save it, retrieving part of speech, gender/article, plural, Perfekt/Präteritum forms, and a usage example sentence. |
| `https://en.wiktionary.org/*` | host_permissions | Queries public English Wiktionary definitions and bilingual usage examples only when the user clicks a subtitle word to save it and an English definition or example is needed. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No (preferences are stored via Chrome Sync and saved vocabulary is stored locally on the user's device; clicking a word sends only that single word to Wiktionary's public API without user identifiers).

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | — | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | No | No | — | No |
| Personal communications | No | No | — | No |
| Location | No | No | — | No |
| Web history | No | No | — | No |
| User activity | No | No | — | No |
| Website content | No | Only individual user-clicked words are queried on Wiktionary; preferences sync via Chrome Sync | Fetch dictionary grammar/examples for clicked vocabulary words and sync extension settings | No (public read-only Wiktionary lookup only; no data sold or shared) |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
`https://github.com/skatnagallu/Dual-Untertitel/blob/main/PRIVACY.md`

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
`skatnagallu`

**Contact Email** [REQUIRED]
`<your-preferred-public-email>` *(enter in the Chrome Web Store Dashboard; left blank here so it isn't exposed in git)*

**Support URL / Email** [RECOMMENDED]
`https://github.com/skatnagallu/Dual-Untertitel/issues`

**Homepage URL** [RECOMMENDED]
`https://github.com/skatnagallu/Dual-Untertitel`

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.1.0 | 2026-12-18 | Initial public release: dual subtitles on YouTube with clause-flowing alignment, YouTube built-in + Chrome on-device translation, 1-click vocabulary saving with German grammar lookup and usage examples, Vocabulary tab with search/POS filters/CSV export. | Draft |

## Review Notes

### Known Issues / Limitations
- Chrome On-Device AI (`Translator` API) requires Chrome 138+ on desktop and a one-time user-initiated language pack download; the extension defaults to Smart Built-in mode so it works out of the box on all desktop Chrome versions.
- Rich grammatical metadata (articles, plural, Perfekt) is tailored to German (`de.wiktionary.org`); other languages fall back to English Wiktionary definitions and examples.
