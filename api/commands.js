'use strict';

const commands = require('../data/commands.json');
const apiMap = require('../data/api-map.json');

module.exports = (request, response) => {
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'public, max-age=60');
  response.status(200).json({
    count: commands.length,
    commands,
    api: {
      mappedCommands: Object.keys(apiMap.commands || {}).length,
      localCommands: (apiMap.local || []).length
    }
  });
};
