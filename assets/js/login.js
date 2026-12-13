(() => {
  'use strict';

  const config = window.SORA_SUPABASE || {};
  const createClient = window.supabase?.createClient;
  const supabaseConfigured = Boolean(config.url && config.anonKey && createClient) && window.location.protocol !== 'file:';

  const googleButton = document.querySelector('[data-login-google]');
  const statusEl = document.querySelector('[data-login-status]');

  let supabaseClient = null;

  const setStatus = (message, isError = false) => {
    if (!statusEl) return;
    statusEl.textContent = message || '';
    statusEl.classList.toggle('is-error', Boolean(isError));
  };

  const init = async () => {
    if (window.location.protocol === 'file:') {
      if (googleButton) googleButton.disabled = true;
      setStatus('Login memerlukan server aktif (npm start), bukan file://.', true);
      return;
    }

    if (!supabaseConfigured) {
      if (googleButton) googleButton.disabled = true;
      setStatus('Konfigurasi Supabase belum tersedia. Isi SUPABASE_URL dan SUPABASE_ANON_KEY.', true);
      return;
    }

    supabaseClient = createClient(config.url, config.anonKey, {
      auth: { detectSessionInUrl: true, persistSession: true, autoRefreshToken: true }
    });

    try {
      const { data } = await supabaseClient.auth.getSession();
      if (data?.session) {
        let nextTarget = 'dashboard';
        try {
          if (sessionStorage.getItem('clint_after_login') === 'plan') {
            sessionStorage.removeItem('clint_after_login');
            nextTarget = 'index?paket=plan';
          }
        } catch {
          /* ignore storage errors */
        }
        window.location.replace(nextTarget);
      }
    } catch {
      /* wait for user action */
    }
  };

  googleButton?.addEventListener('click', async () => {
    if (!supabaseClient) return;
    googleButton.disabled = true;
    setStatus('Mengalihkan ke Google...');
    try {
      const redirectTo = new URL('dashboard', window.location.href).href;
      const { error } = await supabaseClient.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          queryParams: { prompt: 'select_account' }
        }
      });
      if (error) {
        setStatus(`Gagal memulai login Google: ${error.message}`, true);
        googleButton.disabled = false;
      }
    } catch (error) {
      setStatus(error?.message || 'Gagal memulai login Google.', true);
      googleButton.disabled = false;
    }
  });

  init().catch(() => {
    setStatus('Gagal memuat layanan autentikasi Supabase.', true);
  });
})();
