(() => {
  'use strict';

  const config = window.SORA_SUPABASE || {};
  const createClient = window.supabase?.createClient;
  const configured = Boolean(config.url && config.anonKey && createClient) && window.location.protocol !== 'file:';

  if (!configured) {
    window.location.replace('login');
    return;
  }

  const client = createClient(config.url, config.anonKey, {
    auth: { detectSessionInUrl: true, persistSession: true, autoRefreshToken: true }
  });

  let session = null;
  let waTimer = null;
  let lastMenu = '';

  const $ = (selector) => document.querySelector(selector);
  const statusEl = $('[data-wa-status]');
  const qrEl = $('[data-wa-qr]');
  const userEl = $('[data-wa-user]');
  const modeEl = $('[data-wa-mode]');
  const updatedEl = $('[data-wa-updated]');
  const errorEl = $('[data-wa-error]');
  const noticeEl = $('[data-wa-notice]');
  const noticeTitleEl = $('[data-wa-notice-title]');
  const noticeTextEl = $('[data-wa-notice-text]');
  const connectBtn = $('[data-wa-connect]');
  const logoutBtn = $('[data-wa-logout]');
  const pairBtn = $('[data-wa-pair]');
  const pairNumberEl = $('[data-wa-pair-number]');
  const pairCodeEl = $('[data-wa-pair-code]');
  const menuEl = $('[data-vmenu]');
  const menuNote = $('[data-vmenu-note]');
  const menuCopied = $('[data-vmenu-copied]');
  let waDelay = 3000;
  let shownPairing = { code: '', at: 0 };

  const redirectLogin = () => window.location.replace('login');

  const renderUser = (user) => {
    const metadata = user?.user_metadata || {};
    const name = metadata.full_name || metadata.name || user?.email?.split('@')[0] || 'Pengguna';
    const avatar = metadata.avatar_url || metadata.picture || '';
    const avatarEl = $('[data-user-avatar]');
    const nameEl = $('[data-user-name]');
    if (nameEl) nameEl.textContent = name;
    if (avatarEl) {
      avatarEl.replaceChildren();
      if (avatar) {
        const image = document.createElement('img');
        image.src = avatar;
        image.alt = '';
        image.referrerPolicy = 'no-referrer';
        avatarEl.appendChild(image);
      } else {
        avatarEl.textContent = name.charAt(0).toUpperCase();
      }
    }
  };

  const api = async (path, options = {}) => {
    const headers = { ...(options.headers || {}) };
    if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    const response = await fetch(path, { ...options, headers });
    if (response.status === 401 || response.status === 403) {
      redirectLogin();
      throw new Error('Sesi berakhir. Silakan login ulang.');
    }
    const type = response.headers.get('content-type') || '';
    const payload = type.includes('application/json') ? await response.json() : await response.text();
    if (response.status === 404) throw new Error('Konektor WhatsApp tidak tersedia di alamat ini.');
    if (!response.ok) throw new Error(payload?.error || `Permintaan gagal (${response.status}).`);
    return payload;
  };

  const formatUser = (user) => {
    if (!user) return 'Belum terhubung';
    const name = user.name || '';
    const digits = String(user.id || '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
    if (name && digits) return `${name} · +${digits}`;
    return name || (digits ? `+${digits}` : 'Terhubung');
  };

  const setWaError = (message) => {
    if (errorEl) errorEl.textContent = message || '';
  };

  const renderWa = (state) => {
    const status = state.status || 'unknown';
    const mode = state.mode || 'baileys';
    const isCloud = mode === 'cloud';
    const available = state.available !== false && status !== 'unavailable';
    if (statusEl) {
      statusEl.textContent = state.label || status;
      statusEl.classList.toggle('is-connected', status === 'connected' || status === 'configured');
      statusEl.classList.toggle('is-pending', status === 'qr' || status === 'connecting' || status === 'pairing');
      statusEl.classList.toggle('is-offline', !available || status === 'disconnected');
    }
    if (noticeEl) {
      noticeEl.hidden = available && !isCloud;
      if (noticeTitleEl) {
        noticeTitleEl.textContent = isCloud
          ? 'WhatsApp Cloud API'
          : 'Konektor belum tersedia';
      }
      if (noticeTextEl) noticeTextEl.textContent = state.detail || 'Konektor WhatsApp tidak tersedia di halaman ini.';
    }
    if (connectBtn) {
      connectBtn.disabled = !available || isCloud;
      connectBtn.hidden = isCloud;
    }
    if (logoutBtn) {
      logoutBtn.disabled = !available || isCloud;
      logoutBtn.hidden = isCloud;
    }
    if (pairBtn) pairBtn.disabled = !available || isCloud;
    if (pairNumberEl) pairNumberEl.disabled = !available || isCloud;

    if (state.pairingCode) shownPairing = { code: state.pairingCode, at: Date.now() };
    if (state.connected || state.error) shownPairing = { code: '', at: 0 };
    const keepPairing = Boolean(shownPairing.code) && Date.now() - shownPairing.at < 120000;
    if (pairCodeEl) {
      pairCodeEl.hidden = !keepPairing;
      pairCodeEl.textContent = keepPairing ? `Kode pairing: ${shownPairing.code} (berlaku beberapa menit)` : '';
    }
    if (qrEl) {
      qrEl.replaceChildren();
      if (isCloud) {
        const wrap = document.createElement('div');
        wrap.className = 'wa-empty';
        const icon = document.createElement('i');
        icon.className = 'fa-icon fa-solid fa-cloud';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = 'Cloud API aktif. Pesan masuk diterima lewat webhook, tanpa QR.';
        wrap.append(icon, text);
        qrEl.appendChild(wrap);
      } else if (state.connected) {
        const wrap = document.createElement('div');
        wrap.className = 'wa-empty';
        const icon = document.createElement('i');
        icon.className = 'fa-icon fa-solid fa-circle-check';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = 'WhatsApp terhubung.';
        wrap.append(icon, text);
        qrEl.appendChild(wrap);
      } else if (state.pairingCode) {
        const wrap = document.createElement('div');
        wrap.className = 'wa-empty';
        const icon = document.createElement('i');
        icon.className = 'fa-icon fa-solid fa-key';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = 'Masukkan kode pairing di WhatsApp → Perangkat tertaut → Tautkan dengan nomor telepon.';
        wrap.append(icon, text);
        qrEl.appendChild(wrap);
      } else if (state.qr) {
        const image = document.createElement('img');
        image.src = state.qr;
        image.alt = 'QR untuk menghubungkan WhatsApp';
        qrEl.appendChild(image);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'wa-empty';
        const icon = document.createElement('i');
        icon.className = 'fa-icon fa-brands fa-whatsapp';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = available ? 'Klik Hubungkan untuk membuat QR.' : 'Menunggu konektor WhatsApp.';
        wrap.append(icon, text);
        qrEl.appendChild(wrap);
      }
    }
    if (userEl) userEl.textContent = formatUser(state.user);
    if (modeEl) modeEl.textContent = !available ? 'Offline' : isCloud ? 'Cloud API' : 'Server Node';
    if (updatedEl) updatedEl.textContent = state.updatedAt ? new Date(state.updatedAt).toLocaleTimeString('id-ID') : '-';
  };

  const refreshWa = async () => {
    try {
      const state = await api('/api/wa/status');
      renderWa(state);
      setWaError('');
      waDelay =
        state.available === false || state.status === 'unavailable'
          ? 15000
          : state.status === 'qr' || state.mode === 'pairing'
            ? 1500
            : 3000;
    } catch (error) {
      setWaError(error instanceof TypeError ? 'Konektor tidak terjangkau. Server mungkin sedang restart.' : error.message);
      waDelay = 15000;
    } finally {
      waTimer = window.setTimeout(refreshWa, waDelay);
    }
  };

  const loadMenu = async () => {
    try {
      const menu = await api('/api/vmenu');
      lastMenu = menu.text || '';
      if (menuEl) menuEl.textContent = lastMenu;
      if (menuNote) menuNote.textContent = `${menu.count || 0} command, ${menu.categories || 0} kategori.`;
    } catch (error) {
      if (menuEl) menuEl.textContent = 'Menu tidak dapat dimuat.';
      if (menuNote) menuNote.textContent = error.message;
    }
  };

  const init = async () => {
    const { data } = await client.auth.getSession();
    if (!data.session) {
      redirectLogin();
      return;
    }
    session = data.session;
    renderUser(data.session.user);
    refreshWa();
    loadMenu();
  };

  $('[data-logout]')?.addEventListener('click', async () => {
    await client.auth.signOut();
    redirectLogin();
  });

  $('[data-wa-connect]')?.addEventListener('click', async () => {
    setWaError('');
    try {
      await api('/api/wa/connect', { method: 'POST' });
      window.clearTimeout(waTimer);
      refreshWa();
    } catch (error) {
      setWaError(error.message);
    }
  });

  let pairingBusy = false;
  const requestPairing = async () => {
    if (pairingBusy) return;
    const number = (pairNumberEl?.value || '').trim();
    if (!number) {
      setWaError('Masukkan nomor WhatsApp terlebih dahulu.');
      return;
    }
    pairingBusy = true;
    setWaError('');
    if (pairBtn) pairBtn.disabled = true;
    try {
      renderWa(
        await api('/api/wa/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ number })
        })
      );
      window.clearTimeout(waTimer);
      refreshWa();
    } catch (error) {
      setWaError(error.message);
      if (pairBtn) pairBtn.disabled = false;
    } finally {
      pairingBusy = false;
    }
  };

  pairBtn?.addEventListener('click', requestPairing);
  pairNumberEl?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') requestPairing();
  });

  $('[data-wa-logout]')?.addEventListener('click', async () => {
    setWaError('');
    try {
      await api('/api/wa/logout', { method: 'POST' });
      window.clearTimeout(waTimer);
      refreshWa();
    } catch (error) {
      setWaError(error.message);
    }
  });

  $('[data-vmenu-copy]')?.addEventListener('click', async () => {
    if (!lastMenu) return;
    try {
      await navigator.clipboard.writeText(lastMenu);
      if (menuCopied) menuCopied.textContent = 'Menu disalin ke clipboard.';
    } catch {
      if (menuCopied) menuCopied.textContent = 'Clipboard tidak tersedia. Pilih teks menu secara manual.';
    }
    window.setTimeout(() => {
      if (menuCopied) menuCopied.textContent = '';
    }, 3000);
  });

  client.auth.onAuthStateChange((event, nextSession) => {
    if (event === 'SIGNED_OUT') redirectLogin();
    if (nextSession) session = nextSession;
  });

  window.addEventListener('beforeunload', () => window.clearTimeout(waTimer));

  init().catch(() => redirectLogin());
})();
