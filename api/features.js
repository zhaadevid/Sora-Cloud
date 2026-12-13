'use strict';

const features = require('../data/features.json');

module.exports = (request, response) => {
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'public, max-age=60');
  response.status(200).json({ count: features.length, categories: features });
};
