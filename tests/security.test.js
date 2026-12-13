'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const fs = require('node:fs');
const path = require('node:path');

const handler = require('../server');
const { resolveRequest, publicCatalog, isPrivateOrReservedIp } = require('../lib/gateway');
const { getBotSettings, saveBotSettings, resetBotSettings } = require('../lib/bot-settings');
const { checkRateLimit } = require('../lib/auth');

const mockRequest = (urlPath, { method = 'GET', headers = {} } = {}) => {
  const req = Readable.from([]);
  req.url = urlPath;
  req.method = method;
  req.headers = { host: 'clintxd.soracloud.my.id', ...headers };
  req.socket = { remoteAddress: '203.0.113.10' };
  return req;
};

const invokeServer = (urlPath, options = {}) =>
  new Promise((resolve) => {
    const req = mockRequest(urlPath, options);
    let statusCode = 200;
    let resHeaders = {};
    const chunks = [];
    const res = {
      headersSent: false,
      writeHead(code, headers = {}) {
        statusCode = code;
        resHeaders = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
        this.headersSent = true;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        const body = Buffer.concat(chunks).toString('utf8');
        resolve({ statusCode, headers: resHeaders, body });
      },
      destroy() {}
    };
    handler(req, res);
  });

test('public /api/gateway rejects unauthenticated endpoint and cmd execution with 401', async () => {
  const epRes = await invokeServer('/api/gateway?endpoint=is1');
  assert.equal(epRes.statusCode, 401);
  assert.equal(JSON.parse(epRes.body).ok, false);

  const cmdRes = await invokeServer('/api/gateway?cmd=doa');
  assert.equal(cmdRes.statusCode, 401);
  assert.equal(JSON.parse(cmdRes.body).ok, false);
});

test('public /api/vmenu requires authentication', async () => {
  const res = await invokeServer('/api/vmenu');
  assert.equal(res.statusCode, 401);
  assert.equal(JSON.parse(res.body).ok, false);
});

test('public catalog excludes blocked endpoints and hides internal upstream paths', async () => {
  const list = publicCatalog();
  assert.ok(list.length > 0);
  assert.equal(list.some((item) => item.id === 'tl3'), false);
  assert.equal(list.every((item) => !('path' in item)), true);

  const res = await invokeServer('/api/gateway?catalog=1');
  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.equal(data.endpoints.some((item) => item.id === 'tl3'), false);
});

test('public /api/status hides internal version and provider details', async () => {
  const res = await invokeServer('/api/status');
  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.equal(typeof data.online, 'boolean');
  assert.equal(typeof data.label, 'string');
  assert.equal(typeof data.detail, 'string');
  assert.equal('version' in data, false);
  assert.equal('source' in data, false);
  assert.equal('api' in data, false);
});

test('responses include strict CSP, Permissions-Policy, and frame protections', async () => {
  const prodRes = await invokeServer('/api/status', {
    headers: { host: 'clintxd.soracloud.my.id', 'x-forwarded-proto': 'https' }
  });
  assert.equal(prodRes.headers['x-content-type-options'], 'nosniff');
  assert.equal(prodRes.headers['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.equal(prodRes.headers['x-frame-options'], 'DENY');
  assert.match(prodRes.headers['strict-transport-security'], /max-age=31536000/);
  assert.match(prodRes.headers['permissions-policy'], /camera=\(\)/);
  assert.match(prodRes.headers['content-security-policy'], /script-src 'self'/);
  assert.match(prodRes.headers['content-security-policy'], /frame-ancestors 'none'/);

  const previewRes = await invokeServer('/api/status', {
    headers: { host: 'ais-dev-example.asia-southeast1.run.app', 'x-forwarded-proto': 'https' }
  });
  assert.equal(previewRes.headers['x-frame-options'], undefined);
  assert.match(previewRes.headers['content-security-policy'], /https:\/\/aistudio\.google\.com/);
});

test('gateway blocks SSRF targets and private/metadata IPs synchronously', () => {
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

  for (const target of [
    'http://127.0.0.1:3000/',
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost/admin',
    'file:///etc/passwd'
  ]) {
    const res = resolveRequest({ endpoint: 'dl1', url: target });
    assert.equal(res.status, 400, target);
  }
});

test('gateway enforces needsKey check before revealing required parameter validation', () => {
  const prev = process.env.SORA_API_KEY;
  const prevList = process.env.SORA_API_KEYS;
  delete process.env.SORA_API_KEY;
  delete process.env.SORA_API_KEYS;
  try {
    const res = resolveRequest({ endpoint: 'ai2' });
    assert.equal(res.status, 503);
  } finally {
    if (prev !== undefined) process.env.SORA_API_KEY = prev;
    if (prevList !== undefined) process.env.SORA_API_KEYS = prevList;
  }
});

test('rate limiter blocks requests after exceeding threshold', () => {
  const scope = `test-${Date.now()}`;
  for (let i = 0; i < 3; i++) {
    assert.equal(checkRateLimit(scope, '198.51.100.5', 3, 60_000).allowed, true);
  }
  const blocked = checkRateLimit(scope, '198.51.100.5', 3, 60_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfter >= 1);
});

test('bot settings are isolated per userId and strip injected userId fields', () => {
  const u1 = `test-user-a-${Date.now()}`;
  const u2 = `test-user-b-${Date.now()}`;
  try {
    saveBotSettings({ botName: 'AlphaBot', userId: u2 }, u1);
    saveBotSettings({ botName: 'BetaBot' }, u2);
    assert.equal(getBotSettings(u1).botName, 'AlphaBot');
    assert.equal(getBotSettings(u2).botName, 'BetaBot');
  } finally {
    resetBotSettings(u1);
    resetBotSettings(u2);
    const cfg = path.resolve(__dirname, '..', 'config', 'bot-settings.json');
    if (fs.existsSync(cfg)) {
      const parsed = JSON.parse(fs.readFileSync(cfg, 'utf8'));
      if (!Object.keys(parsed.byUser || {}).length && !parsed.legacy) {
        fs.unlinkSync(cfg);
      }
    }
  }
});

test('bot settings for authenticated userId do not leak legacy settings', () => {
  const uNew = `test-user-isolated-${Date.now()}`;
  const cfg = path.resolve(__dirname, '..', 'config', 'bot-settings.json');
  const hadCfg = fs.existsSync(cfg);
  const prevRaw = hadCfg ? fs.readFileSync(cfg, 'utf8') : null;
  try {
    saveBotSettings({ botName: 'LegacyOnlyBot', ownerNumber: '628999999999' });
    assert.equal(getBotSettings('').botName, 'LegacyOnlyBot');
    assert.equal(getBotSettings(uNew).botName, 'Clint XD');
  } finally {
    if (prevRaw !== null) fs.writeFileSync(cfg, prevRaw, 'utf8');
    else if (fs.existsSync(cfg)) fs.unlinkSync(cfg);
  }
});

test('server handles malformed Host headers safely without throwing', async () => {
  const res = await invokeServer('/api/status', {
    headers: { host: 'invalid host:abc' }
  });
  assert.equal(res.statusCode, 200);
});

