'use strict';

const { searchSong } = require('../lib/lyrics');

module.exports = async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.status(405).json({ ok: false, error: 'Gunakan metode GET.' });
    return;
  }

  const song = String(request.query?.song || '').trim();
  if (!song) {
    response.status(400).json({ ok: false, error: 'Parameter song wajib diisi.' });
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
