(() => {
  'use strict';

  const domParser = new DOMParser();

  const PUNCT_ONLY_RE = /^[\s.,!?;:…\-–—"'«»„“”()\[\]]+$/;
  const SENTENCE_END_RE = /[.!?…]["'»”)\]]*$/;
  const CLAUSE_END_RE = /[,;:—–.!?…]["'»”)\]]*$/;

  /**
   * Decodes HTML/XML entities safely without touching innerHTML.
   */
  function decodeEntities(text) {
    if (!text || !text.includes('&')) return text || '';
    const doc = domParser.parseFromString(text, 'text/html');
    return doc.documentElement?.textContent || text;
  }

  /**
   * Cleans subtitle line whitespace while preserving intentional line breaks.
   */
  function cleanCueText(raw) {
    if (!raw) return '';
    let text = decodeEntities(raw);
    if (text.includes('&#') || text.includes('&quot;') || text.includes('&amp;')) {
      text = decodeEntities(text);
    }
    return text
      .replace(/\u200B/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  }

  function isPunctuationOnly(text) {
    return !text || PUNCT_ONLY_RE.test(text);
  }

  /**
   * Parses YouTube `fmt=json3` timedtext JSON into sorted cues.
   * @param {string} rawText
   * @returns {Array<{startMs: number, endMs: number, text: string}>}
   */
  function parseJson3(rawText) {
    const data = JSON.parse(rawText);
    const events = Array.isArray(data?.events) ? data.events : [];
    const rawCues = [];

    for (const ev of events) {
      if (!Array.isArray(ev.segs) || ev.segs.length === 0) continue;
      const startMs = Number(ev.tStartMs);
      if (!Number.isFinite(startMs)) continue;

      const joined = ev.segs.map((seg) => seg.utf8 || '').join('');
      const text = cleanCueText(joined);
      if (!text) continue;

      const durationMs = Number(ev.dDurationMs);
      const endMs =
        Number.isFinite(durationMs) && durationMs > 0
          ? startMs + durationMs
          : startMs + 3500;

      if (
        ev.aAppend === 1 &&
        rawCues.length > 0 &&
        startMs - rawCues[rawCues.length - 1].startMs < 350
      ) {
        const prev = rawCues[rawCues.length - 1];
        prev.text = joinTranslationFragments([prev.text, text]);
        prev.endMs = Math.max(prev.endMs, endMs);
        continue;
      }

      rawCues.push({ startMs, endMs, text });
    }

    return normalizeCues(rawCues);
  }

  /**
   * Parses YouTube timedtext XML (`srv1`, `srv3`, or default XML).
   * @param {string} rawText
   * @returns {Array<{startMs: number, endMs: number, text: string}>}
   */
  function parseXml(rawText) {
    const doc = domParser.parseFromString(rawText, 'text/xml');
    if (doc.querySelector('parsererror')) return [];

    const rawCues = [];

    const pNodes = doc.querySelectorAll('body > p, timedtext p');
    if (pNodes.length > 0) {
      for (const p of pNodes) {
        const startMs = Number(p.getAttribute('t'));
        if (!Number.isFinite(startMs)) continue;
        const durMs = Number(p.getAttribute('d'));
        const endMs =
          Number.isFinite(durMs) && durMs > 0 ? startMs + durMs : startMs + 3500;
        const sNodes = p.querySelectorAll('s');
        const raw =
          sNodes.length > 0
            ? Array.from(sNodes, (s) => s.textContent || '').join('')
            : p.textContent || '';
        const text = cleanCueText(raw);
        if (!text) continue;
        rawCues.push({ startMs, endMs, text });
      }
      return normalizeCues(rawCues);
    }

    const textNodes = doc.querySelectorAll('text');
    for (const node of textNodes) {
      const startSec = Number(node.getAttribute('start'));
      if (!Number.isFinite(startSec)) continue;
      const durSec = Number(node.getAttribute('dur'));
      const startMs = Math.round(startSec * 1000);
      const endMs =
        Number.isFinite(durSec) && durSec > 0
          ? startMs + Math.round(durSec * 1000)
          : startMs + 3500;
      const text = cleanCueText(node.textContent || '');
      if (!text) continue;
      rawCues.push({ startMs, endMs, text });
    }

    return normalizeCues(rawCues);
  }

  /**
   * Sorts cues, merges punctuation-only trailing cues back into their preceding
   * cue (so YouTube never leaves a lone "." on screen), deduplicates overlaps,
   * and trims rolling ASR overlap tails.
   */
  function normalizeCues(rawCues) {
    if (!rawCues.length) return [];

    const sorted = [...rawCues].sort((a, b) => a.startMs - b.startMs);
    const cleaned = [];

    for (const cue of sorted) {
      const prev = cleaned[cleaned.length - 1];

      // Attach punctuation-only fragments (e.g. a lone ".") onto the previous cue
      if (isPunctuationOnly(cue.text)) {
        if (prev && cue.startMs <= prev.endMs + 1500) {
          prev.text = joinTranslationFragments([prev.text, cue.text]);
          prev.endMs = Math.max(prev.endMs, cue.endMs);
        }
        continue;
      }

      if (prev) {
        if (prev.text === cue.text && cue.startMs <= prev.endMs + 100) {
          prev.endMs = Math.max(prev.endMs, cue.endMs);
          continue;
        }
        if (prev.endMs > cue.startMs && cue.startMs > prev.startMs) {
          prev.endMs = cue.startMs;
        }
      }
      if (cue.endMs <= cue.startMs) {
        cue.endMs = cue.startMs + 800;
      }
      cleaned.push({ ...cue });
    }

    return cleaned;
  }

  /**
   * Auto-detects format (json3 or XML) and parses timedtext body.
   */
  function parseTimedText(rawText) {
    if (!rawText || typeof rawText !== 'string') return [];
    const trimmed = rawText.trim();
    if (!trimmed) return [];

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return parseJson3(trimmed);
      } catch {
        return [];
      }
    }

    if (trimmed.startsWith('<')) {
      return parseXml(trimmed);
    }

    return [];
  }

  /**
   * Joins subtitle fragments cleanly, fixing punctuation spacing and removing
   * duplicated overlap words at fragment seams.
   */
  function joinTranslationFragments(fragments) {
    let result = '';
    for (const raw of fragments) {
      const piece = (raw || '').replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!piece) continue;

      if (!result) {
        result = piece;
        continue;
      }

      // Attach leading punctuation directly without inserting a space
      if (/^[.,!?;:…)\]»”]/.test(piece)) {
        // Avoid duplicating identical terminal punctuation (e.g. ".." from "." + ".")
        if (result.endsWith(piece[0]) && piece.length === 1) {
          continue;
        }
        result += piece;
        continue;
      }

      // Remove 1–3 word overlap if YouTube repeated a seam phrase
      const resWords = result.split(' ');
      const pieceWords = piece.split(' ');
      let overlap = 0;
      const maxCheck = Math.min(3, resWords.length, pieceWords.length);
      for (let k = maxCheck; k >= 1; k--) {
        const tail = resWords.slice(-k).join(' ').toLowerCase();
        const head = pieceWords.slice(0, k).join(' ').toLowerCase();
        if (tail === head) {
          overlap = k;
          break;
        }
      }

      const toAppend =
        overlap > 0 ? pieceWords.slice(overlap).join(' ') : piece;
      if (toAppend) {
        result = `${result} ${toAppend}`;
      }
    }

    return result
      .replace(/\s+([.,!?;:…])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  /**
   * Groups fragmented subtitle cues into sentence-level spans.
   *
   * @param {Array<{startMs: number, endMs: number, text: string}>} cues
   * @param {{maxCues?: number, maxChars?: number, maxGapMs?: number}} [options]
   * @returns {Array<{id: number, startMs: number, endMs: number, text: string, cueIndices: number[]}>}
   */
  function groupCuesIntoSentences(cues, options = {}) {
    if (!Array.isArray(cues) || cues.length === 0) return [];

    const MAX_CUES_PER_GROUP = options.maxCues ?? 6;
    const MAX_CHARS_PER_GROUP = options.maxChars ?? 320;
    const MAX_GAP_MS = options.maxGapMs ?? 1400;

    const groups = [];
    let bucket = [];
    let charCount = 0;

    function flush() {
      if (bucket.length === 0) return;
      const first = cues[bucket[0]];
      const last = cues[bucket[bucket.length - 1]];
      const text = joinTranslationFragments(bucket.map((idx) => cues[idx].text));
      if (text) {
        groups.push({
          id: groups.length,
          startMs: first.startMs,
          endMs: last.endMs,
          text,
          cueIndices: bucket,
        });
      }
      bucket = [];
      charCount = 0;
    }

    for (let i = 0; i < cues.length; i++) {
      const cue = cues[i];
      const cueLine = cue.text.replace(/\n+/g, ' ').trim();
      if (!cueLine) continue;

      if (bucket.length > 0) {
        const prevCue = cues[bucket[bucket.length - 1]];
        const gap = cue.startMs - prevCue.endMs;
        if (
          gap > MAX_GAP_MS ||
          bucket.length >= MAX_CUES_PER_GROUP ||
          charCount + cueLine.length + 1 > MAX_CHARS_PER_GROUP
        ) {
          flush();
        }
      }

      bucket.push(i);
      charCount += cueLine.length + 1;

      if (SENTENCE_END_RE.test(cueLine)) {
        flush();
      }
    }

    flush();
    return groups;
  }

  function countWords(text) {
    if (!text) return 0;
    return text.trim().split(/\s+/).filter(Boolean).length;
  }

  /**
   * Lists internal punctuation boundaries (comma, semicolon, colon, dash, sentence end)
   * inside `text` where both sides have at least `minWords` words.
   */
  function findInternalClauseBreaks(text, minWords = 2) {
    const breaks = [];
    for (let i = 1; i < text.length - 1; i++) {
      if (text[i] !== ' ') continue;
      const prev = text[i - 1];
      let priority = 0;
      if (/[.!?…]/.test(prev)) priority = 5;
      else if (/[,;:—–]/.test(prev)) priority = 4;
      if (!priority) continue;

      const left = text.slice(0, i).trim();
      const right = text.slice(i + 1).trim();
      if (
        left.length >= 7 &&
        right.length >= 7 &&
        countWords(left) >= minWords &&
        countWords(right) >= minWords
      ) {
        breaks.push({ pos: i, priority });
      }
    }
    return breaks;
  }

  /**
   * Finds the best natural text split index near `targetPos` inside `text`,
   * prioritizing: sentence ends > commas/clauses > conjunctions > phrase starters > word spaces.
   */
  function findNaturalSplitPoint(text, targetPos, minPos, maxPos) {
    const lo = Math.max(1, Math.floor(minPos));
    const hi = Math.min(text.length - 1, Math.ceil(maxPos));
    if (lo >= hi) return -1;

    const candidates = [];

    // 1. Sentence boundary (. ! ? followed by space)
    for (let i = lo; i <= hi; i++) {
      if (text[i] === ' ' && /[.!?…]/.test(text[i - 1])) {
        candidates.push({ pos: i, priority: 5, dist: Math.abs(i - targetPos) });
      }
    }

    // 2. Clause punctuation (, ; : — –) followed by space
    for (let i = lo; i <= hi; i++) {
      if (text[i] === ' ' && /[,;:—–]/.test(text[i - 1])) {
        candidates.push({ pos: i, priority: 4, dist: Math.abs(i - targetPos) });
      }
    }

    // 3. Clause-starting conjunctions (split right before the conjunction)
    const conjRe =
      /\s+(?=(?:and|but|or|so|because|that|which|who|where|when|while|although|though|if|since|until|unless|as)\b)/gi;
    let m;
    while ((m = conjRe.exec(text)) !== null) {
      if (m.index >= lo && m.index <= hi) {
        candidates.push({
          pos: m.index,
          priority: 3,
          dist: Math.abs(m.index - targetPos),
        });
      }
    }

    // 4. Natural phrase boundaries (infinitive 'to' & prepositions)
    const phraseRe =
      /\s+(?=(?:to|for|with|from|into|about|after|before|during|without|through|over|under|in|on|at|of)\b)/gi;
    while ((m = phraseRe.exec(text)) !== null) {
      if (m.index >= lo && m.index <= hi) {
        candidates.push({
          pos: m.index,
          priority: 2,
          dist: Math.abs(m.index - targetPos),
        });
      }
    }

    // 5. Plain word boundary space
    for (let i = lo; i <= hi; i++) {
      if (text[i] === ' ') {
        candidates.push({ pos: i, priority: 1, dist: Math.abs(i - targetPos) });
      }
    }

    // Enforce minimum 2 words on both sides so we never create awkward 1-word stubs
    const valid = candidates.filter((c) => {
      const left = text.slice(0, c.pos).trim();
      const right = text.slice(c.pos + 1).trim();
      return (
        left.length >= 7 &&
        right.length >= 7 &&
        countWords(left) >= 2 &&
        countWords(right) >= 2
      );
    });

    if (valid.length === 0) return -1;

    const windowSpan = Math.max(1, hi - lo);
    valid.sort((a, b) => {
      const scoreA = a.priority * 1.45 - (a.dist / windowSpan) * 1.25;
      const scoreB = b.priority * 1.45 - (b.dist / windowSpan) * 1.25;
      return scoreB - scoreA;
    });

    return valid[0].pos;
  }

  /**
   * Recursively aligns `text` across `cues` so the translation flows frame-by-frame
   * with the German subtitles:
   * 1. First locks German comma/clause boundaries to English comma/clause boundaries.
   * 2. Then splits multi-frame clauses at conjunctions, phrase boundaries, or word spaces.
   * 3. Only holds a translation across multiple cues if it is too short to split cleanly
   *    (< 6 words with no comma), guaranteeing zero empty or punctuation-only frames.
   */
  function distributeTextToCues(cues, text) {
    const clean = (text || '').trim();
    if (!cues.length || !clean || isPunctuationOnly(clean)) return [];

    if (cues.length === 1) {
      return [{ startMs: cues[0].startMs, endMs: cues[0].endMs, text: clean }];
    }

    const totalWords = countWords(clean);
    const clauseBreaks = findInternalClauseBreaks(clean, 2);

    // Keep very short, comma-free phrases intact rather than making awkward 1–2 word stubs
    if (clauseBreaks.length === 0 && (totalWords < 6 || clean.length < 26)) {
      return [
        {
          startMs: cues[0].startMs,
          endMs: cues[cues.length - 1].endMs,
          text: clean,
        },
      ];
    }

    const weights = cues.map((c) => Math.max(6, c.text.length));
    const totalWeight = weights.reduce((a, b) => a + b, 0);

    // Step 1: Match an internal German comma/clause boundary with an English comma/clause boundary
    if (clauseBreaks.length > 0) {
      let bestPair = null;
      let bestPairScore = Infinity;

      let cumWeight = 0;
      for (let k = 0; k < cues.length - 1; k++) {
        cumWeight += weights[k];
        if (!CLAUSE_END_RE.test(cues[k].text.trim())) continue;
        const germanRatio = cumWeight / totalWeight;

        for (const brk of clauseBreaks) {
          const engRatio = brk.pos / clean.length;
          const diff = Math.abs(germanRatio - engRatio);
          if (diff <= 0.35 && diff < bestPairScore) {
            bestPairScore = diff;
            bestPair = { cueSplit: k + 1, textSplit: brk.pos };
          }
        }
      }

      if (bestPair) {
        const leftCues = cues.slice(0, bestPair.cueSplit);
        const rightCues = cues.slice(bestPair.cueSplit);
        const leftText = clean.slice(0, bestPair.textSplit).trim();
        const rightText = clean.slice(bestPair.textSplit + 1).trim();
        return [
          ...distributeTextToCues(leftCues, leftText),
          ...distributeTextToCues(rightCues, rightText),
        ];
      }
    }

    // Step 2: Choose the most balanced cue split point (or match an English comma boundary)
    let cueSplitIdx = 1;
    let bestBalanceDiff = Infinity;
    let cumW = 0;
    for (let k = 0; k < cues.length - 1; k++) {
      cumW += weights[k];
      const diff = Math.abs(cumW / totalWeight - 0.5);
      if (diff < bestBalanceDiff) {
        bestBalanceDiff = diff;
        cueSplitIdx = k + 1;
      }
    }

    const leftWeight = weights.slice(0, cueSplitIdx).reduce((a, b) => a + b, 0);
    const ratio = leftWeight / totalWeight;
    const targetPos = Math.round(clean.length * ratio);
    const minPos = Math.max(8, Math.round(clean.length * Math.max(0.18, ratio - 0.3)));
    const maxPos = Math.min(
      clean.length - 8,
      Math.round(clean.length * Math.min(0.82, ratio + 0.3))
    );

    const splitPos = findNaturalSplitPoint(clean, targetPos, minPos, maxPos);
    if (splitPos <= 0) {
      return [
        {
          startMs: cues[0].startMs,
          endMs: cues[cues.length - 1].endMs,
          text: clean,
        },
      ];
    }

    const leftCues = cues.slice(0, cueSplitIdx);
    const rightCues = cues.slice(cueSplitIdx);
    const leftText = clean.slice(0, splitPos).trim();
    const rightText = clean.slice(splitPos + 1).trim();

    return [
      ...distributeTextToCues(leftCues, leftText),
      ...distributeTextToCues(rightCues, rightText),
    ];
  }

  /**
   * Distributes a complete translated sentence cleanly across the primary cues
   * belonging to that sentence so the translation flows naturally in lockstep
   * with the German words while preserving the full translated meaning.
   *
   * @param {Array<{startMs: number, endMs: number, text: string}>} groupCues
   * @param {string} fullTranslation
   * @returns {Array<{startMs: number, endMs: number, text: string}>}
   */
  function buildAlignedCuesForGroup(groupCues, fullTranslation) {
    const cleanTrans = joinTranslationFragments([fullTranslation]);
    if (!groupCues.length || !cleanTrans || isPunctuationOnly(cleanTrans)) {
      return [];
    }
    return distributeTextToCues(groupCues, cleanTrans);
  }

  /**
   * Aligns a raw secondary subtitle track (YouTube `&tlang=` or native second track)
   * to the primary subtitle track using full-sentence grouping and clause-aware
   * distribution. Eliminates early-finishing translations, empty trailing frames,
   * and lone punctuation cues (like ".").
   *
   * @param {Array<{startMs: number, endMs: number, text: string}>} primaryCues
   * @param {Array<{startMs: number, endMs: number, text: string}>} rawSecondaryCues
   * @returns {Array<{startMs: number, endMs: number, text: string}>}
   */
  function alignSecondaryCuesToPrimary(primaryCues, rawSecondaryCues) {
    if (!Array.isArray(primaryCues) || primaryCues.length === 0) {
      return rawSecondaryCues || [];
    }
    if (!Array.isArray(rawSecondaryCues) || rawSecondaryCues.length === 0) {
      return [];
    }

    // Group primary cues into full grammatical sentences (generous limits so long
    // German sentences stay together with their final verbs!)
    const groups = groupCuesIntoSentences(primaryCues, {
      maxCues: 8,
      maxChars: 420,
      maxGapMs: 1500,
    });

    // Assign each raw secondary cue to the single primary sentence group with max overlap
    const secondaryByGroup = groups.map(() => []);

    for (const sec of rawSecondaryCues) {
      if (!sec.text || isPunctuationOnly(sec.text)) continue;

      let bestGroupIdx = -1;
      let bestOverlap = 0;

      for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        const overlapStart = Math.max(sec.startMs, grp.startMs);
        const overlapEnd = Math.min(sec.endMs, grp.endMs);
        const overlap = overlapEnd - overlapStart;
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestGroupIdx = g;
        }
      }

      // If no direct overlap (minor timestamp drift), match nearest group within 600ms
      if (bestGroupIdx < 0) {
        const secMid = (sec.startMs + sec.endMs) / 2;
        let minDist = 600;
        for (let g = 0; g < groups.length; g++) {
          const grp = groups[g];
          const dist =
            secMid < grp.startMs
              ? grp.startMs - secMid
              : secMid > grp.endMs
              ? secMid - grp.endMs
              : 0;
          if (dist < minDist) {
            minDist = dist;
            bestGroupIdx = g;
          }
        }
      }

      if (bestGroupIdx >= 0) {
        secondaryByGroup[bestGroupIdx].push(sec);
      }
    }

    const alignedCues = [];

    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      const groupCues = grp.cueIndices.map((idx) => primaryCues[idx]);
      const matchedSec = secondaryByGroup[g];

      if (matchedSec.length === 0) continue;

      const fullTranslation = joinTranslationFragments(
        matchedSec.map((c) => c.text)
      );
      if (!fullTranslation || isPunctuationOnly(fullTranslation)) continue;

      const distributed = buildAlignedCuesForGroup(groupCues, fullTranslation);
      for (const cue of distributed) {
        alignedCues.push(cue);
      }
    }

    return alignedCues;
  }

  /**
   * Finds the active cue at `timeMs` using binary search.
   * @param {Array<{startMs: number, endMs: number, text: string}>} cues
   * @param {number} timeMs
   */
  function findActiveCue(cues, timeMs) {
    if (!Array.isArray(cues) || cues.length === 0) return null;

    let lo = 0;
    let hi = cues.length - 1;
    let candidate = -1;

    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (cues[mid].startMs <= timeMs) {
        candidate = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (candidate >= 0 && timeMs < cues[candidate].endMs) {
      return cues[candidate];
    }
    return null;
  }

  /**
   * Finds the index of the active item (or next upcoming item) at `timeMs`.
   */
  function findActiveOrNextIndex(items, timeMs) {
    if (!Array.isArray(items) || items.length === 0) return -1;

    let lo = 0;
    let hi = items.length - 1;
    let result = items.length - 1;

    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (items[mid].endMs > timeMs) {
        result = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }

    return result;
  }

  globalThis.DualSubParser = {
    parseTimedText,
    groupCuesIntoSentences,
    joinTranslationFragments,
    buildAlignedCuesForGroup,
    alignSecondaryCuesToPrimary,
    findActiveCue,
    findActiveOrNextIndex,
  };
})();
