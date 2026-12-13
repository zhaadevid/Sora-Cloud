'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildVMenu, WIDTH } = require('../lib/vmenu');
const commands = require('../data/commands.json');

test('vmenu uses box drawing and the .v prefix', () => {
  const menu = buildVMenu();
  assert.match(menu.text, /^\u250C/m);
  assert.match(menu.text, /\u2502 SORA CLOUD \/\/ VMENU/);
  assert.match(menu.text, /\.vmenu/);
  assert.match(menu.text, /\.vbrat/);
  assert.match(menu.text, /\u2514/);
});

test('vmenu lists every command with a consistent width', () => {
  const menu = buildVMenu();
  for (const command of commands) {
    assert.ok(menu.text.includes(`.v${command.name.replace(/^\./, '')}`), `missing ${command.name}`);
  }
  for (const line of menu.text.split('\n')) {
    assert.equal(line.length, WIDTH, `unexpected width: ${line}`);
  }
});

test('vmenu contains no emoji', () => {
  const menu = buildVMenu();
  assert.equal(/\p{Extended_Pictographic}/u.test(menu.text), false);
});
