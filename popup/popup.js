(() => {
  'use strict';

  const {
    DEFAULT_SETTINGS,
    SUPPORTED_LANGUAGES,
    SECONDARY_COLOR_PRESETS,
    normalizeLangCode,
    toChromeLangCode,
  } = globalThis.DualSubConfig;
  const DualSubVocab = globalThis.DualSubVocab;
  const DualSubGrammar = globalThis.DualSubGrammar;

  let currentSettings = { ...DEFAULT_SETTINGS };
  let activeTabId = null;
  let lastTabStatus = null;

  // Vocabulary UI state
  let vocabEntries = [];
  let vocabSearchQuery = '';
  let vocabPosFilter = 'all';
  let clearConfirmArmed = false;
  let clearConfirmTimer = null;
  let upgradingLegacy = false;

  const els = {
    enabledToggle: document.getElementById('enabledToggle'),
    tabSettingsBtn: document.getElementById('tabSettingsBtn'),
    tabVocabBtn: document.getElementById('tabVocabBtn'),
    vocabCountBadge: document.getElementById('vocabCountBadge'),
    settingsPanel: document.getElementById('settingsPanel'),
    vocabPanel: document.getElementById('vocabPanel'),

    statusDot: document.getElementById('statusDot'),
    statusTitle: document.getElementById('statusTitle'),
    statusDetail: document.getElementById('statusDetail'),
    chromeDownloadRow: document.getElementById('chromeDownloadRow'),
    downloadModelBtn: document.getElementById('downloadModelBtn'),
    downloadProgress: document.getElementById('downloadProgress'),
    targetLangSelect: document.getElementById('targetLangSelect'),
    engineSelect: document.getElementById('engineSelect'),
    primaryTrackField: document.getElementById('primaryTrackField'),
    primaryTrackSelect: document.getElementById('primaryTrackSelect'),
    fontSizeRange: document.getElementById('fontSizeRange'),
    fontSizeValue: document.getElementById('fontSizeValue'),
    bottomOffsetRange: document.getElementById('bottomOffsetRange'),
    bottomOffsetValue: document.getElementById('bottomOffsetValue'),
    colorSwatches: document.getElementById('colorSwatches'),
    blurSecondaryToggle: document.getElementById('blurSecondaryToggle'),
    pauseOnHoverToggle: document.getElementById('pauseOnHoverToggle'),
    swapOrderToggle: document.getElementById('swapOrderToggle'),
    resetBtn: document.getElementById('resetBtn'),

    vocabSearchInput: document.getElementById('vocabSearchInput'),
    vocabPosFilters: document.getElementById('vocabPosFilters'),
    vocabSummary: document.getElementById('vocabSummary'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    clearVocabBtn: document.getElementById('clearVocabBtn'),
    vocabList: document.getElementById('vocabList'),
  };

  function switchTab(tabName) {
    const isVocab = tabName === 'vocab';
    els.tabSettingsBtn.classList.toggle('active', !isVocab);
    els.tabSettingsBtn.setAttribute('aria-selected', !isVocab ? 'true' : 'false');
    els.tabVocabBtn.classList.toggle('active', isVocab);
    els.tabVocabBtn.setAttribute('aria-selected', isVocab ? 'true' : 'false');

    els.settingsPanel.hidden = isVocab;
    els.vocabPanel.hidden = !isVocab;

    if (isVocab) {
      loadAndRenderVocab();
    }
  }

  function populateLanguageOptions() {
    els.targetLangSelect.textContent = '';
    for (const lang of SUPPORTED_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = lang.code;
      opt.textContent = lang.name;
      els.targetLangSelect.appendChild(opt);
    }
  }

  function renderColorSwatches() {
    els.colorSwatches.textContent = '';
    for (const preset of SECONDARY_COLOR_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch';
      btn.setAttribute('role', 'radio');
      btn.setAttribute(
        'aria-checked',
        currentSettings.secondaryColor === preset.value ? 'true' : 'false'
      );
      btn.dataset.color = preset.value;

      const dot = document.createElement('span');
      dot.className = 'swatch-dot';
      dot.style.background = preset.value;

      const label = document.createElement('span');
      label.textContent = preset.label.split(' ')[0];

      btn.appendChild(dot);
      btn.appendChild(label);
      btn.addEventListener('click', async () => {
        await updateSetting('secondaryColor', preset.value);
        renderColorSwatches();
      });

      els.colorSwatches.appendChild(btn);
    }
  }

  function syncFormFromSettings() {
    els.enabledToggle.checked = Boolean(currentSettings.enabled);
    els.targetLangSelect.value = currentSettings.targetLang;
    els.engineSelect.value = currentSettings.engine;
    els.fontSizeRange.value = String(currentSettings.fontSize);
    els.fontSizeValue.textContent = `${currentSettings.fontSize}px`;
    els.bottomOffsetRange.value = String(currentSettings.bottomOffset);
    els.bottomOffsetValue.textContent = `${currentSettings.bottomOffset}px`;
    els.blurSecondaryToggle.checked = Boolean(currentSettings.blurSecondary);
    els.pauseOnHoverToggle.checked = Boolean(currentSettings.pauseOnHover);
    els.swapOrderToggle.checked = Boolean(currentSettings.swapOrder);
    renderColorSwatches();
  }

  async function updateSetting(key, value) {
    currentSettings[key] = value;
    await chrome.storage.sync.set({ [key]: value });
    window.setTimeout(fetchActiveTabStatus, 350);
  }

  function populatePrimaryTracks(tracks, activePrimary) {
    if (!Array.isArray(tracks) || tracks.length <= 1) {
      els.primaryTrackField.hidden = true;
      return;
    }

    els.primaryTrackField.hidden = false;
    els.primaryTrackSelect.textContent = '';

    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = activePrimary
      ? `Auto (${activePrimary.name || activePrimary.languageCode})`
      : 'Auto-detect';
    els.primaryTrackSelect.appendChild(autoOpt);

    for (const t of tracks) {
      const opt = document.createElement('option');
      opt.value = t.vssId || t.languageCode;
      const asrTag = t.kind === 'asr' ? ' · auto' : '';
      opt.textContent = `${t.name || t.languageCode}${asrTag}`;
      els.primaryTrackSelect.appendChild(opt);
    }

    const exists = Array.from(els.primaryTrackSelect.options).some(
      (o) => o.value === currentSettings.preferredPrimaryLang
    );
    els.primaryTrackSelect.value = exists
      ? currentSettings.preferredPrimaryLang
      : 'auto';
  }

  function renderStatus(status) {
    lastTabStatus = status;
    els.chromeDownloadRow.hidden = true;
    els.downloadProgress.textContent = '';

    if (!status) {
      els.statusDot.className = 'status-dot';
      els.statusTitle.textContent = 'Not on a YouTube video';
      els.statusDetail.textContent =
        'Open any YouTube video with subtitles to see dual captions.';
      els.primaryTrackField.hidden = true;
      return;
    }

    if (!status.isVideoPage) {
      els.statusDot.className = 'status-dot';
      els.statusTitle.textContent = 'YouTube ready';
      els.statusDetail.textContent = 'Open a video to activate dual subtitles.';
      els.primaryTrackField.hidden = true;
      return;
    }

    populatePrimaryTracks(status.captionTracks, status.primaryTrack);

    if (!status.enabled) {
      els.statusDot.className = 'status-dot';
      els.statusTitle.textContent = 'Dual subtitles paused';
      els.statusDetail.textContent = 'Toggle the switch above to resume.';
      return;
    }

    if (!status.primaryTrack) {
      els.statusDot.className = 'status-dot warn';
      els.statusTitle.textContent = 'No captions detected';
      els.statusDetail.textContent =
        status.statusNote || 'This video does not appear to have subtitles.';
      return;
    }

    const srcLabel =
      status.primaryTrack.name || status.primaryTrack.languageCode.toUpperCase();
    const tgtObj = SUPPORTED_LANGUAGES.find(
      (l) => l.code === currentSettings.targetLang
    );
    const tgtLabel = tgtObj
      ? tgtObj.name.split(' (')[0]
      : currentSettings.targetLang.toUpperCase();

    if (status.secondarySource !== 'none') {
      els.statusDot.className = 'status-dot ok';
      els.statusTitle.textContent = `${srcLabel} → ${tgtLabel}`;
      els.statusDetail.textContent = status.statusNote || 'Dual subtitles active';
    } else {
      els.statusDot.className = 'status-dot warn';
      els.statusTitle.textContent = `${srcLabel} loaded`;
      els.statusDetail.textContent =
        status.statusNote || 'Secondary translation not active yet.';
    }

    const needsChromeDownload =
      status.chromeAvailability === 'downloadable' &&
      (currentSettings.engine === 'chrome' ||
        (currentSettings.engine === 'auto' && status.secondarySource === 'none')) &&
      normalizeLangCode(status.primaryTrack.languageCode) !==
        normalizeLangCode(currentSettings.targetLang);

    if (needsChromeDownload) {
      els.chromeDownloadRow.hidden = false;
      els.downloadModelBtn.disabled = false;
      els.downloadModelBtn.textContent = `Download ${normalizeLangCode(status.primaryTrack.languageCode).toUpperCase()}→${normalizeLangCode(currentSettings.targetLang).toUpperCase()} Pack`;
    }
  }

  async function fetchActiveTabStatus() {
    try {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (!tab || !tab.id) {
        renderStatus(null);
        return;
      }
      activeTabId = tab.id;
      const status = await chrome.tabs.sendMessage(tab.id, {
        type: 'GET_STATUS',
      });
      renderStatus(status);
    } catch {
      renderStatus(null);
    }
  }

  // ---------- Vocabulary Tab ----------

  function getFilteredVocab() {
    const q = vocabSearchQuery.trim().toLowerCase();
    const mainPos = new Set(['Noun', 'Verb', 'Adjective']);

    return vocabEntries.filter((item) => {
      if (vocabPosFilter === 'other') {
        if (mainPos.has(item.pos)) return false;
      } else if (vocabPosFilter !== 'all') {
        if (item.pos !== vocabPosFilter) return false;
      }

      if (!q) return true;
      const haystack = [
        item.word,
        item.lemma,
        item.article,
        item.pos,
        item.plural,
        item.perfekt,
        item.praeteritum,
        item.translation,
        item.example,
        item.exampleTranslation,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }

  function buildVocabCard(entry) {
    const card = document.createElement('article');
    card.className = 'vocab-card';

    // Header row: [article] [lemma] [from word] ... [POS] [×]
    const head = document.createElement('div');
    head.className = 'vocab-card-head';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'vocab-title-group';

    if (entry.article) {
      const art = document.createElement('span');
      const genderClass =
        entry.gender === 'm' || entry.gender === 'f' || entry.gender === 'n'
          ? entry.gender
          : 'mixed';
      art.className = `article-pill ${genderClass}`;
      art.textContent = entry.article;
      titleGroup.appendChild(art);
    }

    const wordEl = document.createElement('span');
    wordEl.className = 'vocab-word';
    wordEl.textContent = entry.lemma || entry.word;
    titleGroup.appendChild(wordEl);

    if (
      entry.lemma &&
      entry.word &&
      entry.lemma.toLowerCase() !== entry.word.toLowerCase()
    ) {
      const formNote = document.createElement('span');
      formNote.className = 'vocab-form-note';
      formNote.textContent = `from "${entry.word}"`;
      titleGroup.appendChild(formNote);
    }

    head.appendChild(titleGroup);

    const headRight = document.createElement('div');
    headRight.className = 'vocab-head-right';

    if (entry.pos) {
      const posEl = document.createElement('span');
      posEl.className = 'pos-pill';
      posEl.textContent = entry.pos;
      headRight.appendChild(posEl);
    } else if (!entry.enriched) {
      const loadingEl = document.createElement('span');
      loadingEl.className = 'pos-pill';
      loadingEl.textContent = 'Loading…';
      headRight.appendChild(loadingEl);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'vocab-delete-btn';
    delBtn.setAttribute('aria-label', `Remove ${entry.lemma || entry.word}`);
    delBtn.title = 'Remove word';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', async () => {
      vocabEntries = await DualSubVocab.removeEntry(entry.id);
      renderVocabList();
    });
    headRight.appendChild(delBtn);

    head.appendChild(headRight);
    card.appendChild(head);

    // Grammar details chips (Plural, Perfekt, Präteritum, 3rd person, Comparative)
    const chips = [];
    if (entry.plural) {
      chips.push({ text: `Pl: die ${entry.plural}`, cls: '' });
    }
    if (entry.perfekt) {
      chips.push({ text: `Perfekt: ${entry.perfekt}`, cls: 'perfekt' });
    }
    if (entry.praeteritum) {
      chips.push({ text: `Prät: ${entry.praeteritum}`, cls: '' });
    }
    if (entry.praesens3) {
      chips.push({ text: `er/sie: ${entry.praesens3}`, cls: '' });
    }
    if (entry.comparative) {
      chips.push({ text: entry.comparative, cls: '' });
    }

    if (chips.length > 0) {
      const grammarRow = document.createElement('div');
      grammarRow.className = 'vocab-grammar';
      for (const ch of chips) {
        const span = document.createElement('span');
        span.className = ch.cls ? `grammar-chip ${ch.cls}` : 'grammar-chip';
        span.textContent = ch.text;
        grammarRow.appendChild(span);
      }
      card.appendChild(grammarRow);
    }

    // Translation
    if (entry.translation) {
      const tr = document.createElement('p');
      tr.className = 'vocab-translation';
      tr.textContent = entry.translation;
      card.appendChild(tr);
    }

    // Clean usage example sentence
    if (entry.example) {
      const exBox = document.createElement('div');
      exBox.className = 'vocab-example';

      const exLabel = document.createElement('span');
      exLabel.className = 'vocab-example-label';
      exLabel.textContent = 'Example';
      exBox.appendChild(exLabel);

      const exPrimary = document.createElement('div');
      exPrimary.className = 'vocab-example-primary';
      exPrimary.textContent = entry.example;
      exBox.appendChild(exPrimary);

      if (entry.exampleTranslation) {
        const exTr = document.createElement('div');
        exTr.className = 'vocab-example-translation';
        exTr.textContent = entry.exampleTranslation;
        exBox.appendChild(exTr);
      }

      card.appendChild(exBox);
    }

    return card;
  }

  function renderVocabList() {
    const total = vocabEntries.length;
    els.vocabCountBadge.textContent = String(total);

    const filtered = getFilteredVocab();
    els.vocabSummary.textContent =
      filtered.length === total
        ? `${total} ${total === 1 ? 'word' : 'words'}`
        : `${filtered.length} of ${total} words`;

    els.exportCsvBtn.disabled = total === 0;
    els.clearVocabBtn.disabled = total === 0;

    els.vocabList.textContent = '';

    if (total === 0) {
      const empty = document.createElement('div');
      empty.className = 'vocab-empty';
      const strong = document.createElement('strong');
      strong.textContent = 'No saved words yet';
      empty.appendChild(strong);
      empty.appendChild(
        document.createTextNode(
          'Click any word in the top YouTube subtitle line to save it instantly with gender, article, part of speech, and Perfekt form.'
        )
      );
      els.vocabList.appendChild(empty);
      return;
    }

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vocab-empty';
      empty.textContent = 'No words match your filter.';
      els.vocabList.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const entry of filtered) {
      frag.appendChild(buildVocabCard(entry));
    }
    els.vocabList.appendChild(frag);
  }

  async function translateWithChromeIfReady(sourceLang, targetLang, text) {
    if (!text || !('Translator' in self)) return '';
    try {
      const src = toChromeLangCode(sourceLang);
      const tgt = toChromeLangCode(targetLang);
      if (!src || !tgt || src === tgt) return '';
      const avail = await self.Translator.availability({
        sourceLanguage: src,
        targetLanguage: tgt,
      });
      if (avail !== 'available') return '';
      const tr = await self.Translator.create({
        sourceLanguage: src,
        targetLanguage: tgt,
      });
      return ((await tr.translate(text)) || '').trim();
    } catch {
      return '';
    }
  }

  /**
   * Automatically refreshes older v1.1 entries (or entries with leaked CSS / missing examples)
   * when opening the Vocabulary tab so existing saved words clean themselves up immediately.
   */
  async function upgradeLegacyVocabEntries() {
    if (upgradingLegacy || !DualSubGrammar) return;
    const stale = vocabEntries.filter(
      (item) =>
        (item.schemaVersion || 1) < DualSubVocab.CURRENT_SCHEMA_VERSION ||
        (item.translation && item.translation.includes('.mw-parser-output'))
    );
    if (stale.length === 0) return;

    upgradingLegacy = true;
    try {
      for (const item of stale) {
        const grammar = await DualSubGrammar.lookupWordGrammar(
          item.word,
          item.sourceLang || 'de',
          item.targetLang || 'en'
        );

        let translation = grammar?.translation || '';
        const example = grammar?.example || '';
        let exampleTranslation = grammar?.exampleTranslation || '';

        if (!translation) {
          translation = await translateWithChromeIfReady(
            item.sourceLang || 'de',
            item.targetLang || 'en',
            grammar?.lemma || item.word
          );
        }
        if (example && !exampleTranslation) {
          exampleTranslation = await translateWithChromeIfReady(
            item.sourceLang || 'de',
            item.targetLang || 'en',
            example
          );
        }

        await DualSubVocab.updateEntry(item.id, {
          enriched: true,
          ...(grammar
            ? {
                lemma: grammar.lemma || item.word,
                pos: grammar.pos || item.pos || '',
                article: grammar.article || '',
                gender: grammar.gender || '',
                plural: grammar.plural || '',
                perfekt: grammar.perfekt || '',
                praeteritum: grammar.praeteritum || '',
                praesens3: grammar.praesens3 || '',
                comparative: grammar.comparative || '',
              }
            : {}),
          translation: translation || (item.translation || '').replace(/\.mw-parser-output[\s\S]*$/, '').trim(),
          example,
          exampleTranslation,
        });
      }
      vocabEntries = await DualSubVocab.getAll();
      renderVocabList();
    } finally {
      upgradingLegacy = false;
    }
  }

  async function loadAndRenderVocab() {
    try {
      vocabEntries = await DualSubVocab.getAll();
    } catch {
      vocabEntries = [];
    }
    renderVocabList();
    upgradeLegacyVocabEntries();
  }

  function exportVocabCsv() {
    const toExport = getFilteredVocab();
    if (toExport.length === 0) return;

    const csvContent = DualSubVocab.toCsv(toExport);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = `youtube-dual-subtitles-vocab-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function resetClearConfirm() {
    clearConfirmArmed = false;
    if (clearConfirmTimer !== null) {
      window.clearTimeout(clearConfirmTimer);
      clearConfirmTimer = null;
    }
    els.clearVocabBtn.classList.remove('confirming');
    els.clearVocabBtn.textContent = 'Clear';
  }

  function bindListeners() {
    els.tabSettingsBtn.addEventListener('click', () => switchTab('settings'));
    els.tabVocabBtn.addEventListener('click', () => switchTab('vocab'));

    els.enabledToggle.addEventListener('change', async () => {
      await updateSetting('enabled', els.enabledToggle.checked);
    });

    els.targetLangSelect.addEventListener('change', async () => {
      await updateSetting('targetLang', els.targetLangSelect.value);
    });

    els.engineSelect.addEventListener('change', async () => {
      await updateSetting('engine', els.engineSelect.value);
    });

    els.primaryTrackSelect.addEventListener('change', async () => {
      await updateSetting('preferredPrimaryLang', els.primaryTrackSelect.value);
    });

    els.fontSizeRange.addEventListener('input', () => {
      els.fontSizeValue.textContent = `${els.fontSizeRange.value}px`;
    });
    els.fontSizeRange.addEventListener('change', async () => {
      await updateSetting('fontSize', Number(els.fontSizeRange.value));
    });

    els.bottomOffsetRange.addEventListener('input', () => {
      els.bottomOffsetValue.textContent = `${els.bottomOffsetRange.value}px`;
    });
    els.bottomOffsetRange.addEventListener('change', async () => {
      await updateSetting('bottomOffset', Number(els.bottomOffsetRange.value));
    });

    els.blurSecondaryToggle.addEventListener('change', async () => {
      await updateSetting('blurSecondary', els.blurSecondaryToggle.checked);
    });

    els.pauseOnHoverToggle.addEventListener('change', async () => {
      await updateSetting('pauseOnHover', els.pauseOnHoverToggle.checked);
    });

    els.swapOrderToggle.addEventListener('change', async () => {
      await updateSetting('swapOrder', els.swapOrderToggle.checked);
    });

    els.downloadModelBtn.addEventListener('click', async () => {
      if (!lastTabStatus?.primaryTrack || !('Translator' in self)) return;

      const src = toChromeLangCode(lastTabStatus.primaryTrack.languageCode);
      const tgt = toChromeLangCode(currentSettings.targetLang);

      els.downloadModelBtn.disabled = true;
      els.downloadProgress.textContent = 'Starting download…';

      try {
        await self.Translator.create({
          sourceLanguage: src,
          targetLanguage: tgt,
          monitor(m) {
            m.addEventListener('downloadprogress', (e) => {
              const pct = Math.round((e.loaded || 0) * 100);
              els.downloadProgress.textContent = `${pct}%`;
            });
          },
        });
        els.downloadProgress.textContent = 'Ready!';
        if (activeTabId !== null) {
          await chrome.tabs.sendMessage(activeTabId, {
            type: 'RELOAD_SUBTITLES',
          });
        }
        await fetchActiveTabStatus();
      } catch (err) {
        els.downloadModelBtn.disabled = false;
        els.downloadProgress.textContent = `Failed: ${err?.message || 'unavailable'}`;
      }
    });

    els.resetBtn.addEventListener('click', async () => {
      currentSettings = { ...DEFAULT_SETTINGS };
      await chrome.storage.sync.set(currentSettings);
      syncFormFromSettings();
      window.setTimeout(fetchActiveTabStatus, 350);
    });

    // Vocabulary controls
    els.vocabSearchInput.addEventListener('input', () => {
      vocabSearchQuery = els.vocabSearchInput.value;
      renderVocabList();
    });

    els.vocabPosFilters.addEventListener('click', (e) => {
      const chip = e.target.closest?.('.filter-chip');
      if (!chip) return;
      vocabPosFilter = chip.dataset.pos || 'all';
      for (const btn of els.vocabPosFilters.querySelectorAll('.filter-chip')) {
        btn.classList.toggle('active', btn === chip);
      }
      renderVocabList();
    });

    els.exportCsvBtn.addEventListener('click', exportVocabCsv);

    els.clearVocabBtn.addEventListener('click', async () => {
      if (!clearConfirmArmed) {
        clearConfirmArmed = true;
        els.clearVocabBtn.classList.add('confirming');
        els.clearVocabBtn.textContent = 'Confirm?';
        clearConfirmTimer = window.setTimeout(resetClearConfirm, 3000);
        return;
      }
      resetClearConfirm();
      await DualSubVocab.clearAll();
      vocabEntries = [];
      renderVocabList();
    });

    // Keep vocabulary list live if background enrichment finishes while popup is open
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes[DualSubVocab.STORAGE_KEY]) {
        const next = changes[DualSubVocab.STORAGE_KEY].newValue;
        vocabEntries = Array.isArray(next) ? next : [];
        renderVocabList();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    populateLanguageOptions();
    bindListeners();

    try {
      const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
      currentSettings = { ...DEFAULT_SETTINGS, ...stored };
    } catch {
      currentSettings = { ...DEFAULT_SETTINGS };
    }

    syncFormFromSettings();
    await Promise.all([fetchActiveTabStatus(), loadAndRenderVocab()]);
  });
})();
