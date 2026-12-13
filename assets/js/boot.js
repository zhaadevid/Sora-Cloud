(() => {
  'use strict';

  document.documentElement.classList.add('js');

  const path = window.location.pathname || '/';
  const shouldResetScroll =
    path === '/' ||
    path.endsWith('/index') ||
    path.endsWith('/index.html') ||
    path.endsWith('/dashboard') ||
    path.endsWith('/dashboard.html');

  if (shouldResetScroll) {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    if (!location.hash || location.hash === '#home') window.scrollTo(0, 0);
  }

  const updateYear = () => {
    const year = String(new Date().getFullYear());
    document.querySelectorAll('[data-year]').forEach((el) => {
      el.textContent = year;
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', updateYear, { once: true });
  } else {
    updateYear();
  }
})();
