'use strict';

const config = require('../config/bot.json');
const { providerCount } = require('../lib/gateway');

module.exports = (request, response) => {
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.status(200).json({
    online: false,
    label: 'Offline',
    detail: 'Koneksi WhatsApp belum dikonfigurasi pada instalasi ini.',
    version: config.version,
    source: 'static-configuration',
    api: {
      configured: Boolean(process.env.SORA_API_KEY || process.env.SORA_API_KEYS),
      providers: providerCount()
    },
    checkedAt: new Date().toISOString()
  });
};
