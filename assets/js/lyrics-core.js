(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SoraLyrics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const fractionMs = (fraction = '') =>
    fraction.length === 3 ? Number(fraction) : fraction.length === 2 ? Number(fraction) * 10 : fraction.length === 1 ? Number(fraction) * 100 : 0;

  // Enhanced LRC word timings: <mm:ss.xx>kata
  const parseWords = (content, lineTime, offsetMs) => {
    const tags = [...content.matchAll(/<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g)];
    if (!tags.length) return [];

    const words = [];
    const lead = content.slice(0, tags[0].index).trim();
    if (lead) words.push({ time: lineTime, text: lead });

    tags.forEach((tag, index) => {
      const from = tag.index + tag[0].length;
      const to = index + 1 < tags.length ? tags[index + 1].index : content.length;
      const text = content.slice(from, to).trim();
      if (!text) return;
      const time = Number(tag[1]) * 60 + Number(tag[2]) + fractionMs(tag[3]) / 1000 - offsetMs / 1000;
      words.push({ time: Math.max(0, time), text });
    });
    return words;
  };

  // Parses LRC text into sorted { time, text, words } lines.
  const parseLrc = (text) => {
    if (!text) return [];
    const lines = [];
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
        const words = parseWords(content, time, offsetMs);
        lines.push({ time, text: plain, ...(words.length ? { words } : {}) });
      }
    }

    return lines.filter((line) => line.text).sort((a, b) => a.time - b.time);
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
    const end = index + 1 < lines.length ? lines[index + 1].time : start + 4;
    if (end <= start) return 1;
    return Math.min(1, Math.max(0, (time - start) / (end - start)));
  };

  // Splits a lyric line into per-word timings across [start, end] when word tags are absent.
  const distributeWords = (text, start, end, maxSpan = 0) => {
    const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    const rawSpan = Math.max(0.35, (Number(end) || start + 4) - start);
    const naturalSpan = Math.max(3.2, tokens.length * 0.7);
    const activeSpan = maxSpan > 0 && rawSpan > maxSpan ? Math.min(rawSpan, naturalSpan) : rawSpan;
    const span = maxSpan > 0 ? Math.max(0.35, activeSpan * 0.94) : activeSpan;
    const total = tokens.reduce((sum, token) => sum + Math.max(1, token.length), 0) || 1;
    let cursor = start;
    return tokens.map((token) => {
      const time = cursor;
      cursor += (span * Math.max(1, token.length)) / total;
      return { time, text: token, end: cursor };
    });
  };

  return { parseLrc, activeLine, lineProgress, distributeWords };
});
