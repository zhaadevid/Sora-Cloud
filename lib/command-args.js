'use strict';

/**
 * Turns the raw text after a command into the parameters its API mapping
 * expects. Supports key=value, a single free-text parameter, pipe-separated
 * values, and positional values.
 */
const parseArgs = (input, mapping) => {
  const sourceNames = Object.keys(mapping.params || {});
  const result = {};
  if (!sourceNames.length) return result;

  const tokens = input.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return result;

  const positional = [];
  for (const token of tokens) {
    const pair = token.match(/^([a-zA-Z0-9_]+)=(.*)$/);
    if (pair && sourceNames.includes(pair[1])) result[pair[1]] = pair[2];
    else positional.push(token);
  }

  if (!positional.length) return result;
  const rest = positional.join(' ');

  if (sourceNames.length === 1) {
    result[sourceNames[0]] = rest;
    return result;
  }

  const pipe = rest.split('|');
  if (pipe.length > 1) {
    sourceNames.forEach((name, index) => {
      if (pipe[index] !== undefined) result[name] = pipe[index].trim();
    });
    return result;
  }

  let cursor = 0;
  sourceNames.forEach((name, index) => {
    if (index === sourceNames.length - 1) result[name] = positional.slice(cursor).join(' ');
    else {
      result[name] = positional[cursor] || '';
      cursor += 1;
    }
  });
  return result;
};

module.exports = { parseArgs };
