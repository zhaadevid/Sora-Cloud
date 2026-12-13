(() => {
  'use strict';

  const config = window.SORA_SUPABASE || {};
  const createClient = window.supabase?.createClient;
  const supabaseConfigured = Boolean(config.url && config.anonKey && createClient) && window.location.protocol !== 'file:';

  const modal = document.querySelector('[data-paket-modal]');
  if (!modal) return;

  const openTriggers = Array.from(document.querySelectorAll('[data-open-paket]'));
  const closeBtn = modal.querySelector('[data-paket-close]');
  const backBtn = modal.querySelector('[data-paket-back]');
  const eyebrowEl = modal.querySelector('[data-paket-eyebrow]');
  const titleEl = modal.querySelector('[data-paket-title]');
  const plansView = modal.querySelector('[data-paket-view="plans"]');
  const paymentView = modal.querySelector('[data-paket-view="payment"]');
  const selectPlanBtn = modal.querySelector('[data-select-plan]');

  const priceEl = modal.querySelector('[data-pay-price]');
  const orderIdEl = modal.querySelector('[data-pay-order-id]');
  const badgeEl = modal.querySelector('[data-pay-badge]');
  const stageEl = modal.querySelector('[data-pay-stage]');

  let supabaseClient = null;
  let pollTimer = null;
  let activeOrder = null;
  let checkingStatus = false;

  const formatRupiah = (amount) => {
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) return '-';
    return `Rp ${num.toLocaleString('id-ID')}`;
  };

  const isSafeQrSrc = (value) => {
    const str = String(value || '').trim();
    return /^https:\/\//i.test(str) || /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(str);
  };

  const isSafeHttpsUrl = (value) => /^https:\/\//i.test(String(value || '').trim());

  const stopPolling = () => {
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const getSupabase = () => {
    if (!supabaseClient && supabaseConfigured) {
      supabaseClient = createClient(config.url, config.anonKey, {
        auth: { detectSessionInUrl: true, persistSession: true, autoRefreshToken: true }
      });
    }
    return supabaseClient;
  };

  const getSessionToken = async (forceRefresh = false) => {
    const client = getSupabase();
    if (!client) return '';
    try {
      if (!forceRefresh) {
        const { data } = await client.auth.getSession();
        const session = data?.session;
        if (session?.access_token) {
          const expiresAtMs = Number(session.expires_at || 0) * 1000;
          if (!expiresAtMs || expiresAtMs >= Date.now() + 60000) {
            return session.access_token;
          }
        }
      }
      const { data: refreshed, error } = await client.auth.refreshSession();
      if (error || !refreshed?.session?.access_token) return '';
      return refreshed.session.access_token;
    } catch {
      return '';
    }
  };

  const setView = (viewName) => {
    const isPayment = viewName === 'payment';
    if (plansView) plansView.hidden = isPayment;
    if (paymentView) paymentView.hidden = !isPayment;
    if (backBtn) backBtn.hidden = !isPayment;
    if (eyebrowEl) eyebrowEl.textContent = isPayment ? 'Pembayaran' : 'Pilihan Paket';
    if (titleEl) titleEl.textContent = isPayment ? 'Confirm Payment' : 'Pilih Paket Clint XD';
    if (!isPayment) stopPolling();
  };

  const setBadge = (text, tone = 'pending') => {
    if (!badgeEl) return;
    badgeEl.textContent = text;
    badgeEl.classList.remove('is-success', 'is-error', 'is-pending');
    badgeEl.classList.add(`is-${tone}`);
  };

  const closeModal = () => {
    modal.hidden = true;
    document.body.classList.remove('is-modal-open');
    stopPolling();
  };

  const openModal = (initialView = 'plans') => {
    modal.hidden = false;
    document.body.classList.add('is-modal-open');
    if (initialView === 'payment') {
      startPlanPayment();
    } else {
      setView('plans');
    }
  };

  const renderLoginPrompt = () => {
    if (!stageEl) return;
    if (priceEl) priceEl.textContent = 'Rp 5.000';
    if (orderIdEl) orderIdEl.textContent = 'Menunggu Login';
    setBadge('Login Diperlukan', 'pending');

    stageEl.replaceChildren();
    const box = document.createElement('div');
    box.className = 'payment-state-box';

    const icon = document.createElement('i');
    icon.className = 'fa-icon fa-brands fa-google';
    icon.setAttribute('aria-hidden', 'true');

    const heading = document.createElement('strong');
    heading.textContent = 'Masuk dengan Google terlebih dahulu';

    const desc = document.createElement('p');
    desc.textContent = 'Order ID (CLN-XXXXX) dan status Paket Plan akan disimpan ke akun Google Anda di database.';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = 'Masuk dengan Google';
    btn.addEventListener('click', () => {
      try {
        sessionStorage.setItem('clint_after_login', 'plan');
      } catch {
        /* ignore storage errors */
      }
      window.location.assign('/login');
    });

    box.append(icon, heading, desc, btn);
    stageEl.appendChild(box);
  };

  const renderLoading = (message) => {
    if (!stageEl) return;
    setBadge('Memproses', 'pending');
    stageEl.replaceChildren();
    const box = document.createElement('div');
    box.className = 'payment-state-box';
    const spinner = document.createElement('i');
    spinner.className = 'fa-icon fa-solid fa-spinner fa-spin';
    spinner.setAttribute('aria-hidden', 'true');
    const text = document.createElement('p');
    text.textContent = message;
    box.append(spinner, text);
    stageEl.appendChild(box);
  };

  const renderError = (message, showRetry = true) => {
    if (!stageEl) return;
    setBadge('Gagal', 'error');
    stageEl.replaceChildren();
    const box = document.createElement('div');
    box.className = 'payment-state-box is-error';

    const icon = document.createElement('i');
    icon.className = 'fa-icon fa-solid fa-triangle-exclamation';
    icon.setAttribute('aria-hidden', 'true');

    const title = document.createElement('strong');
    title.textContent = 'QRIS belum dapat dibuat';

    const desc = document.createElement('p');
    desc.textContent = message;

    box.append(icon, title, desc);

    if (showRetry) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-outline btn-sm';
      btn.textContent = 'Coba Lagi';
      btn.addEventListener('click', () => startPlanPayment());
      box.appendChild(btn);
    }

    stageEl.appendChild(box);
  };

  const renderActiveSuccess = (info = {}) => {
    stopPolling();
    if (priceEl) priceEl.textContent = formatRupiah(info.totalAmount || activeOrder?.totalAmount || 5000);
    if (orderIdEl) orderIdEl.textContent = info.orderId || activeOrder?.orderId || 'AKTIF';
    setBadge('Plan Aktif', 'success');

    if (!stageEl) return;
    stageEl.replaceChildren();

    const box = document.createElement('div');
    box.className = 'payment-state-box is-success';

    const icon = document.createElement('i');
    icon.className = 'fa-icon fa-solid fa-circle-check';
    icon.setAttribute('aria-hidden', 'true');

    const title = document.createElement('strong');
    title.textContent = 'Pembayaran Berhasil · Paket Plan Aktif';

    const expiresText = info.expiresAt ? `Berlaku hingga ${new Date(info.expiresAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}.` : 'Paket Plan telah aktif di server.';
    const desc = document.createElement('p');
    desc.textContent = `${expiresText} Semua iklan dihapus dan fitur Whitelist Grup kini terbuka di Dashboard Settings.`;

    const dashLink = document.createElement('a');
    dashLink.className = 'btn btn-primary btn-sm';
    dashLink.href = 'dashboard#settings';
    dashLink.textContent = 'Buka Dashboard & Atur Whitelist';

    box.append(icon, title, desc, dashLink);
    stageEl.appendChild(box);
  };

  const renderQrisOrder = (order, statusMessage = '') => {
    if (!stageEl) return;
    activeOrder = order;

    const baseAmount = Number(order.amount || 5000);
    const totalAmount = Number(order.totalAmount || baseAmount);
    if (priceEl) {
      priceEl.textContent =
        totalAmount !== baseAmount
          ? `${formatRupiah(totalAmount)} (Nominal ${formatRupiah(baseAmount)})`
          : formatRupiah(totalAmount);
    }
    if (orderIdEl) orderIdEl.textContent = order.orderId || '-';
    setBadge('Menunggu Pembayaran', 'pending');

    stageEl.replaceChildren();
    const wrap = document.createElement('div');
    wrap.className = 'payment-qris-wrap';

    const qrSource = isSafeQrSrc(order.qrUrl) ? order.qrUrl : isSafeQrSrc(order.qrisImage) ? order.qrisImage : '';
    if (qrSource) {
      const frame = document.createElement('div');
      frame.className = 'payment-qr-frame';
      const img = document.createElement('img');
      img.src = qrSource;
      img.alt = `QRIS Pembayaran ${order.orderId}`;
      img.loading = 'eager';
      frame.appendChild(img);
      wrap.appendChild(frame);
    }

    const hint = document.createElement('p');
    hint.className = 'payment-qris-note';
    const expiry = order.expiredAt ? new Date(order.expiredAt).toLocaleString('id-ID') : '';
    hint.textContent = `Scan QRIS melalui Dana, OVO, GoPay, ShopeePay, atau Mobile Banking sesuai nominal ${formatRupiah(totalAmount)}.${expiry ? ` Berlaku sampai ${expiry}.` : ''}`;
    wrap.appendChild(hint);

    const feedback = document.createElement('p');
    feedback.className = 'payment-check-note';
    feedback.setAttribute('aria-live', 'polite');
    if (statusMessage) feedback.textContent = statusMessage;
    wrap.appendChild(feedback);

    const actions = document.createElement('div');
    actions.className = 'payment-qris-actions';

    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'btn btn-primary btn-sm';
    checkBtn.textContent = 'Cek Status Pembayaran';
    checkBtn.addEventListener('click', () => checkCurrentOrderStatus(feedback, checkBtn));
    actions.appendChild(checkBtn);

    if (isSafeHttpsUrl(order.paymentUrl)) {
      const extLink = document.createElement('a');
      extLink.className = 'btn btn-outline btn-sm';
      extLink.href = order.paymentUrl;
      extLink.target = '_blank';
      extLink.rel = 'noopener noreferrer';
      extLink.textContent = 'Buka Halaman QRIS';
      actions.appendChild(extLink);
    }

    wrap.appendChild(actions);
    stageEl.appendChild(wrap);
  };

  const checkCurrentOrderStatus = async (feedbackEl, buttonEl) => {
    if (!activeOrder?.orderId || checkingStatus) return;
    const token = await getSessionToken();
    if (!token) {
      renderLoginPrompt();
      return;
    }

    checkingStatus = true;
    if (buttonEl) buttonEl.disabled = true;
    if (feedbackEl) feedbackEl.textContent = 'Memeriksa pembayaran ke server BuatQris...';

    try {
      const response = await fetch(`/api/payments/status?orderId=${encodeURIComponent(activeOrder.orderId)}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) {
        stopPolling();
        renderLoginPrompt();
        return;
      }
      if (!response.ok) {
        if (feedbackEl) {
          feedbackEl.textContent = payload?.error || `Status belum berubah (${response.status}).`;
        }
        return;
      }

      if (payload.paid || payload.order?.status === 'success') {
        renderActiveSuccess({
          orderId: payload.order?.orderId || activeOrder.orderId,
          totalAmount: payload.order?.totalAmount || activeOrder.totalAmount,
          expiresAt: payload.premium?.expiresAt
        });
        return;
      }

      if (payload.order?.status === 'expired' || payload.order?.status === 'failed') {
        stopPolling();
        renderError(`Pembayaran ${activeOrder.orderId} berstatus ${payload.order.status}. Buat transaksi baru untuk melanjutkan.`);
        return;
      }

      if (feedbackEl) {
        feedbackEl.textContent = 'Pembayaran masih menunggu konfirmasi. Silakan selesaikan scan QRIS lalu cek kembali.';
      }
    } catch {
      if (feedbackEl) feedbackEl.textContent = 'Gagal menghubungi server pengecekan pembayaran.';
    } finally {
      checkingStatus = false;
      if (buttonEl) buttonEl.disabled = false;
    }
  };

  const startPolling = () => {
    stopPolling();
    pollTimer = window.setInterval(() => {
      if (modal.hidden || paymentView?.hidden || !activeOrder?.orderId) {
        stopPolling();
        return;
      }
      const feedbackEl = stageEl?.querySelector('.payment-check-note');
      const checkBtn = stageEl?.querySelector('.payment-qris-actions .btn-primary');
      checkCurrentOrderStatus(feedbackEl, checkBtn);
    }, 22000);
  };

  const startPlanPayment = async () => {
    setView('payment');
    stopPolling();

    const token = await getSessionToken();
    if (!token) {
      renderLoginPrompt();
      return;
    }

    if (priceEl) priceEl.textContent = '-';
    if (orderIdEl) orderIdEl.textContent = '-';
    renderLoading('Memeriksa status paket & menyiapkan QRIS dari buatqris.site...');

    try {
      const premRes = await fetch('/api/premium/status', {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      const premData = await premRes.json().catch(() => ({}));
      if (premRes.ok && premData.isPremium) {
        renderActiveSuccess({
          orderId: premData.subscription?.orderId || 'AKTIF',
          totalAmount: 5000,
          expiresAt: premData.expiresAt
        });
        return;
      }
    } catch {
      /* continue to create order */
    }

    try {
      const response = await fetch('/api/payments/create', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json'
        }
      });
      const payload = await response.json().catch(() => ({}));

      if (response.status === 401) {
        renderLoginPrompt();
        return;
      }

      if (!response.ok || !payload?.order) {
        renderError(payload?.error || 'Gateway pembayaran BuatQris belum tersedia di server.');
        return;
      }

      renderQrisOrder(payload.order);
      startPolling();
    } catch {
      renderError('Tidak dapat terhubung ke server pembayaran.');
    }
  };

  openTriggers.forEach((btn) => {
    btn.addEventListener('click', () => openModal('plans'));
  });

  selectPlanBtn?.addEventListener('click', () => startPlanPayment());
  backBtn?.addEventListener('click', () => setView('plans'));
  closeBtn?.addEventListener('click', () => closeModal());

  modal.addEventListener('click', (event) => {
    if (event.target === modal) closeModal();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !modal.hidden) {
      closeModal();
    }
  });

  const params = new URLSearchParams(window.location.search);
  const paketParam = params.get('paket');
  if (paketParam === 'plan' || paketParam === 'plans') {
    if (window.history?.replaceState) {
      const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
      window.history.replaceState(null, '', cleanUrl);
    }
    openModal(paketParam === 'plan' ? 'payment' : 'plans');
  }
})();
