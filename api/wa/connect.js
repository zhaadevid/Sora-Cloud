'use strict';

const cloud = require('../../lib/whatsapp-cloud');
const { proxyWa } = require('../../lib/wa-proxy');
const { requireAuth } = require('../../lib/auth');

module.exports = async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'POST') {
    response.status(405).json({ ok: false, error: 'Gunakan metode POST.' });
    return;
  }

  const auth = await requireAuth(request);
  if (!auth.ok) {
    response.status(auth.status).json({ ok: false, error: auth.error });
    return;
  }

  if (cloud.isConfigured()) {
    response.status(200).json({
      ...cloud.getState(),
      detail: 'Cloud API tidak memakai QR. Nomor dikelola di dashboard penyedia dan pesan masuk lewat webhook.'
    });
    return;
  }

  await proxyWa(request, response, 'connect');
};
