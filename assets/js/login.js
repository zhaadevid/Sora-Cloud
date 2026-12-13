(() => {
  'use strict';

  const config = window.SORA_SUPABASE || {};
  const createClient = window.supabase?.createClient;
  const supabaseConfigured = Boolean(config.url && config.anonKey && createClient) && window.location.protocol !== 'file:';

  const googleButton = document.querySelector('[data-login-google]');
  const statusEl = document.querySelector('[data-login-status]');

  let supabaseClient = null;
  let redirecting = false;

  const setStatus = (message, isError = false) => {
    if (!statusEl) return;
    statusEl.textContent = message || '';
    statusEl.classList.toggle('is-error', Boolean(isError));
  };

  const getNextTarget = () => {
    let nextTarget = '/dashboard';
    try {
      if (sessionStorage.getItem('clint_after_login') === 'plan') {
        sessionStorage.removeItem('clint_after_login');
        nextTarget = '/?paket=plan';
      }
    } catch {
      /* ignore storage errors */
    }
    return nextTarget;
  };

  const redirectToApp = () => {
    if (redirecting) return;
    redirecting = true;
    window.location.replace(getNextTarget());
  };

  const readAuthErrorFromUrl = () => {
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    return (
      searchParams.get('error_description') ||
      hashParams.get('error_description') ||
      searchParams.get('error') ||
      hashParams.get('error') ||
      ''
    );
  };

  const validateAndRedirect = async (session) => {
    if (!session?.access_token || !supabaseClient || redirecting) return false;
    let activeSession = session;

    const expiresAtMs = Number(activeSession.expires_at || 0) * 1000;
    if (expiresAtMs && expiresAtMs < Date.now() + 60000) {
      const { data: refreshed, error: refreshError } = await supabaseClient.auth.refreshSession();
      if (refreshError || !refreshed?.session?.access_token) {
        await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
        return false;
      }
      activeSession = refreshed.session;
    }

    const { data: userData, error: userError } = await supabaseClient.auth.getUser(activeSession.access_token);
    if (userError || !userData?.user) {
      await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
      return false;
    }

    redirectToApp();
    return true;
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

    const urlError = readAuthErrorFromUrl();
    if (urlError) {
      setStatus(`Login gagal: ${urlError}`, true);
    }

    supabaseClient = createClient(config.url, config.anonKey, {
      auth: { detectSessionInUrl: true, persistSession: true, autoRefreshToken: true }
    });

    supabaseClient.auth.onAuthStateChange((event, session) => {
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session) {
        validateAndRedirect(session).catch(() => {});
      }
    });

    try {
      const code = new URLSearchParams(window.location.search).get('code');
      const { data } = await supabaseClient.auth.getSession();
      if (data?.session) {
        const ok = await validateAndRedirect(data.session);
        if (ok) return;
      } else if (code) {
        const { data: exchanged, error: exchangeError } = await supabaseClient.auth.exchangeCodeForSession(code);
        if (!exchangeError && exchanged?.session) {
          await validateAndRedirect(exchanged.session);
          return;
        }
        const { data: fallback } = await supabaseClient.auth.getSession();
        if (fallback?.session) {
          await validateAndRedirect(fallback.session);
          return;
        }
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
      const redirectTo = new URL('/dashboard', window.location.origin).href;
      const inIframe = window.self !== window.top;
      const { data, error } = await supabaseClient.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          skipBrowserRedirect: inIframe,
          queryParams: { prompt: 'select_account' }
        }
      });
      if (error) {
        setStatus(`Gagal memulai login Google: ${error.message}`, true);
        googleButton.disabled = false;
        return;
      }
      if (inIframe && data?.url) {
        try {
          window.top.location.href = data.url;
          return;
        } catch {
          if (statusEl) {
            statusEl.replaceChildren();
            statusEl.classList.remove('is-error');
            const msg = document.createTextNode('Klik tautan berikut untuk melanjutkan login Google di tab baru: ');
            const link = document.createElement('a');
            link.href = data.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = 'Lanjutkan ke Google';
            link.style.textDecoration = 'underline';
            link.style.fontWeight = '600';
            statusEl.append(msg, link);
          }
          googleButton.disabled = false;
        }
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
