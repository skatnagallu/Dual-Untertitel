# Privacy Policy — Dual Subtitles for YouTube

Last updated: 2026-12-18

**Dual Subtitles for YouTube** is designed with privacy in mind. It requires no account, collects no analytics or telemetry, and never sells or shares user data.

## What Data Is Stored

1. **Extension Preferences** (stored via `chrome.storage.sync`):
   Your chosen target language, translation engine preference, subtitle font size, vertical position, translation text color, and display toggles (blur-until-hover, auto-pause on hover, subtitle order). If Chrome Sync is enabled in your browser, Google syncs these preferences across your signed-in Chrome devices.
2. **Saved Vocabulary List** (stored locally via `chrome.storage.local`):
   Words you click to save along with their dictionary metadata (part of speech, article/gender, plural, verb forms, translation, and usage example). This data stays strictly on your device.

## Network Requests & Third-Party Services

The extension only communicates with the following public services directly from your browser:

- **YouTube (`www.youtube.com`)**: Reads and requests subtitle tracks for the video you are currently watching to display dual subtitles.
- **Wiktionary (`de.wiktionary.org` and `en.wiktionary.org`)**: When you click a subtitle word to save it to your vocabulary list, only that single word is queried against Wiktionary's public API to fetch grammar details (article/gender, plural, verb forms), meanings, and a usage example. See the [Wikimedia Foundation Privacy Policy](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy).
- **Chrome On-Device Translator** *(optional)*: When enabled, translations run locally on your device inside Chrome without sending subtitle text to external translation servers.

## Data Sharing & Tracking

- No personal information, browsing history, or watch history is collected or sent to the developer.
- No cookies, analytics, ads, or third-party tracking scripts are used.
- No data is sold, rented, or shared with third parties.

## Data Retention & Deletion

- Your saved vocabulary remains in local Chrome storage until you delete individual words, click **Clear** in the Vocabulary tab, or uninstall the extension.
- You can export your vocabulary at any time as a CSV file from the Vocabulary tab.

## Changes to This Policy

If this privacy policy changes in a future version, the updated policy will be published in this repository with a new "Last updated" date.

## Contact

For questions or privacy requests, please open an issue on this project's GitHub repository.
