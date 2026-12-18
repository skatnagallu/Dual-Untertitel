(() => {
  'use strict';

  const { normalizeLangCode } = globalThis.DualSubConfig;
  const domParser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;

  const POS_MAP = {
    substantiv: 'Noun',
    verb: 'Verb',
    adjektiv: 'Adjective',
    adverb: 'Adverb',
    konjunktion: 'Conjunction',
    subjunktor: 'Conjunction',
    präposition: 'Preposition',
    pronomen: 'Pronoun',
    personalpronomen: 'Pronoun',
    possessivpronomen: 'Pronoun',
    demonstrativpronomen: 'Pronoun',
    artikel: 'Article',
    partikel: 'Particle',
    interjektion: 'Interjection',
    numerale: 'Numeral',
    abkürzung: 'Abbreviation',
    redensart: 'Phrase',
  };

  const GENDER_TO_ARTICLE = {
    m: 'der',
    f: 'die',
    n: 'das',
  };

  const FORM_ONLY_DEF_RE =
    /^(?:(?:present|past)\s+participle|inflection|conjugation|declension|plural|singular|genitive|dative|accusative|nominative|comparative|superlative|imperative|first|second|third|alternative\s+(?:spelling|form)|misspelling)\b.*\bof\b/i;

  /**
   * Strips HTML tags AND embedded <style>/<script> blocks cleanly (fixing
   * MediaWiki `.mw-parser-output { ... }` CSS leaking into definitions).
   */
  function stripHtmlClean(html) {
    if (!html) return '';
    // First strip style/script blocks explicitly (works both in browser and headless test envs)
    let stripped = String(html)
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, '');

    if (domParser) {
      try {
        const doc = domParser.parseFromString(stripped, 'text/html');
        if (doc && doc.body) {
          doc.body
            .querySelectorAll('style, script, sup, .reference')
            .forEach((node) => node.remove());
          stripped = doc.body.textContent || '';
        } else if (doc && doc.documentElement) {
          stripped = doc.documentElement.textContent || '';
        }
      } catch {
        stripped = stripped.replace(/<[^>]+>/g, ' ');
      }
    } else {
      stripped = stripped.replace(/<[^>]+>/g, ' ');
    }

    // Defensive cleanup in case raw MediaWiki CSS tokens remained
    return stripped
      .replace(/\.mw-parser-output[^{]*\{[^}]*\}/g, ' ')
      .replace(/\s+([.,!?;:)])/g, '$1')
      .replace(/\(\s+/g, '(')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  /**
   * Cleans MediaWiki wikitext formatting (links, refs, HTML tags, templates).
   */
  function cleanWikiValue(raw) {
    if (!raw) return '';
    return raw
      .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
      .replace(/<ref[^>]*\/>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<br\s*\/?>/gi, ', ')
      .replace(/<[^>]+>/g, '')
      .replace(/\[\[[^|\]]+\|([^\]]+)\]\]/g, '$1')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/\{\{[^}]+\}\}/g, '')
      .replace(/'''?/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+([.,!?;:])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Extracts a named template block `{{TemplateName ... }}` handling nested braces.
   */
  function extractTemplateBlock(wikitext, templateName) {
    const escaped = templateName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const startRe = new RegExp(`\\{\\{\\s*${escaped}\\b`, 'i');
    const match = startRe.exec(wikitext);
    if (!match) return '';

    let depth = 0;
    let i = match.index;
    while (i < wikitext.length) {
      if (wikitext[i] === '{' && wikitext[i + 1] === '{') {
        depth++;
        i += 2;
      } else if (wikitext[i] === '}' && wikitext[i + 1] === '}') {
        depth--;
        i += 2;
        if (depth === 0) {
          return wikitext.slice(match.index, i);
        }
      } else {
        i++;
      }
    }
    return '';
  }

  /**
   * Parses top-level `|key=value` parameters inside a MediaWiki template block.
   */
  function parseTemplateParams(templateBlock) {
    const params = {};
    if (!templateBlock) return params;

    const inner = templateBlock.slice(2, -2);
    const parts = [];
    let current = '';
    let braceDepth = 0;
    let bracketDepth = 0;

    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      const next = inner[i + 1];
      if (ch === '{' && next === '{') {
        braceDepth++;
        current += '{{';
        i++;
      } else if (ch === '}' && next === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        current += '}}';
        i++;
      } else if (ch === '[' && next === '[') {
        bracketDepth++;
        current += '[[';
        i++;
      } else if (ch === ']' && next === ']') {
        bracketDepth = Math.max(0, bracketDepth - 1);
        current += ']]';
        i++;
      } else if (ch === '|' && braceDepth === 0 && bracketDepth === 0) {
        parts.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    if (current) parts.push(current);

    for (let idx = 1; idx < parts.length; idx++) {
      const eqPos = parts[idx].indexOf('=');
      if (eqPos === -1) continue;
      const key = parts[idx].slice(0, eqPos).trim();
      const val = cleanWikiValue(parts[idx].slice(eqPos + 1));
      if (key && val) {
        params[key] = val;
      }
    }
    return params;
  }

  /**
   * Isolates the `({{Sprache|Deutsch}})` section from a de.wiktionary page.
   */
  function extractGermanLanguageSection(wikitext) {
    if (!wikitext) return '';
    const deHeaderRe = /^==\s*[^=\n]*\{\{Sprache\|Deutsch\}\}[^=\n]*==\s*$/im;
    const match = deHeaderRe.exec(wikitext);
    if (!match) return '';

    const rest = wikitext.slice(match.index + match[0].length);
    const nextLangRe = /^==[^=\n].*==\s*$/m;
    const nextMatch = nextLangRe.exec(rest);
    return nextMatch ? rest.slice(0, nextMatch.index) : rest;
  }

  /**
   * Splits a German language section into `=== ... ===` POS subsections.
   */
  function splitPosSections(deSection) {
    const sections = [];
    const headerRe = /^===\s*(.+?)\s*===\s*$/gm;
    const matches = [];
    let m;
    while ((m = headerRe.exec(deSection)) !== null) {
      matches.push({ title: m[1], index: m.index, end: m.index + m[0].length });
    }

    for (let i = 0; i < matches.length; i++) {
      const start = matches[i].end;
      const end = i + 1 < matches.length ? matches[i + 1].index : deSection.length;
      const header = matches[i].title;
      const body = deSection.slice(start, end);
      const wortartMatches = [
        ...header.matchAll(/\{\{Wortart\|([^|}]+)\|Deutsch\}\}/gi),
      ].map((x) => x[1].trim());
      sections.push({ header, wortarten: wortartMatches, body });
    }
    return sections;
  }

  /**
   * Checks whether a German section is an inflected form pointing to a lemma.
   */
  function extractLemmaRedirect(deSection) {
    const refMatch = deSection.match(
      /\{\{Grundformverweis\s+(?:Konj|Dekl|Flexion|Verb|Substantiv)?\|([^|}\n]+)/i
    );
    if (refMatch && refMatch[1]) {
      return cleanWikiValue(refMatch[1]);
    }

    const partizipMatch = deSection.match(
      /Partizip\s+(?:II|Perfekt|Präsens)\s+des\s+Verbs\s+(?:'''|\[\[)+([^|\]']+)/i
    );
    if (partizipMatch && partizipMatch[1]) {
      return cleanWikiValue(partizipMatch[1]);
    }
    return '';
  }

  /**
   * Extracts up to 3 concise target-language translations from `{{Übersetzungen}}`.
   */
  function extractTranslationsFromDeWiki(sectionText, targetLang = 'en') {
    const code = normalizeLangCode(targetLang) || 'en';
    const lineRe = new RegExp(`\\*\\s*\\{\\{${code}\\}\\}:[^\\n]+`, 'gi');
    const lines = sectionText.match(lineRe);
    if (!lines || lines.length === 0) return '';

    const results = [];
    const seen = new Set();
    const termRe = new RegExp(`\\{\\{Ü\\|${code}\\|([^|}]+)(?:\\|([^|}]+))?`, 'g');

    for (const line of lines) {
      let m;
      while ((m = termRe.exec(line)) !== null) {
        const term = cleanWikiValue(m[2] || m[1]);
        if (!term) continue;
        const lower = term.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          results.push(term);
        }
        if (results.length >= 3) return results.join(', ');
      }
    }
    return results.join(', ');
  }

  /**
   * Extracts a clean, learner-friendly example sentence from a German Wiktionary
   * `{{Beispiele}}` section.
   */
  function extractExampleFromDeWiki(sectionText) {
    if (!sectionText) return '';
    const startMatch = /\{\{Beispiele\}\}/i.exec(sectionText);
    if (!startMatch) return '';

    const after = sectionText.slice(startMatch.index + startMatch[0].length);
    const nextBlock = /\n\{\{(?:Redewendungen|Charakteristische|Wortbildungen|Synonyme|Gegenwörter|Oberbegriffe|Unterbegriffe|Übersetzungen|Referenzen|Quellen|Abkürzungen)/i.exec(
      after
    );
    const block = nextBlock ? after.slice(0, nextBlock.index) : after.slice(0, 1200);

    const lines = block.split('\n');
    const candidates = [];

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed.startsWith(':')) continue;

      // Strip leading `:[1]`, `:[1a]`, `:`, etc.
      const withoutNum = trimmed.replace(/^:+(\s*\[\d+[a-z]?\]\s*)?/, '');
      const cleaned = cleanWikiValue(withoutNum)
        .replace(/^[„"«]\s*/, '')
        .replace(/\s*[“"»]$/, '')
        .trim();

      if (cleaned.length < 16 || cleaned.length > 140) continue;
      if (!/[.!?]$/.test(cleaned)) continue;
      if (cleaned.includes('…') || cleaned.includes('[...]')) continue;

      // Prefer plain direct examples (no quotation marks, ideal length ~30–90 chars)
      const isQuoted = /[„“"«»]/.test(withoutNum);
      const lengthPenalty = Math.abs(cleaned.length - 60);
      candidates.push({
        text: cleaned,
        score: (isQuoted ? 50 : 0) + lengthPenalty,
      });
    }

    if (candidates.length === 0) return '';
    candidates.sort((a, b) => a.score - b.score);
    return candidates[0].text;
  }

  /**
   * Formats Perfekt cleanly from Wiktionary `Hilfsverb` + `Partizip II`.
   */
  function formatPerfekt(hilfsverb, partizip2) {
    if (!partizip2) return '';
    const p2 = partizip2.split(',')[0].trim();
    if (!p2 || p2 === '—' || p2 === '-') return '';

    const auxRaw = (hilfsverb || '').toLowerCase();
    const hasHaben = auxRaw.includes('haben');
    const hasSein = auxRaw.includes('sein');

    if (hasHaben && hasSein) return `hat/ist ${p2}`;
    if (hasSein) return `ist ${p2}`;
    if (hasHaben) return `hat ${p2}`;
    return p2;
  }

  /**
   * Parses German grammar metadata + usage example from a `de.wiktionary.org` page.
   */
  function parseGermanWiktionaryEntry(
    title,
    wikitext,
    preferCapitalized = false,
    targetLang = 'en'
  ) {
    const deSection = extractGermanLanguageSection(wikitext);
    if (!deSection) return null;

    const sections = splitPosSections(deSection);
    if (sections.length === 0) return null;

    const isInflectionSection = (sec) =>
      sec.wortarten.some((w) =>
        /konjugierte form|deklinierte form|flektierte form|partizip/i.test(w)
      ) &&
      !sec.wortarten.some((w) =>
        /^(substantiv|verb|adjektiv|adverb|präposition|konjunktion|pronomen)$/i.test(w)
      );

    const lemmaSections = sections.filter((s) => !isInflectionSection(s));
    if (lemmaSections.length === 0) {
      const lemma = extractLemmaRedirect(deSection);
      return lemma ? { redirectLemma: lemma } : null;
    }

    let chosen = lemmaSections[0];
    if (preferCapitalized) {
      const nounSec = lemmaSections.find((s) =>
        s.wortarten.some((w) => /^substantiv$/i.test(w))
      );
      if (nounSec) chosen = nounSec;
    } else {
      const nonNounSec = lemmaSections.find((s) =>
        s.wortarten.some((w) =>
          /^(verb|adjektiv|adverb|präposition|konjunktion|pronomen)$/i.test(w)
        )
      );
      if (nonNounSec) chosen = nonNounSec;
    }

    let pos = '';
    for (const w of chosen.wortarten) {
      const mapped = POS_MAP[w.toLowerCase()];
      if (mapped) {
        pos = mapped;
        break;
      }
    }
    if (!pos && chosen.wortarten.length > 0) {
      pos = chosen.wortarten[0];
    }

    const result = {
      lemma: title,
      pos,
      article: '',
      gender: '',
      plural: '',
      perfekt: '',
      praeteritum: '',
      praesens3: '',
      comparative: '',
      translation: extractTranslationsFromDeWiki(chosen.body, targetLang),
      example: extractExampleFromDeWiki(chosen.body),
      exampleTranslation: '',
    };

    // 1. Noun details
    const nounBlock = extractTemplateBlock(chosen.body, 'Deutsch Substantiv Übersicht');
    if (nounBlock) {
      if (!result.pos) result.pos = 'Noun';
      const params = parseTemplateParams(nounBlock);
      const genders = [];
      for (const k of ['Genus', 'Genus 1', 'Genus 2', 'Genus 3']) {
        const g = (params[k] || '').toLowerCase().trim();
        if (GENDER_TO_ARTICLE[g] && !genders.includes(g)) {
          genders.push(g);
        }
      }
      if (genders.length > 0) {
        result.gender = genders.join('/');
        result.article = genders.map((g) => GENDER_TO_ARTICLE[g]).join('/');
      }

      const pluralRaw =
        params['Nominativ Plural'] ||
        params['Nominativ Plural 1'] ||
        params['Nominativ Plural*'] ||
        '';
      if (
        pluralRaw &&
        pluralRaw !== '—' &&
        pluralRaw !== '-' &&
        !/kein\s+plural/i.test(pluralRaw)
      ) {
        result.plural = pluralRaw;
      }
    } else if (result.pos === 'Noun') {
      const gMatch = chosen.header.match(/\{\{(m|f|n)\}\}/);
      if (gMatch && GENDER_TO_ARTICLE[gMatch[1]]) {
        result.gender = gMatch[1];
        result.article = GENDER_TO_ARTICLE[gMatch[1]];
      }
    }

    // 2. Verb details
    const verbBlock = extractTemplateBlock(chosen.body, 'Deutsch Verb Übersicht');
    if (verbBlock) {
      if (!result.pos) result.pos = 'Verb';
      const params = parseTemplateParams(verbBlock);
      const p2 = params['Partizip II'] || params['Partizip II*'] || '';
      const aux =
        params['Hilfsverb'] ||
        params['Hilfsverb*'] ||
        (params['Hilfsverb2'] ? `${params['Hilfsverb']}, ${params['Hilfsverb2']}` : '');
      result.perfekt = formatPerfekt(aux, p2);
      result.praeteritum = params['Präteritum_ich'] || params['Präteritum_ich*'] || '';
      result.praesens3 =
        params['Präsens_er, sie, es'] || params['Präsens_er, sie, es*'] || '';
    }

    // 3. Adjective details
    const adjBlock = extractTemplateBlock(chosen.body, 'Deutsch Adjektiv Übersicht');
    if (adjBlock) {
      if (!result.pos) result.pos = 'Adjective';
      const params = parseTemplateParams(adjBlock);
      const komp = params['Komparativ'] || '';
      const sup = params['Superlativ'] || '';
      if (komp && komp !== '—' && komp !== '-') {
        result.comparative =
          sup && sup !== '—' && sup !== '-'
            ? `${komp} · am ${sup.replace(/^am\s+/i, '')}`
            : komp;
      }
    }

    return result;
  }

  /**
   * Parses `en.wiktionary.org` REST definition response, matching `preferredPos`,
   * stripping embedded `<style>` CSS cleanly, skipping "participle/form of" stubs
   * when real meanings exist, and extracting bilingual `parsedExamples` if present.
   */
  function parseEnWiktionaryResponse(data, sourceLang, preferredPos = '') {
    const langNorm = normalizeLangCode(sourceLang);
    const entries = data?.[langNorm];
    if (!Array.isArray(entries) || entries.length === 0) return null;

    const prefLower = (preferredPos || '').toLowerCase();

    // Sort entries so preferredPos comes first, then non-form-only entries
    const scored = entries.map((entry, idx) => {
      const posLower = (entry.partOfSpeech || '').toLowerCase();
      const defs = Array.isArray(entry.definitions) ? entry.definitions : [];
      const cleanDefs = defs
        .map((d) => ({
          text: stripHtmlClean(d.definition || ''),
          parsedExamples: Array.isArray(d.parsedExamples) ? d.parsedExamples : [],
        }))
        .filter((d) => d.text.length > 0);

      const realDefs = cleanDefs.filter((d) => !FORM_ONLY_DEF_RE.test(d.text));
      let score = 0;
      if (prefLower && posLower === prefLower) score += 100;
      if (realDefs.length > 0) score += 50;
      return { entry, cleanDefs, realDefs, score, idx };
    });

    scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
    const best = scored[0];
    if (!best) return null;

    const chosenDefs = best.realDefs.length > 0 ? best.realDefs : best.cleanDefs;
    const meanings = [];
    for (const d of chosenDefs) {
      // Trim overly verbose bracketed/parenthetical usage notes at the end if long
      let line = d.text;
      if (line.length > 95) {
        const cut = line.indexOf(';', 35);
        if (cut > 0 && cut < 95) line = line.slice(0, cut);
        else line = `${line.slice(0, 92).trim()}…`;
      }
      if (line && !meanings.includes(line)) {
        meanings.push(line);
      }
      if (meanings.length >= 2) break;
    }

    // Look for a clean bilingual example (example + English translation) across matching entries
    let example = '';
    let exampleTranslation = '';
    for (const item of scored) {
      for (const d of item.realDefs.length > 0 ? item.realDefs : item.cleanDefs) {
        for (const pe of d.parsedExamples) {
          const ex = stripHtmlClean(pe.example || '');
          const tr = stripHtmlClean(pe.translation || '');
          if (ex.length >= 15 && ex.length <= 140 && tr.length >= 10 && tr.length <= 160) {
            example = ex;
            exampleTranslation = tr;
            break;
          }
        }
        if (example) break;
      }
      if (example) break;
    }

    return {
      pos: best.entry.partOfSpeech || '',
      translation: meanings.join('; '),
      example,
      exampleTranslation,
    };
  }

  async function fetchDeWiktionaryPages(titles) {
    const unique = [...new Set(titles.filter(Boolean))];
    if (unique.length === 0) return [];

    const url = new URL('https://de.wiktionary.org/w/api.php');
    url.searchParams.set('action', 'query');
    url.searchParams.set('prop', 'revisions');
    url.searchParams.set('rvprop', 'content');
    url.searchParams.set('rvslots', 'main');
    url.searchParams.set('format', 'json');
    url.searchParams.set('formatversion', '2');
    url.searchParams.set('origin', '*');
    url.searchParams.set('titles', unique.join('|'));

    const resp = await fetch(url.toString());
    if (!resp.ok) return [];
    const data = await resp.json();
    const pages = Array.isArray(data?.query?.pages) ? data.query.pages : [];
    return pages
      .filter((p) => !p.missing && p.revisions?.[0]?.slots?.main?.content)
      .map((p) => ({
        title: p.title,
        content: p.revisions[0].slots.main.content,
      }));
  }

  async function fetchEnWiktionaryDefinition(word, sourceLang, preferredPos = '') {
    try {
      const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`;
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const data = await resp.json();
      return parseEnWiktionaryResponse(data, sourceLang, preferredPos);
    } catch {
      return null;
    }
  }

  /**
   * Looks up grammar, English meaning, and a clean usage example sentence for a word.
   */
  async function lookupWordGrammar(word, sourceLang, targetLang = 'en') {
    const clean = (word || '').trim();
    if (!clean) return null;

    const srcNorm = normalizeLangCode(sourceLang);
    const tgtNorm = normalizeLangCode(targetLang) || 'en';

    if (srcNorm === 'de') {
      try {
        const lower = clean.toLowerCase();
        const cap = clean.charAt(0).toUpperCase() + clean.slice(1);
        const isCapitalized =
          clean[0] === clean[0].toUpperCase() && clean[0] !== clean[0].toLowerCase();

        const pages = await fetchDeWiktionaryPages(
          isCapitalized ? [clean, lower] : [clean, cap]
        );
        pages.sort((a, b) => (a.title === clean ? -1 : b.title === clean ? 1 : 0));

        let parsedLemma = null;
        let redirectLemma = '';

        for (const page of pages) {
          const parsed = parseGermanWiktionaryEntry(
            page.title,
            page.content,
            page.title[0] === page.title[0].toUpperCase(),
            tgtNorm
          );
          if (!parsed) continue;
          if (parsed.redirectLemma) {
            if (!redirectLemma) redirectLemma = parsed.redirectLemma;
            continue;
          }
          parsedLemma = parsed;
          break;
        }

        if (!parsedLemma && redirectLemma && redirectLemma.toLowerCase() !== lower) {
          const lemmaPages = await fetchDeWiktionaryPages([redirectLemma]);
          for (const page of lemmaPages) {
            const parsed = parseGermanWiktionaryEntry(
              page.title,
              page.content,
              page.title[0] === page.title[0].toUpperCase(),
              tgtNorm
            );
            if (parsed && !parsed.redirectLemma) {
              parsedLemma = parsed;
              break;
            }
          }
        }

        if (parsedLemma) {
          // Fetch en.wiktionary if we need a cleaner English translation OR a bilingual example
          if (tgtNorm === 'en' && (!parsedLemma.translation || !parsedLemma.exampleTranslation)) {
            const enDef = await fetchEnWiktionaryDefinition(
              parsedLemma.lemma,
              'de',
              parsedLemma.pos
            );
            if (enDef) {
              if (!parsedLemma.translation && enDef.translation) {
                parsedLemma.translation = enDef.translation;
              }
              if (enDef.example && enDef.exampleTranslation) {
                parsedLemma.example = enDef.example;
                parsedLemma.exampleTranslation = enDef.exampleTranslation;
              } else if (!parsedLemma.example && enDef.example) {
                parsedLemma.example = enDef.example;
              }
            }
          }
          return parsedLemma;
        }
      } catch {
        // Fall through to generic fallback
      }
    }

    if (tgtNorm === 'en') {
      const fallback = await fetchEnWiktionaryDefinition(clean, srcNorm, '');
      if (fallback) {
        return {
          lemma: clean,
          pos: fallback.pos,
          article: '',
          gender: '',
          plural: '',
          perfekt: '',
          praeteritum: '',
          praesens3: '',
          comparative: '',
          translation: fallback.translation,
          example: fallback.example || '',
          exampleTranslation: fallback.exampleTranslation || '',
        };
      }
    }

    return null;
  }

  globalThis.DualSubGrammar = {
    lookupWordGrammar,
    parseGermanWiktionaryEntry,
    parseEnWiktionaryResponse,
    stripHtmlClean,
    extractExampleFromDeWiki,
    extractTemplateBlock,
    parseTemplateParams,
    formatPerfekt,
  };
})();
