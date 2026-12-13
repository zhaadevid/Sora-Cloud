(() => {
  'use strict';

  const data = window.ZHAA_DATA || {};
  const features = Array.isArray(data.features) ? data.features : [];
  const commands = Array.isArray(data.commands) ? data.commands : [];
  const ui = window.ZHAA_UI || {};
  const escapeHtml = ui.escapeHtml || ((value) => String(value ?? ''));
  const statusMeta = ui.statusMeta || (() => ({ label: 'Belum diketahui', className: 'status-planned' }));

  const renderFeatureLists = () => {
    document.querySelectorAll('[data-doc-feature-list]').forEach((list) => {
      const category = features.find((item) => item.name === list.dataset.docFeatureList);
      if (!category) {
        list.innerHTML = '<li>Kategori tidak ditemukan pada konfigurasi data.</li>';
        return;
      }
      list.innerHTML = category.features.map((feature) => `<li>${escapeHtml(feature)}</li>`).join('');
    });
  };

  const renderCommandList = () => {
    const container = document.getElementById('doc-command-list');
    if (!container) return;

    if (!commands.length) {
      container.innerHTML = '<p>Data command belum tersedia. Jalankan <code>npm run build:data</code>.</p>';
      return;
    }

    const order = features.map((category) => category.name);
    const groups = new Map(order.map((name) => [name, []]));
    commands.forEach((command) => {
      if (!groups.has(command.category)) groups.set(command.category, []);
      groups.get(command.category).push(command);
    });

    container.innerHTML = Array.from(groups.entries())
      .filter(([, list]) => list.length)
      .map(([category, list]) => {
        const rows = list
          .map((command) => {
            const meta = statusMeta(command.status);
            return `<div class="doc-command-row">
              <div class="doc-command-main">
                <span class="cmd">${escapeHtml(command.name)}</span>
                <span class="status-badge ${meta.className}">${meta.label}</span>
                ${command.api ? `<span class="cmd-source">${escapeHtml(command.api.gateway ? 'gateway' : command.api.path)}</span>` : ''}
              </div>
              <p class="desc">${escapeHtml(command.description)}</p>
              <code class="usage">${escapeHtml(command.usage)}</code>
            </div>`;
          })
          .join('');

        return `<section class="doc-command-group">
          <h4>${escapeHtml(category)} <span class="count">${list.length} command</span></h4>
          ${rows}
        </section>`;
      })
      .join('');
  };

  const initDocsPage = () => {
    const pages = Array.from(document.querySelectorAll('[data-doc-page]'));
    if (!pages.length) return;

    const links = Array.from(document.querySelectorAll('[data-doc-link]'));
    const content = document.querySelector('.docs-content');
    const ids = new Set(pages.map((page) => page.id));
    const defaultId = pages[0].id;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const toggle = document.querySelector('[data-docs-toggle]');
    const nav = document.getElementById('docs-nav');
    const mobile = window.matchMedia('(max-width: 960px)');

    const setNav = (open) => {
      if (!nav || !toggle) return;
      nav.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
    };

    if (nav && toggle) {
      setNav(!mobile.matches);
      toggle.addEventListener('click', () => setNav(nav.hidden));
      const onViewportChange = (event) => setNav(!event.matches);
      if (typeof mobile.addEventListener === 'function') mobile.addEventListener('change', onViewportChange);
    }

    const scrollToContent = (smooth) => {
      if (!content) return;
      const offset = window.innerWidth <= 760 ? 76 : 88;
      const top = content.getBoundingClientRect().top + window.scrollY - offset;
      window.scrollTo({
        top: Math.max(top, 0),
        behavior: smooth && !reducedMotion ? 'smooth' : 'auto'
      });
    };

    const show = (id, options = {}) => {
      const { push = false, scroll = false, smooth = true } = options;
      const targetId = ids.has(id) ? id : defaultId;

      pages.forEach((page) => {
        page.hidden = page.id !== targetId;
      });

      links.forEach((link) => {
        const target = (link.getAttribute('href') || '').replace(/^#/, '');
        if (target === targetId) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      });

      if (push) history.pushState(null, '', `#${targetId}`);
      if (scroll) scrollToContent(smooth);
    };

    const initial = decodeURIComponent(location.hash.replace(/^#/, ''));
    const hasDeepLink = ids.has(initial);
    show(hasDeepLink ? initial : defaultId);
    if (hasDeepLink) window.requestAnimationFrame(() => scrollToContent(false));

    document.addEventListener('click', (event) => {
      const link = event.target.closest('a[href^="#"]');
      if (!link) return;

      const id = decodeURIComponent((link.getAttribute('href') || '').slice(1));
      if (!ids.has(id)) return;

      event.preventDefault();
      if (mobile.matches) setNav(false);

      const dialog = link.closest('dialog');
      if (dialog && typeof dialog.close === 'function') dialog.close();

      show(id, { push: true, scroll: true });
    });

    const syncFromLocation = () => {
      const id = decodeURIComponent(location.hash.replace(/^#/, ''));
      show(ids.has(id) ? id : defaultId);
    };

    window.addEventListener('hashchange', syncFromLocation);
    window.addEventListener('popstate', syncFromLocation);
  };

  renderFeatureLists();
  renderCommandList();
  try {
    initDocsPage();
  } catch (error) {
    console.error('[Clint XD]', error);
  }
})();
