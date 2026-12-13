'use strict';

const cloud = require('../../lib/whatsapp-cloud');
const { proxyWa } = require('../../lib/wa-proxy');

module.exports = async (request, response) => {
  if (request.method !== 'POST') {
    response.status(405).json({ ok: false, error: 'Gunakan metode POST.' });
    return;
  }

  if (cloud.isConfigured()) {
    response.status(200).json({
      ...cloud.getState(),
      detail: 'Cloud API tidak menyimpan sesi WhatsApp di server ini, jadi tidak ada yang perlu diputus.'
    });
    return;
  }

  await proxyWa(request, response, 'logout');
};
