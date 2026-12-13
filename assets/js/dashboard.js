(() => {
  'use strict';

  const config = window.SORA_SUPABASE || {};
  const createClient = window.supabase?.createClient;
  const supabaseConfigured = Boolean(config.url && config.anonKey && createClient) && window.location.protocol !== 'file:';

  let supabaseClient = null;
  let currentUser = null;
  let authToken = '';
  let waTimer = null;
  let lastMenu = '';
  let lastDbSyncKey = '';
  let activeTab = 'home';
  let glideTimer = null;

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

  const profileMenu = $('[data-profile-menu]');
  const profileToggle = $('[data-profile-toggle]');
  const profileDropdown = $('[data-profile-dropdown]');

  const bottomTabs = $('[data-bottom-tabs]');
  const tabPill = $('[data-tab-pill]');
  const tabButtons = Array.from(document.querySelectorAll('[data-tab-target]'));
  const tabPanels = Array.from(document.querySelectorAll('[data-tab-panel]'));

  const settingsForm = $('[data-bot-settings-form]');
  const botNameInput = $('[data-setting-bot-name]');
  const ownerNameInput = $('[data-setting-owner-name]');
  const ownerNumberInput = $('[data-setting-owner-number]');
  const taglineInput = $('[data-setting-tagline]');
  const maxCommandsInput = $('[data-setting-max-commands]');
  const maxCommandsTotalEl = $('[data-setting-max-total]');
  const prefixSelect = $('[data-setting-prefix]');
  const modeSelect = $('[data-setting-mode]');
  const autoReplyInput = $('[data-setting-autoreply]');
  const whitelistInput = $('[data-setting-whitelist]');
  const whitelistLockBadge = $('[data-whitelist-lock-badge]');
  const whitelistHint = $('[data-whitelist-hint]');
  const planBadgeEl = $('[data-plan-badge]');
  const planTitleEl = $('[data-plan-title]');
  const planDetailEl = $('[data-plan-detail]');
  const planUpgradeEl = $('[data-plan-upgrade]');
  const saveSettingsBtn = $('[data-settings-save]');
  const resetSettingsBtn = $('[data-settings-reset]');
  const settingsStatusEl = $('[data-settings-status]');

  const statBotNameEl = $('[data-stat-bot-name]');
  const statActiveCommandsEl = $('[data-stat-active-commands]');
  const statBreakdownEl = $('[data-stat-breakdown]');
  const statTotalFeaturesEl = $('[data-stat-total-features]');

  let currentIsPremium = false;

  let waDelay = 3000;
  let waRefreshSeq = 0;
  let pairingBusy = false;
  let shownPairing = { code: '', at: 0 };

  let isRedirecting = false;
  let refreshPromise = null;

  const redirectLogin = async (clearLocal = false) => {
    if (isRedirecting) return;
    isRedirecting = true;
    window.clearTimeout(waTimer);
    if (clearLocal && supabaseClient) {
      await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
    }
    window.location.replace('/login');
  };

  /* Bottom Tab Liquid Glass ------------------------------------------------- */
  const positionTabPill = (targetBtn, animate = true) => {
    if (!tabPill || !targetBtn || !bottomTabs) return;
    if (!animate) tabPill.style.transition = 'none';

    const left = targetBtn.offsetLeft;
    const width = targetBtn.offsetWidth;
    tabPill.style.width = `${width}px`;
    tabPill.style.transform = `translate3d(${left}px, 0, 0)`;

    if (!animate) {
      void tabPill.offsetWidth;
      tabPill.style.transition = '';
      return;
    }

    tabPill.classList.remove('is-gliding');
    void tabPill.offsetWidth;
    tabPill.classList.add('is-gliding');
    window.clearTimeout(glideTimer);
    glideTimer = window.setTimeout(() => tabPill.classList.remove('is-gliding'), 420);
  };

  const switchTab = (name, animate = true) => {
    const nextName = name === 'settings' ? 'settings' : 'home';
    activeTab = nextName;
    const activeBtn = tabButtons.find((btn) => btn.dataset.tabTarget === nextName) || tabButtons[0];

    tabButtons.forEach((btn) => {
      const selected = btn.dataset.tabTarget === nextName;
      btn.classList.toggle('is-active', selected);
      btn.setAttribute('aria-selected', String(selected));
    });

    tabPanels.forEach((panel) => {
      const match = panel.dataset.tabPanel === nextName;
      panel.hidden = !match;
      panel.classList.toggle('is-active', match);
    });

    if (activeBtn) {
      window.requestAnimationFrame(() => positionTabPill(activeBtn, animate));
    }

    if (window.location.hash !== `#${nextName}`) {
      history.replaceState(null, '', `#${nextName}`);
    }
  };

  const initBottomTabs = () => {
    if (!tabButtons.length) return;
    const initial = window.location.hash === '#settings' ? 'settings' : 'home';
    switchTab(initial, false);

    tabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.tabTarget !== activeTab) {
          switchTab(btn.dataset.tabTarget, true);
        }
      });
    });

    window.addEventListener('resize', () => {
      const activeBtn = tabButtons.find((btn) => btn.dataset.tabTarget === activeTab);
      if (activeBtn) positionTabPill(activeBtn, false);
    });

    if (document.fonts?.ready) {
      document.fonts.ready.then(() => {
        const activeBtn = tabButtons.find((btn) => btn.dataset.tabTarget === activeTab);
        if (activeBtn) positionTabPill(activeBtn, false);
      });
    }
  };

  /* Profile Dropdown -------------------------------------------------------- */
  const setProfileOpen = (open) => {
    if (!profileToggle || !profileDropdown) return;
    profileDropdown.hidden = !open;
    profileToggle.setAttribute('aria-expanded', String(open));
    profileMenu?.classList.toggle('is-open', open);
  };

  const initProfileDropdown = () => {
    if (!profileToggle || !profileDropdown || !profileMenu) return;

    profileToggle.addEventListener('click', (event) => {
      event.stopPropagation();
      setProfileOpen(profileDropdown.hidden);
    });

    document.addEventListener('click', (event) => {
      if (!profileDropdown.hidden && !profileMenu.contains(event.target)) {
        setProfileOpen(false);
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !profileDropdown.hidden) {
        setProfileOpen(false);
        profileToggle.focus();
      }
    });
  };

  const renderUser = (user, profileRow = null) => {
    const metadata = user?.user_metadata || {};
    const email = profileRow?.email || user?.email || '-';
    const name =
      profileRow?.full_name ||
      metadata.full_name ||
      metadata.name ||
      (email !== '-' ? email.split('@')[0] : 'Pengguna');
    const avatar = profileRow?.avatar_url || metadata.avatar_url || metadata.picture || '';

    const avatarEl = $('[data-user-avatar]');
    const nameEl = $('[data-user-name]');
    const emailEl = $('[data-user-email]');

    if (nameEl) nameEl.textContent = name;
    if (emailEl) emailEl.textContent = email;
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

  const syncProfileDb = async (user) => {
    if (!supabaseClient || !user?.id) return null;
    try {
      const metadata = user.user_metadata || {};
      const payload = {
        id: user.id,
        email: user.email || null,
        full_name: metadata.full_name || metadata.name || user.email?.split('@')[0] || null,
        avatar_url: metadata.avatar_url || metadata.picture || null
      };
      await supabaseClient.from('profiles').upsert(payload, { onConflict: 'id' });
      const { data } = await supabaseClient
        .from('profiles')
        .select('full_name, email, avatar_url')
        .eq('id', user.id)
        .maybeSingle();
      return data || null;
    } catch {
      return null;
    }
  };

  const syncWaDb = async (state) => {
    if (!supabaseClient || !currentUser?.id || !state) return;
    const status = state.status || 'disconnected';
    const mode = state.mode || 'baileys';
    const phone =
      String(state.user?.id || '')
        .split('@')[0]
        .split(':')[0]
        .replace(/\D/g, '') || null;
    const key = `${status}:${mode}:${phone || ''}`;
    if (key === lastDbSyncKey) return;
    lastDbSyncKey = key;

    try {
      await supabaseClient.from('wa_connections').upsert(
        {
          user_id: currentUser.id,
          phone_number: phone,
          status,
          mode
        },
        { onConflict: 'user_id' }
      );
    } catch {
      /* schema may not be applied yet */
    }
  };

  const syncBotSettingsDb = async (settings) => {
    if (!supabaseClient || !currentUser?.id || !settings) return;
    try {
      await supabaseClient.from('bot_settings').upsert(
        {
          user_id: currentUser.id,
          bot_name: settings.botName,
          owner_name: settings.ownerName,
          owner_number: settings.ownerNumber || null,
          prefix: settings.prefix,
          max_commands: settings.maxCommands,
          bot_mode: settings.botMode,
          auto_reply: settings.autoReply,
          tagline: settings.tagline
        },
        { onConflict: 'user_id' }
      );
    } catch {
      /* schema may not be applied yet */
    }
  };

  const refreshSessionOnce = async () => {
    if (!supabaseClient) return '';
    if (!refreshPromise) {
      refreshPromise = (async () => {
        try {
          const { data, error } = await supabaseClient.auth.refreshSession();
          if (error || !data?.session?.access_token) return '';
          authToken = data.session.access_token;
          return authToken;
        } catch {
          return '';
        } finally {
          refreshPromise = null;
        }
      })();
    }
    return refreshPromise;
  };

  const api = async (path, options = {}) => {
    const makeHeaders = (token) => {
      const headers = { ...(options.headers || {}) };
      if (token) headers.Authorization = `Bearer ${token}`;
      return headers;
    };

    let response = await fetch(path, { ...options, headers: makeHeaders(authToken) });
    if (response.status === 401) {
      const nextToken = await refreshSessionOnce();
      if (nextToken) {
        response = await fetch(path, { ...options, headers: makeHeaders(nextToken) });
      }
    }
    if (response.status === 401) {
      await redirectLogin(true);
      throw new Error('Sesi berakhir. Silakan login ulang.');
    }
    const type = response.headers.get('content-type') || '';
    const payload = type.includes('application/json') ? await response.json() : await response.text();
    if (response.status === 404) throw new Error('Endpoint tidak tersedia di alamat ini.');
    if (!response.ok) throw new Error(payload?.error || `Permintaan gagal (${response.status}).`);
    return payload;
  };

  /* WhatsApp Connector ------------------------------------------------------ */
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
      statusEl.classList.toggle('is-offline', !available || status === 'disconnected' || status === 'error' || status === 'logged_out');
    }

    if (noticeEl) {
      noticeEl.hidden = available && !isCloud;
      if (noticeTitleEl) {
        noticeTitleEl.textContent = isCloud ? 'WhatsApp Cloud API' : 'Konektor belum tersedia';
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
    if (pairBtn) pairBtn.disabled = !available || isCloud || pairingBusy;
    if (pairNumberEl) pairNumberEl.disabled = !available || isCloud;

    if (state.pairingCode) shownPairing = { code: state.pairingCode, at: Date.now() };
    if (state.connected || state.error) shownPairing = { code: '', at: 0 };
    const keepPairing = Boolean(shownPairing.code) && Date.now() - shownPairing.at < 120000;
    if (pairCodeEl) {
      pairCodeEl.hidden = !keepPairing;
      pairCodeEl.textContent = keepPairing ? `Kode pairing: ${shownPairing.code}` : '';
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
        text.textContent = 'Cloud API aktif. Pesan masuk diterima lewat webhook tanpa QR.';
        wrap.append(icon, text);
        qrEl.appendChild(wrap);
      } else if (state.connected) {
        const wrap = document.createElement('div');
        wrap.className = 'wa-empty';
        const icon = document.createElement('i');
        icon.className = 'fa-icon fa-solid fa-circle-check';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = 'WhatsApp terhubung dan siap menerima command.';
        wrap.append(icon, text);
        qrEl.appendChild(wrap);
      } else if (state.pairingCode) {
        const wrap = document.createElement('div');
        wrap.className = 'wa-empty';
        const icon = document.createElement('i');
        icon.className = 'fa-icon fa-solid fa-key';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = 'Masukkan kode pairing di WhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon.';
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
        text.textContent = available
          ? status === 'connecting'
            ? 'Menyiapkan sesi WhatsApp...'
            : 'Klik Hubungkan untuk membuat QR.'
          : 'Menunggu konektor WhatsApp.';
        wrap.append(icon, text);
        qrEl.appendChild(wrap);
      }
    }

    if (userEl) userEl.textContent = formatUser(state.user);
    if (modeEl) modeEl.textContent = !available ? 'Offline' : isCloud ? 'Cloud API' : 'Baileys (Mod)';
    if (updatedEl) updatedEl.textContent = state.updatedAt ? new Date(state.updatedAt).toLocaleTimeString('id-ID') : '-';
    setWaError(state.error || '');
    syncWaDb(state);
  };

  const scheduleWaRefresh = (delay = waDelay) => {
    window.clearTimeout(waTimer);
    if (isRedirecting) return;
    waTimer = window.setTimeout(refreshWa, delay);
  };

  const refreshWa = async () => {
    if (isRedirecting) return;
    const seq = ++waRefreshSeq;
    window.clearTimeout(waTimer);
    try {
      const state = await api('/api/wa/status');
      if (isRedirecting || seq !== waRefreshSeq) return;
      renderWa(state);
      waDelay =
        state.available === false || state.status === 'unavailable'
          ? 15000
          : state.status === 'qr' || state.status === 'connecting' || state.mode === 'pairing'
            ? 1500
            : 3000;
    } catch (error) {
      if (isRedirecting || seq !== waRefreshSeq) return;
      setWaError(error instanceof TypeError ? 'Konektor tidak terjangkau. Server mungkin sedang restart.' : error.message);
      waDelay = 15000;
    } finally {
      if (!isRedirecting && seq === waRefreshSeq) {
        scheduleWaRefresh(waDelay);
      }
    }
  };

  const loadMenu = async () => {
    try {
      const menu = await api('/api/vmenu');
      lastMenu = menu.text || '';
      if (menuEl) menuEl.textContent = lastMenu;
      if (menuNote) menuNote.textContent = `${menu.count || 0} command · ${menu.categories || 0} kategori`;
    } catch (error) {
      if (menuEl) menuEl.textContent = 'Menu tidak dapat dimuat.';
      if (menuNote) menuNote.textContent = error.message;
    }
  };

  /* Bot Settings ------------------------------------------------------------ */
  const setSettingsStatus = (message, isError = false) => {
    if (!settingsStatusEl) return;
    settingsStatusEl.textContent = message || '';
    settingsStatusEl.classList.toggle('is-error', Boolean(isError));
  };

  const renderPremiumState = (premium) => {
    const isPremium = Boolean(premium?.isPremium);
    currentIsPremium = isPremium;

    if (planBadgeEl) {
      planBadgeEl.textContent = isPremium ? 'Paket Plan Aktif' : 'Paket Free';
      planBadgeEl.classList.toggle('is-plan', isPremium);
    }
    if (planTitleEl) {
      planTitleEl.textContent = isPremium ? 'Rp 5.000/Bulan' : '0/Selamanya';
    }
    if (planDetailEl) {
      if (isPremium) {
        const exp = premium?.expiresAt
          ? new Date(premium.expiresAt).toLocaleDateString('id-ID', {
              day: 'numeric',
              month: 'long',
              year: 'numeric'
            })
          : 'Aktif';
        planDetailEl.textContent = `Bebas iklan, bebas broadcast promosi, dan Whitelist Grup aktif hingga ${exp}.`;
      } else {
        planDetailEl.textContent = 'Bot menggunakan nomor sendiri dengan iklan & broadcast promosi. Upgrade ke Plan (Rp 5.000/Bulan) untuk menghapus iklan.';
      }
    }
    if (planUpgradeEl) {
      planUpgradeEl.textContent = isPremium ? 'Detail Paket' : 'Upgrade Plan';
    }
    if (whitelistInput) {
      whitelistInput.disabled = !isPremium;
    }
    if (whitelistLockBadge) {
      whitelistLockBadge.textContent = isPremium ? '(Aktif)' : '(Khusus Paket Plan)';
    }
    if (whitelistHint) {
      whitelistHint.textContent = isPremium
        ? 'Masukkan ID grup (@g.us) per baris atau pisahkan dengan koma. Kosongkan jika bot merespons semua grup.'
        : 'Upgrade ke Paket Plan (Rp 5.000/Bulan) untuk mengatur grup mana saja yang diizinkan merespons bot.';
    }
  };

  const renderBotSettings = (settings, stats, premium = null) => {
    if (premium) renderPremiumState(premium);
    if (!settings) return;
    if (botNameInput) botNameInput.value = settings.botName || 'Clint XD';
    if (ownerNameInput) ownerNameInput.value = settings.ownerName || 'Zhaa';
    if (ownerNumberInput) ownerNumberInput.value = settings.ownerNumber || '';
    if (taglineInput) taglineInput.value = settings.tagline || '';
    if (maxCommandsInput) {
      const total = stats?.totalCommands || 103;
      maxCommandsInput.max = String(total);
      maxCommandsInput.value = String(settings.maxCommands || total);
    }
    if (maxCommandsTotalEl) maxCommandsTotalEl.textContent = String(stats?.totalCommands || 103);
    if (prefixSelect) prefixSelect.value = settings.prefix || '.v';
    if (modeSelect) modeSelect.value = settings.botMode || 'public';
    if (autoReplyInput) autoReplyInput.checked = settings.autoReply !== false;
    if (whitelistInput) {
      whitelistInput.value = Array.isArray(settings.whitelistGroups) ? settings.whitelistGroups.join('\n') : '';
    }

    if (statBotNameEl) statBotNameEl.textContent = settings.botName || 'Clint XD';
    if (statActiveCommandsEl) statActiveCommandsEl.textContent = `${settings.maxCommands || 0} / ${stats?.totalCommands || 0}`;
    if (statBreakdownEl) statBreakdownEl.textContent = `${stats?.apiCommands || 0} API · ${stats?.localCommands || 0} Bot`;
    if (statTotalFeaturesEl) statTotalFeaturesEl.textContent = String(stats?.totalFeatures || 0);
  };

  const loadPremiumStatus = async () => {
    try {
      const payload = await api('/api/premium/status');
      renderPremiumState(payload);
    } catch {
      renderPremiumState({ isPremium: false });
    }
  };

  const loadBotSettings = async () => {
    try {
      const payload = await api('/api/bot/settings');
      renderBotSettings(payload.settings, payload.stats, payload.premium);
    } catch (error) {
      setSettingsStatus(error.message || 'Gagal memuat pengaturan bot.', true);
    }
  };

  settingsForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    setSettingsStatus('Menyimpan pengaturan bot...');
    if (saveSettingsBtn) saveSettingsBtn.disabled = true;

    try {
      const body = {
        botName: (botNameInput?.value || '').trim(),
        ownerName: (ownerNameInput?.value || '').trim(),
        ownerNumber: (ownerNumberInput?.value || '').trim(),
        tagline: (taglineInput?.value || '').trim(),
        maxCommands: Number(maxCommandsInput?.value),
        prefix: prefixSelect?.value || '.v',
        botMode: modeSelect?.value || 'public',
        autoReply: Boolean(autoReplyInput?.checked)
      };
      if (currentIsPremium && whitelistInput) {
        body.whitelistGroups = whitelistInput.value;
      }
      const payload = await api('/api/bot/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      renderBotSettings(payload.settings, payload.stats, payload.premium);
      await syncBotSettingsDb(payload.settings);
      await loadMenu();
      setSettingsStatus('Pengaturan bot berhasil disimpan.');
    } catch (error) {
      setSettingsStatus(error.message || 'Gagal menyimpan pengaturan.', true);
    } finally {
      if (saveSettingsBtn) saveSettingsBtn.disabled = false;
    }
  });

  resetSettingsBtn?.addEventListener('click', async () => {
    setSettingsStatus('Mengembalikan pengaturan default...');
    if (resetSettingsBtn) resetSettingsBtn.disabled = true;
    try {
      const payload = await api('/api/bot/settings/reset', { method: 'POST' });
      renderBotSettings(payload.settings, payload.stats, payload.premium);
      await syncBotSettingsDb(payload.settings);
      await loadMenu();
      setSettingsStatus('Pengaturan dikembalikan ke default.');
    } catch (error) {
      setSettingsStatus(error.message || 'Gagal mereset pengaturan.', true);
    } finally {
      if (resetSettingsBtn) resetSettingsBtn.disabled = false;
    }
  });

  /* Auth & Init ------------------------------------------------------------- */
  const resolveAuth = async () => {
    if (!supabaseConfigured) return null;
    supabaseClient = createClient(config.url, config.anonKey, {
      auth: { detectSessionInUrl: true, persistSession: true, autoRefreshToken: true }
    });

    const urlParams = new URLSearchParams(window.location.search);
    const code = urlParams.get('code');
    const hasAuthHash = /access_token=|refresh_token=|error=/.test(window.location.hash || '');

    let sessionData = await new Promise((resolve) => {
      let settled = false;
      const done = (session) => {
        if (settled) return;
        settled = true;
        subscription?.unsubscribe();
        resolve(session || null);
      };

      const {
        data: { subscription }
      } = supabaseClient.auth.onAuthStateChange((event, session) => {
        if (session && (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) {
          done(session);
        }
      });

      const poll = async () => {
        const maxAttempts = code || hasAuthHash ? 25 : 10;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          if (settled) return;
          const { data } = await supabaseClient.auth.getSession();
          if (data?.session) {
            done(data.session);
            return;
          }
          if (attempt === 0 && code) {
            const { data: exchanged } = await supabaseClient.auth.exchangeCodeForSession(code).catch(() => ({ data: null }));
            if (exchanged?.session) {
              done(exchanged.session);
              return;
            }
          }
          await new Promise((r) => setTimeout(r, 150));
        }
        done(null);
      };

      poll().catch(() => done(null));
    });

    if (!sessionData) return null;

    const expiresAtMs = Number(sessionData.expires_at || 0) * 1000;
    if (expiresAtMs && expiresAtMs < Date.now() + 60000) {
      const { data: refreshed, error: refreshError } = await supabaseClient.auth.refreshSession();
      if (refreshError || !refreshed?.session?.access_token) {
        await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
        return null;
      }
      sessionData = refreshed.session;
    }

    const { data: verifiedUser, error: userError } = await supabaseClient.auth.getUser(sessionData.access_token);
    if (userError || !verifiedUser?.user) {
      const { data: refreshed } = await supabaseClient.auth.refreshSession();
      if (!refreshed?.session?.access_token) {
        await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
        return null;
      }
      sessionData = refreshed.session;
    }

    if (code || hasAuthHash) {
      const cleanHash = window.location.hash === '#settings' ? '#settings' : '#home';
      history.replaceState(null, '', `${window.location.pathname}${cleanHash}`);
    }

    authToken = sessionData.access_token;
    supabaseClient.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'SIGNED_OUT') {
        redirectLogin(false);
        return;
      }
      if (nextSession?.access_token) authToken = nextSession.access_token;
    });
    return sessionData.user;
  };

  const init = async () => {
    if (window.location.protocol === 'file:') {
      redirectLogin(false);
      return;
    }

    initProfileDropdown();

    const user = await resolveAuth();
    if (!user) {
      await redirectLogin(true);
      return;
    }

    initBottomTabs();

    try {
      if (sessionStorage.getItem('clint_after_login') === 'plan') {
        sessionStorage.removeItem('clint_after_login');
        window.location.replace('/?paket=plan');
        return;
      }
    } catch {
      /* ignore storage errors */
    }

    currentUser = user;
    renderUser(user);
    syncProfileDb(user).then((profileRow) => {
      if (profileRow) renderUser(user, profileRow);
    });

    refreshWa();
    loadMenu();
    loadPremiumStatus();
    loadBotSettings();
  };

  $('[data-logout]')?.addEventListener('click', async () => {
    setProfileOpen(false);
    if (supabaseClient) {
      await supabaseClient.auth.signOut().catch(() => {});
    }
    window.location.replace('/login');
  });

  connectBtn?.addEventListener('click', async () => {
    setWaError('');
    connectBtn.disabled = true;
    try {
      const next = await api('/api/wa/connect', { method: 'POST' });
      renderWa(next);
      window.clearTimeout(waTimer);
      refreshWa();
    } catch (error) {
      setWaError(error.message);
      connectBtn.disabled = false;
    }
  });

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
      const next = await api('/api/wa/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ number })
      });
      renderWa(next);
      window.clearTimeout(waTimer);
      refreshWa();
    } catch (error) {
      setWaError(error.message);
    } finally {
      pairingBusy = false;
      if (pairBtn) pairBtn.disabled = false;
    }
  };

  pairBtn?.addEventListener('click', requestPairing);
  pairNumberEl?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') requestPairing();
  });

  logoutBtn?.addEventListener('click', async () => {
    setWaError('');
    logoutBtn.disabled = true;
    try {
      const next = await api('/api/wa/logout', { method: 'POST' });
      renderWa(next);
      window.clearTimeout(waTimer);
      refreshWa();
    } catch (error) {
      setWaError(error.message);
      logoutBtn.disabled = false;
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

  window.addEventListener('beforeunload', () => window.clearTimeout(waTimer));

  init().catch((error) => {
    console.error('[Clint XD Dashboard]', error);
    setWaError('Gagal memuat dashboard. Silakan muat ulang halaman.');
  });
})();
