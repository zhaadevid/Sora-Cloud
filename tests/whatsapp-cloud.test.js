'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const cloud = require('../lib/whatsapp-cloud');

const ENV_KEYS = ['WA_API_KEY', 'WA_ACCESS_TOKEN', 'WA_PHONE_NUMBER_ID', 'WA_VERIFY_TOKEN', 'WA_WEBHOOK_SECRET', 'WA_API_BASE'];
const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const restore = () => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
};

test.afterEach(restore);

test('state reports Cloud API mode without leaking a QR', () => {
  delete process.env.WA_API_KEY;
  delete process.env.WA_PHONE_NUMBER_ID;
  const state = cloud.getState();
  assert.equal(state.mode, 'cloud');
  assert.equal(state.qr, null);
  assert.equal(state.available, true);
  assert.equal(state.status, 'disconnected');
  assert.match(state.detail, /WA_API_KEY/);
});

test('webhook challenge only matches the configured verify token', () => {
  process.env.WA_VERIFY_TOKEN = 'rahasia-123';
  assert.deepEqual(cloud.verifyChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'rahasia-123', 'hub.challenge': 'abc' }), { ok: true, challenge: 'abc' });
  assert.equal(cloud.verifyChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'salah', 'hub.challenge': 'abc' }).ok, false);
  assert.equal(cloud.verifyChallenge({}).ok, false);
});

test('webhook signature is checked in constant time against the raw body', () => {
  process.env.WA_WEBHOOK_SECRET = 'secret-xyz';
  const body = Buffer.from('{"hello":"world"}');
  const signature = `sha256=${crypto.createHmac('sha256', 'secret-xyz').update(body).digest('hex')}`;
  assert.equal(cloud.verifySignature(body, signature), true);
  assert.equal(cloud.verifySignature(Buffer.from('{"hello":"worlx"}'), signature), false);
  assert.equal(cloud.verifySignature(body, 'sha256=deadbeef'), false);
  assert.equal(cloud.verifySignature(body, undefined), false);
});

test('inbound .vmenu is answered through the Cloud API', async () => {
  process.env.WA_API_KEY = 'key-1';
  process.env.WA_PHONE_NUMBER_ID = '123456';
  const calls = [];
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.1' }] }) };
  };

  try {
    const handled = await cloud.processWebhook({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [{ from: '6281234567890', type: 'text', text: { body: '.vmenu' } }]
              }
            }
          ]
        }
      ]
    });

    assert.equal(handled.length, 1);
    assert.equal(handled[0].ok, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/123456\/messages$/);
    assert.equal(calls[0].options.headers['x-api-key'], 'key-1');
    const payload = JSON.parse(calls[0].options.body);
    assert.equal(payload.to, '6281234567890');
    assert.equal(payload.type, 'text');
    assert.match(payload.text.body, /SORA CLOUD \/\/ VMENU/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('direct Meta Graph API is used when only an access token is set', async () => {
  delete process.env.WA_API_KEY;
  delete process.env.WA_API_BASE;
  process.env.WA_ACCESS_TOKEN = 'meta-token';
  process.env.WA_PHONE_NUMBER_ID = '999';
  const calls = [];
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.2' }] }) };
  };

  try {
    await cloud.sendText('628111', 'Halo');
    assert.equal(calls[0].url, 'https://graph.facebook.com/v23.0/999/messages');
    assert.equal(calls[0].options.headers.Authorization, 'Bearer meta-token');
    assert.equal(calls[0].options.headers['x-api-key'], undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('messages without a command are ignored', async () => {
  process.env.WA_API_KEY = 'key-1';
  process.env.WA_PHONE_NUMBER_ID = '123456';
  const calls = [];
  const originalFetch = global.fetch;
  global.fetch = async (...args) => {
    calls.push(args);
    return { ok: true, status: 200, json: async () => ({}) };
  };

  try {
    const handled = await cloud.processWebhook({
      entry: [{ changes: [{ value: { messages: [{ from: '6281', type: 'text', text: { body: 'halo biasa' } }] } }] }]
    });
    assert.equal(handled.length, 0);
    assert.equal(calls.length, 0);
  } finally {
    global.fetch = originalFetch;
  }
});
