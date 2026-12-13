(() => {
  'use strict';

  const data = window.ZHAA_DATA || {};
  const config = data.config || {};

  const escapeHtml = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (character) => {
      const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
      return map[character];
    });

  const FA_ICONS = {
    menu: 'fa-solid fa-bars',
    x: 'fa-solid fa-xmark',
    'chevron-down': 'fa-solid fa-chevron-down',
    'arrow-right': 'fa-solid fa-arrow-right',
    'arrow-down': 'fa-solid fa-arrow-down',
    'arrow-up-right': 'fa-solid fa-up-right-from-square',
    download: 'fa-solid fa-download',
    sparkles: 'fa-solid fa-wand-magic-sparkles',
    torii: 'fa-solid fa-torii-gate',
    sticker: 'fa-solid fa-note-sticky',
    gamepad: 'fa-solid fa-gamepad',
    users: 'fa-solid fa-users',
    search: 'fa-solid fa-magnifying-glass',
    swords: 'fa-solid fa-khanda',
    plug: 'fa-solid fa-plug',
    settings: 'fa-solid fa-gear',
    bot: 'fa-solid fa-robot',
    terminal: 'fa-solid fa-terminal',
    book: 'fa-solid fa-book-open',
    info: 'fa-solid fa-circle-info',
    message: 'fa-brands fa-whatsapp',
    github: 'fa-brands fa-github',
    copy: 'fa-solid fa-copy',
    check: 'fa-solid fa-check',
    clock: 'fa-solid fa-clock',
    database: 'fa-solid fa-database',
    layers: 'fa-solid fa-layer-group',
    zap: 'fa-solid fa-bolt',
    shield: 'fa-solid fa-shield-halved',
    globe: 'fa-solid fa-globe',
    send: 'fa-solid fa-paper-plane',
    mail: 'fa-solid fa-envelope',
    code: 'fa-solid fa-code',
    moon: 'fa-solid fa-moon',
    cloud: 'fa-solid fa-cloud',
    user: 'fa-solid fa-user'
  };

  const icon = (name, className = 'fa-icon') => {
    const classes = FA_ICONS[name] || FA_ICONS.info;
    return `<i class="${className} ${classes}" aria-hidden="true"></i>`;
  };

  const statusMeta = (status) =>
    ({
      available: { label: 'Tersedia', className: 'status-available' },
      beta: { label: 'Beta', className: 'status-beta' },
      api: { label: 'Via API', className: 'status-api' },
      local: { label: 'Bot-side', className: 'status-local' },
      planned: { label: 'Belum dipetakan', className: 'status-planned' },
      disabled: { label: 'Nonaktif', className: 'status-disabled' }
    })[status] || { label: 'Belum diketahui', className: 'status-planned' };

  window.ZHAA_UI = { escapeHtml, icon, statusMeta };

  let setMobileMenu = () => {};

  function initHeader() {
    const header = document.querySelector('[data-header]');
    if (!header) return;

    const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  function initNav() {
    const toggle = document.querySelector('[data-nav-toggle]');
    const menu = document.getElementById('mobile-menu');
    if (!toggle || !menu) return;

    const iconElement = toggle.querySelector('[data-nav-icon]');

    const setMenu = (open) => {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Tutup menu' : 'Buka menu');
      menu.hidden = !open;
      if (iconElement) {
        iconElement.classList.toggle('fa-bars', !open);
        iconElement.classList.toggle('fa-xmark', open);
      }
    };

    setMobileMenu = setMenu;
    window.ZHAA_UI.closeMobileMenu = () => setMenu(false);

    toggle.addEventListener('click', () => setMenu(menu.hidden));
    menu.querySelectorAll('a').forEach((link) => link.addEventListener('click', () => setMenu(false)));

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !menu.hidden) {
        setMenu(false);
        toggle.focus();
      }
    });

    const desktop = window.matchMedia('(min-width: 961px)');
    const onChange = (event) => {
      if (event.matches) setMenu(false);
    };
    if (typeof desktop.addEventListener === 'function') desktop.addEventListener('change', onChange);
  }

  function initConfig() {
    document.querySelectorAll('[data-version]').forEach((element) => {
      element.textContent = `v${config.version || '--'}`;
    });
    document.querySelectorAll('[data-year]').forEach((element) => {
      element.textContent = String(new Date().getFullYear());
    });
  }

  function initContacts() {
    const number = String(config.whatsappNumber || '').replace(/\D/g, '');
    const github = String(config.githubUrl || '').trim();
    const email = String(config.contactEmail || '').trim();

    const replace = (element, href, label, iconName) => {
      if (!element || !href) return;
      const link = document.createElement('a');
      link.href = href;
      link.innerHTML = `${icon(iconName)} ${escapeHtml(label)}`;
      if (/^https?:/i.test(href)) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      element.replaceWith(link);
    };

    if (number) replace(document.querySelector('[data-contact-whatsapp]'), `https://wa.me/${number}`, 'WhatsApp', 'message');
    if (/^https?:\/\//i.test(github)) replace(document.querySelector('[data-contact-github]'), github, 'GitHub', 'github');
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      replace(document.querySelector('[data-contact-email]'), `mailto:${email}`, 'Email', 'mail');
    }
  }

  function initAccordions() {
    document.querySelectorAll('[data-accordion]').forEach((accordion) => {
      const triggers = Array.from(accordion.querySelectorAll('.accordion-trigger'));

      const setState = (trigger, open) => {
        const panel = document.getElementById(trigger.getAttribute('aria-controls'));
        trigger.setAttribute('aria-expanded', String(open));
        if (!panel) return;
        panel.hidden = !open;
        panel.classList.remove('is-opening');
        if (open) {
          void panel.offsetWidth;
          panel.classList.add('is-opening');
        }
      };

      triggers.forEach((trigger) => {
        trigger.addEventListener('click', () => {
          const isOpen = trigger.getAttribute('aria-expanded') === 'true';
          triggers.forEach((other) => {
            if (other !== trigger) setState(other, false);
          });
          setState(trigger, !isOpen);
        });
      });
    });
  }

  function initClearButtons() {
    document.querySelectorAll('[data-clear]').forEach((button) => {
      const input = document.getElementById(button.dataset.clear);
      if (!input) return;

      const sync = () => {
        button.hidden = input.value.length === 0;
      };

      input.addEventListener('input', sync);
      button.addEventListener('click', () => {
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
      });
      sync();
    });
  }

  function initReveal() {
    const items = Array.from(document.querySelectorAll('.reveal'));
    if (!items.length) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!('IntersectionObserver' in window) || reducedMotion) {
      items.forEach((item) => item.classList.add('is-visible'));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.06, rootMargin: '0px 0px -36px 0px' }
    );

    items.forEach((item) => observer.observe(item));
  }

  async function initStatus() {
    const label = document.querySelector('[data-bot-status]');
    const dot = document.querySelector('[data-bot-status-dot]');
    if (!label || !dot) return;

    const apply = (online, detail) => {
      label.textContent = online ? 'Online' : 'Offline';
      dot.classList.toggle('is-online', online);
      dot.classList.toggle('is-offline', !online);
      if (detail) {
        label.title = detail;
        dot.title = detail;
      }
    };

    if (window.location.protocol === 'file:') {
      apply(false, 'API status memerlukan server aktif (npm start).');
      return;
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 3500);

    try {
      const response = await fetch('/api/status', {
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) throw new Error('Status API tidak tersedia');
      const status = await response.json();
      apply(status.online === true, status.detail || '');
    } catch {
      apply(false, 'API status tidak tersedia. Jalankan server lokal untuk integrasi status bot.');
    } finally {
      window.clearTimeout(timeout);
    }
  }

  const tasks = [initHeader, initNav, initConfig, initContacts, initAccordions, initClearButtons, initReveal, initStatus];

  tasks.forEach((task) => {
    try {
      task();
    } catch (error) {
      console.error('[Clint XD]', error);
    }
  });
})();
