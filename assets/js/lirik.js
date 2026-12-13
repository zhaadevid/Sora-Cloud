(() => {
  'use strict';

  const core = window.SoraLyrics || {};
  const $ = (selector) => document.querySelector(selector);

  const form = $('[data-lyric-form]');
  const input = $('[data-lyric-input]');
  const statusEl = $('[data-lyric-status]');
  const playerEl = $('[data-lyric-player]');
  const artEl = $('[data-lyric-art]');
  const artFallback = $('[data-lyric-art-fallback]');
  const titleEl = $('[data-lyric-title]');
  const subEl = $('[data-lyric-sub]');
  const linesEl = $('[data-lyric-lines]');
  const playBtn = $('[data-lyric-play]');
  const barEl = $('[data-lyric-bar]');
  const progressEl = $('[data-lyric-progress]');
  const timeEl = $('[data-lyric-time]');
  const noteEl = $('[data-lyric-note]');
  const audio = $('[data-lyric-audio]');

  let track = null;
  let lineEls = [];
  let active = -1;
  let raf = 0;

  const formatTime = (seconds) => {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  };

  let idleDotCount = 0;
  let idleTimer = null;

  const setStatus = (message, isError = false) => {
    if (!statusEl) return;
    window.clearInterval(idleTimer);
    idleTimer = null;
    if (isError) {
      statusEl.textContent = message || '';
      statusEl.classList.add('is-error');
      return;
    }
    statusEl.classList.remove('is-error');
    if (message) {
      statusEl.textContent = message;
      idleTimer = window.setInterval(() => {
        idleDotCount = (idleDotCount % 3) + 1;
        statusEl.textContent = `${message} ${'.'.repeat(idleDotCount)}`;
      }, 500);
    } else {
      statusEl.textContent = '';
    }
  };

  const setIcon = (name) => {
    const icon = playBtn?.querySelector('i');
    if (icon) icon.className = `fa-icon fa-solid fa-${name}`;
  };

  const scrollToLine = (index) => {
    const row = lineEls[index]?.row;
    if (!row || !linesEl) return;
    const top = row.offsetTop - linesEl.clientHeight / 2 + row.offsetHeight / 2;
    linesEl.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  };

  const updateActive = (time) => {
    if (!track?.lines?.length) return;
    const index = core.activeLine(track.lines, time);

    const hideFill = (entry) => {
      if (!entry) return;
      if (entry.fill) entry.fill.hidden = true;
      for (const word of entry.words) word.fill.hidden = true;
    };

    if (index !== active) {
      if (active >= 0) {
        lineEls[active]?.row.classList.remove('is-active-line');
        hideFill(lineEls[active]);
      }
      active = index;
      lineEls.forEach((entry, i) => {
        entry.row.classList.toggle('is-past', i < index);
        if (i !== index) hideFill(entry);
      });
      if (index >= 0) scrollToLine(index);
    }

    if (index < 0) return;
    const entry = lineEls[index];

    if (entry.words.length) {
      for (const word of entry.words) {
        const span = Math.max(0.05, word.next - word.time);
        const progress = Math.min(1, Math.max(0, (time - word.time) / span));
        word.fill.hidden = false;
        word.fill.style.clipPath = `inset(0 ${(1 - progress) * 100}% 0 0)`;
      }
      return;
    }

    if (entry.fill) {
      const progress = core.lineProgress(track.lines, index, time);
      entry.fill.hidden = false;
      entry.fill.style.clipPath = `inset(0 ${(1 - progress) * 100}% 0 0)`;
    }
  };

  const tick = () => {
    if (!audio || audio.paused) return;
    updateActive(audio.currentTime);
    const duration = Number.isFinite(audio.duration) ? audio.duration : track?.duration || 0;
    if (progressEl) progressEl.style.width = `${duration ? Math.min(100, (audio.currentTime / duration) * 100) : 0}%`;
    if (timeEl) timeEl.textContent = `${formatTime(audio.currentTime)} / ${formatTime(duration)}`;
    raf = window.requestAnimationFrame(tick);
  };

  const renderLines = (lines) => {
    linesEl.replaceChildren();
    lineEls = lines.map((line, lineIndex) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'lyric-line';
      const nextLineTime = lines[lineIndex + 1]?.time ?? line.time + 4;
      const words = [];

      if (line.words?.length) {
        const wrap = document.createElement('span');
        wrap.className = 'lyric-words';
        line.words.forEach((word, wordIndex) => {
          const wordEl = document.createElement('span');
          wordEl.className = 'lyric-word';

          const wordBase = document.createElement('span');
          wordBase.className = 'lyric-word-base';
          wordBase.textContent = word.text;

          const wordFill = document.createElement('span');
          wordFill.className = 'lyric-word-fill';
          wordFill.setAttribute('aria-hidden', 'true');
          wordFill.hidden = true;
          wordFill.textContent = word.text;

          wordEl.append(wordBase, wordFill);
          wrap.appendChild(wordEl);
          if (wordIndex < line.words.length - 1) wrap.appendChild(document.createTextNode(' '));
          words.push({ fill: wordFill, time: word.time, next: line.words[wordIndex + 1]?.time ?? nextLineTime });
        });
        row.appendChild(wrap);
      } else {
        const base = document.createElement('span');
        base.className = 'lyric-line-base';
        base.textContent = line.text;

        const fill = document.createElement('span');
        fill.className = 'lyric-line-fill';
        fill.setAttribute('aria-hidden', 'true');
        fill.hidden = true;
        fill.textContent = line.text;

        row.append(base, fill);
      }

      row.addEventListener('click', () => {
        if (!audio?.src) return;
        audio.currentTime = line.time;
        updateActive(line.time);
      });

      linesEl.appendChild(row);
      return { row, fill: row.querySelector('.lyric-line-fill'), words };
    });
  };

  const renderPlain = (text) => {
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    linesEl.replaceChildren();
    lineEls = [];
    for (const line of lines) {
      const row = document.createElement('p');
      row.className = 'lyric-line is-plain';
      row.textContent = line;
      linesEl.appendChild(row);
    }
  };

  const render = (data) => {
    track = data;
    playerEl.hidden = false;
    titleEl.textContent = data.title || 'Tanpa judul';
    subEl.textContent = [data.artist, data.album].filter(Boolean).join(' · ');
    document.title = `${data.title} - Lyric Player | CLINT XD`;

    if (data.artwork) {
      artEl.src = data.artwork;
      artEl.hidden = false;
      artFallback.hidden = true;
    } else {
      artEl.hidden = true;
      artFallback.hidden = false;
    }

    active = -1;
    if (data.lines?.length) renderLines(data.lines);
    else renderPlain(data.plain || '');

    if (data.audioUrl) {
      audio.src = data.audioUrl;
      playBtn.disabled = false;
      noteEl.textContent = '';
    } else {
      audio.removeAttribute('src');
      playBtn.disabled = true;
      noteEl.textContent = 'Audio lagu tidak tersedia. Lirik tetap ditampilkan, tanpa sinkronisasi.';
    }

    if (!data.lines?.length && !data.plain) {
      noteEl.textContent = data.instrumental ? 'Lagu instrumental, tanpa lirik.' : 'Lirik tidak ditemukan untuk lagu ini.';
    }

    if (timeEl) timeEl.textContent = `0:00 / ${formatTime(data.duration || 0)}`;
    if (progressEl) progressEl.style.width = '0%';
  };

  const search = async (song, updateUrl = false) => {
    const query = String(song || '').trim();
    if (!query) return;
    setStatus('Mencari lagu dan lirik...');
    playerEl.hidden = true;
    try {
      const response = await fetch(`/api/lyrics?song=${encodeURIComponent(query)}`, { headers: { Accept: 'application/json' } });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || `Permintaan gagal (${response.status}).`);
      if (updateUrl) history.replaceState(null, '', `?song=${encodeURIComponent(query)}`);
      setStatus('');
      render(payload);
    } catch (error) {
      setStatus(error.message, true);
    }
  };

  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    search(input.value, true);
  });

  playBtn?.addEventListener('click', () => {
    if (!audio?.src) return;
    if (audio.paused) audio.play().catch(() => setStatus('Audio tidak dapat diputar.', true));
    else audio.pause();
  });

  audio?.addEventListener('play', () => {
    setIcon('pause');
    playBtn.setAttribute('aria-label', 'Jeda lagu');
    window.cancelAnimationFrame(raf);
    tick();
  });

  audio?.addEventListener('pause', () => {
    setIcon('play');
    playBtn.setAttribute('aria-label', 'Putar lagu');
    window.cancelAnimationFrame(raf);
  });

  audio?.addEventListener('ended', () => {
    setIcon('play');
    window.cancelAnimationFrame(raf);
  });

  audio?.addEventListener('loadedmetadata', () => {
    if (timeEl) timeEl.textContent = `0:00 / ${formatTime(audio.duration)}`;
  });

  barEl?.addEventListener('click', (event) => {
    if (!audio?.duration) return;
    const rect = barEl.getBoundingClientRect();
    audio.currentTime = Math.min(audio.duration, Math.max(0, ((event.clientX - rect.left) / rect.width) * audio.duration));
    updateActive(audio.currentTime);
  });

  const initial = new URLSearchParams(window.location.search).get('song');
  if (initial) {
    input.value = initial;
    search(initial);
  }
})();
