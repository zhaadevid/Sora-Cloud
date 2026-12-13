'use strict';

module.exports = (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.status(200).json({
    online: false,
    label: 'Offline',
    detail: 'Koneksi WhatsApp belum dikonfigurasi pada instalasi ini.',
    checkedAt: new Date().toISOString()
  });
};
