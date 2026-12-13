'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizePairingNumber } = require('../lib/whatsapp');

test('pairing number is reduced to international digits', () => {
  assert.equal(normalizePairingNumber('+62 812-3456-7890'), '6281234567890');
  assert.equal(normalizePairingNumber('62812 3456 7890'), '6281234567890');
  assert.equal(normalizePairingNumber('0812-3456-7890'), '6281234567890');
});

test('pairing number rejects text and caps the length', () => {
  assert.equal(normalizePairingNumber('halo'), '');
  assert.equal(normalizePairingNumber(''), '');
  assert.equal(normalizePairingNumber('1'.repeat(20)).length, 15);
});
