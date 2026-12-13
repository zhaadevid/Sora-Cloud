'use strict';

const { buildVMenu } = require('../lib/vmenu');

module.exports = (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.status(405).json({ ok: false, error: 'Gunakan metode GET.' });
    return;
  }

  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'public, max-age=300');
  response.status(200).json(buildVMenu());
};
