'use strict';

const CONNECTOR_HINT =
  'Konektor WhatsApp membutuhkan server Node yang berjalan terus. Jalankan "npm start" di server, set SORA_WA_URL ke alamat konektor, atau isi WA_API_KEY dan WA_PHONE_NUMBER_ID untuk WhatsApp Cloud API.';

const unavailableState = () => ({
  status: 'unavailable',
  label: 'Konektor offline',
  connected: false,
  available: false,
  qr: null,
  user: null,
  detail: CONNECTOR_HINT,
  updatedAt: new Date().toISOString()
});

const baseUrl = () => (process.env.SORA_WA_URL || '').replace(/\/+$/, '');

/**
 * Bridges the dashboard to a long-running WhatsApp connector. On serverless
 * hosts nothing persistent exists, so the endpoints answer with a clear state
 * instead of a bare 404. When SORA_WA_URL points at the Node connector, the
 * request (including the Supabase bearer token) is forwarded to it.
 */
const proxyWa = async (request, response, action) => {
  const base = baseUrl();

  if (!base) {
    if (action === 'status') {
      response.status(200).json(unavailableState());
      return;
    }
    response.status(503).json({ ok: false, error: CONNECTOR_HINT });
    return;
  }

  const headers = { Accept: 'application/json' };
  if (request.headers?.authorization) headers.Authorization = request.headers.authorization;
  if (request.method === 'POST') headers['Content-Type'] = 'application/json';

  try {
    const upstream = await fetch(`${base}/api/wa/${action}`, {
      method: request.method === 'POST' ? 'POST' : 'GET',
      headers,
      body: request.method === 'POST' ? JSON.stringify(request.body || {}) : undefined
    });
    const body = await upstream.text();
    response.status(upstream.status);
    response.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.end(body);
  } catch {
    response.status(502).json({ ok: false, error: 'Konektor WhatsApp tidak dapat dihubungi.' });
  }
};

module.exports = { proxyWa, unavailableState, CONNECTOR_HINT };
