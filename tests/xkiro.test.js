'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { isConfigured, generateTerminalTheme, sanitizeTheme, DEFAULT_MODEL } = require('../lib/xkiro');

const fallback = { header: 'clint@xd', accent: '#b85c3e', snippets: ['$ play'] };

test('AI is optional without XKIRO_API_KEY', async () => {
  delete process.env.XKIRO_API_KEY;
  assert.equal(isConfigured(), false);
  assert.equal(await generateTerminalTheme({ title: 'Lagu', artist: 'Artis' }, fallback), null);
});

test('sanitizeTheme validates accent and limits snippets', () => {
  const theme = sanitizeTheme(
    { header: 'h', accent: 'bukan-warna', snippets: ['a', 'b', 'c', 'd', 42] },
    fallback
  );
  assert.equal(theme.accent, fallback.accent);
  assert.deepEqual(theme.snippets, ['a', 'b', 'c']);
});

test('generateTerminalTheme parses the model JSON response', async () => {
  process.env.XKIRO_API_KEY = 'test-key';
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '{"header":"sora@cloud","accent":"#123456","snippets":["a","b","c","d"]}' } }]
      })
    };
  };

  try {
    const theme = await generateTerminalTheme({ title: 'Lagu', artist: 'Artis' }, fallback);
    assert.equal(theme.accent, '#123456');
    assert.equal(theme.header, 'sora@cloud');
    assert.equal(theme.snippets.length, 3);
    assert.match(calls[0].url, /\/chat\/completions$/);
    assert.equal(calls[0].options.headers.Authorization, 'Bearer test-key');
    assert.match(calls[0].options.body, new RegExp(DEFAULT_MODEL.replace(/[/.:]/g, '\\$&')));
  } finally {
    global.fetch = original;
    delete process.env.XKIRO_API_KEY;
  }
});
