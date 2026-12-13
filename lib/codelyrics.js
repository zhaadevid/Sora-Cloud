'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { searchSong } = require('./lyrics');
const { generateTerminalTheme, DEFAULT_ACCENT } = require('./xkiro');

const WIDTH = 720;
const HEIGHT = 1280;
const FONT = 'DejaVu Sans Mono';

const assTime = (seconds) => {
  const cs = Math.max(0, Math.round(Number(seconds || 0) * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
};

const assColor = (hex, alpha = '00') => {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  const value = match ? match[1] : 'ffffff';
  const r = value.slice(0, 2);
  const g = value.slice(2, 4);
  const b = value.slice(4, 6);
  return `&H${alpha}${b}${g}${r}`.toUpperCase();
};

const escapeAss = (text) =>
  String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/{/g, '\\{')
    .replace(/}/g, '\\}')
    .replace(/\r?\n/g, '\\N')
    .trim();

const clock = (seconds) => {
  const total = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

const defaultTheme = (track) => ({
  header: 'clint@xd:~/music',
  accent: DEFAULT_ACCENT,
  snippets: [`$ play "${String(track?.title || 'lagu').slice(0, 36)}"`, '> lyrics.sync(track)', '> render --terminal']
});

// Without word timings, spread the line duration across words by length.
const distributeWords = (text, start, end) => {
  const tokens = String(text || '').split(/\s+/).filter(Boolean);
  const total = tokens.reduce((sum, token) => sum + token.length, 0) || 1;
  const span = Math.max(0.4, end - start);
  let cursor = start;
  return tokens.map((token) => {
    const time = cursor;
    cursor += (span * token.length) / total;
    return { time, text: token };
  });
};

const karaoke = (line, endTime, paceFactor = 1) => {
  const effectiveEnd = Number.isFinite(line.end) && line.end > line.time ? Math.min(endTime, line.end) : endTime;
  let words;
  if (line.words?.length) {
    words = line.words;
  } else {
    const rawSpan = Math.max(0.4, effectiveEnd - line.time);
    const tokens = String(line.text || '').trim().split(/\s+/).filter(Boolean);
    const charCount = tokens.reduce((sum, token) => sum + token.length, 0);
    const naturalSpan = Math.max(4.8, (tokens.length * 0.95 + charCount * 0.08 + 1.3) * paceFactor);
    const activeSpan =
      rawSpan > naturalSpan
        ? Math.min(rawSpan, Math.min(14, naturalSpan + (rawSpan - naturalSpan) * 0.22))
        : rawSpan;
    const span = Math.max(0.35, activeSpan * 0.94);
    words = distributeWords(line.text, line.time, line.time + span);
  }
  return words
    .map((word, index) => {
      const hardNext = words[index + 1]?.time ?? effectiveEnd;
      const next = Number.isFinite(word.end) && word.end > word.time ? Math.min(word.end, hardNext) : hardNext;
      const cs = Math.max(1, Math.round((next - word.time) * 100));
      return `{\\kf${cs}}${escapeAss(word.text)} `;
    })
    .join('')
    .trimEnd();
};

const buildAss = ({ track, theme, lines, duration }) => {
  const accent = assColor(theme.accent);
  const sorted = (lines || []).filter((line) => line.time < duration);
  const { estimateTrackPace } = require('../assets/js/lyrics-core');
  const paceFactor = typeof estimateTrackPace === 'function' ? estimateTrackPace(sorted) : 1;
  const events = [];

  events.push(
    `Dialogue: 0,${assTime(0)},${assTime(duration)},Prompt,,0,0,0,,{\\an7\\pos(48,486)}now playing: ${escapeAss(track.title)}${track.artist ? ` - ${escapeAss(track.artist)}` : ''}`
  );
  events.push(`Dialogue: 0,${assTime(0)},${assTime(duration)},Dim,,0,0,0,,{\\an7\\pos(48,520)}${escapeAss(theme.header)}$`);

  (theme.snippets || []).slice(0, 3).forEach((snippet, index) => {
    events.push(`Dialogue: 0,${assTime(0)},${assTime(duration)},Dim,,0,0,0,,{\\an7\\pos(48,${552 + index * 30})}${escapeAss(snippet)}`);
  });

  sorted.forEach((line, index) => {
    const start = line.time;
    const end = Math.min(duration, sorted[index + 1]?.time ?? duration);
    if (end <= start) return;

    if (index > 0) {
      events.push(
        `Dialogue: 0,${assTime(start)},${assTime(end)},Dim,,0,0,0,,{\\an7\\pos(48,660)\\fad(180,180)}${escapeAss(sorted[index - 1].text)}`
      );
    }

    events.push(
      `Dialogue: 1,${assTime(start)},${assTime(end)},Terminal,,0,0,0,,{\\an7\\pos(48,712)\\fad(180,180)}{\\c${accent}}> {\\c&H00FFFFFF&}${karaoke(line, end, paceFactor)}`
    );

    if (index + 1 < sorted.length) {
      events.push(
        `Dialogue: 0,${assTime(start)},${assTime(end)},Dim,,0,0,0,,{\\an7\\pos(48,772)\\fad(180,180)}${escapeAss(sorted[index + 1].text)}`
      );
    }

    const percent = Math.min(100, Math.round((start / Math.max(duration, 1)) * 100));
    const filled = Math.round((percent / 100) * 18);
    const bar = `${'\u2588'.repeat(filled)}${'\u2591'.repeat(18 - filled)}`;
    events.push(
      `Dialogue: 0,${assTime(start)},${assTime(end)},Status,,0,0,0,,{\\an7\\pos(48,1150)}[${clock(start)}] ${bar} ${String(percent).padStart(3)}%  ${WIDTH}x${HEIGHT} \u00b7 24fps`
    );
  });

  const styles = [
    `Style: Terminal,${FONT},32,&H00FFFFFF,&H00665E58,&H60000000,&H80000000,0,0,0,0,100,100,0,0,1,1,2,7,0,0,0,1`,
    `Style: Prompt,${FONT},26,${accent},${accent},&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
    `Style: Dim,${FONT},22,&H00908880,&H00908880,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
    `Style: Status,${FONT},18,&H00807870,&H00807870,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`
  ];

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${WIDTH}`,
    `PlayResY: ${HEIGHT}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    ''
  ].join('\n');
};

const run = (command, args, { timeoutMs = 300000 } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Proses melebihi batas waktu.'));
    }, timeoutMs);

    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      if (error?.code === 'ENOENT') reject(new Error(`${command} tidak terpasang di server.`));
      else reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command)} gagal (${code}): ${stderr.trim().split('\n').slice(-2).join(' ')}`));
    });
  });

const probeDuration = (ffprobe, file) =>
  new Promise((resolve) => {
    const child = spawn(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.on('close', () => resolve(Number.parseFloat(output) || 0));
    child.on('error', () => resolve(0));
  });

const download = async (url, target) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error(`Gagal mengunduh media (${response.status}).`);
  fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()));
};

const filterPath = (value) => value.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");

/**
 * Renders a terminal-style lyric video (MP4) for a track.
 * Needs ffmpeg + ffprobe with libass and libx264 on the host.
 */
const renderTrackVideo = async (track, options = {}) => {
  const ffmpeg = options.ffmpegPath || 'ffmpeg';
  const ffprobe = options.ffprobePath || 'ffprobe';

  if (!track?.audioUrl && !options.audioPath) throw new Error('Audio lagu tidak tersedia untuk membuat video.');

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sora-codelyrics-'));
  try {
    const audioPath = options.audioPath || path.join(workDir, 'audio.mp3');
    if (!options.audioPath) await download(track.audioUrl, audioPath);

    const probed = await probeDuration(ffprobe, audioPath);
    const maxSeconds = Number(options.maxSeconds || 90);
    const duration = Math.max(3, Math.min(probed || track.duration || maxSeconds, maxSeconds));

    let artworkPath = options.artworkPath || null;
    if (!artworkPath && track.artwork) {
      artworkPath = path.join(workDir, 'art.jpg');
      await download(track.artwork, artworkPath).catch(() => {
        artworkPath = null;
      });
    }

    const baseTheme = defaultTheme(track);
    const theme = options.theme || (await generateTerminalTheme(track, baseTheme)) || baseTheme;
    const assPath = path.join(workDir, 'lyrics.ass');
    fs.writeFileSync(assPath, buildAss({ track, theme, lines: track.lines || [], duration }), 'utf8');

    const outputPath = path.join(workDir, 'output.mp4');
    const inputs = [];
    let artworkIndex = -1;
    let audioIndex = 0;
    if (artworkPath) {
      artworkIndex = 0;
      audioIndex = 1;
      inputs.push('-loop', '1', '-i', artworkPath);
    }
    inputs.push('-i', audioPath);

    const filters = [`color=c=0x120f0d:s=${WIDTH}x${HEIGHT}:d=${duration.toFixed(3)}[base]`];
    if (artworkPath) {
      filters.push(`[${artworkIndex}:v]scale=672:380:force_original_aspect_ratio=increase,crop=672:380[cover]`);
      filters.push(
        `[${artworkIndex}:v]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},boxblur=40:8,eq=brightness=-0.45[blur]`
      );
      filters.push('[base][blur]overlay=0:0:shortest=1[bg]');
      filters.push(
        '[bg]drawbox=x=24:y=460:w=672:h=780:color=0x1b1512@0.94:t=fill,drawbox=x=24:y=56:w=672:h=380:color=0xffffff@0.2:t=2[panel]'
      );
      filters.push(`[panel][cover]overlay=24:56:shortest=1[withart]`);
      filters.push(`[withart]ass=${filterPath(assPath)}[outv]`);
    } else {
      filters.push(`[base]drawbox=x=24:y=460:w=672:h=780:color=0x1b1512@0.94:t=fill,ass=${filterPath(assPath)}[outv]`);
    }

    await run(ffmpeg, [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      ...inputs,
      '-filter_complex',
      filters.join(';'),
      '-map',
      '[outv]',
      '-map',
      `${audioIndex}:a`,
      '-t',
      duration.toFixed(3),
      '-r',
      '24',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '26',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      outputPath
    ]);

    return {
      buffer: fs.readFileSync(outputPath),
      caption: `${track.title}${track.artist ? ` - ${track.artist}` : ''}`,
      duration,
      theme,
      mimetype: 'video/mp4'
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
};

const renderCodeLyrics = async (song, options = {}) => {
  const track = await searchSong(song);
  return renderTrackVideo(track, options);
};

module.exports = {
  renderCodeLyrics,
  renderTrackVideo,
  buildAss,
  defaultTheme,
  distributeWords,
  assTime,
  assColor,
  escapeAss
};
