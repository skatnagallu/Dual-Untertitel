(() => {
  'use strict';

  const STORAGE_KEY = 'vocabList';
  const MAX_ENTRIES = 5000;
  const CURRENT_SCHEMA_VERSION = 2;

  function normalizeWordKey(word, sourceLang = '') {
    const cleanWord = (word || '').trim().toLowerCase();
    const lang = (sourceLang || '').trim().toLowerCase().split('-')[0];
    return `${lang}:${cleanWord}`;
  }

  async function getAll() {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    return Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
  }

  async function saveAll(list) {
    const trimmed = list.slice(0, MAX_ENTRIES);
    await chrome.storage.local.set({ [STORAGE_KEY]: trimmed });
    return trimmed;
  }

  /**
   * Builds a fast lookup Set of saved lowercased words & lemmas for a language.
   */
  async function getSavedWordSet(sourceLang = '') {
    const list = await getAll();
    const lang = (sourceLang || '').trim().toLowerCase().split('-')[0];
    const set = new Set();

    for (const item of list) {
      const itemLang = (item.sourceLang || '').trim().toLowerCase().split('-')[0];
      if (lang && itemLang && itemLang !== lang) continue;
      if (item.word) set.add(item.word.toLowerCase());
      if (item.lemma) set.add(item.lemma.toLowerCase());
    }
    return set;
  }

  /**
   * Adds a new vocabulary entry or returns the existing one if already saved.
   * @returns {Promise<{entry: object, alreadyExists: boolean}>}
   */
  async function addEntry(entryData) {
    const list = await getAll();
    const key = normalizeWordKey(entryData.word, entryData.sourceLang);

    const existing = list.find(
      (item) =>
        normalizeWordKey(item.word, item.sourceLang) === key ||
        (item.lemma && normalizeWordKey(item.lemma, item.sourceLang) === key)
    );

    if (existing) {
      return { entry: existing, alreadyExists: true };
    }

    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      word: (entryData.word || '').trim(),
      lemma: (entryData.lemma || entryData.word || '').trim(),
      sourceLang: entryData.sourceLang || '',
      targetLang: entryData.targetLang || 'en',
      translation: (entryData.translation || '').trim(),
      pos: entryData.pos || '',
      article: entryData.article || '',
      gender: entryData.gender || '',
      plural: entryData.plural || '',
      perfekt: entryData.perfekt || '',
      praeteritum: entryData.praeteritum || '',
      praesens3: entryData.praesens3 || '',
      comparative: entryData.comparative || '',
      example: (entryData.example || '').trim(),
      exampleTranslation: (entryData.exampleTranslation || '').trim(),
      savedAt: Date.now(),
      enriched: Boolean(entryData.enriched),
    };

    list.unshift(entry);
    await saveAll(list);
    return { entry, alreadyExists: false };
  }

  async function updateEntry(id, patch) {
    if (!id) return null;
    const list = await getAll();
    const idx = list.findIndex((item) => item.id === id);
    if (idx < 0) return null;

    // Strip legacy video/subtitle context keys on update
    const {
      videoId: _vid,
      videoTitle: _vt,
      timestampSec: _ts,
      contextPrimary: _cp,
      contextSecondary: _cs,
      ...cleanedExisting
    } = list[idx];

    list[idx] = {
      ...cleanedExisting,
      ...patch,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };
    await saveAll(list);
    return list[idx];
  }

  async function removeEntry(id) {
    const list = await getAll();
    const filtered = list.filter((item) => item.id !== id);
    await saveAll(filtered);
    return filtered;
  }

  async function clearAll() {
    await chrome.storage.local.set({ [STORAGE_KEY]: [] });
  }

  function escapeCsvCell(val) {
    const str = String(val ?? '').replace(/\r?\n/g, ' ');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function toCsv(entries) {
    const headers = [
      'Word',
      'Lemma',
      'Article',
      'Gender',
      'Part of Speech',
      'Plural',
      'Perfekt',
      'Präteritum',
      'Translation',
      'Example',
      'Example Translation',
    ];

    const rows = [headers.map(escapeCsvCell).join(',')];
    for (const item of entries) {
      const row = [
        item.word,
        item.lemma,
        item.article,
        item.gender,
        item.pos,
        item.plural,
        item.perfekt,
        item.praeteritum,
        item.translation,
        item.example || '',
        item.exampleTranslation || '',
      ];
      rows.push(row.map(escapeCsvCell).join(','));
    }

    // UTF-8 BOM ensures umlauts (ä, ö, ü, ß) render cleanly in Excel and Anki
    return `\uFEFF${rows.join('\r\n')}`;
  }

  globalThis.DualSubVocab = {
    STORAGE_KEY,
    CURRENT_SCHEMA_VERSION,
    getAll,
    getSavedWordSet,
    addEntry,
    updateEntry,
    removeEntry,
    clearAll,
    toCsv,
  };
})();
