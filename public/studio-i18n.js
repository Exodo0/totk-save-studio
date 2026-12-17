/* Shared by the desktop shell and the isolated upstream editor. All resources are local. */
(() => {
  const languages = { en:'English', fr:'Français', fr_alt:'Français (Canada)', de:'Deutsch', it:'Italiano', es:'Español (España)', es_alt:'Español (Latinoamérica)', nl:'Nederlands', ru:'Русский', ja:'日本語', ko:'한국어', zh:'简体中文', zh_alt:'繁體中文' };
  const regions = { en:'en-US', fr:'fr-FR', fr_alt:'fr-CA', de:'de-DE', it:'it-IT', es:'es-ES', es_alt:'es-MX', nl:'nl-NL', ru:'ru-RU', ja:'ja-JP', ko:'ko-KR', zh:'zh-CN', zh_alt:'zh-TW' };
  const dictionaries = {}, upstream = {};
  const originalAdd = window.Locale?.add;
  window.Locale ||= {};
  window.Locale.add = (code, strings) => {
    upstream[code] = strings;
    originalAdd?.(code, { ...strings, ...dictionaries[code] });
  };
  let language = 'es_alt';
  const loaded = new Map();
  const script = code => {
    const family = code.replace('_alt','');
    if (!loaded.has(family)) loaded.set(family, new Promise((resolve,reject) => {
      const el=document.createElement('script'); el.src=`/vendor/editor/locale/zelda-totk.locale.${family}.js`;
      el.onload=resolve; el.onerror=()=>{loaded.delete(family);reject(new Error('Locale unavailable'));}; document.head.append(el);
    }));
    return loaded.get(family);
  };
  async function set(code) {
    if (!languages[code]) code='en';
    for (const requested of new Set(['en','es',code])) {
      if (!dictionaries[requested]) {
        const response=await fetch(`/locales/${requested}.json`);
        if (!response.ok) throw new Error('Locale unavailable');
        dictionaries[requested]=await response.json();
      }
    }
    await Promise.all([script('en'),script(code)]);
    language=code; document.documentElement.lang=regions[code];
    if (originalAdd) {
      // Variants inherit their base language's UI as well as their item names.
      const family=code.replace('_alt','');
      originalAdd(code,{...upstream[family],...upstream[code],...dictionaries[code]});
      window.Locale.set(code);
    }
    return api;
  }
  function t(key, values={}) {
    let value=dictionaries[language]?.[key] ?? upstream[language]?.[key] ?? upstream[language.replace('_alt','')]?.[key] ?? key;
    return String(value).replace(/\{(\w+)\}/g, (whole,name)=>values[name] ?? whole);
  }
  function detect(list=navigator.languages) {
    for (const name of list || []) {
      const code=name.toLowerCase();
      if (code.startsWith('es')) return code==='es-es'?'es':'es_alt';
      if (code.startsWith('fr')) return code==='fr-ca'?'fr_alt':'fr';
      if (code.startsWith('zh')) return /hant|tw|hk|mo/.test(code)?'zh_alt':'zh';
      if (languages[code.split('-')[0]]) return code.split('-')[0];
    }
    return 'en';
  }
  function localize(root=document) {
    for (const el of root.querySelectorAll('[data-i18n]')) el.textContent=t(el.dataset.i18n);
    for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder=t(el.dataset.i18nPlaceholder);
    for (const el of root.querySelectorAll('[data-i18n-label]')) el.setAttribute('aria-label',t(el.dataset.i18nLabel));
  }
  const errors={save_conflict:'The save changed outside the app. Reload before saving.',backup_unavailable:'The backup folder is unavailable. Check Settings.',backup_save_overlap:'Choose separate folders for saves and backups.',backup_overlap:'Choose separate folders for saves and backups.',backup_invalid:'The backup could not be verified.',backup_conflict:'A different backup already exists at the destination.',permission_denied:'Permission denied. Choose a writable folder.'};
  function error(value) { return t(errors[value?.code] || 'The operation could not be completed.'); }
  const api={languages,regions,set,t,detect,localize,error,get language(){return language;},get region(){return regions[language];},get dictionary(){return dictionaries[language] || {};}};
  window.StudioI18n=api;
})();
