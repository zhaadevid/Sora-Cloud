'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { proxyApi } = require('../lib/gateway');

const jsonResponse = (status, payload) => ({
  status,
  headers: { get: () => 'application/json' },
  arrayBuffer: async () => Buffer.from(JSON.stringify(payload))
});

test('switches to the next provider after a rate limit', async (t) => {
  const originalFetch = global.fetch;
  const originalUrls = process.env.SORA_API_URLS;
  const originalKeys = process.env.SORA_API_KEYS;

  process.env.SORA_API_URLS = 'https://a.example,https://b.example';
  process.env.SORA_API_KEYS = 'ka,kb';
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    return calls.length === 1 ? jsonResponse(429, { error: 'limit' }) : jsonResponse(200, { ok: true });
  };

  t.after(() => {
    global.fetch = originalFetch;
    if (originalUrls === undefined) delete process.env.SORA_API_URLS;
    else process.env.SORA_API_URLS = originalUrls;
    if (originalKeys === undefined) delete process.env.SORA_API_KEYS;
    else process.env.SORA_API_KEYS = originalKeys;
  });

  const result = await proxyApi({ endpoint: 'ml1', hero: 'fanny' });
  assert.equal(result.status, 200);
  assert.equal(calls.length, 2);
  assert.match(calls[0], /a\.example/);
  assert.match(calls[1], /b\.example/);
  assert.match(calls[0], /key=ka/);
  assert.match(calls[1], /key=kb/);
});

test('returns the last response when every provider is rate limited', async (t) => {
  const originalFetch = global.fetch;
  const originalUrls = process.env.SORA_API_URLS;

  process.env.SORA_API_URLS = 'https://a.example,https://b.example';
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    return jsonResponse(429, { error: 'limit' });
  };

  t.after(() => {
    global.fetch = originalFetch;
    if (originalUrls === undefined) delete process.env.SORA_API_URLS;
    else process.env.SORA_API_URLS = originalUrls;
  });

  const result = await proxyApi({ endpoint: 'cv1', text: 'halo' });
  assert.equal(result.status, 429);
  assert.equal(calls.length, 2);
});
