'use strict';

const { proxyApi } = require('./gateway');
const { parseLrc } = require('../assets/js/lyrics-core');

const USER_AGENT = 'ClintXD/1.0 (https://clintxd.soracloud.my.id)';
const LRCLIB = 'https://lrclib.net/api';
const YT_PLAY_ENDPOINT = 'custom_1784550694_2828';

const siteUrl = () => (process.env.APP_URL || process.env.SITE_URL || 'https://clintxd.soracloud.my.id').replace(/\/+$/, '');

const fetchJson = async (url, timeoutMs = 15000) => {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`Permintaan gagal (${response.status}).`);
  return response.json();
};

const normalize = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const resembles = (a, b) => {
  const left = normalize(a);
  const right = normalize(b);
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
};

const normalizeLrclib = (entry) => ({
  title: entry?.trackName || entry?.name || '',
  artist: entry?.artistName || '',
  album: entry?.albumName || '',
  duration: entry?.duration || null,
  synced: entry?.syncedLyrics || '',
  plain: entry?.plainLyrics || '',
  instrumental: entry?.instrumental === true
});

const searchItunes = async (query) => {
  try {
    const data = await fetchJson(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=6`
    );
    return (data.results || []).map((item) => ({
      title: item.trackName || '',
      artist: item.artistName || '',
      album: item.collectionName || '',
      artwork: String(item.artworkUrl100 || '').replace(/100x100bb/, '600x600bb'),
      duration: item.trackTimeMillis ? item.trackTimeMillis / 1000 : null
    }));
  } catch {
    return [];
  }
};

const searchLrclib = async (query) => {
  try {
    const data = await fetchJson(`${LRCLIB}/search?q=${encodeURIComponent(query)}`);
    return (Array.isArray(data) ? data : []).map(normalizeLrclib);
  } catch {
    return [];
  }
};

const getLrclib = async ({ title, artist, album, duration }) => {
  if (!title || !artist) return null;
  const params = new URLSearchParams({ track_name: title, artist_name: artist });
  if (album) params.set('album_name', album);
  if (duration) params.set('duration', String(Math.round(duration)));
  try {
    return normalizeLrclib(await fetchJson(`${LRCLIB}/get?${params}`));
  } catch {
    return null;
  }
};

const AUDIO_EXTENSION = /\.(mp3|m4a|ogg|wav|aac|opus)(\?\S*)?$/i;
const AUDIO_TYPES = ['mp3', 'm4a', 'ogg', 'wav', 'aac', 'opus'];
const isHttp = (value) => /^https?:\/\//i.test(value);

const findAudioUrl = (value, depth = 0) => {
  if (!value || depth > 6) return '';
  if (typeof value === 'string') return AUDIO_EXTENSION.test(value) ? value : '';
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findAudioUrl(item, depth + 1);
      if (found) return found;
    }
    return '';
  }
  if (typeof value === 'object') {
    // Token/redirect URLs have no media extension; trust the object's metadata.
    const looksAudio =
      AUDIO_TYPES.includes(String(value.extension || '').toLowerCase()) || AUDIO_EXTENSION.test(String(value.filename || ''));
    if (looksAudio) {
      for (const key of ['url', 'download', 'audio', 'link', 'mp3']) {
        if (typeof value[key] === 'string' && isHttp(value[key])) return value[key];
      }
    }
    for (const key of ['download', 'audio', 'audio_url', 'mp3', 'url', 'link', 'result', 'data']) {
      if (key in value) {
        const found = findAudioUrl(value[key], depth + 1);
        if (found) return found;
      }
    }
    for (const item of Object.values(value)) {
      const found = findAudioUrl(item, depth + 1);
      if (found) return found;
    }
  }
  return '';
};

// Full-length audio from the YouTube Music endpoint; empty when unavailable.
const fetchYtAudio = async (query) => {
  try {
    const result = await proxyApi({ endpoint: YT_PLAY_ENDPOINT, q: query });
    if (!result || result.status >= 400) return { url: '', title: '', thumbnail: '' };
    const payload = JSON.parse(result.body.toString('utf8'));
    return {
      url: findAudioUrl(payload),
      title: payload?.title || payload?.result?.title || '',
      thumbnail: payload?.thumbnail || ''
    };
  } catch {
    return { url: '', title: '', thumbnail: '' };
  }
};

const searchSong = async (query) => {
  const q = String(query || '').trim();
  if (!q) throw new Error('Judul lagu wajib diisi.');

  const [itunes, lrclib, youtube] = await Promise.all([
    searchItunes(q),
    searchLrclib(q),
    fetchYtAudio(q)
  ]);

  const base = itunes[0] || null;
  if (!base && !lrclib.length) throw new Error('Lagu tidak ditemukan.');

  let lyrics = base ? await getLrclib(base) : null;
  if (!lyrics?.synced) {
    const targetDuration = Number(base?.duration) || 0;
    const scoreEntry = (entry) => {
      let score = 0;
      if (entry.synced) score += 1000;
      if (base && resembles(entry.title, base.title)) score += 200;
      if (base && resembles(entry.artist, base.artist)) score += 200;
      if (targetDuration && Number.isFinite(entry.duration)) {
        score -= Math.min(300, Math.abs(entry.duration - targetDuration) * 10);
      }
      return score;
    };
    const sorted = [...lrclib].sort((a, b) => scoreEntry(b) - scoreEntry(a));
    const candidate = sorted.find((entry) => entry.synced) || lyrics || sorted[0] || null;
    if (candidate) lyrics = candidate;
  }

  const lines = lyrics?.synced ? parseLrc(lyrics.synced) : [];
  const title = base?.title || lyrics?.title || q;
  const artist = base?.artist || lyrics?.artist || '';

  return {
    title: title || youtube.title,
    artist,
    album: base?.album || lyrics?.album || '',
    artwork: base?.artwork || youtube.thumbnail || '',
    duration: base?.duration || lyrics?.duration || null,
    lyricsDuration: lyrics?.duration || null,
    audioUrl: youtube.url || '',
    audioSource: youtube.url ? 'youtube' : '',
    synced: lines.length > 0,
    lines,
    plain: lyrics?.plain || '',
    instrumental: lyrics?.instrumental === true,
    siteUrl: siteUrl()
  };
};

const buildLyricMessage = async (song) => {
  const track = await searchSong(song);
  const lines = track.lines.length ? track.lines.map((line) => line.text) : track.plain.split(/\r?\n/);
  const excerpt = lines.map((line) => line.trim()).filter(Boolean).slice(0, 14);
  const link = `${siteUrl()}/lirik.html?song=${encodeURIComponent(song)}`;

  return [
    `Lirik: ${track.title}${track.artist ? ` - ${track.artist}` : ''}`,
    '',
    ...(excerpt.length ? excerpt : [track.instrumental ? 'Lagu instrumental.' : 'Lirik tidak tersedia.']),
    excerpt.length ? '' : null,
    `Buka lyric player: ${link}`
  ]
    .filter((line) => line !== null)
    .join('\n');
};

module.exports = { searchSong, buildLyricMessage, siteUrl };
