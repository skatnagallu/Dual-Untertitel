(() => {
  'use strict';

  const BRIDGE_SOURCE = 'dualsub-bridge';
  const CONTENT_SOURCE = 'dualsub-content';

  const { DEFAULT_SETTINGS, normalizeLangCode } = globalThis.DualSubConfig;
  const DualSubVocab = globalThis.DualSubVocab;
  const { lookupWordGrammar } = globalThis.DualSubGrammar;
  const {
    parseTimedText,
    groupCuesIntoSentences,
    buildAlignedCuesForGroup,
    alignSecondaryCuesToPrimary,
    findActiveCue,
    findActiveOrNextIndex,
  } = globalThis.DualSubParser;
  const {
    buildYouTubeTrackUrl,
    findNativeTargetTrack,
    ChromeOnDeviceTranslator,
  } = globalThis.DualSubTranslator;
  const DualSubOverlay = globalThis.DualSubOverlay;

  let settings = { ...DEFAULT_SETTINGS };
  const chromeTranslator = new ChromeOnDeviceTranslator();

  // Per-video runtime state
  let currentVideoId = '';
  let loadToken = 0;
  let captionTracks = [];
  let activeYouTubeTrack = null;
  let primaryTrack = null;
  let primaryCues = [];
  let sentenceGroups = [];
  let secondaryCues = [];
  /** @type {Map<number, Array<{startMs: number, endMs: number, text: string}>>} */
  let chromeAlignedByGroup = new Map();
  let secondarySource = 'none'; // 'none' | 'native' | 'youtube-tlang' | 'chrome-ai' | 'dom-fallback'
  let statusNote = '';
  let capturedEntries = [];
  let capturedPrimaryUrl = '';
  let autoPausedByHover = false;

  // Video & DOM references
  let videoEl = null;
  let domCaptionObserver = null;
  let domCaptionText = '';
  let domTranslatedText = '';
  let domTranslateRaf = null;
  let syncIntervalId = null;
  let lookaheadInProgress = false;

  // Bridge RPC helpers
  let nextReqId = 1;
  /** @type {Map<number, {resolve: Function, timer: number}>} */
  const pendingBridgeRequests = new Map();

  function requestBridge(type, payload = {}, timeoutMs = 6000) {
    return new Promise((resolve) => {
      const requestId = nextReqId++;
      const timer = window.setTimeout(() => {
        pendingBridgeRequests.delete(requestId);
        resolve(null);
      }, timeoutMs);

      pendingBridgeRequests.set(requestId, { resolve, timer });
      window.postMessage(
        {
          source: CONTENT_SOURCE,
          type,
          requestId,
          ...payload,
        },
        window.location.origin
      );
    });
  }

  async function fetchTimedText(url) {
    if (!url) return '';
    const resp = await requestBridge('FETCH_TIMEDTEXT', { url }, 8000);
    if (resp && resp.ok && typeof resp.body === 'string') {
      return resp.body;
    }
    return '';
  }

  function formatVocabToastSummary(entry, prefix = '') {
    const head = entry.article
      ? `${entry.article} ${entry.lemma || entry.word}`
      : entry.lemma || entry.word;

    const meta = [];
    if (entry.pos) meta.push(entry.pos);
    if (entry.perfekt) meta.push(entry.perfekt);
    else if (entry.plural) meta.push(`Pl: ${entry.plural}`);
    else if (entry.comparative) meta.push(entry.comparative);

    let line = prefix ? `${prefix}: ${head}` : head;
    if (meta.length > 0) line += ` · ${meta.join(' · ')}`;
    if (entry.translation) line += ` — ${entry.translation}`;
    return line;
  }

  async function syncSavedWordsHighlight() {
    try {
      const lang = primaryTrack?.languageCode || '';
      const wordSet = await DualSubVocab.getSavedWordSet(lang);
      overlay.setSavedWords(wordSet);
    } catch {
      // Ignore storage errors
    }
  }

  async function enrichSavedEntryInBackground(entry, showUpdatedToast = true) {
    try {
      const grammar = await lookupWordGrammar(
        entry.word,
        entry.sourceLang,
        entry.targetLang
      );

      let translation = grammar?.translation || entry.translation || '';
      const example = grammar?.example || entry.example || '';
      let exampleTranslation =
        grammar?.exampleTranslation || entry.exampleTranslation || '';

      // If Wiktionary didn't return a translation or example translation,
      // use Chrome on-device Translator if already available
      if ((!translation || (example && !exampleTranslation)) && chromeTranslator.isSupported()) {
        const avail = await chromeTranslator.checkAvailability(
          entry.sourceLang,
          entry.targetLang
        );
        if (avail === 'available') {
          const ready = await chromeTranslator.ensureTranslator(
            entry.sourceLang,
            entry.targetLang
          );
          if (ready.ok) {
            if (!translation) {
              translation = await chromeTranslator.translateText(
                entry.sourceLang,
                entry.targetLang,
                grammar?.lemma || entry.word
              );
            }
            if (example && !exampleTranslation) {
              exampleTranslation = await chromeTranslator.translateText(
                entry.sourceLang,
                entry.targetLang,
                example
              );
            }
          }
        }
      }

      const patch = {
        enriched: true,
        ...(grammar
          ? {
              lemma: grammar.lemma || entry.word,
              pos: grammar.pos || '',
              article: grammar.article || '',
              gender: grammar.gender || '',
              plural: grammar.plural || '',
              perfekt: grammar.perfekt || '',
              praeteritum: grammar.praeteritum || '',
              praesens3: grammar.praesens3 || '',
              comparative: grammar.comparative || '',
            }
          : {}),
        ...(translation ? { translation } : {}),
        ...(example ? { example } : {}),
        ...(exampleTranslation ? { exampleTranslation } : {}),
      };

      const updated = await DualSubVocab.updateEntry(entry.id, patch);
      if (updated) {
        await syncSavedWordsHighlight();
        if (
          showUpdatedToast &&
          (updated.pos || updated.article || updated.perfekt || updated.translation)
        ) {
          overlay.showToast(formatVocabToastSummary(updated), 3800);
        }
      }
    } catch {
      await DualSubVocab.updateEntry(entry.id, { enriched: true });
    }
  }

  async function handleWordClick(word) {
    const cleanWord = (word || '').trim();
    if (!cleanWord) return;

    const sourceLang = primaryTrack?.languageCode || '';
    const targetLang = settings.targetLang || 'en';

    const { entry, alreadyExists } = await DualSubVocab.addEntry({
      word: cleanWord,
      sourceLang,
      targetLang,
      enriched: false,
    });

    await syncSavedWordsHighlight();

    if (alreadyExists) {
      overlay.showToast(formatVocabToastSummary(entry, 'Already saved'), 3200);
      if (
        !entry.enriched ||
        (entry.schemaVersion || 1) < DualSubVocab.CURRENT_SCHEMA_VERSION
      ) {
        enrichSavedEntryInBackground(entry, true);
      }
      return;
    }

    overlay.showToast(`Saved "${cleanWord}"`, 2800);
    // Enrich asynchronously with Wiktionary grammar + clean usage example
    enrichSavedEntryInBackground(entry, true);
  }

  const overlay = new DualSubOverlay({
    onToggleEnabled: async () => {
      const next = !settings.enabled;
      settings.enabled = next;
      await chrome.storage.sync.set({ enabled: next });
      overlay.applySettings(settings);
      if (next) {
        await refreshVideoSubtitles();
      } else {
        overlay.setNativeCaptionsHidden(false);
      }
    },
    onHoverPause: (entering) => {
      if (!videoEl) return;
      if (entering) {
        if (!videoEl.paused) {
          autoPausedByHover = true;
          videoEl.pause();
        }
      } else if (autoPausedByHover) {
        autoPausedByHover = false;
        videoEl.play().catch(() => {});
      }
    },
    onWordClick: handleWordClick,
    onActionClick: async () => {
      // Runs directly inside a real user click gesture, which unlocks Chrome Translator.create()
      if (!primaryTrack) return;
      const srcLang = primaryTrack.languageCode;
      const tgtLang = settings.targetLang;
      overlay.setBanner('Downloading Chrome on-device translator…');
      const res = await chromeTranslator.ensureTranslator(
        srcLang,
        tgtLang,
        (pct) => {
          overlay.setBanner(`Downloading Chrome translator: ${pct}%`);
        }
      );

      if (res.ok) {
        overlay.setBanner('');
        secondarySource = 'chrome-ai';
        statusNote = 'Chrome on-device AI';
        scheduleChromeLookahead();
        renderCurrentTime();
      } else {
        overlay.setBanner(
          'Chrome on-device translator is unavailable for this language pair.'
        );
      }
    },
  });

  function getVideoIdFromLocation() {
    try {
      const url = new URL(window.location.href);
      if (url.pathname === '/watch') return url.searchParams.get('v') || '';
      const shorts = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{11})/);
      if (shorts) return shorts[1];
      const live = url.pathname.match(/^\/live\/([a-zA-Z0-9_-]{11})/);
      if (live) return live[1];
    } catch {
      // Ignore
    }
    return '';
  }

  function pickPrimaryTrack(tracks, activeTrack) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;

    const targetNorm = normalizeLangCode(settings.targetLang);

    // 1. User explicitly chose a primary track/language
    if (
      settings.preferredPrimaryLang &&
      settings.preferredPrimaryLang !== 'auto'
    ) {
      const exactVss = tracks.find(
        (t) => t.vssId === settings.preferredPrimaryLang
      );
      if (exactVss) return exactVss;

      const prefNorm = normalizeLangCode(settings.preferredPrimaryLang);
      const matching = tracks.filter(
        (t) => normalizeLangCode(t.languageCode) === prefNorm
      );
      if (matching.length > 0) {
        return matching.find((t) => t.kind !== 'asr') || matching[0];
      }
    }

    // 2. Respect YouTube's currently active CC track (if it exists in the tracklist)
    if (activeTrack && activeTrack.languageCode) {
      const byVss = activeTrack.vssId
        ? tracks.find((t) => t.vssId === activeTrack.vssId)
        : null;
      if (byVss) return byVss;

      const actNorm = normalizeLangCode(activeTrack.languageCode);
      const byLang = tracks.find(
        (t) =>
          normalizeLangCode(t.languageCode) === actNorm &&
          (t.kind || '') === (activeTrack.kind || '')
      );
      if (byLang) return byLang;
    }

    // 3. Prefer a manual track in a non-target language (ideal for language learning!)
    const foreignManual = tracks.find(
      (t) =>
        t.kind !== 'asr' && normalizeLangCode(t.languageCode) !== targetNorm
    );
    if (foreignManual) return foreignManual;

    // 4. Otherwise any track in a non-target language (e.g. German auto-generated)
    const foreignAny = tracks.find(
      (t) => normalizeLangCode(t.languageCode) !== targetNorm
    );
    if (foreignAny) return foreignAny;

    // 5. Fallback to first manual track or first track overall
    return tracks.find((t) => t.kind !== 'asr') || tracks[0];
  }

  function findCapturedEntryForTrack(track, tlang = '') {
    if (!track) return null;
    const trackNorm = normalizeLangCode(track.languageCode);
    const tlangNorm = normalizeLangCode(tlang);

    // Prefer exact kind match first
    const exact = capturedEntries.find(
      (c) =>
        normalizeLangCode(c.lang) === trackNorm &&
        normalizeLangCode(c.tlang) === tlangNorm &&
        (c.kind || '') === (track.kind || '')
    );
    if (exact) return exact;

    return (
      capturedEntries.find(
        (c) =>
          normalizeLangCode(c.lang) === trackNorm &&
          normalizeLangCode(c.tlang) === tlangNorm
      ) || null
    );
  }

  async function loadPrimaryCues(track, token) {
    capturedPrimaryUrl = '';

    // 1. Check already-captured live timedtext response from YouTube's player
    const captured = findCapturedEntryForTrack(track, '');
    if (captured && captured.body) {
      const parsed = parseTimedText(captured.body);
      if (parsed.length > 0) {
        capturedPrimaryUrl = captured.url;
        return parsed;
      }
    }

    // 2. Fetch directly from track.baseUrl with fmt=json3
    if (track.baseUrl) {
      const url = buildYouTubeTrackUrl(track.baseUrl, '');
      const body = await fetchTimedText(url);
      if (token !== loadToken) return [];
      const parsed = parseTimedText(body);
      if (parsed.length > 0) {
        return parsed;
      }
    }

    return [];
  }

  async function loadYouTubeSecondaryCues(track, targetLang, token) {
    // 1. Prefer native human-written track in targetLang when available
    const nativeTrack = findNativeTargetTrack(captionTracks, track, targetLang);
    if (nativeTrack && nativeTrack.baseUrl) {
      const capturedNative = findCapturedEntryForTrack(nativeTrack, '');
      if (capturedNative && capturedNative.body) {
        const parsed = parseTimedText(capturedNative.body);
        if (parsed.length > 0) {
          return {
            cues: alignSecondaryCuesToPrimary(primaryCues, parsed),
            source: 'native',
            note: `Native ${nativeTrack.name || targetLang} captions`,
          };
        }
      }

      const nativeUrl = buildYouTubeTrackUrl(nativeTrack.baseUrl, '');
      const body = await fetchTimedText(nativeUrl);
      if (token !== loadToken) return null;
      const parsed = parseTimedText(body);
      if (parsed.length > 0) {
        return {
          cues: alignSecondaryCuesToPrimary(primaryCues, parsed),
          source: 'native',
          note: `Native ${nativeTrack.name || targetLang} captions`,
        };
      }
    }

    // 2. Use YouTube built-in auto-translate (&tlang=...)
    // Prefer captured live URL (which preserves any PO token) before track.baseUrl
    const baseCandidates = [capturedPrimaryUrl, track.baseUrl].filter(Boolean);
    for (const candidateBase of baseCandidates) {
      const tlangUrl = buildYouTubeTrackUrl(candidateBase, targetLang);
      const body = await fetchTimedText(tlangUrl);
      if (token !== loadToken) return null;
      const parsed = parseTimedText(body);
      if (parsed.length > 0) {
        return {
          cues: alignSecondaryCuesToPrimary(primaryCues, parsed),
          source: 'youtube-tlang',
          note: 'YouTube built-in translation (sentence-aligned)',
        };
      }
    }

    return null;
  }

  async function setupChromeTranslator(srcLang, tgtLang, token) {
    if (!chromeTranslator.isSupported()) {
      return {
        ok: false,
        status: 'unavailable',
        note: 'Chrome Translator API not supported in this browser',
      };
    }

    const availability = await chromeTranslator.checkAvailability(
      srcLang,
      tgtLang
    );
    if (token !== loadToken) return { ok: false, status: 'stale' };

    if (availability === 'unavailable') {
      return {
        ok: false,
        status: 'unavailable',
        note: `Chrome AI doesn't support ${srcLang} → ${tgtLang} on this device`,
      };
    }

    if (availability === 'downloadable') {
      // Requires a user gesture to trigger download
      const label = `${normalizeLangCode(srcLang).toUpperCase()} → ${normalizeLangCode(tgtLang).toUpperCase()}`;
      overlay.setBanner(
        `Chrome on-device translator (${label}) needs a one-time download`,
        'Download & Enable'
      );
      return {
        ok: false,
        status: 'needs-gesture',
        note: `Download Chrome ${label} language pack to translate locally`,
      };
    }

    const res = await chromeTranslator.ensureTranslator(
      srcLang,
      tgtLang,
      (pct) => {
        if (token === loadToken) {
          overlay.setBanner(`Downloading Chrome translator: ${pct}%`);
        }
      }
    );
    if (token !== loadToken) return { ok: false, status: 'stale' };

    if (res.ok) {
      overlay.setBanner('');
      return { ok: true, status: 'available', note: 'Chrome on-device AI' };
    }

    if (res.status === 'needs-gesture') {
      const label = `${normalizeLangCode(srcLang).toUpperCase()} → ${normalizeLangCode(tgtLang).toUpperCase()}`;
      overlay.setBanner(
        `Chrome on-device translator (${label}) needs a one-time download`,
        'Download & Enable'
      );
      return {
        ok: false,
        status: 'needs-gesture',
        note: `Click download to activate Chrome ${label} translator`,
      };
    }

    return {
      ok: false,
      status: 'unavailable',
      note: 'Chrome on-device translator unavailable',
    };
  }

  async function scheduleChromeLookahead() {
    if (
      lookaheadInProgress ||
      secondarySource !== 'chrome-ai' ||
      !primaryTrack ||
      sentenceGroups.length === 0
    ) {
      return;
    }

    lookaheadInProgress = true;
    const token = loadToken;
    const srcLang = primaryTrack.languageCode;
    const tgtLang = settings.targetLang;

    try {
      const timeMs = videoEl ? videoEl.currentTime * 1000 : 0;
      const startIdx = Math.max(0, findActiveOrNextIndex(sentenceGroups, timeMs));
      const endIdx = Math.min(sentenceGroups.length, startIdx + 7);

      for (let i = startIdx; i < endIdx; i++) {
        if (token !== loadToken || secondarySource !== 'chrome-ai') break;
        const group = sentenceGroups[i];
        if (!group) continue;
        if (chromeAlignedByGroup.has(group.id)) {
          continue;
        }
        const translated = await chromeTranslator.translateText(
          srcLang,
          tgtLang,
          group.text
        );
        if (token === loadToken && translated) {
          const groupCues = group.cueIndices.map((idx) => primaryCues[idx]);
          chromeAlignedByGroup.set(
            group.id,
            buildAlignedCuesForGroup(groupCues, translated)
          );
          renderCurrentTime();
        }
      }
    } finally {
      lookaheadInProgress = false;
    }
  }

  function renderCurrentTime() {
    if (!settings.enabled || !videoEl) {
      overlay.render('', '');
      return;
    }

    // Live DOM fallback mode when timedtext wasn't available
    if (secondarySource === 'dom-fallback') {
      if (domCaptionText) {
        overlay.setNativeCaptionsHidden(true);
        overlay.render(domCaptionText, domTranslatedText);
      } else {
        overlay.render('', '');
      }
      return;
    }

    if (primaryCues.length === 0) {
      overlay.setNativeCaptionsHidden(false);
      overlay.render('', '');
      return;
    }

    const timeMs = videoEl.currentTime * 1000;
    const primaryCue = findActiveCue(primaryCues, timeMs);

    let secondaryText = '';
    if (secondarySource === 'native' || secondarySource === 'youtube-tlang') {
      const secCue = findActiveCue(secondaryCues, timeMs);
      secondaryText = secCue ? secCue.text : '';
    } else if (secondarySource === 'chrome-ai' && primaryTrack) {
      const group = findActiveCue(sentenceGroups, timeMs);
      if (group) {
        let alignedForGroup = chromeAlignedByGroup.get(group.id);
        if (!alignedForGroup) {
          const cached = chromeTranslator.getCached(
            primaryTrack.languageCode,
            settings.targetLang,
            group.text
          );
          if (cached !== null) {
            const groupCues = group.cueIndices.map((idx) => primaryCues[idx]);
            alignedForGroup = buildAlignedCuesForGroup(groupCues, cached);
            chromeAlignedByGroup.set(group.id, alignedForGroup);
          }
        }
        if (alignedForGroup) {
          const subCue = findActiveCue(alignedForGroup, timeMs);
          secondaryText = subCue ? subCue.text : '';
        } else {
          scheduleChromeLookahead();
        }
      }
    }

    overlay.setNativeCaptionsHidden(true);
    overlay.render(primaryCue ? primaryCue.text : '', secondaryText);
  }

  function attachDomCaptionFallback(playerEl) {
    detachDomCaptionFallback();
    if (!playerEl) return;

    const captionContainer = playerEl.querySelector(
      '.ytp-caption-window-container'
    );
    if (!captionContainer) return;

    domCaptionObserver = new MutationObserver(() => {
      if (!settings.enabled || primaryCues.length > 0) return;
      if (domTranslateRaf !== null) return;

      domTranslateRaf = requestAnimationFrame(async () => {
        domTranslateRaf = null;
        const segments = captionContainer.querySelectorAll('.ytp-caption-segment');
        const text = Array.from(segments, (el) => (el.textContent || '').trim())
          .filter(Boolean)
          .join(' ')
          .trim();

        if (!text) {
          domCaptionText = '';
          domTranslatedText = '';
          if (secondarySource === 'dom-fallback') {
            overlay.render('', '');
          }
          return;
        }

        if (text === domCaptionText) return;
        domCaptionText = text;

        if (primaryTrack && chromeTranslator.lastStatus === 'available') {
          secondarySource = 'dom-fallback';
          statusNote = 'Live caption fallback (Chrome AI)';
          domTranslatedText = await chromeTranslator.translateText(
            primaryTrack.languageCode,
            settings.targetLang,
            text
          );
          renderCurrentTime();
        }
      });
    });

    domCaptionObserver.observe(captionContainer, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  function detachDomCaptionFallback() {
    if (domTranslateRaf !== null) {
      cancelAnimationFrame(domTranslateRaf);
      domTranslateRaf = null;
    }
    if (domCaptionObserver) {
      domCaptionObserver.disconnect();
      domCaptionObserver = null;
    }
    domCaptionText = '';
    domTranslatedText = '';
  }

  function bindVideoElement(playerEl) {
    const foundVideo = playerEl?.querySelector('video.html5-main-video') || null;
    if (foundVideo === videoEl) return;

    if (videoEl) {
      videoEl.removeEventListener('timeupdate', handleVideoTimeUpdate);
      videoEl.removeEventListener('seeked', handleVideoSeeked);
    }

    videoEl = foundVideo;
    if (videoEl) {
      videoEl.addEventListener('timeupdate', handleVideoTimeUpdate);
      videoEl.addEventListener('seeked', handleVideoSeeked);
    }
  }

  function handleVideoTimeUpdate() {
    renderCurrentTime();
  }

  function handleVideoSeeked() {
    renderCurrentTime();
    if (secondarySource === 'chrome-ai') {
      scheduleChromeLookahead();
    }
  }

  function startSyncLoop() {
    if (syncIntervalId !== null) return;
    // 150ms heartbeat complements timeupdate (which fires ~4x/sec) for crisp cue transitions
    syncIntervalId = window.setInterval(() => {
      if (settings.enabled && videoEl && !videoEl.paused) {
        renderCurrentTime();
      }
    }, 150);
  }

  async function waitForPlayer(timeoutMs = 6000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const player = document.querySelector('#movie_player.html5-video-player') ||
        document.querySelector('.html5-video-player');
      const video = player?.querySelector('video.html5-main-video');
      if (player && video) {
        return player;
      }
      await new Promise((r) => window.setTimeout(r, 200));
    }
    return null;
  }

  async function refreshVideoSubtitles() {
    const token = ++loadToken;
    const videoId = getVideoIdFromLocation();

    if (!videoId) {
      currentVideoId = '';
      captionTracks = [];
      primaryTrack = null;
      primaryCues = [];
      sentenceGroups = [];
      secondaryCues = [];
      secondarySource = 'none';
      statusNote = 'Open a YouTube video to use Dual Subtitles';
      overlay.setBanner('');
      overlay.setNativeCaptionsHidden(false);
      overlay.render('', '');
      return;
    }

    const playerEl = await waitForPlayer();
    if (token !== loadToken || !playerEl) return;

    overlay.mount(playerEl);
    overlay.applySettings(settings);
    bindVideoElement(playerEl);
    startSyncLoop();

    if (!settings.enabled) {
      overlay.setNativeCaptionsHidden(false);
      overlay.render('', '');
      return;
    }

    // Pull player tracklist & any early timedtext captures from MAIN-world bridge
    let playerData = await requestBridge('GET_PLAYER_DATA');
    if (token !== loadToken) return;

    // On SPA navigation, YouTube's playerResponse can take a moment to update to the new videoId
    if (!playerData || (playerData.videoId && playerData.videoId !== videoId) || (playerData.captionTracks?.length === 0)) {
      for (let attempt = 0; attempt < 6; attempt++) {
        await new Promise((r) => window.setTimeout(r, 350));
        if (token !== loadToken) return;
        playerData = await requestBridge('GET_PLAYER_DATA');
        if (
          playerData &&
          playerData.videoId === videoId &&
          playerData.captionTracks.length > 0
        ) {
          break;
        }
      }
    }

    if (token !== loadToken) return;

    currentVideoId = videoId;
    captionTracks = playerData?.captionTracks || [];
    activeYouTubeTrack = playerData?.activeTrack || null;
    if (Array.isArray(playerData?.captures)) {
      for (const cap of playerData.captures) {
        mergeCapturedEntry(cap);
      }
    }

    if (captionTracks.length === 0) {
      primaryTrack = null;
      primaryCues = [];
      secondaryCues = [];
      secondarySource = 'none';
      statusNote = 'No subtitles available for this video';
      overlay.setBanner('');
      overlay.setNativeCaptionsHidden(false);
      overlay.render('', '');
      return;
    }

    primaryTrack = pickPrimaryTrack(captionTracks, activeYouTubeTrack);
    if (!primaryTrack) return;

    await syncSavedWordsHighlight();
    if (token !== loadToken) return;

    // Load primary track cues
    primaryCues = await loadPrimaryCues(primaryTrack, token);
    if (token !== loadToken) return;

    if (primaryCues.length === 0) {
      // Gently ask YouTube to initialize captions module so signed timedtext may load
      await requestBridge('TRIGGER_CAPTIONS_MODULE');
      if (token !== loadToken) return;

      statusNote = 'Toggle YouTube CC once to load protected captions';
      attachDomCaptionFallback(playerEl);
      overlay.setNativeCaptionsHidden(false);
      overlay.render('', '');
      return;
    }

    detachDomCaptionFallback();
    sentenceGroups = groupCuesIntoSentences(primaryCues, {
      maxCues: 6,
      maxChars: 300,
      maxGapMs: 1400,
    });
    chromeAlignedByGroup = new Map();
    secondaryCues = [];
    secondarySource = 'none';
    overlay.setBanner('');

    const primaryNorm = normalizeLangCode(primaryTrack.languageCode);
    const targetNorm = normalizeLangCode(settings.targetLang);

    if (primaryNorm === targetNorm) {
      statusNote = 'Primary and target language are the same';
      renderCurrentTime();
      return;
    }

    // Choose translation engine
    if (settings.engine === 'chrome') {
      const chromeRes = await setupChromeTranslator(
        primaryTrack.languageCode,
        settings.targetLang,
        token
      );
      if (token !== loadToken) return;

      if (chromeRes.ok) {
        secondarySource = 'chrome-ai';
        statusNote = chromeRes.note;
        scheduleChromeLookahead();
      } else {
        statusNote = chromeRes.note;
      }
    } else if (settings.engine === 'youtube') {
      const ytRes = await loadYouTubeSecondaryCues(
        primaryTrack,
        settings.targetLang,
        token
      );
      if (token !== loadToken) return;

      if (ytRes) {
        secondaryCues = ytRes.cues;
        secondarySource = ytRes.source;
        statusNote = ytRes.note;
      } else {
        statusNote = 'YouTube translation unavailable for this track';
      }
    } else {
      // 'auto': Native track → YouTube built-in translation → Chrome on-device AI fallback
      const ytRes = await loadYouTubeSecondaryCues(
        primaryTrack,
        settings.targetLang,
        token
      );
      if (token !== loadToken) return;

      if (ytRes) {
        secondaryCues = ytRes.cues;
        secondarySource = ytRes.source;
        statusNote = ytRes.note;
      } else {
        const chromeRes = await setupChromeTranslator(
          primaryTrack.languageCode,
          settings.targetLang,
          token
        );
        if (token !== loadToken) return;

        if (chromeRes.ok) {
          secondarySource = 'chrome-ai';
          statusNote = `${chromeRes.note} (fallback)`;
          scheduleChromeLookahead();
        } else {
          statusNote = chromeRes.note;
        }
      }
    }

    renderCurrentTime();
  }

  function mergeCapturedEntry(entry) {
    if (!entry || !entry.videoId || !entry.body) return;
    if (currentVideoId && entry.videoId !== currentVideoId) return;

    const idx = capturedEntries.findIndex(
      (c) =>
        c.lang === entry.lang &&
        c.tlang === entry.tlang &&
        c.kind === entry.kind &&
        c.name === entry.name
    );
    if (idx >= 0) {
      capturedEntries[idx] = entry;
    } else {
      capturedEntries.push(entry);
    }
  }

  // Listen to MAIN-world bridge messages
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) {
      return;
    }
    const msg = event.data;
    if (!msg || msg.source !== BRIDGE_SOURCE) return;

    if (
      msg.type === 'PLAYER_DATA' ||
      msg.type === 'FETCH_TIMEDTEXT_RESULT' ||
      msg.type === 'TRIGGER_CAPTIONS_RESULT'
    ) {
      const reqId = msg.payload?.requestId;
      const pending = pendingBridgeRequests.get(reqId);
      if (pending) {
        window.clearTimeout(pending.timer);
        pendingBridgeRequests.delete(reqId);
        pending.resolve(
          msg.type === 'PLAYER_DATA'
            ? msg.payload.data
            : msg.type === 'FETCH_TIMEDTEXT_RESULT'
            ? msg.payload.result
            : msg.payload.ok
        );
      }
      return;
    }

    if (msg.type === 'TIMEDTEXT_CAPTURED') {
      const entry = msg.payload;
      const videoId = getVideoIdFromLocation();
      if (!entry || (videoId && entry.videoId !== videoId)) return;

      mergeCapturedEntry(entry);

      // If we were waiting for captions (or the user switched YouTube's CC language),
      // refresh automatically
      if (settings.enabled && !entry.tlang) {
        const switchedLang =
          primaryTrack &&
          normalizeLangCode(entry.lang) !==
            normalizeLangCode(primaryTrack.languageCode);

        if (primaryCues.length === 0 || (switchedLang && settings.preferredPrimaryLang === 'auto')) {
          activeYouTubeTrack = {
            languageCode: entry.lang,
            kind: entry.kind,
            name: entry.name || entry.lang,
            vssId: '',
          };
          refreshVideoSubtitles();
        }
      }
    }
  });

  // React to YouTube SPA navigation
  function handleNavigation() {
    const nextVideoId = getVideoIdFromLocation();
    if (nextVideoId !== currentVideoId) {
      capturedEntries = [];
      primaryCues = [];
      secondaryCues = [];
      sentenceGroups = [];
      chromeAlignedByGroup = new Map();
      secondarySource = 'none';
      autoPausedByHover = false;
      refreshVideoSubtitles();
    }
  }

  window.addEventListener('yt-navigate-finish', handleNavigation);
  window.addEventListener('yt-page-data-updated', () => {
    const vid = getVideoIdFromLocation();
    if (vid && (vid !== currentVideoId || captionTracks.length === 0)) {
      refreshVideoSubtitles();
    }
  });
  window.addEventListener('popstate', handleNavigation);

  // Sync settings & vocabulary changes from popup or other tabs
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[DualSubVocab.STORAGE_KEY]) {
      syncSavedWordsHighlight();
      return;
    }

    if (areaName !== 'sync') return;

    let needsReload = false;
    const reloadKeys = new Set([
      'enabled',
      'targetLang',
      'engine',
      'preferredPrimaryLang',
    ]);

    for (const [key, { newValue }] of Object.entries(changes)) {
      if (newValue !== undefined) {
        settings[key] = newValue;
        if (reloadKeys.has(key)) {
          needsReload = true;
        }
      }
    }

    overlay.applySettings(settings);
    if (needsReload) {
      refreshVideoSubtitles();
    } else {
      renderCurrentTime();
    }
  });

  // Popup communication
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'GET_STATUS') {
      (async () => {
        let chromeAvailability = 'unavailable';
        if (primaryTrack) {
          chromeAvailability = await chromeTranslator.checkAvailability(
            primaryTrack.languageCode,
            settings.targetLang
          );
        } else if (chromeTranslator.isSupported()) {
          chromeAvailability = 'supported';
        }

        sendResponse({
          isVideoPage: Boolean(getVideoIdFromLocation()),
          videoId: currentVideoId,
          enabled: settings.enabled,
          captionTracks: captionTracks.map((t) => ({
            vssId: t.vssId,
            languageCode: t.languageCode,
            kind: t.kind,
            name: t.name,
          })),
          primaryTrack: primaryTrack
            ? {
                vssId: primaryTrack.vssId,
                languageCode: primaryTrack.languageCode,
                kind: primaryTrack.kind,
                name: primaryTrack.name,
              }
            : null,
          secondarySource,
          primaryCueCount: primaryCues.length,
          secondaryCueCount:
            secondarySource === 'chrome-ai'
              ? sentenceGroups.length
              : secondaryCues.length,
          chromeSupported: chromeTranslator.isSupported(),
          chromeAvailability,
          chromeDownloadProgress: chromeTranslator.downloadProgress,
          statusNote,
        });
      })();
      return true;
    }

    if (message.type === 'RELOAD_SUBTITLES') {
      (async () => {
        await refreshVideoSubtitles();
        sendResponse({ ok: true });
      })();
      return true;
    }

    return false;
  });

  // Bootstrap
  (async () => {
    try {
      const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
      settings = { ...DEFAULT_SETTINGS, ...stored };
    } catch {
      settings = { ...DEFAULT_SETTINGS };
    }

    if (getVideoIdFromLocation()) {
      await refreshVideoSubtitles();
    }
  })();
})();
