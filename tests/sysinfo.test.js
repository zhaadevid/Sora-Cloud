'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { formatBytes, formatDuration, formatPingMenu } = require('../lib/sysinfo');

test('formatBytes uses binary units', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(5.6 * 1024 ** 3), '5.6 GB');
  assert.equal(formatBytes(undefined), '0 B');
});

test('formatDuration reads in Indonesian units', () => {
  assert.equal(formatDuration(45), '0 menit 45 detik');
  assert.equal(formatDuration(3661), '1 jam 1 menit');
  assert.equal(formatDuration(90061), '1 hari 1 jam');
});

test('formatPingMenu renders system and ping sections', () => {
  const menu = formatPingMenu({
    platform: 'Linux 6.1 (x64)',
    hostname: 'host',
    cpu: 'Test CPU',
    cores: 4,
    load: 0.25,
    memory: { total: 4 * 1024 ** 3, free: 1 * 1024 ** 3, used: 3 * 1024 ** 3 },
    storage: { total: 100 * 1024 ** 3, free: 25 * 1024 ** 3, used: 75 * 1024 ** 3 },
    uptime: 7200,
    processUptime: 60,
    node: 'v22.0.0',
    ping: { ok: true, status: 204, ms: 42.4 },
    updatedAt: new Date().toISOString()
  });
  assert.match(menu.text, /CLINT XD \/\/ SYSTEM/);
  assert.match(menu.text, /Platform : Linux 6\.1 \(x64\)/);
  assert.match(menu.text, /CPU      : 4x Test CPU/);
  assert.match(menu.text, /RAM      : 3\.0 GB \/ 4\.0 GB/);
  assert.match(menu.text, /Storage  : 75\.0 GB \/ 100\.0 GB/);
  assert.match(menu.text, /Latensi  : 42 ms/);
  assert.match(menu.text, /Status   : OK \(HTTP 204\)/);
});
