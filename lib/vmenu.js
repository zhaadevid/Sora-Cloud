'use strict';

const features = require('../data/features.json');
const commands = require('../data/commands.json');

const WIDTH = 46;
const TEXT_WIDTH = WIDTH - 4;

const border = (left, right) => `${left}${'\u2500'.repeat(WIDTH - 2)}${right}`;
const row = (text = '') => `\u2502 ${String(text).slice(0, TEXT_WIDTH).padEnd(TEXT_WIDTH)} \u2502`;

const wrapItems = (items) => {
  const lines = [];
  let current = '';
  for (const item of items) {
    const next = current ? `${current} ${item}` : item;
    if (next.length > TEXT_WIDTH && current) {
      lines.push(current);
      current = item;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
};

const buildVMenu = (options = {}) => {
  const botName = String(options.botName || 'CLINT XD').trim().toUpperCase() || 'CLINT XD';
  const maxCommands = Number.isFinite(Number(options.maxCommands))
    ? Math.max(1, Math.min(commands.length, Math.round(Number(options.maxCommands))))
    : commands.length;
  const activeCommands = commands.slice(0, maxCommands);
  const ownerNumber = String(options.ownerNumber || '').replace(/\D/g, '');
  const prefix = typeof options.prefix === 'string' && options.prefix.trim() ? options.prefix.trim() : '.v';

  const lines = [
    border('\u250C', '\u2510'),
    row(`${botName} // VMENU`),
    row(`Prefix ${prefix}  \u00B7  ${activeCommands.length} command`)
  ];

  if (ownerNumber) {
    lines.push(row(`Owner: +${ownerNumber}`));
  }

  lines.push(border('\u251C', '\u2524'));
  lines.push(row('UTAMA'));
  for (const line of wrapItems(['.vmenu'])) lines.push(row(line));

  const categoryOrder = features.map((category) => category.name);
  for (const category of categoryOrder) {
    const items = activeCommands
      .filter((command) => command.category === category)
      .map((command) => `${prefix}${command.name.replace(/^\./, '')}`);
    if (!items.length) continue;
    lines.push(border('\u251C', '\u2524'));
    lines.push(row(category.toUpperCase()));
    for (const line of wrapItems(items)) lines.push(row(line));
  }

  lines.push(border('\u251C', '\u2524'));
  lines.push(row(`Ketik ${prefix}<command> untuk memakai.`));
  lines.push(border('\u2514', '\u2518'));

  return {
    text: lines.join('\n'),
    count: activeCommands.length,
    categories: categoryOrder.length
  };
};

module.exports = { buildVMenu, WIDTH };
