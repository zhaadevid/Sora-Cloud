'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { isPrivateIp, inspectUrl } = require('../lib/inspect');

test('private and loopback addresses are rejected', () => {
  for (const address of [
    '127.0.0.1',
    '10.1.2.3',
    '192.168.1.10',
    '172.16.0.1',
    '169.254.1.1',
    '100.64.0.1',
    '::ffff:127.0.0.1',
    '::1',
    'fd00::1',
    'fe80::1'
  ]) {
    assert.equal(isPrivateIp(address), true, address);
  }
  for (const address of ['8.8.8.8', '1.1.1.1', '2001:4860:4860::8888']) {
    assert.equal(isPrivateIp(address), false, address);
  }
});

test('inspectUrl refuses localhost and private redirect targets before fetching them', async () => {
  await assert.rejects(() => inspectUrl('http://127.0.0.1:3000', { withScreenshot: false }), /privat|localhost/i);
  await assert.rejects(() => inspectUrl('ftp://example.com', { withScreenshot: false }), /http/i);
  await assert.rejects(() => inspectUrl('bukan url', { withScreenshot: false }), /tidak valid/i);

  const originalFetch = global.fetch;
  global.fetch = async () => ({
    status: 302,
    headers: { get: (name) => (name.toLowerCase() === 'location' ? 'http://127.0.0.1:3000/internal' : '') }
  });
  try {
    await assert.rejects(() => inspectUrl('https://8.8.8.8/', { withScreenshot: false }), /privat|localhost/i);
  } finally {
    global.fetch = originalFetch;
  }
});
