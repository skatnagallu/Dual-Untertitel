(() => {
  'use strict';

  const DEFAULT_SETTINGS = {
    enabled: true,
    targetLang: 'en',
    engine: 'auto', // 'auto' | 'youtube' | 'chrome'
    preferredPrimaryLang: 'auto', // 'auto' or BCP-47 base code
    fontSize: 22,
    secondaryScale: 0.85,
    secondaryColor: '#fde68a',
    bgOpacity: 0.72,
    bottomOffset: 56,
    swapOrder: false,
    blurSecondary: false,
    pauseOnHover: false,
  };

  const SUPPORTED_LANGUAGES = [
    { code: 'en', name: 'English' },
    { code: 'de', name: 'German (Deutsch)' },
    { code: 'es', name: 'Spanish (Español)' },
    { code: 'fr', name: 'French (Français)' },
    { code: 'it', name: 'Italian (Italiano)' },
    { code: 'pt', name: 'Portuguese (Português)' },
    { code: 'nl', name: 'Dutch (Nederlands)' },
    { code: 'pl', name: 'Polish (Polski)' },
    { code: 'ru', name: 'Russian (Русский)' },
    { code: 'tr', name: 'Turkish (Türkçe)' },
    { code: 'uk', name: 'Ukrainian (Українська)' },
    { code: 'ja', name: 'Japanese (日本語)' },
    { code: 'ko', name: 'Korean (한국어)' },
    { code: 'zh-Hans', name: 'Chinese (Simplified)' },
    { code: 'zh-Hant', name: 'Chinese (Traditional)' },
    { code: 'hi', name: 'Hindi (हिन्दी)' },
    { code: 'ar', name: 'Arabic (العربية)' },
    { code: 'sv', name: 'Swedish (Svenska)' },
  ];

  const SECONDARY_COLOR_PRESETS = [
    { value: '#fde68a', label: 'Soft Gold' },
    { value: '#ffffff', label: 'Crisp White' },
    { value: '#bae6fd', label: 'Sky Blue' },
    { value: '#bbf7d0', label: 'Mint Green' },
  ];

  /**
   * Normalizes a BCP-47 language tag to its base language code for comparisons
   * (preserving Chinese script tags zh-Hans / zh-Hant).
   */
  function normalizeLangCode(code) {
    if (!code || typeof code !== 'string') return '';
    const cleaned = code.trim().replace(/_/g, '-');
    const lower = cleaned.toLowerCase();
    if (lower === 'zh-cn' || lower === 'zh-sg' || lower === 'zh-hans') return 'zh-Hans';
    if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-hant') return 'zh-Hant';
    return lower.split('-')[0];
  }

  /**
   * Returns a BCP-47 code suitable for Chrome's Translator API.
   */
  function toChromeLangCode(code) {
    const norm = normalizeLangCode(code);
    if (norm === 'zh-Hans') return 'zh';
    if (norm === 'zh-Hant') return 'zh-Hant';
    return norm;
  }

  globalThis.DualSubConfig = {
    DEFAULT_SETTINGS,
    SUPPORTED_LANGUAGES,
    SECONDARY_COLOR_PRESETS,
    normalizeLangCode,
    toChromeLangCode,
  };
})();
