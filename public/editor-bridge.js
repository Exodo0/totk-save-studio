/* Desktop bridge for the vendored Marc Robledo TOTK editor. */
(() => {
  'use strict';
  let loaded = false;
  let suppress = false;
  let dirty = false;
  let modelDirty = false;
  let baseline;
  let session;
  const token = location.hash.slice(1);
  const nativeWebKit = location.protocol === 'tauri:';
  const origin = nativeWebKit || location.origin === 'null' ? '*' : location.origin;
  SavegameEditor.noDemo = true;
  const send = (type, extra = {}) => parent.postMessage({ channel: 'totk-editor', type, session, token, ...extra }, origin);
  const safe = (fn) => { try { return fn(); } catch (error) { send('error', { message: String(error.message || error) }); throw error; } };

  function markDirty(model = true) {
    if (!loaded || suppress) return;
    if (model && UI.getCurrentTab() !== 'master') modelDirty = true;
    if (!dirty) { dirty = true; send('dirty', { dirty: true }); }
  }

  function flush() {
    document.activeElement?.blur();
    if (currentEditingItem && SavegameEditor.itemChangeDropdown?.isConnected) SavegameEditor.editItemEnd();
    else if (currentEditingItem) currentEditingItem = null;
    if (modelDirty && UI.getCurrentTab() !== 'master') {
      suppress = true;
      try { SavegameEditor.save(); modelDirty = false; } finally { suppress = false; }
    }
  }

  function beforeTab(next) {
    if (!loaded || suppress || next === UI.getCurrentTab()) return;
    window.StudioLayout?.beforeTab(next);
    safe(() => {
      if (UI.getCurrentTab() === 'master') {
        // Master fields write to the buffer immediately. Rebuild the ordinary
        // form models before they can serialize stale values over those bytes.
        suppress = true;
        try { SavegameEditor.load(); modelDirty = false; } finally { suppress = false; }
      } else if (next === 'master') {
        flush();
      }
    });
  }

  window.LocalBridge = { markDirty, beforeTab };

  // Observe actual binary writes, including asynchronous imports and mini editors.
  for (const name of Object.getOwnPropertyNames(MarcFile.prototype)) {
    if (!name.startsWith('write') || typeof MarcFile.prototype[name] !== 'function') continue;
    const original = MarcFile.prototype[name];
    MarcFile.prototype[name] = function (...args) {
      const result = original.apply(this, args);
      if (this === tempFile) markDirty(false);
      return result;
    };
  }
  for (const name of ['add', 'remove']) {
    const original = Pouch.prototype[name];
    if (original) Pouch.prototype[name] = function (...args) {
      const result = original.apply(this, args); markDirty(); return result;
    };
  }
  const originalEditEnd = SavegameEditor.editItemEnd;
  SavegameEditor.editItemEnd = function (newId) {
    const changed = newId && currentEditingItem && currentEditingItem.id !== newId;
    const result = originalEditEnd.call(this, newId);
    if (changed) markDirty();
    return result;
  };

  // Main save goes through Rust; all auxiliary exports use a native save dialog.
  window.saveChanges = () => { flush(); send('save-request'); };
  window.closeFile = () => send('close-request');
  window.saveAs = async (blob, name) => {
    try { send('export', { name, bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) }); }
    catch (error) { send('error', { message: String(error) }); }
  };

  document.addEventListener('input', (event) => {
    if (event.target.closest('[data-staged-editor]')) return;
    if (event.target.matches('.studio-search-input, .search-input, .studio-object-check, .studio-picker-search, .studio-picker-quantity input')) return;
    if (event.target.matches('#input-custom-filter, #select-page, #select-autobuilder-index, #select-language, #input-item-filter')) return;
    if (event.target.closest('#the-editor, dialog, #dropdown-item')) markDirty();
  });
  document.addEventListener('change', (event) => {
    if (event.target.closest('[data-staged-editor]')) return;
    if (event.target.matches('.studio-search-input, .search-input, .studio-object-check, .studio-picker-search, .studio-picker-quantity input')) return;
    if (event.target.matches('#input-custom-filter, #select-page, #select-autobuilder-index, #select-language, #input-item-filter')) return;
    if (event.target.matches('input, select, textarea')) markDirty();
  });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {event.preventDefault();send('quick-request');}
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !document.querySelector('dialog[data-staged-editor][open]')) {
      event.preventDefault(); window.saveChanges();
    }
  });
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (link && /^https?:/.test(link.href)) { event.preventDefault(); send('external', { url: link.href }); }
  });
  for (const type of ['dragover', 'drop']) document.addEventListener(type, (event) => {
    if (Array.from(event.dataTransfer?.types || []).includes('Files')) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener('error', (event) => {
    if (loaded && event.message) send('error', { message: event.message });
  });

  window.addEventListener('message', async (event) => {
    const message = event.data;
    if (message?.channel !== 'totk-host' || !token || message.token !== token) return;
    if (!nativeWebKit && event.source !== parent) return;
    if (location.origin !== 'null' && event.origin !== location.origin) return;
    if (message.type !== 'open' && message.session !== session) return;
    try {
      if (message.type === 'open') {
        session = message.session;
        suppress = true;
        await window.StudioI18n.set(message.language || 'es_alt');
        SavegameEditor.Settings.lang = window.StudioI18n.language;
        const bytes = new Uint8Array(message.bytes);
        tempFile = new MarcFile(bytes.length);
        tempFile.fileName = 'progress.sav';
        tempFile._u8array = bytes;
        tempFile._dataView = new DataView(bytes.buffer);
        tempFile.littleEndian = true;
        if (!SavegameEditor.checkValidSavegame()) throw new Error('El editor no reconoce esta partida.');
        if (!hasBeenLoaded) { SavegameEditor.preload(); hasBeenLoaded = true; }
        SavegameEditor.load();
        window.StudioLayout?.init();
        window.StudioWorkflows?.init();
        show('the-editor'); show('toolbar'); hide('dragzone');
        baseline = tempFile._u8array.slice();
        loaded = true; dirty = false; modelDirty = false; suppress = false;
        send('opened');
      } else if (message.type === 'navigate') {
        document.querySelector(`#nav [data-target="${CSS.escape(message.category)}"]`)?.click();
        if (message.field) requestAnimationFrame(() => { const input=document.getElementById(message.field); input?.scrollIntoView({block:'center'}); input?.focus(); });
      } else if (message.type === 'serialize') {
        flush();
        const bytes = dirty ? tempFile._u8array : baseline;
        send('serialized', { requestId: message.requestId, bytes: Array.from(bytes) });
      } else if (message.type === 'saved') {
        baseline = tempFile._u8array.slice(); dirty = false; modelDirty = false;
        send('dirty', { dirty: false });
      } else if (message.type === 'export-copy') {
        flush(); send('export', { name: `${message.slotName || 'partida'}-editada.sav`, bytes: Array.from(tempFile._u8array) });
      }
    } catch (error) {
      suppress = false;
      send('error', { requestId: message.requestId, message: String(error.message || error), fatal: !loaded });
    }
  });
  // The shared editor builds its startup elements on load, after deferred scripts.
  // Announce readiness only after those elements exist.
  if (document.readyState === 'complete') send('ready');
  else window.addEventListener('load', () => send('ready'), { once: true });
})();
