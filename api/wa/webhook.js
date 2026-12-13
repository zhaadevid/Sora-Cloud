'use strict';

const cloud = require('../../lib/whatsapp-cloud');

const readRawBody = async (request) => {
  if (Buffer.isBuffer(request.body)) return request.body;
  if (typeof request.body === 'string') return Buffer.from(request.body);
  if (request.body && typeof request.body === 'object') return Buffer.from(JSON.stringify(request.body));

  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
};

module.exports = async (request, response) => {
  if (request.method === 'GET') {
    const result = cloud.verifyChallenge(request.query || {});
    if (!result.ok) {
      response.status(403).send('Verifikasi webhook gagal.');
      return;
    }
    response.status(200).send(result.challenge);
    return;
  }

  if (request.method !== 'POST') {
    response.status(405).json({ ok: false, error: 'Gunakan metode GET atau POST.' });
    return;
  }

  const rawBody = await readRawBody(request);
  if (!cloud.verifySignature(rawBody, request.headers['x-hub-signature-256'])) {
    response.status(401).json({ ok: false, error: 'Signature webhook tidak valid.' });
    return;
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    response.status(400).json({ ok: false, error: 'Body webhook bukan JSON valid.' });
    return;
  }

  const handled = await cloud.processWebhook(payload);
  response.status(200).json({ ok: true, handled: handled.length });
};

// Signature verification needs the exact bytes WhatsApp sent.
module.exports.config = { api: { bodyParser: false } };
