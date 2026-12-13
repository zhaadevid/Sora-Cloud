'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildAss, assTime, assColor, escapeAss, distributeWords } = require('../lib/codelyrics');

test('assTime formats centiseconds', () => {
  assert.equal(assTime(0), '0:00:00.00');
  assert.equal(assTime(65.24), '0:01:05.24');
  assert.equal(assTime(3661.5), '1:01:01.50');
});

test('assColor converts hex to ASS BGR', () => {
  assert.equal(assColor('#b85c3e'), '&H003E5CB8');
  assert.equal(assColor('tidak-valid'), '&H00FFFFFF');
});

test('escapeAss neutralizes override braces and newlines', () => {
  assert.equal(escapeAss('a{b}c\nd'), 'a\\{b\\}c\\Nd');
});

test('buildAss includes header, karaoke timings, and status bar', () => {
  const ass = buildAss({
    track: { title: 'Lagu', artist: 'Artis' },
    theme: { header: 'clint@xd', accent: '#b85c3e', snippets: ['$ play'] },
    lines: [
      {
        time: 1,
        text: 'Halo dunia',
        words: [
          { time: 1, text: 'Halo' },
          { time: 1.5, text: 'dunia' }
        ]
      }
    ],
    duration: 10
  });
  assert.match(ass, /PlayResX: 720/);
  assert.match(ass, /now playing: Lagu - Artis/);
  assert.match(ass, /\\kf50\}Halo/);
  assert.match(ass, /\[00:01\]/);
  assert.match(ass, /Dialogue:/);
});

test('distributeWords spreads a line across its duration', () => {
  const words = distributeWords('aa bbbb', 0, 6);
  assert.equal(words.length, 2);
  assert.equal(words[0].time, 0);
  assert.ok(words[1].time > 0 && words[1].time < 6);
});
