'use strict';

const { proxyApi } = require('../lib/gateway');

module.exports = async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');

  if (request.method !== 'GET') {
    response.status(405).json({ ok: false, error: 'Gunakan metode GET.' });
    return;
  }

  try {
    const result = await proxyApi(request.query);
    response.status(result.status);
    response.setHeader('Content-Type', result.contentType);
    response.setHeader('Cache-Control', result.cacheControl || 'no-store');
    if (result.endpointId) response.setHeader('X-API-Endpoint', result.endpointId);
    response.end(result.body);
  } catch (error) {
    console.error('[gateway]', error);
    response.status(500).json({ ok: false, error: 'Terjadi kesalahan pada proxy API.' });
  }
};

module.exports.config = { maxDuration: 60 };
