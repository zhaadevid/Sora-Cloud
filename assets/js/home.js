(() => {
  'use strict';

  const data = window.ZHAA_DATA || {};
  const features = Array.isArray(data.features) ? data.features : [];
  const commands = Array.isArray(data.commands) ? data.commands : [];
  const ui = window.ZHAA_UI || {};
  const escapeHtml = ui.escapeHtml || ((value) => String(value ?? ''));
  const icon = ui.icon || (() => '');
  const statusMeta = ui.statusMeta || (() => ({ label: 'Belum diketahui', className: 'status-planned' }));
  const COMMAND_PAGE_SIZE = 12;

  const byId = (id) => document.getElementById(id);

  const setText = (selector, value) => {
    document.querySelectorAll(selector).forEach((element) => {
      element.textContent = String(value);
    });
  };

  const highlight = (text, query) => {
    const needle = String(query || '').trim();
    if (!needle) return escapeHtml(text);

    const source = String(text);
    const lowerSource = source.toLowerCase();
    const lowerNeedle = needle.toLowerCase();
    let result = '';
    let cursor = 0;
    let position = lowerSource.indexOf(lowerNeedle, cursor);

    while (position !== -1) {
      result += escapeHtml(source.slice(cursor, position));
      result += `<mark>${escapeHtml(source.slice(position, position + needle.length))}</mark>`;
      cursor = position + needle.length;
      position = lowerSource.indexOf(lowerNeedle, cursor);
    }

    return result + escapeHtml(source.slice(cursor));
  };

  const totalFeatureCount = features.reduce(
    (sum, category) => sum + (Array.isArray(category.features) ? category.features.length : 0),
    0
  );

  setText('[data-total-features]', totalFeatureCount);
  setText('[data-total-commands]', commands.length);

  /* Features ---------------------------------------------------------------- */
  const featureGrid = byId('feature-grid');
  const featureFilters = byId('feature-filters');
  const featureResults = byId('feature-results');
  const featureSearch = byId('feature-search');
  const featureState = { query: '', category: 'Semua' };

  const syncFeatureChips = () => {
    if (!featureFilters) return;
    featureFilters.querySelectorAll('.chip').forEach((chip) => {
      chip.setAttribute('aria-pressed', String(chip.dataset.value === featureState.category));
    });
  };

  const renderFeatureChips = () => {
    if (!featureFilters) return;
    const chips = [
      `<button class="chip" type="button" data-value="Semua" aria-pressed="true">Semua <span class="chip-count">${totalFeatureCount}</span></button>`,
      ...features.map(
        (category) =>
          `<button class="chip" type="button" data-value="${escapeHtml(category.name)}" aria-pressed="false">${escapeHtml(category.name)} <span class="chip-count">${category.features.length}</span></button>`
      )
    ];
    featureFilters.innerHTML = chips.join('');
    syncFeatureChips();
  };

  const filteredFeatures = () => {
    const query = featureState.query.trim().toLowerCase();
    return features
      .map((category, index) => {
        if (featureState.category !== 'Semua' && category.name !== featureState.category) return null;

        const nameHit = category.name.toLowerCase().includes(query);
        const descriptionHit = category.description.toLowerCase().includes(query);
        const featureHits = category.features.filter((feature) => feature.toLowerCase().includes(query));

        if (query && !nameHit && !descriptionHit && featureHits.length === 0) return null;

        return {
          category,
          index,
          shownFeatures: query && !nameHit && !descriptionHit ? featureHits : category.features
        };
      })
      .filter(Boolean);
  };

  const renderFeatures = () => {
    if (!featureGrid) return;

    if (!features.length) {
      featureGrid.innerHTML = `<div class="empty-state">${icon('database')}<strong>Data fitur belum tersedia</strong><p>Jalankan <code>npm run build:data</code> untuk membuat bundel data dari konfigurasi JSON.</p></div>`;
      if (featureResults) featureResults.textContent = 'Data fitur belum tersedia.';
      return;
    }

    const matches = filteredFeatures();
    const query = featureState.query.trim();

    featureGrid.innerHTML = matches.length
      ? matches
          .map(({ category, index, shownFeatures }) => {
            const isPartial = query && shownFeatures.length !== category.features.length;
            const countLabel = isPartial
              ? `${shownFeatures.length} / ${category.features.length} fitur`
              : `${category.features.length} fitur`;

            return `<article class="feature-card">
              <div class="feature-card-head">
                <span class="feature-icon">${icon(category.icon)}</span>
                <span class="feature-count">${countLabel}</span>
              </div>
              <h3 class="feature-title">${escapeHtml(category.name)}</h3>
              <p class="feature-desc">${escapeHtml(category.description)}</p>
              <ul class="feature-list">
                ${shownFeatures.map((feature) => `<li>${highlight(feature, query)}</li>`).join('')}
              </ul>
              <div class="feature-footer">
                <a class="text-link" href="#commands" data-command-filter="${escapeHtml(category.name)}">
                  View Commands
                  ${icon('arrow-right')}
                </a>
                <span class="feature-index">${String(index + 1).padStart(2, '0')}</span>
              </div>
            </article>`;
          })
          .join('')
      : `<div class="empty-state">${icon('search')}<strong>Tidak ada fitur yang cocok</strong><p>Coba kata kunci lain atau reset filter kategori.</p><button class="btn btn-outline btn-sm" type="button" data-reset-feature>Reset filter</button></div>`;

    if (featureResults) {
      const shown = matches.reduce((sum, match) => sum + match.shownFeatures.length, 0);
      featureResults.textContent = matches.length
        ? `Menampilkan ${matches.length} kategori - ${shown} fitur`
        : `Tidak ada hasil${query ? ` untuk "${query}"` : ''}.`;
    }
  };

  if (featureFilters) {
    featureFilters.addEventListener('click', (event) => {
      const chip = event.target.closest('.chip');
      if (!chip) return;
      featureState.category = chip.dataset.value || 'Semua';
      syncFeatureChips();
      renderFeatures();
    });
  }

  if (featureSearch) {
    featureSearch.addEventListener('input', () => {
      featureState.query = featureSearch.value;
      renderFeatures();
    });
  }

  if (featureGrid) {
    featureGrid.addEventListener('click', (event) => {
      if (event.target.closest('[data-reset-feature]')) {
        featureState.query = '';
        featureState.category = 'Semua';
        if (featureSearch) {
          featureSearch.value = '';
          const clear = document.querySelector('[data-clear="feature-search"]');
          if (clear) clear.hidden = true;
        }
        syncFeatureChips();
        renderFeatures();
        return;
      }

      const commandLink = event.target.closest('[data-command-filter]');
      if (commandLink) setCommandCategory(commandLink.dataset.commandFilter, true);
    });
  }

  /* Commands ---------------------------------------------------------------- */
  const commandGrid = byId('command-grid');
  const commandFilters = byId('command-filters');
  const commandResults = byId('command-results');
  const commandSearch = byId('command-search');
  const commandMore = byId('command-more');
  const commandLegend = byId('command-legend');
  const commandState = { query: '', category: 'Semua', visible: COMMAND_PAGE_SIZE };

  const commandCategoryOrder = features
    .map((category) => category.name)
    .filter((name) => commands.some((command) => command.category === name));
  commands.forEach((command) => {
    if (!commandCategoryOrder.includes(command.category)) commandCategoryOrder.push(command.category);
  });

  const syncCommandChips = () => {
    if (!commandFilters) return;
    commandFilters.querySelectorAll('.chip').forEach((chip) => {
      chip.setAttribute('aria-pressed', String(chip.dataset.value === commandState.category));
    });
  };

  const renderCommandChips = () => {
    if (!commandFilters) return;
    const chips = [
      `<button class="chip" type="button" data-value="Semua" aria-pressed="true">Semua <span class="chip-count">${commands.length}</span></button>`,
      ...commandCategoryOrder.map((name) => {
        const count = commands.filter((command) => command.category === name).length;
        return `<button class="chip" type="button" data-value="${escapeHtml(name)}" aria-pressed="false">${escapeHtml(name)} <span class="chip-count">${count}</span></button>`;
      })
    ];
    commandFilters.innerHTML = chips.join('');
    syncCommandChips();
  };

  const filteredCommands = () => {
    const query = commandState.query.trim().toLowerCase();
    return commands.filter((command) => {
      if (commandState.category !== 'Semua' && command.category !== commandState.category) return false;
      if (!query) return true;
      return [command.name, command.category, command.description, command.usage, command.api?.path]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    });
  };

  const renderCommands = () => {
    if (!commandGrid) return;
    const matches = filteredCommands();
    const visible = matches.slice(0, commandState.visible);

    commandGrid.innerHTML = visible.length
      ? visible
          .map((command) => {
            const meta = statusMeta(command.status);
            return `<article class="command-card">
              <div class="command-card-head">
                <h3 class="command-name">${escapeHtml(command.name)}</h3>
                <span class="status-badge ${meta.className}">${meta.label}</span>
              </div>
              <div class="command-meta-line">
                <span class="command-category">${escapeHtml(command.category)}</span>${command.api ? ` · <span class="command-source">${escapeHtml(command.api.gateway ? 'gateway' : command.api.path)}</span>` : ''}
              </div>
              <p class="command-desc">${escapeHtml(command.description)}</p>
              <div class="command-usage">
                <code class="usage-text">${escapeHtml(command.usage)}</code>
                <button class="copy-btn" type="button" data-copy="${escapeHtml(command.usage)}" aria-label="Salin penggunaan ${escapeHtml(command.name)}">
                  ${icon('copy')}
                </button>
              </div>
            </article>`;
          })
          .join('')
      : `<div class="empty-state">${icon('terminal')}<strong>Tidak ada command yang cocok</strong><p>Ubah kata kunci atau pilih kategori lain.</p><button class="btn btn-outline btn-sm" type="button" data-reset-command>Reset filter</button></div>`;

    if (commandMore) commandMore.hidden = commandState.visible >= matches.length;
    if (commandResults) {
      commandResults.textContent = matches.length
        ? `Menampilkan ${Math.min(commandState.visible, matches.length)} dari ${matches.length} command`
        : 'Tidak ada command yang cocok.';
    }
  };

  const setCommandCategory = (name, resetQuery = false) => {
    commandState.category = name || 'Semua';
    commandState.visible = COMMAND_PAGE_SIZE;
    if (resetQuery) {
      commandState.query = '';
      if (commandSearch) commandSearch.value = '';
      const clear = document.querySelector('[data-clear="command-search"]');
      if (clear) clear.hidden = true;
    }
    syncCommandChips();
    renderCommands();
  };

  if (commandFilters) {
    commandFilters.addEventListener('click', (event) => {
      const chip = event.target.closest('.chip');
      if (!chip) return;
      setCommandCategory(chip.dataset.value || 'Semua');
    });
  }

  if (commandSearch) {
    commandSearch.addEventListener('input', () => {
      commandState.query = commandSearch.value;
      commandState.visible = COMMAND_PAGE_SIZE;
      renderCommands();
    });
  }

  if (commandMore) {
    commandMore.addEventListener('click', () => {
      commandState.visible += COMMAND_PAGE_SIZE;
      renderCommands();
    });
  }

  const copyText = async (text) => {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        /* fall through to the legacy path */
      }
    }

    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    area.remove();
    return copied;
  };

  if (commandGrid) {
    commandGrid.addEventListener('click', async (event) => {
      if (event.target.closest('[data-reset-command]')) {
        setCommandCategory('Semua', true);
        return;
      }

      const button = event.target.closest('[data-copy]');
      if (!button) return;

      const copied = await copyText(button.dataset.copy || '');
      if (!copied) return;

      const iconElement = button.querySelector('i');
      const originalLabel = button.getAttribute('aria-label');
      button.classList.add('is-copied');
      button.setAttribute('aria-label', 'Tersalin');
      if (iconElement) {
        iconElement.classList.remove('fa-copy');
        iconElement.classList.add('fa-check');
      }

      window.clearTimeout(button._copyTimer);
      button._copyTimer = window.setTimeout(() => {
        button.classList.remove('is-copied');
        button.setAttribute('aria-label', originalLabel || 'Salin penggunaan');
        if (iconElement) {
          iconElement.classList.remove('fa-check');
          iconElement.classList.add('fa-copy');
        }
      }, 1600);
    });
  }

  const statusCounts = { available: 0, beta: 0, api: 0, local: 0, planned: 0, disabled: 0 };
  commands.forEach((command) => {
    if (Object.prototype.hasOwnProperty.call(statusCounts, command.status)) statusCounts[command.status] += 1;
  });

  document.querySelectorAll('[data-status-count]').forEach((element) => {
    const status = element.dataset.statusCount;
    element.textContent = String(statusCounts[status] || 0);
  });

  if (commandLegend) {
    commandLegend.textContent = `Status: ${statusCounts.api} via API, ${statusCounts.local} bot-side, ${statusCounts.planned} belum dipetakan. Via API berarti command dipetakan ke endpoint API; ketersediaan upstream dapat berubah.`;
  }

  /* Cross-section shortcuts -------------------------------------------------- */
  document.querySelectorAll('[data-feature-jump]').forEach((link) => {
    link.addEventListener('click', () => {
      featureState.category = link.dataset.featureJump || 'Semua';
      featureState.query = '';
      if (featureSearch) {
        featureSearch.value = '';
        const clear = document.querySelector('[data-clear="feature-search"]');
        if (clear) clear.hidden = true;
      }
      syncFeatureChips();
      renderFeatures();
    });
  });

  renderFeatureChips();
  renderFeatures();
  renderCommandChips();
  renderCommands();

  const heroCloudsEl = byId('hero-clouds-bg');
  let heroCloudsEffect = null;
  if (heroCloudsEl && window.VANTA?.CLOUDS && window.THREE && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    try {
      heroCloudsEffect = window.VANTA.CLOUDS({
        el: heroCloudsEl,
        THREE: window.THREE,
        mouseControls: true,
        touchControls: true,
        gyroControls: false,
        minHeight: 200.0,
        minWidth: 200.0,
        skyColor: 0x68b8d7,
        cloudColor: 0xadc1de,
        cloudShadowColor: 0x183550,
        sunColor: 0xff9919,
        sunGlareColor: 0xff6633,
        sunlightColor: 0xff9933,
        speed: 1.0
      });
    } catch {
      /* fallback gradient remains active */
    }
  }
  window.addEventListener('load', () => heroCloudsEffect?.resize?.());
  window.addEventListener('resize', () => heroCloudsEffect?.resize?.());
  window.addEventListener('beforeunload', () => heroCloudsEffect?.destroy?.());
})();
