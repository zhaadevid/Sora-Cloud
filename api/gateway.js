'use strict';

const crypto = require('node:crypto');
const { proxyApi } = require('../lib/gateway');
const { requireAuth, getClientIp, checkRateLimit } = require('../lib/auth');

const hasGatewayKey = (request) => {
  const configured = String(process.env.SORA_GATEWAY_KEY || '').trim();
  const supplied = String(request.headers['x-gateway-key'] || '').trim();
  if (!configured || !supplied) return false;
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

module.exports = async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (request.method !== 'GET') {
    response.status(405).json({ ok: false, error: 'Gunakan metode GET.' });
    return;
  }

  const verdict = checkRateLimit('gateway', getClientIp(request), 30, 60_000);
  if (!verdict.allowed) {
    response.setHeader('Retry-After', String(verdict.retryAfter));
    response.status(429).json({ ok: false, error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
    return;
  }

  const query = request.query || {};
  const isCatalogOnly = query.catalog === '1' && !query.endpoint && !query.cmd;
  if (!isCatalogOnly && !hasGatewayKey(request)) {
    const auth = await requireAuth(request);
    if (!auth.ok) {
      response.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
  }

  try {
    const result = await proxyApi(query);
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
