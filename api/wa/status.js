'use strict';

const { proxyWa } = require('../../lib/wa-proxy');

module.exports = async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.status(405).json({ ok: false, error: 'Gunakan metode GET.' });
    return;
  }
  await proxyWa(request, response, 'status');
};
