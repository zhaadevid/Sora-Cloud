'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseLrc, activeLine, lineProgress } = require('../assets/js/lyrics-core');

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

test('LRC parsing ignores empty lines and word-level tags', () => {
  const lines = parseLrc('[00:02.00] <00:02.00>Halo <00:02.50>dunia\n\n[00:04.00]');
  assert.deepEqual(lines, [{ time: 2, text: 'Halo dunia' }]);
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

test('lineProgress fills between the current and next line', () => {
  const lines = [{ time: 10 }, { time: 20 }];
  assert.equal(lineProgress(lines, 0, 10), 0);
  assert.equal(lineProgress(lines, 0, 15), 0.5);
  assert.equal(lineProgress(lines, 0, 25), 1);
  assert.equal(lineProgress(lines, -1, 15), 0);
});
