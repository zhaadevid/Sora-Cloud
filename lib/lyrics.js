'use strict';

const { proxyApi } = require('./gateway');
const { parseLrc } = require('../assets/js/lyrics-core');

const USER_AGENT = 'ClintXD/1.0 (https://clintxd.soracloud.my.id)';
const LRCLIB = 'https://lrclib.net/api';
const BINILYRICS_API = 'https://lyrics-api.binimum.org';
const LYRICSPLUS_BASES = [
  'https://lyricsplus.binimum.org',
  'https://lyricsplus.atomix.one',
  'https://lyricsplus.prjktla.workers.dev'
];
const YT_PLAY_ENDPOINT = 'custom_1784550694_2828';
const ALLOWED_TTML_HOSTS = new Set(['lrc.red', 'lyrics-storage.binimum.org', 'binimum.org']);

const siteUrl = () =>
  (process.env.APP_URL || process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || 'https://clintxd.soracloud.my.id').replace(/\/+$/, '');

const fetchJson = async (url, timeoutMs = 15000) => {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`Permintaan gagal (${response.status}).`);
  return response.json();
};

const fetchText = async (url, timeoutMs = 8000) => {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/ttml+xml, application/xml, text/xml, text/plain' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`Permintaan gagal (${response.status}).`);
  return response.text();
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

const decodeXmlEntities = (value) =>
  String(value || '')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');

const parseTtmlTime = (raw) => {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (/^\d+(?:\.\d+)?ms$/i.test(value)) return Number.parseFloat(value) / 1000;
  if (/^\d+(?:\.\d+)?s$/i.test(value)) return Number.parseFloat(value);
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number.parseFloat(value);
  const parts = value.split(':').map((part) => Number.parseFloat(part));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
};

const getAttr = (attrs, name) => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(attrs || '').match(new RegExp(`\\b${escaped}=["']([^"']*)["']`, 'i'));
  return match ? match[1] : '';
};

const isAllowedTtmlUrl = (rawUrl) => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_TTML_HOSTS.has(host) || host.endsWith('.lrc.red');
  } catch {
    return false;
  }
};

// Merges syllable tokens into whole words while preserving accurate start/end timestamps.
const mergeSyllablesToWords = (items) => {
  const words = [];
  let current = null;

  const flush = () => {
    if (current && current.text.trim()) {
      words.push({
        time: Math.max(0, current.time),
        end: Math.max(current.time + 0.05, current.end),
        text: current.text.trim()
      });
    }
    current = null;
  };

  for (const item of items) {
    const rawText = String(item.text || '');
    const trimmed = rawText.trim();
    if (!trimmed) {
      flush();
      continue;
    }

    if (item.spaceBefore || /^\s/.test(rawText)) flush();

    const start = Math.max(0, Number(item.time) || 0);
    const end = Number.isFinite(item.end) && item.end > start ? item.end : start + 0.15;

    if (!current) {
      current = { time: start, end, text: trimmed };
    } else {
      current.text += trimmed;
      current.end = Math.max(current.end, end);
    }

    if (item.spaceAfter || /\s$/.test(rawText)) flush();
  }
  flush();
  return words;
};

const parseTtml = (xml) => {
  if (!xml || typeof xml !== 'string' || !/<tt\b/i.test(xml)) return { lines: [], duration: null };

  const bodyMatch = xml.match(/<body\b([^>]*)>/i);
  const bodyDur = bodyMatch ? parseTtmlTime(getAttr(bodyMatch[1], 'dur')) : null;

  const cleanedXml = xml
    .replace(/<p\b[^>]*\bttm:role=["']x-(?:translation|roman)["'][^>]*>[\s\S]*?<\/p>/gi, '')
    .replace(/<span\b[^>]*\bttm:role=["']x-(?:translation|roman)["'][^>]*>[\s\S]*?<\/span>/gi, '');

  const lines = [];
  const pMatches = cleanedXml.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi);

  for (const match of pMatches) {
    const pAttrs = match[1];
    const pInner = match[2];
    const pBegin = parseTtmlTime(getAttr(pAttrs, 'begin'));
    const pEnd = parseTtmlTime(getAttr(pAttrs, 'end'));
    if (!Number.isFinite(pBegin)) continue;

    const spanMatches = [...pInner.matchAll(/<span\b([^>]*)>((?:(?!<span\b)[\s\S])*?)<\/span>/gi)];
    if (spanMatches.length) {
      const syllables = [];
      let cursor = 0;

      for (const span of spanMatches) {
        const gap = pInner.slice(cursor, span.index).replace(/<[^>]+>/g, '');
        cursor = span.index + span[0].length;
        const sBegin = parseTtmlTime(getAttr(span[1], 'begin'));
        const sEnd = parseTtmlTime(getAttr(span[1], 'end'));
        const text = decodeXmlEntities(span[2].replace(/<[^>]+>/g, ''));
        if (!text) continue;
        if (!Number.isFinite(sBegin)) continue;
        syllables.push({
          time: sBegin,
          end: Number.isFinite(sEnd) && sEnd > sBegin ? sEnd : sBegin + 0.15,
          text,
          spaceBefore: /\s/.test(gap)
        });
      }

      const words = mergeSyllablesToWords(syllables);
      const lineText = words.map((word) => word.text).join(' ').trim();
      if (!lineText) continue;

      const lastWordEnd = words[words.length - 1]?.end;
      const lineEnd = Number.isFinite(pEnd) && pEnd > pBegin ? pEnd : lastWordEnd;
      lines.push({
        time: pBegin,
        ...(Number.isFinite(lineEnd) && lineEnd > pBegin ? { end: lineEnd } : {}),
        text: lineText,
        ...(words.length ? { words } : {})
      });
    } else {
      const plainText = decodeXmlEntities(pInner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (!plainText) continue;
      lines.push({
        time: pBegin,
        ...(Number.isFinite(pEnd) && pEnd > pBegin ? { end: pEnd } : {}),
        text: plainText
      });
    }
  }

  lines.sort((a, b) => a.time - b.time);
  return { lines, duration: Number.isFinite(bodyDur) ? bodyDur : null };
};

const parseLyricsPlus = (payload, meta = {}) => {
  if (!payload || !Array.isArray(payload.lyrics) || !payload.lyrics.length) return null;

  const lines = [];
  for (const item of payload.lyrics) {
    const startMs = Number(item?.time);
    const durMs = Number(item?.duration);
    const rawText = String(item?.text || '').replace(/\s+/g, ' ').trim();
    if (!Number.isFinite(startMs) || !rawText) continue;

    // Skip ultra-short metadata title banners emitted by some upstream providers at t=0.
    if (
      startMs === 0 &&
      Number.isFinite(durMs) &&
      durMs > 0 &&
      durMs < 150 &&
      meta.title &&
      resembles(rawText, meta.title) &&
      (!meta.artist || resembles(rawText, meta.artist))
    ) {
      continue;
    }

    const time = Math.max(0, startMs / 1000);
    const end = Number.isFinite(durMs) && durMs > 0 ? Math.max(time + 0.1, (startMs + durMs) / 1000) : undefined;

    let words = [];
    if (Array.isArray(item.syllabus) && item.syllabus.length) {
      const syllables = item.syllabus
        .map((syl) => {
          const sTime = Number(syl?.time);
          const sDur = Number(syl?.duration);
          if (!Number.isFinite(sTime)) return null;
          return {
            time: Math.max(0, sTime / 1000),
            end: Number.isFinite(sDur) && sDur > 0 ? (sTime + sDur) / 1000 : sTime / 1000 + 0.15,
            text: String(syl?.text ?? '')
          };
        })
        .filter(Boolean);
      words = mergeSyllablesToWords(syllables);
    }

    lines.push({
      time,
      ...(Number.isFinite(end) ? { end } : {}),
      text: rawText,
      ...(words.length ? { words } : {})
    });
  }

  if (!lines.length) return null;
  lines.sort((a, b) => a.time - b.time);

  const parts = Array.isArray(payload.metadata?.songParts) ? payload.metadata.songParts : [];
  const lastPart = parts[parts.length - 1];
  const lastLine = lines[lines.length - 1];
  const rawMetaDur = Number(payload.metadata?.duration);
  const metaDurationSec = Number.isFinite(rawMetaDur) && rawMetaDur > 0
    ? rawMetaDur > 1200
      ? Math.round(rawMetaDur / 1000)
      : Math.round(rawMetaDur)
    : null;
  const duration =
    lastPart && Number.isFinite(lastPart.time) && Number.isFinite(lastPart.duration)
      ? Math.round((lastPart.time + lastPart.duration) / 1000)
      : metaDurationSec || (Number.isFinite(lastLine?.end) ? Math.round(lastLine.end) : null);

  return {
    title: payload.metadata?.title || meta.title || '',
    artist: payload.metadata?.artist || meta.artist || '',
    album: meta.album || '',
    duration,
    lines,
    plain: lines.map((line) => line.text).join('\n'),
    instrumental: false,
    source: 'lyricsplus'
  };
};

const normalizeLrclib = (entry) => ({
  title: entry?.trackName || entry?.name || '',
  artist: entry?.artistName || '',
  album: entry?.albumName || '',
  duration: entry?.duration || null,
  synced: entry?.syncedLyrics || '',
  plain: entry?.plainLyrics || '',
  instrumental: entry?.instrumental === true,
  source: 'lrclib'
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

const searchBinilyrics = async (query, meta = null) => {
  try {
    const params = new URLSearchParams();
    if (meta?.title && meta?.artist) {
      params.set('title', meta.title);
      params.set('artist', meta.artist);
      if (meta.album) params.set('album', meta.album);
      if (meta.duration) params.set('duration', String(Math.round(meta.duration)));
    } else {
      params.set('q', query);
    }

    const data = await fetchJson(`${BINILYRICS_API}/getLyrics?${params}`, 6000);
    const results = Array.isArray(data?.results) ? data.results : [];
    if (!results.length) return null;

    const targetTitle = meta?.title || query;
    const targetArtist = meta?.artist || '';
    const targetDur = Number(meta?.duration) || 0;

    const scored = results
      .map((entry) => {
        const titleMatch = resembles(entry.track_name, targetTitle);
        const artistMatch = targetArtist ? resembles(entry.artist_name, targetArtist) : false;
        const fullMatch = resembles(`${entry.artist_name || ''} ${entry.track_name || ''}`, query);
        if (meta?.title && !titleMatch && !(artistMatch && fullMatch)) return null;
        if (!meta?.title && !titleMatch && !fullMatch) return null;

        let score = 0;
        if (entry.timing_type === 'word') score += 1000;
        if (titleMatch) score += 300;
        if (artistMatch) score += 300;
        if (targetDur && Number.isFinite(Number(entry.duration))) {
          score -= Math.min(350, Math.abs(Number(entry.duration) - targetDur) * 12);
        }
        return { entry, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);

    const best = scored[0]?.entry;
    if (!best) return null;

    const ttmlUrl = isAllowedTtmlUrl(best.lyricsUrl)
      ? best.lyricsUrl.trim()
      : best.isrc
        ? `https://lrc.red/s/${encodeURIComponent(best.isrc)}.ttml`
        : '';
    if (!ttmlUrl || !isAllowedTtmlUrl(ttmlUrl)) return null;

    const xml = await fetchText(ttmlUrl, 7000);
    const parsed = parseTtml(xml);
    if (!parsed.lines.length) return null;

    return {
      title: best.track_name || meta?.title || '',
      artist: best.artist_name || meta?.artist || '',
      album: best.album_name || meta?.album || '',
      duration: parsed.duration || Number(best.duration) || null,
      lines: parsed.lines,
      plain: parsed.lines.map((line) => line.text).join('\n'),
      instrumental: false,
      source: ttmlUrl.includes('lrc.red') ? 'lrc.red' : 'binilyrics'
    };
  } catch {
    return null;
  }
};

const getLyricsPlus = async ({ title, artist, album, duration }) => {
  if (!title) return null;
  const params = new URLSearchParams({
    title,
    source: 'apple,lyricsplus,musixmatch,spotify,musixmatch-word'
  });
  if (artist) params.set('artist', artist);
  if (album) params.set('album', album);
  if (duration) params.set('duration', String(Math.round(duration)));

  for (const base of LYRICSPLUS_BASES) {
    try {
      const response = await fetch(`${base}/v2/lyrics/get?${params}`, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(5500)
      });
      if (response.status === 404) return null;
      if (!response.ok) continue;
      const payload = await response.json();
      if (payload?.metadata?.title && !resembles(payload.metadata.title, title)) continue;
      if (artist && payload?.metadata?.artist && !resembles(payload.metadata.artist, artist)) continue;
      const parsed = parseLyricsPlus(payload, { title, artist, album, duration });
      if (parsed) return parsed;
    } catch {
      /* try next mirror */
    }
  }
  return null;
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

const ALT_VERSION_TAG = /\b(live|cover|remix|sped\s*up|speed\s*up|slowed|reverb|nightcore|karaoke|instrumental|8d|parody|acoustic)\b/i;

const parseDurationSeconds = (value) => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value > 18000 ? Math.round(value / 1000) : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) return parseDurationSeconds(Number(trimmed));
    const parts = trimmed.split(':').map((part) => Number(part));
    if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) return parts[0] * 60 + parts[1];
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
};

// Full-length audio from the YouTube Music endpoint; empty when unavailable.
const fetchYtAudio = async (query) => {
  try {
    const result = await proxyApi({ endpoint: YT_PLAY_ENDPOINT, q: query });
    if (!result || result.status >= 400) return { url: '', title: '', thumbnail: '', duration: null };
    const payload = JSON.parse(result.body.toString('utf8'));
    const duration = parseDurationSeconds(
      payload?.duration ??
      payload?.seconds ??
      payload?.result?.duration ??
      payload?.result?.seconds ??
      payload?.data?.duration ??
      payload?.timestamp
    );
    return {
      url: findAudioUrl(payload),
      title: payload?.title || payload?.result?.title || payload?.data?.title || '',
      thumbnail: payload?.thumbnail || payload?.result?.thumbnail || '',
      duration
    };
  } catch {
    return { url: '', title: '', thumbnail: '', duration: null };
  }
};

const scoreYoutubeMatch = (yt, base, query) => {
  if (!yt?.url) return -Infinity;
  let score = 100;
  const allowAlt = ALT_VERSION_TAG.test(query);
  if (base?.title && yt.title) {
    if (resembles(yt.title, base.title)) score += 120;
    else score -= 180;
  }
  if (base?.artist && yt.title && resembles(yt.title, base.artist)) score += 60;
  if (!allowAlt && ALT_VERSION_TAG.test(yt.title || '')) score -= 240;
  if (yt.duration && base?.duration) {
    const diff = Math.abs(yt.duration - base.duration);
    if (diff <= 4) score += 120;
    else score -= Math.min(260, diff * 6);
  }
  return score;
};

const toCandidate = (entry) => {
  if (!entry) return null;
  const lines = Array.isArray(entry.lines) ? entry.lines : entry.synced ? parseLrc(entry.synced) : [];
  const plain = entry.plain || (lines.length ? lines.map((line) => line.text).join('\n') : '');
  return {
    title: entry.title || '',
    artist: entry.artist || '',
    album: entry.album || '',
    duration: entry.duration || null,
    lines,
    plain,
    instrumental: entry.instrumental === true,
    source: entry.source || 'lrclib'
  };
};

const scoreCandidate = (candidate, base, query = '') => {
  if (!candidate) return -Infinity;
  const hasWords = candidate.lines.some((line) => Array.isArray(line.words) && line.words.length > 0);
  const allowAlt = ALT_VERSION_TAG.test(query);
  let score = 0;
  if (hasWords) score += 2500;
  else if (candidate.lines.length) score += 1200;
  else if (candidate.plain) score += 200;
  else if (candidate.instrumental) score += 50;

  if (base) {
    if (resembles(candidate.title, base.title)) score += 250;
    if (candidate.artist && base.artist) {
      if (resembles(candidate.artist, base.artist)) score += 250;
      else score -= 600;
    }
    if (!allowAlt && ALT_VERSION_TAG.test(candidate.title || '')) score -= 1400;
    const targetDur = Number(base.duration) || 0;
    const candDur = Number(candidate.duration) || 0;
    if (targetDur && candDur) {
      const diff = Math.abs(candDur - targetDur);
      if (diff <= 3) score += 150;
      else if (diff <= 10 || allowAlt) score -= Math.min(400, diff * 20);
      else score -= Math.min(1800, 200 + (diff - 10) * 45);
    }
  }

  if (candidate.source === 'lrc.red' || candidate.source === 'binilyrics') score += 40;
  else if (candidate.source === 'lyricsplus') score += 30;
  else if (candidate.source === 'lrclib') score += 20;

  return score;
};

const searchSong = async (query) => {
  const q = String(query || '').trim();
  if (!q) throw new Error('Judul lagu wajib diisi.');

  const [itunes, lrclibSearch, biniInitial, ytInitial] = await Promise.all([
    searchItunes(q),
    searchLrclib(q),
    searchBinilyrics(q),
    fetchYtAudio(q)
  ]);

  const base = itunes[0] || null;
  const metaQuery = base || { title: q, artist: '' };
  const allowAlt = ALT_VERSION_TAG.test(q);
  const needsRefinedAudio = Boolean(
    base &&
      !allowAlt &&
      (!ytInitial.url ||
        ALT_VERSION_TAG.test(ytInitial.title || '') ||
        (ytInitial.title && !resembles(ytInitial.title, base.title)) ||
        (ytInitial.duration && base.duration && Math.abs(ytInitial.duration - base.duration) > 20))
  );

  const [lrclibExact, biniMeta, lyricsPlus, ytRefined] = await Promise.all([
    base ? getLrclib(base) : Promise.resolve(null),
    base ? searchBinilyrics(q, base) : Promise.resolve(null),
    getLyricsPlus(metaQuery),
    needsRefinedAudio ? fetchYtAudio(`${base.title} ${base.artist} official audio`) : Promise.resolve(null)
  ]);

  const youtube =
    ytRefined && scoreYoutubeMatch(ytRefined, base, q) > scoreYoutubeMatch(ytInitial, base, q)
      ? ytRefined
      : ytInitial;

  const candidates = [
    ...lrclibSearch.map(toCandidate),
    toCandidate(lrclibExact),
    toCandidate(biniInitial),
    toCandidate(biniMeta),
    toCandidate(lyricsPlus)
  ].filter(Boolean);

  if (!base && !candidates.length) throw new Error('Lagu tidak ditemukan.');

  candidates.sort((a, b) => scoreCandidate(b, base, q) - scoreCandidate(a, base, q));
  const best = candidates[0] || null;

  const lines = best?.lines || [];
  const title = base?.title || best?.title || q;
  const artist = base?.artist || best?.artist || '';

  return {
    title: title || youtube.title,
    artist,
    album: base?.album || best?.album || '',
    artwork: base?.artwork || youtube.thumbnail || '',
    duration: base?.duration || best?.duration || youtube.duration || null,
    lyricsDuration: best?.duration || null,
    lyricsSource: best?.source || '',
    audioUrl: youtube.url || '',
    audioSource: youtube.url ? 'youtube' : '',
    synced: lines.length > 0,
    lines,
    plain: best?.plain || '',
    instrumental: best?.instrumental === true,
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

module.exports = {
  searchSong,
  buildLyricMessage,
  siteUrl,
  parseTtml,
  parseTtmlTime,
  parseLyricsPlus,
  mergeSyllablesToWords
};
