'use strict';

const { searchSong } = require('../lib/lyrics');
const { getClientIp, checkRateLimit } = require('../lib/auth');

module.exports = async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.status(405).json({ ok: false, error: 'Gunakan metode GET.' });
    return;
  }

  const verdict = checkRateLimit('lyrics', getClientIp(request), 20, 60_000);
  if (!verdict.allowed) {
    response.setHeader('Retry-After', String(verdict.retryAfter));
    response.status(429).json({ ok: false, error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
    return;
  }

  const song = String(request.query?.song || '').trim();
  if (!song) {
    response.status(400).json({ ok: false, error: 'Parameter song wajib diisi.' });
    return;
  }
  if (song.length > 150) {
    response.status(400).json({ ok: false, error: 'Parameter song terlalu panjang (maksimal 150 karakter).' });
    return;
  }

  try {
    const track = await searchSong(song);
    response.setHeader('Cache-Control', 'public, max-age=300');
    response.status(200).json(track);
  } catch (error) {
    response.status(404).json({ ok: false, error: error.message });
  }
};
