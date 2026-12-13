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
  let scrollRaf = 0;
  let scrollTarget = 0;
  let scrollLastTs = 0;
  let userScrollUntil = 0;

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

  const stopScrollAnim = () => {
    if (scrollRaf) {
      window.cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    scrollLastTs = 0;
  };

  const stepScroll = (ts) => {
    if (!linesEl) {
      stopScrollAnim();
      return;
    }
    const dt = scrollLastTs ? Math.min(0.05, (ts - scrollLastTs) / 1000) : 0.016;
    scrollLastTs = ts;
    const diff = scrollTarget - linesEl.scrollTop;
    if (Math.abs(diff) <= 0.5) {
      linesEl.scrollTop = scrollTarget;
      stopScrollAnim();
      return;
    }
    const ease = 1 - Math.exp(-8.5 * dt);
    linesEl.scrollTop += diff * ease;
    scrollRaf = window.requestAnimationFrame(stepScroll);
  };

  const scrollToLine = (index, immediate = false) => {
    if (!linesEl) return;
    if (performance.now() < userScrollUntil && !immediate) return;
    const maxScroll = Math.max(0, linesEl.scrollHeight - linesEl.clientHeight);
    let target = 0;
    if (index >= 0 && lineEls[index]?.row) {
      const row = lineEls[index].row;
      target = Math.min(maxScroll, Math.max(0, row.offsetTop - linesEl.clientHeight / 2 + row.offsetHeight / 2));
    }
    scrollTarget = target;
    if (immediate) {
      stopScrollAnim();
      linesEl.scrollTop = target;
      return;
    }
    if (!scrollRaf) {
      scrollLastTs = 0;
      scrollRaf = window.requestAnimationFrame(stepScroll);
    }
  };

  const resolveSongEnd = (lines) => {
    const lastTime = lines?.[lines.length - 1]?.time ?? 0;
    const audioDur = Number.isFinite(audio?.duration) && audio.duration > lastTime ? audio.duration : 0;
    const metaDur = Number(track?.lyricsDuration || track?.duration || 0);
    if (audioDur) return audioDur;
    if (metaDur > lastTime) return metaDur;
    return lastTime + 6;
  };

  const syncLastLineTiming = () => {
    if (!track?.lines?.length || !lineEls.length) return;
    const lastIndex = track.lines.length - 1;
    const lastLine = track.lines[lastIndex];
    const lastEntry = lineEls[lastIndex];
    if (!lastLine || !lastEntry || !lastEntry.words.length) return;
    const endTime = resolveSongEnd(track.lines);
    if (lastLine.words?.length) {
      const lastWord = lastEntry.words[lastEntry.words.length - 1];
      if (lastWord) lastWord.next = Math.max(lastWord.time + 0.3, endTime);
      return;
    }
    if (typeof core.distributeWords !== 'function') return;
    const updated = core.distributeWords(lastLine.text, lastLine.time, endTime, 10);
    if (updated.length !== lastEntry.words.length) return;
    updated.forEach((word, i) => {
      const fallbackEnd = word.end ?? (updated[i + 1]?.time ?? endTime);
      lastEntry.words[i].time = word.time;
      lastEntry.words[i].next = updated[i + 1]?.time ?? fallbackEnd;
    });
  };

  const updateActive = (time) => {
    if (!track?.lines?.length) return;
    const effectiveTime = Math.max(0, time);
    const index = core.activeLine(track.lines, effectiveTime);

    const hideFill = (entry) => {
      if (!entry) return;
      if (entry.fill) entry.fill.hidden = true;
      for (const word of entry.words) {
        word.fill.hidden = true;
        word.el.classList.remove('is-word-active', 'is-word-done');
      }
    };

    if (index !== active) {
      if (active >= 0) {
        lineEls[active]?.row.classList.remove('is-active');
        hideFill(lineEls[active]);
      }
      active = index;
      lineEls.forEach((entry, i) => {
        entry.row.classList.toggle('is-active', i === index);
        entry.row.classList.toggle('is-past', index >= 0 && i < index);
        if (i !== index) hideFill(entry);
      });
      scrollToLine(index);
    }

    if (index < 0) return;
    const entry = lineEls[index];

    if (entry.words.length) {
      for (const word of entry.words) {
        if (effectiveTime < word.time) {
          word.fill.hidden = true;
          word.el.classList.remove('is-word-active', 'is-word-done');
          continue;
        }
        const span = Math.max(0.05, word.next - word.time);
        const progress = Math.min(1, Math.max(0, (effectiveTime - word.time) / span));
        word.fill.hidden = false;
        word.fill.style.clipPath = `inset(0 ${(1 - progress) * 100}% 0 0)`;
        word.el.classList.toggle('is-word-active', progress < 1 && !audio?.ended);
        word.el.classList.toggle('is-word-done', progress >= 1 || Boolean(audio?.ended));
      }
      return;
    }

    if (entry.fill) {
      const progress = audio?.ended ? 1 : core.lineProgress(track.lines, index, effectiveTime);
      entry.fill.hidden = progress <= 0;
      entry.fill.style.clipPath = `inset(0 ${(1 - progress) * 100}% 0 0)`;
    }
  };

  const syncProgressUi = () => {
    if (!audio) return;
    const duration = Number.isFinite(audio.duration) ? audio.duration : track?.duration || 0;
    const current = audio.ended && duration ? duration : Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    updateActive(current);
    if (progressEl) progressEl.style.width = `${duration ? Math.min(100, (current / duration) * 100) : 0}%`;
    if (timeEl) timeEl.textContent = `${formatTime(current)} / ${formatTime(duration)}`;
  };

  const tick = () => {
    if (!audio || audio.paused) return;
    syncProgressUi();
    raf = window.requestAnimationFrame(tick);
  };

  const renderLines = (lines) => {
    stopScrollAnim();
    linesEl.replaceChildren();
    linesEl.scrollTop = 0;
    const songEnd = resolveSongEnd(lines);
    lineEls = lines.map((line, lineIndex) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'lyric-line';
      const nextLineTime = lines[lineIndex + 1]?.time ?? songEnd;
      const lineWords = line.words?.length
        ? line.words
        : typeof core.distributeWords === 'function'
          ? core.distributeWords(line.text, line.time, nextLineTime, 10)
          : [];
      const words = [];

      if (lineWords.length) {
        const wrap = document.createElement('span');
        wrap.className = 'lyric-words';
        lineWords.forEach((word, wordIndex) => {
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
          if (wordIndex < lineWords.length - 1) wrap.appendChild(document.createTextNode(' '));
          const fallbackEnd = word.end ?? (lineWords[wordIndex + 1]?.time ?? nextLineTime);
          words.push({
            el: wordEl,
            fill: wordFill,
            time: word.time,
            next: lineWords[wordIndex + 1]?.time ?? fallbackEnd
          });
        });
        row.appendChild(wrap);
      } else {
        const inner = document.createElement('span');
        inner.className = 'lyric-line-inner';

        const base = document.createElement('span');
        base.className = 'lyric-line-base';
        base.textContent = line.text;

        const fill = document.createElement('span');
        fill.className = 'lyric-line-fill';
        fill.setAttribute('aria-hidden', 'true');
        fill.hidden = true;
        fill.textContent = line.text;

        inner.append(base, fill);
        row.appendChild(inner);
      }

      row.addEventListener('click', () => {
        if (!audio?.src) return;
        userScrollUntil = 0;
        audio.currentTime = Number.isFinite(audio.duration) ? Math.min(audio.duration, line.time) : line.time;
        syncProgressUi();
        scrollToLine(lineIndex);
      });

      linesEl.appendChild(row);
      return { row, fill: row.querySelector('.lyric-line-fill'), words };
    });
  };

  const renderPlain = (text) => {
    stopScrollAnim();
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    linesEl.replaceChildren();
    linesEl.scrollTop = 0;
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
    userScrollUntil = 0;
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

  const pauseAutoScroll = () => {
    userScrollUntil = performance.now() + 3000;
    stopScrollAnim();
  };

  linesEl?.addEventListener('wheel', pauseAutoScroll, { passive: true });
  linesEl?.addEventListener('touchstart', pauseAutoScroll, { passive: true });

  playBtn?.addEventListener('click', () => {
    if (!audio?.src) return;
    userScrollUntil = 0;
    if (audio.paused) audio.play().catch(() => setStatus('Audio tidak dapat diputar.', true));
    else audio.pause();
  });

  audio?.addEventListener('play', () => {
    setIcon('pause');
    playBtn.setAttribute('aria-label', 'Jeda lagu');
    userScrollUntil = 0;
    window.cancelAnimationFrame(raf);
    tick();
  });

  audio?.addEventListener('playing', () => {
    window.cancelAnimationFrame(raf);
    tick();
  });

  audio?.addEventListener('pause', () => {
    setIcon('play');
    playBtn.setAttribute('aria-label', 'Putar lagu');
    window.cancelAnimationFrame(raf);
    syncProgressUi();
  });

  audio?.addEventListener('timeupdate', () => {
    if (audio.paused) syncProgressUi();
  });

  audio?.addEventListener('seeked', () => {
    userScrollUntil = 0;
    syncProgressUi();
    scrollToLine(active);
  });

  audio?.addEventListener('ended', () => {
    setIcon('play');
    playBtn.setAttribute('aria-label', 'Putar lagu');
    window.cancelAnimationFrame(raf);
    syncProgressUi();
  });

  audio?.addEventListener('loadedmetadata', () => {
    syncLastLineTiming();
    if (timeEl) timeEl.textContent = `${formatTime(audio.currentTime)} / ${formatTime(audio.duration)}`;
  });

  barEl?.addEventListener('click', (event) => {
    if (!audio?.duration) return;
    userScrollUntil = 0;
    const rect = barEl.getBoundingClientRect();
    audio.currentTime = Math.min(audio.duration, Math.max(0, ((event.clientX - rect.left) / rect.width) * audio.duration));
    syncProgressUi();
    scrollToLine(active);
  });

  const initial = new URLSearchParams(window.location.search).get('song');
  if (initial) {
    input.value = initial;
    search(initial);
  }
})();
