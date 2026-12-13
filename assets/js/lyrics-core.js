(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SoraLyrics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const fractionMs = (fraction = '') =>
    fraction.length === 3 ? Number(fraction) : fraction.length === 2 ? Number(fraction) * 10 : fraction.length === 1 ? Number(fraction) * 100 : 0;

  // Enhanced LRC word timings: <mm:ss.xx>kata (supports trailing <mm:ss.xx> end tags)
  const parseWords = (content, lineTime, offsetMs) => {
    const tags = [...content.matchAll(/<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g)];
    if (!tags.length) return [];

    const toTime = (tag) =>
      Math.max(0, Number(tag[1]) * 60 + Number(tag[2]) + fractionMs(tag[3]) / 1000 - offsetMs / 1000);

    const words = [];
    const lead = content.slice(0, tags[0].index).trim();
    if (lead) words.push({ time: lineTime, text: lead });

    tags.forEach((tag, index) => {
      const time = toTime(tag);
      const from = tag.index + tag[0].length;
      const to = index + 1 < tags.length ? tags[index + 1].index : content.length;
      const text = content.slice(from, to).trim();
      if (!text) {
        const prev = words[words.length - 1];
        if (prev && time > prev.time && !Number.isFinite(prev.end)) {
          prev.end = time;
        }
        return;
      }
      words.push({ time, text });
    });
    return words;
  };

  // Parses LRC text into sorted { time, text, words, end? } lines.
  const parseLrc = (text) => {
    if (!text) return [];
    const entries = [];
    let offsetMs = 0;

    for (const raw of String(text).split(/\r?\n/)) {
      const meta = raw.match(/^\[(offset|ar|ti|al|by|length):(.*)\]$/i);
      if (meta) {
        if (meta[1].toLowerCase() === 'offset') offsetMs = Number(meta[2]) || 0;
        continue;
      }

      const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
      if (!stamps.length) continue;

      const content = raw.replace(/\[[^\]]*\]/g, '').trim();
      const plain = content.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();

      for (const stamp of stamps) {
        const time = Math.max(0, Number(stamp[1]) * 60 + Number(stamp[2]) + fractionMs(stamp[3]) / 1000 - offsetMs / 1000);
        const words = plain ? parseWords(content, time, offsetMs) : [];
        const lastWordEnd = words.length ? words[words.length - 1].end : undefined;
        entries.push({
          time,
          text: plain,
          ...(Number.isFinite(lastWordEnd) && lastWordEnd > time ? { end: lastWordEnd } : {}),
          ...(words.length ? { words } : {})
        });
      }
    }

    entries.sort((a, b) => a.time - b.time);

    // Blank timestamped lines in LRC indicate where the preceding lyric ended (instrumental/idle start).
    const lines = [];
    for (const entry of entries) {
      if (!entry.text) {
        const prev = lines[lines.length - 1];
        if (prev && entry.time > prev.time && !Number.isFinite(prev.end)) {
          prev.end = entry.time;
        }
        continue;
      }
      lines.push(entry);
    }

    return lines;
  };

  // Index of the line that is active at `time` (-1 before the first line).
  const activeLine = (lines, time) => {
    if (!lines || !lines.length) return -1;
    let low = 0;
    let high = lines.length - 1;
    let result = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lines[mid].time <= time) {
        result = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return result;
  };

  // 0..1 progress through the active line, used to fill the karaoke text.
  const lineProgress = (lines, index, time) => {
    if (!lines || index < 0 || index >= lines.length) return 0;
    const start = lines[index].time;
    const nextStart = index + 1 < lines.length ? lines[index + 1].time : start + 4;
    const explicitEnd = Number(lines[index].end);
    const end = Number.isFinite(explicitEnd) && explicitEnd > start && explicitEnd < nextStart ? explicitEnd : nextStart;
    if (end <= start) return 1;
    return Math.min(1, Math.max(0, (time - start) / (end - start)));
  };

  const countSyllables = (word) => {
    const clean = String(word || '').toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]/g, '');
    if (!clean) return 1;
    const groups = clean.match(/[aeiouy\u00c0-\u024f]+/gi);
    if (!groups) return Math.max(1, Math.ceil(clean.length / 3));
    let count = groups.length;
    if (clean.length > 3 && /e$/.test(clean) && !/[aeiouy]e$/.test(clean) && !/(?:le|re)$/.test(clean)) {
      count = Math.max(1, count - 1);
    }
    return Math.max(1, count);
  };

  // Estimates a song's singing pace multiplier (0.55..2.2) from active vocal lines so both fast and slow tracks stay on beat.
  const estimateTrackPace = (lines) => {
    if (!Array.isArray(lines) || lines.length < 3) return 1;
    const tightRates = [];
    const allRates = [];
    for (let i = 0; i < lines.length - 1; i += 1) {
      const line = lines[i];
      const next = lines[i + 1];
      const end = Number.isFinite(line.end) && line.end > line.time ? Math.min(line.end, next.time) : next.time;
      const gap = end - line.time;
      const tokens = String(line.text || '').trim().split(/\s+/).filter(Boolean);
      if (tokens.length >= 2 && gap >= 0.6 && gap <= 16) {
        const syllables = tokens.reduce((sum, token) => sum + countSyllables(token), 0);
        const units = tokens.length * 0.55 + syllables * 0.25;
        const rate = gap / Math.max(1, units);
        allRates.push(rate);
        if (gap <= 10) tightRates.push(rate);
      }
    }
    const sample = tightRates.length >= 3 ? tightRates : allRates;
    if (!sample.length) return 1;
    sample.sort((a, b) => a - b);
    const median = sample[Math.floor(sample.length / 2)];
    return Math.min(2.2, Math.max(0.55, median / 0.68));
  };

  // Splits a lyric line into per-word timings across [start, end] when word tags are absent.
  const distributeWords = (text, start, end, maxSpan = 0, options = {}) => {
    const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    const rawSpan = Math.max(0.35, (Number(end) || start + 4) - start);
    let span = rawSpan;

    if (options?.explicitEnd) {
      span = Math.max(0.35, rawSpan * 0.98);
    } else if (maxSpan > 0) {
      const paceFactor = Number.isFinite(options?.paceFactor) && options.paceFactor > 0
        ? Math.min(2.2, Math.max(0.55, options.paceFactor))
        : 1;
      const syllables = tokens.reduce((sum, token) => sum + countSyllables(token), 0);
      const naturalSpan = Math.max(0.75, (tokens.length * 0.42 + syllables * 0.24 + 0.32) * paceFactor);
      const activeSpan =
        rawSpan > naturalSpan
          ? Math.min(rawSpan, Math.min(maxSpan, naturalSpan + Math.min(2.5, (rawSpan - naturalSpan) * 0.14)))
          : rawSpan;
      span = Math.max(0.35, activeSpan * (rawSpan <= naturalSpan ? 0.96 : 0.94));
    }

    const weights = tokens.map((token, idx) => {
      const syllables = countSyllables(token);
      const cleanLen = token.replace(/[^a-z0-9\u00c0-\u024f]/gi, '').length;
      const base = syllables * 1.6 + Math.max(0.6, cleanLen * 0.35);
      const pause = /[.,;!?…]$/.test(token) ? 0.65 : 0;
      const sustain = idx === tokens.length - 1 ? 0.55 : 0;
      return base + pause + sustain;
    });
    const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;

    let cursor = start;
    return tokens.map((token, idx) => {
      const time = cursor;
      cursor += (span * weights[idx]) / total;
      return { time, text: token, end: cursor };
    });
  };

  return { parseLrc, activeLine, lineProgress, distributeWords, estimateTrackPace };
});
