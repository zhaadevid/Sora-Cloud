'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { searchSong, parseTtml, parseLyricsPlus } = require('../lib/lyrics');

const jsonResponse = (payload, ok = true, status = 200) => ({
  ok,
  status,
  json: async () => payload
});

const textResponse = (text, ok = true, status = 200) => ({
  ok,
  status,
  text: async () => text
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

test('parseTtml merges syllable spans into words and strips translation spans', () => {
  const xml = `
    <tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata">
      <body dur="3:52.787">
        <div>
          <p begin="13.064" end="17.546">
            <span begin="13.064" end="13.673">Mim</span><span begin="13.673" end="14.916">pi</span>
            <span begin="15.217" end="16.366">ada&amp;lah</span>
            <span ttm:role="x-translation" begin="13.0" end="17.5">Dream</span>
          </p>
        </div>
      </body>
    </tt>
  `;
  const parsed = parseTtml(xml);
  assert.ok(Math.abs(parsed.duration - 232.787) < 0.01);
  assert.equal(parsed.lines.length, 1);
  assert.equal(parsed.lines[0].text, 'Mimpi ada&lah');
  assert.equal(parsed.lines[0].end, 17.546);
  assert.deepEqual(parsed.lines[0].words, [
    { time: 13.064, end: 14.916, text: 'Mimpi' },
    { time: 15.217, end: 16.366, text: 'ada&lah' }
  ]);
});

test('parseLyricsPlus merges syllables and skips t=0 title banners', () => {
  const parsed = parseLyricsPlus(
    {
      type: 'Word',
      lyrics: [
        { time: 0, duration: 90, text: 'Multo - Cup of Joe' },
        {
          time: 22726,
          duration: 2662,
          text: 'Humingang malalim',
          syllabus: [
            { time: 22726, duration: 1437, text: 'Humingang ' },
            { time: 24163, duration: 266, text: 'ma' },
            { time: 24429, duration: 653, text: 'la' },
            { time: 25082, duration: 306, text: 'lim' }
          ]
        }
      ]
    },
    { title: 'Multo', artist: 'Cup of Joe' }
  );

  assert.equal(parsed.lines.length, 1);
  assert.equal(parsed.lines[0].time, 22.726);
  assert.equal(parsed.lines[0].end, 25.388);
  assert.deepEqual(parsed.lines[0].words, [
    { time: 22.726, end: 24.163, text: 'Humingang' },
    { time: 24.163, end: 25.388, text: 'malalim' }
  ]);
});

test('searchSong prefers word-synced BiniLyrics/lrc.red or LyricsPlus over line-synced LRCLIB', async () => {
  const track = await withFetch(
    async (url) => {
      const target = String(url);
      if (target.includes('itunes.apple.com')) {
        return jsonResponse({
          results: [
            {
              trackName: 'Multo',
              artistName: 'Cup of Joe',
              collectionName: 'Silakbo',
              artworkUrl100: '',
              trackTimeMillis: 238000
            }
          ]
        });
      }
      if (target.includes('lrclib.net/api/get')) {
        return jsonResponse({
          trackName: 'Multo',
          artistName: 'Cup of Joe',
          duration: 238,
          syncedLyrics: '[00:22.72]Humingang malalim'
        });
      }
      if (target.includes('lrclib.net/api/search')) return jsonResponse([]);
      if (target.includes('lyrics-api.binimum.org/getLyrics')) {
        return jsonResponse({
          results: [
            {
              track_name: 'Multo',
              artist_name: 'Cup of Joe',
              duration: 238,
              isrc: 'PHV032412915',
              timing_type: 'word',
              lyricsUrl: 'https://lrc.red/s/PHV032412915.ttml'
            }
          ]
        });
      }
      if (target.includes('lrc.red/s/PHV032412915.ttml')) {
        return textResponse(
          '<tt xmlns="http://www.w3.org/ns/ttml"><body dur="3:58.000"><div><p begin="22.726" end="25.388"><span begin="22.726" end="24.163">Humingang</span> <span begin="24.163" end="25.388">malalim</span></p></div></body></tt>'
        );
      }
      if (target.includes('lyricsplus.')) return jsonResponse({}, false, 404);
      return rawResponse({ status: false });
    },
    () => searchSong('Multo Cup of Joe')
  );

  assert.equal(track.lyricsSource, 'lrc.red');
  assert.equal(track.lines[0].words.length, 2);
  assert.equal(track.lines[0].end, 25.388);
});

test('parseTtml preserves nested x-bg spans without dropping syllable timings', () => {
  const xml = `
    <tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata">
      <body>
        <div>
          <p begin="10.0" end="14.5">
            <span begin="10.0" end="11.2">Satu</span>
            <span ttm:role="x-bg"><span begin="11.5" end="13.2">(Ooh)</span></span>
          </p>
        </div>
      </body>
    </tt>
  `;
  const parsed = parseTtml(xml);
  assert.equal(parsed.lines.length, 1);
  assert.deepEqual(parsed.lines[0].words, [
    { time: 10, end: 11.2, text: 'Satu' },
    { time: 11.5, end: 13.2, text: '(Ooh)' }
  ]);
});

test('searchSong avoids wrong-duration word-synced versions and refines mismatched YouTube audio', async () => {
  const ytQueries = [];
  const track = await withFetch(
    async (url) => {
      const target = String(url);
      if (target.includes('itunes.apple.com')) {
        return jsonResponse({
          results: [
            {
              trackName: 'Komang',
              artistName: 'Raim Laode',
              collectionName: 'Komang',
              artworkUrl100: '',
              trackTimeMillis: 222000
            }
          ]
        });
      }
      if (target.includes('lrclib.net/api/get')) {
        return jsonResponse({
          trackName: 'Komang',
          artistName: 'Raim Laode',
          duration: 222,
          syncedLyrics: '[00:12.00]Dari kejauhan tergambar'
        });
      }
      if (target.includes('lrclib.net/api/search')) return jsonResponse([]);
      if (target.includes('lyrics-api.binimum.org/getLyrics')) {
        return jsonResponse({
          results: [
            {
              track_name: 'Komang (Sped Up)',
              artist_name: 'Raim Laode',
              duration: 165,
              timing_type: 'word',
              lyricsUrl: 'https://lrc.red/s/WRONG.ttml'
            }
          ]
        });
      }
      if (target.includes('lrc.red/s/WRONG.ttml')) {
        return textResponse(
          '<tt xmlns="http://www.w3.org/ns/ttml"><body dur="2:45.000"><div><p begin="8.0" end="10.0"><span begin="8.0" end="10.0">Dari</span></p></div></body></tt>'
        );
      }
      if (target.includes('lyricsplus.')) return jsonResponse({}, false, 404);
      if (target.includes('/api/ytplay')) {
        const parsed = new URL(target);
        const q = parsed.searchParams.get('q') || '';
        ytQueries.push(q);
        if (q.includes('official audio')) {
          return rawResponse({
            status: true,
            title: 'Raim Laode - Komang (Official Audio)',
            duration: 222,
            data: { filename: 'komang.mp3', extension: 'mp3', url: 'https://cdn.example.com/studio.mp3' }
          });
        }
        return rawResponse({
          status: true,
          title: 'Komang Sped Up TikTok Version',
          duration: 165,
          data: { filename: 'sped.mp3', extension: 'mp3', url: 'https://cdn.example.com/sped.mp3' }
        });
      }
      return rawResponse({ status: false });
    },
    () => searchSong('Komang')
  );

  assert.equal(track.lyricsSource, 'lrclib');
  assert.equal(track.audioUrl, 'https://cdn.example.com/studio.mp3');
  assert.ok(ytQueries.some((q) => q.includes('official audio')));
});

