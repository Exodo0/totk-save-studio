/* Presentation layer. Existing editor controls and save models remain intact. */
(() => {
  'use strict';
  const t = (...args) => window.StudioI18n.t(...args);
  const categories = {
    home: ['Resumen', 'Estado, bolsa y ubicación de Link'],
    weapons: ['Armas', 'Espadas, lanzas y sus combinaciones'],
    bows: ['Arcos y flechas', 'Equipo a distancia y munición'],
    shields: ['Escudos', 'Durabilidad, bonificaciones y combinaciones'],
    armors: ['Armaduras', 'Prendas, mejoras y colores'],
    materials: ['Materiales', 'Ingredientes, minerales y recursos'],
    food: ['Comida', 'Recetas, efectos y duración'],
    devices: ['Artefactos zonnan', 'Dispositivos de tu inventario'],
    key: ['Objetos clave', 'Objetos importantes y habilidades'],
    horses: ['Caballos', 'Compañeros, equipo y atributos'],
    master: ['Editor avanzado', 'Busca una variable para editarla'],
  };
  const categoryKeys = {home:'Overview',weapons:'Weapons',bows:'Bows',shields:'Shields',armors:'Armors',materials:'Materials',food:'Food',devices:'Zonai devices',key:'Key items',horses:'Horses',master:'Master editor'};
  const fieldLabels = {
    quantity: 'Cantidad', durability: 'Durabilidad', modifier: 'Bonificación',
    modifierValue: 'Valor del bonus', fuseId: 'Combinación', extraDurability: 'Dur. de combinación',
    recordExtraDurability: 'Dur. máxima', dyeColor: 'Color', upgradeLevel: 'Mejora',
    heartsHeal: 'Curación · ¼ corazones', effect: 'Efecto', effectMultiplier: 'Potencia',
    effectTime: 'Duración · segundos', price: 'Precio', name: 'Nombre', mane: 'Crin',
    saddles: 'Silla', reins: 'Brida', bond: 'Afinidad', statsStrength: 'Fuerza',
    statsSpeed: 'Velocidad', statsStamina: 'Resistencia', statsPull: 'Tiro',
    colorType: 'Pelaje', footType: 'Patas',
  };
  const compactCategories = new Set(['materials', 'devices', 'key', 'arrows']);
  const queries = new Map();
  const scrollPositions = new Map();
  const pages = new Map();
  let initialized = false;
  let active = null;
  let scheduled = false;
  const normalize = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const glyph = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const searchGlyph = glyph('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>');
  const closeGlyph = glyph('<path d="m7 7 10 10M7 17 17 7"/>');
  const categoryIcons = {
    home: '<path d="m3 10 9-7 9 7v10H3Z"/><path d="M9 20v-7h6v7"/>',
    weapons: '<path d="m7 14 11-11 3 3-11 11M4 13l7 7M3 21l5-5"/>',
    bows: '<path d="M5 3c16 0 16 18 0 18l4-9Z M4 12h17m-4-3 4 3-4 3"/>',
    shields: '<path d="m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6Z"/>',
    armors: '<path d="m8 3-6 4 3 5 3-2v11h8V10l3 2 3-5-6-4c0 5-8 5-8 0Z"/>',
    materials: '<path d="M12 7c8-7 13 2 7 11-3 4-4 0-7 2-3-2-4 2-7-2C-1 9 4 0 12 7Zm0 0V3m0 2c0-4 5-4 6-4"/>',
    food: '<path d="M3 10h18v4c0 5-18 5-18 0ZM6 20h12M7 3v3m5-4v4m5-3v3"/>',
    devices: '<path d="m12 2 9 5v10l-9 5-9-5V7Zm0 10v10M3 7l9 5 9-5"/>',
    key: '<circle cx="8" cy="9" r="5"/><path d="m12 13 8 8m-5-5 3-3m0 6 3-3"/>',
    horses: '<path d="m8 21-2-7 5-8V2l6 4 4 9-4 2-4-5-2 9M14 7h1"/>',
    master: '<path d="m7 6-6 6 6 6m10-12 6 6-6 6M14 3l-4 18"/>',
  };

  function decorateItem(item) {
    if (!item._htmlRow) return;
    const row = item._htmlRow;
    const name = item.getItemTranslation();
    row.dataset.studioKind = compactCategories.has(item.category) ? 'compact' : 'detailed';
    row.dataset.studioSearch = normalize(`${name} ${item.name || ''}`);
    item._htmlIcon.alt = '';
    item._htmlMenuButton.setAttribute('aria-label', `${t('More actions')} · ${name}`);
    item._htmlMenuButton.title = `${t('More actions')} · ${name}`;
    item._htmlItemId.title = `${t('Replace object')} · ${name}`;
    if (!item._htmlItemId.hasAttribute('tabindex')) {
      item._htmlItemId.tabIndex = 0;
      item._htmlItemId.setAttribute('role', 'button');
      item._htmlItemId.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); item._htmlItemId.click(); }
      });
    }
    for (const [property, input] of Object.entries(item._htmlInputs)) {
      const caption = input.title || fieldLabels[property] || property;
      input.setAttribute('aria-label', `${caption} · ${name}`);
      input.dataset.studioProperty = property;
      if (!input.parentElement.classList.contains('studio-field')) {
        const label = document.createElement('label');
        label.className = 'studio-field';
        const text = document.createElement('span'); text.textContent = caption;
        input.before(label); label.append(text, input);
      }
    }
  }

  function buildNavigation() {
    const nav = document.getElementById('nav');
    nav.setAttribute('aria-label', t('Inventory'));
    const heading = document.createElement('div'); heading.className = 'studio-nav-title';
    heading.innerHTML = `<span>TOTK SAVE STUDIO</span><strong>${t('Your adventure')}</strong>`;
    nav.before(heading);
    const labels = { home: t('Saves'), weapons: t('Inventory'), horses: t('Tools') };
    for (const button of nav.querySelectorAll('[data-target]')) {
      const category = button.dataset.target;
      const image = document.createElement('span'); image.className = 'studio-nav-icon';
      image.innerHTML = glyph(categoryIcons[category]); button.querySelector('i')?.replaceWith(image);
      if (labels[category]) {
        const label = document.createElement('div'); label.className = 'studio-nav-group';
        label.textContent = labels[category]; button.before(label);
      }
      const text = document.createElement('span'); text.className = 'studio-nav-label';
      text.textContent = t(categoryKeys[category]);
      const count = document.createElement('span'); count.className = 'studio-nav-count'; count.hidden = true;
      button.append(text, count);
      button.setAttribute('aria-label', text.textContent);
      button.removeAttribute('data-translate-title');
      button.removeAttribute('data-tooltip');
      button.title = '';
    }
    const footnote = document.createElement('div'); footnote.className = 'studio-nav-footnote';
    footnote.innerHTML = `<span class="studio-status-dot"></span> ${t('Local files')}`;
    nav.after(footnote);
  }

  function buildHome() {
    const home = document.getElementById('tab-home');
    const grid = document.createElement('div'); grid.className = 'studio-home-grid';
    const definitions = {
      Status: ['Estado del jugador', 'Lo esencial de tu partida', false],
      'Pouch size': ['Capacidad de la bolsa', 'Espacio para tu equipo', false],
      "Link's position": ['Ubicación de Link', 'Coordenadas de la partida', false],
      'Map pins': ['Marcadores del mapa', 'Pines y puntos de viaje', true],
      Completionism: ['Progreso del mundo', 'Santuarios, raíces, kologs y más', true],
      Autobuilder: ['Autoconstrucción', 'Importar y exportar tus diseños', true],
      Experience: ['Experiencia', 'Progreso y nivel de enemigos', true],
    };
    let body;
    for (const node of Array.from(home.childNodes)) {
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'H3') {
        const key = node.dataset.translate;
        const [originalTitle, originalHint, collapsible] = definitions[key] || [node.textContent, '', true];
        const title = t(({Status:'Player status', "Link's position":'Location', Completionism:'World progress'})[key] || key);
        const hint = '';
        const section = document.createElement(collapsible ? 'details' : 'section');
        section.className = `studio-section${collapsible ? ' studio-disclosure' : ''}`;
        section.dataset.section = key;
        const heading = document.createElement(collapsible ? 'summary' : 'header');
        heading.className = 'studio-section-heading';
        const titleElement = document.createElement('h3'); titleElement.textContent = title;
        const subtitle = document.createElement('p'); subtitle.textContent = hint;
        const words = document.createElement('div'); words.append(titleElement, subtitle);
        heading.append(words);
        if (collapsible) {
          const arrow = document.createElement('span'); arrow.className = 'studio-chevron';
          arrow.innerHTML = glyph('<path d="m9 5 7 7-7 7"/>'); heading.append(arrow);
        }
        body = document.createElement('div'); body.className = 'studio-section-body';
        section.append(heading, body); grid.append(section); node.remove();
      } else if (body) { body.append(node); }
    }
    home.append(grid);
    for(const option of document.querySelectorAll('#select-max-hearts option'))option.textContent=String(Number(option.value)/4);
    for(const option of document.querySelectorAll('#select-max-stamina option'))option.textContent=option.textContent.includes('Infinite')?t('Infinite'):option.textContent.replace(/ wheels?/g,'').replace('+',' + ');
    const filter=document.getElementById('input-custom-filter');filter.placeholder=t('Search');filter.setAttribute('aria-label',t('Search'));

    const coordinateInputs = document.querySelectorAll('.studio-section[data-section="Link\'s position"] input');
    for (const [index, input] of Array.from(coordinateInputs).entries()) {
      const coordinate = ['X', 'Y', 'Z'][index];
      const label = document.createElement('label'); label.className = 'studio-coordinate';
      const caption = document.createElement('span'); caption.textContent = coordinate;
      input.setAttribute('aria-label', `${t('Coordinates')} ${coordinate}`);
      input.title = input.value;
      input.before(label); label.append(caption, input);
    }
  }

  function buildPages() {

    for (const [category, [title, description]] of Object.entries(categories)) {
      const tab = document.getElementById(`tab-${category}`);
      const heading = document.createElement('div'); heading.className = 'studio-page-head';
      const words = document.createElement('div'); words.className = 'studio-page-title';
      const eyebrow = document.createElement('span'); eyebrow.className = 'studio-eyebrow';
      eyebrow.textContent = t(category === 'home' ? 'Saves' : category === 'master' ? 'Tools' : 'Inventory');
      const existing = tab.querySelector(':scope > h3');
      const titleElement = existing || document.createElement('h2');
      titleElement.removeAttribute('data-translate'); titleElement.textContent = t(categoryKeys[category]);
      const subtitle = document.createElement('p'); subtitle.className = 'studio-page-description'; subtitle.textContent = '';
      words.append(eyebrow, titleElement, subtitle); heading.append(words);
      const controls = document.createElement('div'); controls.className = 'studio-page-controls';
      const pouch = SavegameEditor.pouches[category];
      let search;
      let clear;
      if (pouch) {
        const field = document.createElement('div'); field.className = 'studio-search';
        search = document.createElement('input'); search.type = 'search'; search.id = `studio-search-${category}`;
        search.className = 'studio-search-input'; search.placeholder = t('Search by name…');
        search.setAttribute('aria-label', `${t('Search')} · ${t(categoryKeys[category])}`); search.autocomplete = 'off';
        const searchIcon = document.createElement('span'); searchIcon.innerHTML = searchGlyph;
        clear = document.createElement('button'); clear.type = 'button'; clear.className = 'studio-search-clear';
        clear.setAttribute('aria-label', t('Search')); clear.innerHTML = closeGlyph; clear.hidden = true;
        field.append(searchIcon, search, clear); controls.append(field);
        search.addEventListener('input', () => { queries.set(category, search.value); applyFilter(category); });
        search.addEventListener('keydown', event => {
          if (event.key === 'Escape') { event.stopPropagation(); search.value = ''; queries.set(category, ''); applyFilter(category); }
        });
        clear.addEventListener('click', () => { search.value = ''; queries.set(category, ''); applyFilter(category); search.focus(); });
        const footer = tab.querySelector(':scope > .text-center');
        if (footer) {
          const buttons = Array.from(footer.querySelectorAll('button'));
          const add = buttons.find(button => /^Add /.test(button.querySelector('[data-translate]')?.dataset.translate || button.dataset.translate || ''));
          if (add) {
            add.classList.add('studio-add-button'); add.dataset.studioAdd = category;
            add.setAttribute('aria-label', `${t('Add object')} · ${t(categoryKeys[category])}`);
            add.querySelector('span').textContent = t('Add object');
            controls.append(add);
            add.addEventListener('click', event => {
              event.preventDefault(); event.stopImmediatePropagation();
              window.StudioWorkflows?.add(category, add);
            }, { capture: true });
          }
          const others = buttons.filter(button => button !== add);
          if (others.length) {
            const menu = document.createElement('details'); menu.className = 'studio-bulk-menu';
            const summary = document.createElement('summary'); summary.textContent = t('More actions');
            const panel = document.createElement('div'); panel.className = 'studio-bulk-panel';
            panel.append(...others); menu.append(summary, panel); controls.append(menu);
            panel.addEventListener('click', event => { if (event.target.closest('button')) menu.open = false; });
          }
          if (!footer.children.length) footer.remove();
        }
        const noResults = document.createElement('div'); noResults.className = 'studio-no-results'; noResults.hidden = true;
        noResults.innerHTML = `${searchGlyph}<strong>${t('No matching objects.')}</strong>`;
        tab.append(noResults);
        pages.set(category, { tab, subtitle, search, clear, noResults });
      } else { pages.set(category, { tab, subtitle }); }
      heading.append(controls); tab.prepend(heading);
    }
  }

  function applyFilter(category) {
    const page = pages.get(category);
    if (!page?.search) return;
    const query = normalize(queries.get(category) || '');
    let total = 0;
    let visible = 0;
    for (const pouchName of category === 'bows' ? ['bows', 'arrows'] : [category]) {
      for (const item of SavegameEditor.pouches[pouchName].items) {
        if (!item._htmlRow) continue;
        decorateItem(item);
        const match = !query || item._htmlRow.dataset.studioSearch.includes(query);
        item._htmlRow.hidden = !match; total++; if (match) visible++;
      }
    }
    const noun = category === 'horses' ? 'caballos' : 'objetos';
    page.subtitle.textContent = query ? `${visible} / ${total}` : t('Objects: {count}', {count:total});
    page.clear.hidden = !page.search.value;
    page.noResults.hidden = visible > 0 || !query;
  }

  function updateCounts() {
    for (const button of document.querySelectorAll('#nav [data-target]')) {
      const category = button.dataset.target;
      const badge = button.querySelector('.studio-nav-count');
      const count = category === 'bows' ? SavegameEditor.pouches.bows.items.length + SavegameEditor.pouches.arrows.items.length : SavegameEditor.pouches[category]?.items.length;
      badge.hidden = count === undefined;
      if (count !== undefined) badge.textContent = count;
      button.setAttribute('aria-current', UI.getCurrentTab() === category ? 'page' : 'false');
    }
  }

  function refresh() {
    scheduled = false;
    if (!initialized) return;
    const category = UI.getCurrentTab();
    updateCounts(); applyFilter(category);
    if (active !== category) {
      document.documentElement.dataset.studioView = category;
      const tab = pages.get(category)?.tab;
      tab?.classList.remove('studio-view-enter');
      requestAnimationFrame(() => tab?.classList.add('studio-view-enter'));
      window.scrollTo({ top: scrollPositions.get(category) || 0, behavior: 'auto' });
      active = category;
    }
  }
  function schedule() {
    if (!scheduled) { scheduled = true; queueMicrotask(refresh); }
  }

  function init() {
    if (initialized) { schedule(); return; }
    buildNavigation(); buildHome(); buildPages();
    const originalRow = Pouch.updateItemRow;
    Pouch.updateItemRow = function (item) {
      const row = originalRow.call(this, item); decorateItem(item); schedule(); return row;
    };
    const originalDropdown = UI.dropdown;
    UI.dropdown = function (id, anchor) {
      originalDropdown.call(this, id, anchor);
      const menu = document.getElementById(`dropdown-${id}`);
      const box = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(12, Math.min(box.left, innerWidth - box.width - 12)) + scrollX}px`;
      menu.style.top = `${Math.max(12, Math.min(box.top, innerHeight - box.height - 12)) + scrollY}px`;
    };
    for (const category of Object.keys(SavegameEditor.pouches)) {
      const container = document.getElementById(`container-${category}`);
      if (container) new MutationObserver(schedule).observe(container, { childList: true });
    }
    document.addEventListener('keydown', event => {
      const search = pages.get(UI.getCurrentTab())?.search;
      if (search && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault(); search.focus(); search.select();
      }
    });
    document.addEventListener('click', event => {
      for (const menu of document.querySelectorAll('.studio-bulk-menu[open]')) {
        if (!menu.contains(event.target)) menu.open = false;
      }
    });
    initialized = true; refresh();
  }
  window.StudioLayout = {
    init,
    beforeTab() { if (initialized && active) scrollPositions.set(active, window.scrollY); schedule(); },
  };
})();
