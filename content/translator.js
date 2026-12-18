(() => {
  'use strict';

  const { normalizeLangCode, toChromeLangCode } = globalThis.DualSubConfig;

  /**
   * Builds a YouTube timedtext URL with fmt=json3 and an optional tlang parameter.
   */
  function buildYouTubeTrackUrl(baseUrl, targetLang = '') {
    try {
      const urlObj = new URL(baseUrl, window.location.origin);
      urlObj.searchParams.set('fmt', 'json3');
      if (targetLang) {
        urlObj.searchParams.set('tlang', targetLang);
      } else {
        urlObj.searchParams.delete('tlang');
      }
      return urlObj.toString();
    } catch {
      return '';
    }
  }

  /**
   * Manages on-device Chrome Translator instances, caching, and priority-window translation.
   */
  class ChromeOnDeviceTranslator {
    constructor() {
      /** @type {Map<string, any>} */
      this.instances = new Map();
      /** @type {Map<string, string>} */
      this.cache = new Map();
      /** @type {Map<string, Promise<string>>} */
      this.inFlight = new Map();
      this.lastStatus = 'idle'; // 'idle' | 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'needs-gesture'
      this.downloadProgress = 0;
    }

    isSupported() {
      return typeof self !== 'undefined' && 'Translator' in self;
    }

    pairKey(sourceLang, targetLang) {
      return `${toChromeLangCode(sourceLang)}->${toChromeLangCode(targetLang)}`;
    }

    async checkAvailability(sourceLang, targetLang) {
      if (!this.isSupported()) {
        this.lastStatus = 'unavailable';
        return 'unavailable';
      }

      const src = toChromeLangCode(sourceLang);
      const tgt = toChromeLangCode(targetLang);
      if (!src || !tgt || src === tgt) {
        this.lastStatus = 'unavailable';
        return 'unavailable';
      }

      try {
        const status = await self.Translator.availability({
          sourceLanguage: src,
          targetLanguage: tgt,
        });
        this.lastStatus = status;
        return status;
      } catch {
        this.lastStatus = 'unavailable';
        return 'unavailable';
      }
    }

    /**
     * Ensures a Chrome Translator instance is ready.
     * Note: If availability is 'downloadable', Chrome requires a user gesture.
     */
    async ensureTranslator(sourceLang, targetLang, onProgress = null) {
      const src = toChromeLangCode(sourceLang);
      const tgt = toChromeLangCode(targetLang);
      const key = this.pairKey(src, tgt);

      if (this.instances.has(key)) {
        this.lastStatus = 'available';
        return { ok: true, status: 'available', translator: this.instances.get(key) };
      }

      const availability = await this.checkAvailability(src, tgt);
      if (availability === 'unavailable') {
        return { ok: false, status: 'unavailable', translator: null };
      }

      try {
        if (availability === 'downloadable' || availability === 'downloading') {
          this.lastStatus = 'downloading';
        }
        const translator = await self.Translator.create({
          sourceLanguage: src,
          targetLanguage: tgt,
          monitor: (m) => {
            m.addEventListener('downloadprogress', (e) => {
              const pct = Math.round((e.loaded || 0) * 100);
              this.downloadProgress = pct;
              this.lastStatus = pct >= 100 ? 'available' : 'downloading';
              if (typeof onProgress === 'function') {
                onProgress(pct);
              }
            });
          },
        });

        this.instances.set(key, translator);
        this.lastStatus = 'available';
        this.downloadProgress = 100;
        return { ok: true, status: 'available', translator };
      } catch (err) {
        if (err && err.name === 'NotAllowedError') {
          this.lastStatus = 'needs-gesture';
          return { ok: false, status: 'needs-gesture', translator: null };
        }
        this.lastStatus = 'unavailable';
        return { ok: false, status: 'unavailable', translator: null, error: String(err) };
      }
    }

    getCached(sourceLang, targetLang, text) {
      const key = `${this.pairKey(sourceLang, targetLang)}::${text}`;
      return this.cache.get(key) ?? null;
    }

    async translateText(sourceLang, targetLang, text) {
      if (!text || !text.trim()) return '';
      const cacheKey = `${this.pairKey(sourceLang, targetLang)}::${text}`;
      if (this.cache.has(cacheKey)) {
        return this.cache.get(cacheKey);
      }
      if (this.inFlight.has(cacheKey)) {
        return this.inFlight.get(cacheKey);
      }

      const pair = this.pairKey(sourceLang, targetLang);
      const translator = this.instances.get(pair);
      if (!translator) return '';

      const promise = (async () => {
        try {
          const translated = await translator.translate(text);
          const cleaned = (translated || '').trim();
          if (cleaned) {
            // Keep cache bounded to 4,000 entries
            if (this.cache.size > 4000) {
              const firstKey = this.cache.keys().next().value;
              this.cache.delete(firstKey);
            }
            this.cache.set(cacheKey, cleaned);
          }
          return cleaned;
        } catch {
          return '';
        } finally {
          this.inFlight.delete(cacheKey);
        }
      })();

      this.inFlight.set(cacheKey, promise);
      return promise;
    }
  }

  /**
   * Selects the best native secondary track if the video already has one in `targetLang`.
   */
  function findNativeTargetTrack(captionTracks, primaryTrack, targetLang) {
    const normTarget = normalizeLangCode(targetLang);
    const normPrimary = normalizeLangCode(primaryTrack?.languageCode || '');
    if (!normTarget || normTarget === normPrimary) return null;

    const matching = captionTracks.filter(
      (t) =>
        normalizeLangCode(t.languageCode) === normTarget &&
        t.vssId !== primaryTrack?.vssId
    );
    if (matching.length === 0) return null;

    // Prefer human-uploaded track over auto-generated (asr)
    const manual = matching.find((t) => t.kind !== 'asr');
    return manual || matching[0];
  }

  globalThis.DualSubTranslator = {
    buildYouTubeTrackUrl,
    findNativeTargetTrack,
    ChromeOnDeviceTranslator,
  };
})();
