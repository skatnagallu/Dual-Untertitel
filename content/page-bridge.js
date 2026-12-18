(() => {
  'use strict';

  if (window.__dualSubBridgeInstalled) return;
  window.__dualSubBridgeInstalled = true;

  const BRIDGE_SOURCE = 'dualsub-bridge';
  const CONTENT_SOURCE = 'dualsub-content';
  const MAX_CACHED_VIDEOS = 6;

  const origFetch = window.fetch.bind(window);
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;

  /** @type {Map<string, Array<{url: string, body: string, lang: string, tlang: string, kind: string, name: string, fmt: string, capturedAt: number}>>} */
  const capturedByVideo = new Map();

  function postToContent(type, payload) {
    window.postMessage(
      {
        source: BRIDGE_SOURCE,
        type,
        payload,
      },
      window.location.origin
    );
  }

  function parseTimedTextMeta(rawUrl) {
    try {
      const urlObj = new URL(rawUrl, window.location.origin);
      if (!urlObj.pathname.includes('/api/timedtext')) return null;
      const params = urlObj.searchParams;
      return {
        url: urlObj.toString(),
        videoId: params.get('v') || getCurrentVideoIdFromUrl() || '',
        lang: params.get('lang') || '',
        tlang: params.get('tlang') || '',
        kind: params.get('kind') || '',
        name: params.get('name') || '',
        fmt: params.get('fmt') || '',
      };
    } catch {
      return null;
    }
  }

  function getCurrentVideoIdFromUrl() {
    try {
      const url = new URL(window.location.href);
      if (url.pathname === '/watch') {
        return url.searchParams.get('v') || '';
      }
      const shortsMatch = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{11})/);
      if (shortsMatch) return shortsMatch[1];
      const liveMatch = url.pathname.match(/^\/live\/([a-zA-Z0-9_-]{11})/);
      if (liveMatch) return liveMatch[1];
    } catch {
      // Ignore URL parse errors
    }
    return '';
  }

  function storeCapture(meta, body) {
    if (!meta || !meta.videoId || !body || body.trim().length === 0) return;

    const entry = {
      url: meta.url,
      body,
      videoId: meta.videoId,
      lang: meta.lang,
      tlang: meta.tlang,
      kind: meta.kind,
      name: meta.name,
      fmt: meta.fmt,
      capturedAt: Date.now(),
    };

    let list = capturedByVideo.get(meta.videoId);
    if (!list) {
      if (capturedByVideo.size >= MAX_CACHED_VIDEOS) {
        const oldestKey = capturedByVideo.keys().next().value;
        capturedByVideo.delete(oldestKey);
      }
      list = [];
      capturedByVideo.set(meta.videoId, list);
    }

    // Replace existing capture with the same lang/tlang/kind/name signature
    const idx = list.findIndex(
      (item) =>
        item.lang === entry.lang &&
        item.tlang === entry.tlang &&
        item.kind === entry.kind &&
        item.name === entry.name
    );
    if (idx >= 0) {
      list[idx] = entry;
    } else {
      list.push(entry);
    }

    postToContent('TIMEDTEXT_CAPTURED', entry);
  }

  // Intercept fetch for YouTube's own timedtext requests
  window.fetch = async function dualSubFetch(input, init) {
    const rawUrl = typeof input === 'string' ? input : input?.url || '';
    const meta = parseTimedTextMeta(rawUrl);
    const response = await origFetch(input, init);

    if (meta && response && response.ok) {
      try {
        const cloned = response.clone();
        const text = await cloned.text();
        storeCapture(meta, text);
      } catch {
        // Non-fatal: leave original response untouched
      }
    }

    return response;
  };

  // Intercept XMLHttpRequest for YouTube's own timedtext requests
  XMLHttpRequest.prototype.open = function dualSubXhrOpen(method, url, ...rest) {
    this.__dualSubUrl = typeof url === 'string' ? url : String(url || '');
    return origXhrOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function dualSubXhrSend(...args) {
    const meta = parseTimedTextMeta(this.__dualSubUrl);
    if (meta) {
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.status >= 200 && this.status < 300) {
              const text =
                typeof this.responseText === 'string' ? this.responseText : '';
              storeCapture(meta, text);
            }
          } catch {
            // Non-fatal
          }
        },
        { once: true }
      );
    }
    return origXhrSend.apply(this, args);
  };

  function extractTrackName(track) {
    if (!track) return '';
    if (track.name?.simpleText) return track.name.simpleText;
    if (Array.isArray(track.name?.runs)) {
      return track.name.runs.map((r) => r.text || '').join('');
    }
    if (typeof track.displayName === 'string') return track.displayName;
    return track.languageCode || '';
  }

  function getPlayerData() {
    const player = document.getElementById('movie_player');
    let playerResponse = null;

    try {
      if (player && typeof player.getPlayerResponse === 'function') {
        playerResponse = player.getPlayerResponse();
      }
    } catch {
      // Ignore
    }

    const urlVideoId = getCurrentVideoIdFromUrl();
    const responseVideoId = playerResponse?.videoDetails?.videoId || '';

    // Fall back to ytInitialPlayerResponse only if it matches the current video ID
    if (
      (!playerResponse || (urlVideoId && responseVideoId !== urlVideoId)) &&
      window.ytInitialPlayerResponse &&
      (!urlVideoId ||
        window.ytInitialPlayerResponse?.videoDetails?.videoId === urlVideoId)
    ) {
      playerResponse = window.ytInitialPlayerResponse;
    }

    const videoId =
      urlVideoId ||
      playerResponse?.videoDetails?.videoId ||
      (player && typeof player.getVideoData === 'function'
        ? player.getVideoData()?.video_id || ''
        : '');

    const rawTracks =
      playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks ||
      [];

    const captionTracks = rawTracks.map((t) => ({
      baseUrl: t.baseUrl || '',
      languageCode: t.languageCode || '',
      vssId: t.vssId || '',
      kind: t.kind || '',
      isTranslatable: Boolean(t.isTranslatable),
      name: extractTrackName(t),
    }));

    let activeTrack = null;
    try {
      if (player && typeof player.getOption === 'function') {
        const current = player.getOption('captions', 'track');
        if (current && current.languageCode) {
          activeTrack = {
            languageCode: current.languageCode || '',
            vssId: current.vssId || '',
            kind: current.kind || '',
            name: current.displayName || current.name || current.languageCode || '',
          };
        }
      }
    } catch {
      // Captions module may not be loaded yet
    }

    const captures = videoId ? capturedByVideo.get(videoId) || [] : [];

    return {
      videoId,
      captionTracks,
      activeTrack,
      captures,
    };
  }

  function triggerCaptionsModule() {
    try {
      const player = document.getElementById('movie_player');
      if (!player) return false;
      if (typeof player.loadModule === 'function') {
        player.loadModule('captions');
      }
      return true;
    } catch {
      return false;
    }
  }

  async function fetchTimedTextInMainWorld(url) {
    try {
      const resp = await origFetch(url, { credentials: 'same-origin' });
      if (!resp.ok) {
        return { ok: false, status: resp.status, body: '' };
      }
      const body = await resp.text();
      return { ok: true, status: resp.status, body };
    } catch (err) {
      return { ok: false, status: 0, body: '', error: String(err) };
    }
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.origin !== window.location.origin) {
      return;
    }
    const msg = event.data;
    if (!msg || msg.source !== CONTENT_SOURCE) return;

    if (msg.type === 'GET_PLAYER_DATA') {
      postToContent('PLAYER_DATA', {
        requestId: msg.requestId,
        data: getPlayerData(),
      });
    } else if (msg.type === 'FETCH_TIMEDTEXT') {
      const result = await fetchTimedTextInMainWorld(msg.url);
      postToContent('FETCH_TIMEDTEXT_RESULT', {
        requestId: msg.requestId,
        result,
      });
    } else if (msg.type === 'TRIGGER_CAPTIONS_MODULE') {
      const ok = triggerCaptionsModule();
      postToContent('TRIGGER_CAPTIONS_RESULT', {
        requestId: msg.requestId,
        ok,
      });
    }
  });
})();
