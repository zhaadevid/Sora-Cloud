'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseLrc, activeLine, lineProgress, distributeWords, estimateTrackPace } = require('../assets/js/lyrics-core');

test('LRC parsing handles metadata, offsets, fractions, and multiple stamps', () => {
  const lines = parseLrc(
    ['[ar:Nidji]', '[offset:500]', '[00:01.50]Baris satu', '[00:03]Baris dua', '[00:05.25][00:07.25]Ulang'].join('\n')
  );
  assert.deepEqual(lines, [
    { time: 1, text: 'Baris satu' },
    { time: 2.5, text: 'Baris dua' },
    { time: 4.75, text: 'Ulang' },
    { time: 6.75, text: 'Ulang' }
  ]);
});

test('LRC parsing ignores empty lines and keeps word-level tags in text', () => {
  const lines = parseLrc('[00:02.00] <00:02.00>Halo <00:02.50>dunia\n\n[00:04.00]');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'Halo dunia');
  assert.equal(lines[0].end, 4);
  assert.deepEqual(lines[0].words, [
    { time: 2, text: 'Halo' },
    { time: 2.5, text: 'dunia' }
  ]);
});

test('LRC parsing keeps per-word timings for enhanced lyrics', () => {
  const [line] = parseLrc('[00:10.00]<00:10.00>Mimpi <00:11.25>adalah <00:12.50>kunci');
  assert.equal(line.text, 'Mimpi adalah kunci');
  assert.deepEqual(line.words, [
    { time: 10, text: 'Mimpi' },
    { time: 11.25, text: 'adalah' },
    { time: 12.5, text: 'kunci' }
  ]);
});

test('activeLine finds the current line', () => {
  const lines = [{ time: 1 }, { time: 5 }, { time: 9 }];
  assert.equal(activeLine(lines, 0), -1);
  assert.equal(activeLine(lines, 1), 0);
  assert.equal(activeLine(lines, 4.9), 0);
  assert.equal(activeLine(lines, 5), 1);
  assert.equal(activeLine(lines, 100), 2);
  assert.equal(activeLine([], 5), -1);
});

test('lineProgress fills between the current and next line or explicit end', () => {
  const lines = [{ time: 10 }, { time: 20 }];
  assert.equal(lineProgress(lines, 0, 10), 0);
  assert.equal(lineProgress(lines, 0, 15), 0.5);
  assert.equal(lineProgress(lines, 0, 25), 1);
  assert.equal(lineProgress(lines, -1, 15), 0);

  const withEnd = [{ time: 10, end: 15 }, { time: 40 }];
  assert.equal(lineProgress(withEnd, 0, 12.5), 0.5);
  assert.equal(lineProgress(withEnd, 0, 15), 1);
});

test('distributeWords avoids rushing lines followed by long idle gaps', () => {
  const slowLines = [
    { time: 0, text: 'Satu dua tiga empat' },
    { time: 8, text: 'Lima enam tujuh delapan' },
    { time: 16, text: 'Sembilan sepuluh sebelas' },
    { time: 45, text: 'Setelah jeda panjang' }
  ];
  const paceFactor = estimateTrackPace(slowLines);
  assert.ok(paceFactor > 1.1);

  const words = distributeWords('Sembilan sepuluh sebelas', 16, 45, 14, { paceFactor });
  const totalDuration = words[words.length - 1].end - words[0].time;
  assert.ok(totalDuration >= 6, `expected >= 6s, got ${totalDuration}`);
  assert.ok(totalDuration <= 14, `expected <= 14s, got ${totalDuration}`);
});

test('LRC parsing preserves trailing word end timestamp and line end', () => {
  const [line] = parseLrc('[00:10.00]<00:10.00>Halo <00:11.00>dunia<00:12.50>');
  assert.equal(line.end, 12.5);
  assert.deepEqual(line.words, [
    { time: 10, text: 'Halo' },
    { time: 11, text: 'dunia', end: 12.5 }
  ]);
});

test('distributeWords matches normal/fast vocal pace without dragging short lines over gaps', () => {
  const fastLines = [
    { time: 0, text: 'Satu dua tiga empat' },
    { time: 2, text: 'Lima enam tujuh delapan' },
    { time: 4, text: 'Hold on' },
    { time: 16, text: 'Sembilan sepuluh sebelas' }
  ];
  const paceFactor = estimateTrackPace(fastLines);
  assert.ok(paceFactor < 1, `expected < 1 paceFactor, got ${paceFactor}`);

  const words = distributeWords('Hold on', 4, 16, 14, { paceFactor });
  const totalDuration = words[words.length - 1].end - words[0].time;
  assert.ok(totalDuration < 4, `expected < 4s for short fast phrase, got ${totalDuration}`);
});

test('distributeWords spans cleanly to explicitEnd when provided', () => {
  const words = distributeWords('Mimpi adalah kunci', 10, 13.5, 14, { explicitEnd: true });
  const lastEnd = words[words.length - 1].end;
  assert.ok(lastEnd >= 13.3 && lastEnd <= 13.5, `expected end near 13.5, got ${lastEnd}`);
});

