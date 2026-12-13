(() => {
  'use strict';

  const config = window.SORA_SUPABASE || {};
  const createClient = window.supabase?.createClient;
  const status = document.querySelector('[data-login-status]');
  const googleButton = document.querySelector('[data-login-google]');
  const configured = Boolean(config.url && config.anonKey && createClient) && window.location.protocol !== 'file:';

  const setStatus = (message) => {
    if (status) status.textContent = message || '';
  };

  if (!configured) {
    if (googleButton) {
      googleButton.disabled = true;
      googleButton.setAttribute('aria-disabled', 'true');
    }
    setStatus(
      window.location.protocol === 'file:'
        ? 'Login memerlukan server lokal atau hosting, bukan file://.'
        : 'Login belum dikonfigurasi oleh pemilik situs.'
    );
    return;
  }

  const client = createClient(config.url, config.anonKey, {
    auth: { detectSessionInUrl: true, persistSession: true, autoRefreshToken: true }
  });

  client.auth
    .getSession()
    .then(({ data }) => {
      if (data.session) window.location.replace('dashboard.html');
    })
    .catch(() => setStatus('Sesi tidak dapat dibaca.'));

  googleButton?.addEventListener('click', async () => {
    setStatus('Mengalihkan ke Google...');
    const redirectTo = new URL('dashboard.html', window.location.href).href;
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo }
    });
    if (error) setStatus(`Gagal memulai login: ${error.message}`);
  });
})();
