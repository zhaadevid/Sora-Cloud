(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SoraLyrics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Parses LRC text into sorted { time, text } lines.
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

      const content = raw
        .replace(/\[[^\]]*\]/g, '')
        .replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '')
        .trim();

      for (const stamp of stamps) {
        const fraction = stamp[3] || '';
        const fractionMs =
          fraction.length === 3 ? Number(fraction) : fraction.length === 2 ? Number(fraction) * 10 : fraction.length === 1 ? Number(fraction) * 100 : 0;
        const time = Number(stamp[1]) * 60 + Number(stamp[2]) + fractionMs / 1000 - offsetMs / 1000;
        lines.push({ time: Math.max(0, time), text: content });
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

  return { parseLrc, activeLine, lineProgress };
});
