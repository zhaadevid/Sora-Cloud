'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { searchSong } = require('../lib/lyrics');

const jsonResponse = (payload, ok = true, status = 200) => ({
  ok,
  status,
  json: async () => payload
});

// The gateway reads the raw bytes and content-type of upstream responses.
const rawResponse = (payload) => {
  const text = JSON.stringify(payload);
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    arrayBuffer: async () => Buffer.from(text),
    json: async () => payload,
    text: async () => text
  };
};

const withFetch = async (handler, run) => {
  const original = global.fetch;
  global.fetch = handler;
  try {
    return await run();
  } finally {
    global.fetch = original;
  }
};

test('searchSong merges iTunes metadata with synced LRCLIB lyrics', async () => {
  const calls = [];
  const track = await withFetch(
    async (url) => {
      calls.push(String(url));
      if (String(url).includes('itunes.apple.com')) {
        return jsonResponse({
          results: [
            {
              trackName: 'Laskar Pelangi',
              artistName: 'Nidji',
              collectionName: 'Laskar Pelangi',
              artworkUrl100: 'https://example.com/art/100x100bb.jpg',
              trackTimeMillis: 250000
            }
          ]
        });
      }
      if (String(url).includes('lrclib.net/api/get')) {
        return jsonResponse({
          trackName: 'Laskar Pelangi',
          artistName: 'Nidji',
          albumName: 'Laskar Pelangi',
          duration: 250,
          syncedLyrics: '[00:01.00]Mimpi adalah kunci\n[00:05.00]Untuk kita menaklukkan dunia',
          plainLyrics: 'Mimpi adalah kunci'
        });
      }
      if (String(url).includes('lrclib.net/api/search')) return jsonResponse([]);
      return rawResponse({ status: false, message: 'audio tidak tersedia' });
    },
    () => searchSong('laskar pelangi')
  );

  assert.equal(track.title, 'Laskar Pelangi');
  assert.equal(track.artist, 'Nidji');
  assert.equal(track.artwork, 'https://example.com/art/600x600bb.jpg');
  assert.equal(track.synced, true);
  assert.equal(track.lines.length, 2);
  assert.deepEqual(track.lines[0], { time: 1, text: 'Mimpi adalah kunci' });
  assert.equal(track.audioUrl, '');
  assert.ok(calls.some((url) => url.includes('lrclib.net/api/get')));
});

test('searchSong picks up a YouTube Music audio URL when the gateway returns one', async () => {
  const track = await withFetch(
    async (url) => {
      if (String(url).includes('itunes.apple.com')) {
        return jsonResponse({ results: [{ trackName: 'Lagu', artistName: 'Artis', artworkUrl100: '' }] });
      }
      if (String(url).includes('lrclib.net/api/get')) return jsonResponse({}, false, 404);
      if (String(url).includes('lrclib.net/api/search')) {
        return jsonResponse([
          {
            trackName: 'Lagu',
            artistName: 'Artis',
            syncedLyrics: '[00:01.00]Halo',
            plainLyrics: 'Halo'
          }
        ]);
      }
      return rawResponse({
        status: true,
        title: 'Lagu',
        data: { filename: 'Lagu.mp3', extension: 'mp3', url: 'https://cdn.example.com/token/abc?domain=example' }
      });
    },
    () => searchSong('lagu')
  );

  assert.equal(track.audioUrl, 'https://cdn.example.com/token/abc?domain=example');
  assert.equal(track.audioSource, 'youtube');
  assert.equal(track.lines.length, 1);
});

test('searchSong reports a clear error when nothing is found', async () => {
  await withFetch(
    async () => jsonResponse({ results: [] }),
    async () => {
      await assert.rejects(() => searchSong('tidak ada lagu ini'), /tidak ditemukan/i);
    }
  );
});
