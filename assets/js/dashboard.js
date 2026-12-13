(() => {
  'use strict';

  const config = window.SORA_SUPABASE || {};
  const createClient = window.supabase?.createClient;
  const configured = Boolean(config.url && config.anonKey && createClient) && window.location.protocol !== 'file:';

  if (!configured) {
    window.location.replace('login.html');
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
  const updatedEl = $('[data-wa-updated]');
  const errorEl = $('[data-wa-error]');
  const menuEl = $('[data-vmenu-preview]');
  const menuNote = $('[data-vmenu-note]');

  const redirectLogin = () => window.location.replace('login.html');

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
    if (!response.ok) throw new Error(payload?.error || `Permintaan gagal (${response.status}).`);
    return payload;
  };

  const setWaError = (message) => {
    if (errorEl) errorEl.textContent = message || '';
  };

  const renderWa = (state) => {
    if (statusEl) {
      statusEl.textContent = state.label || state.status || 'Tidak diketahui';
      statusEl.classList.toggle('is-connected', state.status === 'connected');
      statusEl.classList.toggle('is-pending', state.status === 'qr' || state.status === 'connecting');
    }
    if (qrEl) {
      qrEl.replaceChildren();
      if (state.connected) {
        const wrap = document.createElement('div');
        wrap.className = 'wa-placeholder';
        const icon = document.createElement('i');
        icon.className = 'fa-icon fa-solid fa-circle-check';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = 'WhatsApp terhubung.';
        wrap.append(icon, text);
        qrEl.appendChild(wrap);
      } else if (state.qr) {
        const image = document.createElement('img');
        image.src = state.qr;
        image.alt = 'QR untuk menghubungkan WhatsApp';
        qrEl.appendChild(image);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'wa-placeholder';
        const icon = document.createElement('i');
        icon.className = 'fa-icon fa-brands fa-whatsapp';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = 'Klik Hubungkan untuk membuat QR.';
        wrap.append(icon, text);
        qrEl.appendChild(wrap);
      }
    }
    if (userEl) userEl.textContent = state.user?.name || state.user?.id || 'Belum terhubung';
    if (updatedEl) updatedEl.textContent = state.updatedAt ? new Date(state.updatedAt).toLocaleTimeString('id-ID') : '-';
  };

  const refreshWa = async () => {
    try {
      renderWa(await api('/api/wa/status'));
      setWaError('');
    } catch (error) {
      setWaError(error.message);
    } finally {
      waTimer = window.setTimeout(refreshWa, 2500);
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
    } catch {
      /* clipboard can be unavailable outside secure contexts */
    }
  });

  client.auth.onAuthStateChange((event, nextSession) => {
    if (event === 'SIGNED_OUT') redirectLogin();
    if (nextSession) session = nextSession;
  });

  window.addEventListener('beforeunload', () => window.clearTimeout(waTimer));

  init().catch(() => redirectLogin());
})();
