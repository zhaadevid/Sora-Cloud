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
  let searchSeq = 0;
  let isBuffering = false;
  let clockBaseAudio = 0;
  let clockBasePerf = 0;
  let lastObservedAudio = -1;

  const anchorClock = (time) => {
    const t = Number.isFinite(time) && time >= 0 ? time : 0;
    clockBaseAudio = t;
    clockBasePerf = performance.now();
    lastObservedAudio = t;
  };

  const getSyncedAudioTime = () => {
    if (!audio) return 0;
    const duration = Number.isFinite(audio.duration) ? audio.duration : track?.duration || 0;
    if (audio.ended && duration) return duration;
    const raw = Number.isFinite(audio.currentTime) ? Math.max(0, audio.currentTime) : 0;
    if (audio.paused || isBuffering || audio.readyState < 2) {
      anchorClock(raw);
      return raw;
    }
    const now = performance.now();
    if (Math.abs(raw - lastObservedAudio) > 0.0005 || !clockBasePerf) {
      anchorClock(raw);
      return raw;
    }
    const rate = Number.isFinite(audio.playbackRate) && audio.playbackRate > 0 ? audio.playbackRate : 1;
    const predicted = clockBaseAudio + ((now - clockBasePerf) / 1000) * rate;
    const bounded = Math.min(raw + 0.22 * rate, Math.max(raw, predicted));
    return duration > 0 ? Math.min(duration, bounded) : bounded;
  };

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

  let trackPace = 1;

  const syncLastLineTiming = () => {
    if (!track?.lines?.length || !lineEls.length) return;
    const lastIndex = track.lines.length - 1;
    const lastLine = track.lines[lastIndex];
    const lastEntry = lineEls[lastIndex];
    if (!lastLine || !lastEntry || !lastEntry.words.length) return;
    const rawEnd = resolveSongEnd(track.lines);
    const explicitEnd = Number.isFinite(lastLine.end) && lastLine.end > lastLine.time ? Math.min(rawEnd, lastLine.end) : 0;
    const endTime = explicitEnd || rawEnd;
    if (lastLine.words?.length) {
      const lastSrcWord = lastLine.words[lastLine.words.length - 1];
      const lastWord = lastEntry.words[lastEntry.words.length - 1];
      if (lastWord) {
        let fallbackNext = endTime;
        if (!explicitEnd && !Number.isFinite(lastSrcWord?.end) && lastEntry.words.length > 1) {
          const avgDur = Math.max(0.35, (lastWord.time - lastEntry.words[0].time) / (lastEntry.words.length - 1));
          fallbackNext = Math.min(endTime, lastWord.time + Math.max(0.8, Math.min(3.5, avgDur * 1.5)));
        }
        const srcEnd = Number.isFinite(lastSrcWord?.end) && lastSrcWord.end > lastSrcWord.time ? lastSrcWord.end : fallbackNext;
        lastWord.next = Math.max(lastWord.time + 0.25, Math.min(srcEnd, endTime));
      }
      return;
    }
    if (typeof core.distributeWords !== 'function') return;
    const updated = core.distributeWords(
      lastLine.text,
      lastLine.time,
      endTime,
      explicitEnd ? Math.max(14, endTime - lastLine.time) : 14,
      { paceFactor: trackPace, explicitEnd: Boolean(explicitEnd) }
    );
    if (updated.length !== lastEntry.words.length) return;
    updated.forEach((word, i) => {
      const hardNext = updated[i + 1]?.time ?? endTime;
      const wordEnd = Number.isFinite(word.end) && word.end > word.time ? Math.min(word.end, hardNext) : hardNext;
      lastEntry.words[i].time = word.time;
      lastEntry.words[i].next = wordEnd;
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

    const currentLine = index >= 0 ? track.lines[index] : null;
    const nextLineStart = index >= 0 && index + 1 < track.lines.length ? track.lines[index + 1].time : Infinity;
    const inInstrumentalBreak = Boolean(
      currentLine &&
        Number.isFinite(currentLine.end) &&
        currentLine.end > currentLine.time &&
        nextLineStart - currentLine.end > 1.5 &&
        effectiveTime > currentLine.end + 0.45
    );

    if (index !== active) {
      if (active >= 0) {
        lineEls[active]?.row.classList.remove('is-active');
        hideFill(lineEls[active]);
      }
      active = index;
      lineEls.forEach((entry, i) => {
        entry.row.classList.toggle('is-active', i === index && !inInstrumentalBreak);
        entry.row.classList.toggle('is-past', index >= 0 && (i < index || (i === index && inInstrumentalBreak)));
        if (i !== index) hideFill(entry);
      });
      scrollToLine(index);
    } else if (index >= 0 && lineEls[index]) {
      lineEls[index].row.classList.toggle('is-active', !inInstrumentalBreak);
      lineEls[index].row.classList.toggle('is-past', inInstrumentalBreak);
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
    const current = getSyncedAudioTime();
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
    trackPace = typeof core.estimateTrackPace === 'function' ? core.estimateTrackPace(lines) : 1;
    lineEls = lines.map((line, lineIndex) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'lyric-line';
      const nextLineTime = lines[lineIndex + 1]?.time ?? songEnd;
      const explicitEnd = Number.isFinite(line.end) && line.end > line.time ? Math.min(nextLineTime, line.end) : 0;
      const effectiveLineEnd = explicitEnd || nextLineTime;
      const lineWords = line.words?.length
        ? line.words
        : typeof core.distributeWords === 'function'
          ? core.distributeWords(
              line.text,
              line.time,
              effectiveLineEnd,
              explicitEnd ? Math.max(14, effectiveLineEnd - line.time) : 14,
              { paceFactor: trackPace, explicitEnd: Boolean(explicitEnd) }
            )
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
          const hardNext = lineWords[wordIndex + 1]?.time ?? effectiveLineEnd;
          let wordNext = Number.isFinite(word.end) && word.end > word.time ? Math.min(word.end, hardNext) : hardNext;
          if (!Number.isFinite(word.end) && wordIndex === lineWords.length - 1 && !explicitEnd && lineWords.length > 1) {
            const avgDur = Math.max(0.35, (word.time - lineWords[0].time) / (lineWords.length - 1));
            wordNext = Math.min(hardNext, word.time + Math.max(0.8, Math.min(3.5, avgDur * 1.5)));
          }
          words.push({
            el: wordEl,
            fill: wordFill,
            time: word.time,
            next: Math.max(word.time + 0.05, wordNext)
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

  const resetAudioPlayback = () => {
    window.cancelAnimationFrame(raf);
    raf = 0;
    isBuffering = false;
    anchorClock(0);
    stopScrollAnim();
    if (audio && !audio.paused) audio.pause();
    setIcon('play');
    if (playBtn) playBtn.setAttribute('aria-label', 'Putar lagu');
  };

  const render = (data) => {
    resetAudioPlayback();
    track = data;
    playerEl.hidden = false;
    titleEl.textContent = data.title || 'Tanpa judul';
    subEl.textContent = [data.artist, data.album].filter(Boolean).join(' · ');
    document.title = `${data.title} - Lyric Player | CLINT XD`;

    if (data.artwork && /^https?:\/\//i.test(data.artwork)) {
      artEl.src = data.artwork;
      artEl.hidden = false;
      artFallback.hidden = true;
    } else {
      artEl.removeAttribute('src');
      artEl.hidden = true;
      artFallback.hidden = false;
    }

    active = -1;
    userScrollUntil = 0;
    if (data.lines?.length) renderLines(data.lines);
    else renderPlain(data.plain || '');

    if (data.audioUrl && /^https?:\/\//i.test(data.audioUrl)) {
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
    const reqId = ++searchSeq;
    resetAudioPlayback();
    setStatus('Mencari lagu dan lirik...');
    playerEl.hidden = true;
    try {
      const response = await fetch(`/api/lyrics?song=${encodeURIComponent(query)}`, { headers: { Accept: 'application/json' } });
      const payload = await response.json();
      if (reqId !== searchSeq) return;
      if (!response.ok) throw new Error(payload?.error || `Permintaan gagal (${response.status}).`);
      if (updateUrl) history.replaceState(null, '', `?song=${encodeURIComponent(query)}`);
      setStatus('');
      render(payload);
    } catch (error) {
      if (reqId !== searchSeq) return;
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
    isBuffering = false;
    anchorClock(audio.currentTime);
    setIcon('pause');
    playBtn.setAttribute('aria-label', 'Jeda lagu');
    userScrollUntil = 0;
    window.cancelAnimationFrame(raf);
    tick();
  });

  audio?.addEventListener('playing', () => {
    isBuffering = false;
    anchorClock(audio.currentTime);
    window.cancelAnimationFrame(raf);
    tick();
  });

  audio?.addEventListener('waiting', () => {
    isBuffering = true;
    anchorClock(audio.currentTime);
    syncProgressUi();
  });

  audio?.addEventListener('stalled', () => {
    isBuffering = true;
    anchorClock(audio.currentTime);
    syncProgressUi();
  });

  audio?.addEventListener('ratechange', () => {
    anchorClock(audio.currentTime);
    syncProgressUi();
  });

  audio?.addEventListener('pause', () => {
    isBuffering = false;
    anchorClock(audio.currentTime);
    setIcon('play');
    playBtn.setAttribute('aria-label', 'Putar lagu');
    window.cancelAnimationFrame(raf);
    syncProgressUi();
  });

  audio?.addEventListener('timeupdate', () => {
    anchorClock(audio.currentTime);
    if (audio.paused) syncProgressUi();
  });

  audio?.addEventListener('seeked', () => {
    isBuffering = false;
    anchorClock(audio.currentTime);
    userScrollUntil = 0;
    syncProgressUi();
    scrollToLine(active);
  });

  audio?.addEventListener('ended', () => {
    isBuffering = false;
    setIcon('play');
    playBtn.setAttribute('aria-label', 'Putar lagu');
    window.cancelAnimationFrame(raf);
    syncProgressUi();
  });

  audio?.addEventListener('loadedmetadata', () => {
    anchorClock(audio.currentTime);
    syncLastLineTiming();
    if (timeEl) timeEl.textContent = `${formatTime(audio.currentTime)} / ${formatTime(audio.duration)}`;
  });

  audio?.addEventListener('error', () => {
    if (!audio.getAttribute('src')) return;
    window.cancelAnimationFrame(raf);
    setIcon('play');
    if (playBtn) {
      playBtn.setAttribute('aria-label', 'Putar lagu');
      playBtn.disabled = true;
    }
    if (noteEl) noteEl.textContent = 'Stream audio gagal dimuat. Lirik tetap ditampilkan.';
  });

  artEl?.addEventListener('error', () => {
    artEl.hidden = true;
    if (artFallback) artFallback.hidden = false;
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
