'use strict';

const { buildVMenu } = require('../lib/vmenu');
const { requireAuth } = require('../lib/auth');
const { getBotSettings } = require('../lib/bot-settings');

module.exports = async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'no-store');

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.status(405).json({ ok: false, error: 'Gunakan metode GET.' });
    return;
  }

  const auth = await requireAuth(request);
  if (!auth.ok) {
    response.status(auth.status).json({ ok: false, error: auth.error });
    return;
  }

  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.status(200).json(buildVMenu(getBotSettings(auth.user.id)));
};
