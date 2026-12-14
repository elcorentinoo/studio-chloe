/**
 * ============================================================================
 *  Chloe’s Touch — Typographie pro (tuile Texte)
 *    - Navigateur de polices (bouton « Parcourir les polices », rail « Aa »,
 *      ⌘⇧F) : deux bibliothèques GRATUITES fusionnées, sans clé ni compte —
 *        · Google Fonts (~1 900 polices, licences OFL / Apache) : liste
 *          Fontsource, fichiers servis par Google ;
 *        · Fontshare (~100 polices pro de l'Indian Type Foundry, licence
 *          ITF Free Font License : usage commercial autorisé).
 *      Recherche, sources, catégories, aperçu avec son propre texte, favoris ★,
 *      récentes, défilement continu. La police s'applique au texte sélectionné
 *      (ou aux prochains textes) sans fermer la fenêtre, pour comparer.
 *    - Polices d'un document : chargées dès l'ouverture, police introuvable
 *      signalée avec un remplaçant proposé (FontGuard).
 *    - Graisse, alignement, interlettrage, interlignage, casse.
 * ============================================================================
 */
'use strict';

const FONT_LIST_URL = 'https://api.fontsource.org/v1/fonts?type=google';
const FONTSHARE_LIST_URL = 'https://api.fontshare.com/v2/fonts';
const FONTSHARE_CSS_URL = 'https://api.fontshare.com/v2/css';
const RECENT_FONTS_KEY = 'studio-chloe-recent-fonts';
const FAVORITE_FONTS_KEY = 'studio-chloe-favorite-fonts';
const FONT_PREVIEW_KEY = 'studio-chloe-font-preview';
const FONT_BATCH = 60; // polices ajoutées à chaque fois qu'on arrive en bas de la liste
const FONT_CATEGORIES = { all: 'Toutes', 'sans-serif': 'Sans-serif', serif: 'Serif', display: 'Affichage', handwriting: 'Manuscrites', monospace: 'Monospace' };
const FONT_SOURCES = { all: 'Toutes', google: 'Google Fonts', fontshare: 'Fontshare', favorites: '★ Favoris', recent: 'Récentes' };
/** Polices du système : toujours disponibles, jamais signalées comme manquantes */
const SYSTEM_FONTS = new Set(['Arial', 'Helvetica', 'Georgia', 'Courier New', 'Impact', 'Times New Roman', 'Verdana', 'Tahoma', 'Trebuchet MS', 'system-ui', 'sans-serif', 'serif', 'monospace', 'cursive']);

/** Repli hors ligne : une sélection de polices Google populaires */
const FONT_FALLBACK = [
  ['Roboto', 'sans-serif'], ['Open Sans', 'sans-serif'], ['Lato', 'sans-serif'], ['Montserrat', 'sans-serif'], ['Poppins', 'sans-serif'],
  ['Raleway', 'sans-serif'], ['Nunito', 'sans-serif'], ['Work Sans', 'sans-serif'], ['Rubik', 'sans-serif'], ['Manrope', 'sans-serif'],
  ['DM Sans', 'sans-serif'], ['Karla', 'sans-serif'], ['Mulish', 'sans-serif'], ['Figtree', 'sans-serif'], ['Sora', 'sans-serif'],
  ['Merriweather', 'serif'], ['Playfair Display', 'serif'], ['Lora', 'serif'], ['PT Serif', 'serif'], ['Libre Baskerville', 'serif'],
  ['EB Garamond', 'serif'], ['Cormorant Garamond', 'serif'], ['Crimson Text', 'serif'], ['Fraunces', 'serif'], ['DM Serif Display', 'serif'],
  ['Bebas Neue', 'display'], ['Anton', 'display'], ['Abril Fatface', 'display'], ['Righteous', 'display'], ['Bungee', 'display'],
  ['Alfa Slab One', 'display'], ['Archivo Black', 'display'], ['Lobster', 'display'], ['Fredoka', 'display'], ['Shrikhand', 'display'],
  ['Pacifico', 'handwriting'], ['Dancing Script', 'handwriting'], ['Caveat', 'handwriting'], ['Satisfy', 'handwriting'], ['Great Vibes', 'handwriting'],
  ['Sacramento', 'handwriting'], ['Kalam', 'handwriting'], ['Shadows Into Light', 'handwriting'], ['Amatic SC', 'handwriting'], ['Permanent Marker', 'handwriting'],
  ['Roboto Mono', 'monospace'], ['Space Mono', 'monospace'], ['JetBrains Mono', 'monospace'], ['Fira Code', 'monospace'], ['IBM Plex Mono', 'monospace'],
].map(([family, category]) => ({ family, category, source: 'google' }));

/** Repli Fontshare (si leur service ne répond pas) : polices vérifiées du catalogue */
const FONTSHARE_FALLBACK = [
  ['Satoshi', 'sans-serif'], ['General Sans', 'sans-serif'], ['Switzer', 'sans-serif'], ['Cabinet Grotesk', 'sans-serif'], ['Synonym', 'sans-serif'],
  ['Technor', 'sans-serif'], ['Tabular', 'sans-serif'], ['Clash Display', 'display'], ['Kihim', 'display'], ['Comico', 'display'],
  ['Zodiak', 'serif'], ['Gambetta', 'serif'], ['Sentient', 'serif'], ['Boska', 'serif'], ['Gambarino', 'serif'], ['Rowan', 'serif'], ['Author', 'sans-serif'],
].map(([family, category]) => ({ family, category, source: 'fontshare', slug: family.toLowerCase().replace(/\s+/g, '-'), weights: [300, 400, 500, 700] }));

const FONTSHARE_CATEGORIES = { sans: 'sans-serif', serif: 'serif', display: 'display', handwritten: 'handwriting', script: 'handwriting', mono: 'monospace', monospace: 'monospace', slab: 'serif' };

const FontCatalog = {
  fonts: null,
  loaded: new Set(),
  offline: { google: false, fontshare: false },

  /** Catalogue complet : Google (Fontsource) + Fontshare, triés par nom */
  async list() {
    if (this.fonts) return this.fonts;
    this.listPromise ||= Promise.all([this.listGoogle(), this.listFontshare()]).then(([g, f]) => {
      const seen = new Set(g.map((x) => x.family));
      // Une police présente des deux côtés (ex. Bebas Neue) : version Google gardée (déjà chargée par l'app)
      this.fonts = [...g, ...f.filter((x) => !seen.has(x.family))].sort((a, b) => a.family.localeCompare(b.family));
      this.byFamily = new Map(this.fonts.map((x) => [x.family, x]));
      return this.fonts;
    });
    return this.listPromise;
  },

  async listGoogle() {
    try {
      const res = await fetch(FONT_LIST_URL);
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      return data.map((f) => ({ family: f.family, category: f.category, weights: f.weights, styles: f.styles, source: 'google' }));
    } catch {
      this.offline.google = true;
      return FONT_FALLBACK.slice();
    }
  },

  async listFontshare() {
    try {
      const res = await fetch(FONTSHARE_LIST_URL);
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      return (data.fonts || []).filter((f) => !f.script || f.script === 'latin').map((f) => {
        const styles = (f.styles || []).filter((st) => !st.is_variable);
        const weights = [...new Set(styles.map((st) => Number(st.weight?.weight) || Math.floor((Number(st.weight?.number) || 400) / 100) * 100))].filter((w) => w >= 100 && w <= 900).sort((a, b) => a - b);
        const cat = String(f.category || '').split(',')[0].trim().toLowerCase();
        return {
          family: f.name,
          slug: f.slug,
          category: FONTSHARE_CATEGORIES[cat] || 'display',
          weights: weights.length ? weights : [400],
          styles: styles.some((st) => st.is_italic) ? ['normal', 'italic'] : ['normal'],
          source: 'fontshare',
        };
      });
    } catch {
      this.offline.fontshare = true;
      return FONTSHARE_FALLBACK.slice();
    }
  },

  /** Retrouve une police par son nom (catalogue chargé ou listes de repli) */
  find(family) {
    return this.byFamily?.get(family)
      || FONTSHARE_FALLBACK.find((f) => f.family === family)
      || this.recent().find((f) => f.family === family)
      || null;
  },

  cssURL(font, { preview = false } = {}) {
    if (font.source === 'fontshare') {
      const slug = font.slug || font.family.toLowerCase().replace(/\s+/g, '-');
      const weights = preview ? [400] : (font.weights || [400, 700]);
      const italics = !preview && (font.styles || []).includes('italic') ? weights.map((w) => w + 1) : [];
      return `${FONTSHARE_CSS_URL}?f[]=${encodeURIComponent(slug)}@${[...weights, ...italics].join(',')}&display=swap`;
    }
    const fam = font.family.replace(/ /g, '+');
    if (preview) return `https://fonts.googleapis.com/css2?family=${fam}&text=${encodeURIComponent(font.family + (this.previewText || ''))}&display=swap`;
    const w = (font.weights || [400, 700]).filter((x) => [300, 400, 500, 600, 700, 800, 900].includes(x));
    const weights = w.length ? w : [400];
    const italic = (font.styles || []).includes('italic');
    const axis = italic
      ? `ital,wght@${weights.map((x) => `0,${x}`).join(';')};${weights.map((x) => `1,${x}`).join(';')}`
      : `wght@${weights.join(';')}`;
    return `https://fonts.googleapis.com/css2?family=${fam}:${axis}&display=swap`;
  },

  /**
   * Fichier de police (TTF / WOFF) lisible par opentype.js, pour vectoriser le
   * texte : on lit la feuille CSS Fontshare, qui indique le format de chaque
   * fichier. null pour les polices Google (gérées par js/text-pro.js).
   */
  async fileURL(family, weight, style) {
    const font = this.find(family);
    if (font?.source !== 'fontshare') return null;
    const w = style === 'italic' ? weight + 1 : weight;
    const slug = font.slug || family.toLowerCase().replace(/\s+/g, '-');
    try {
      const css = await (await fetch(`${FONTSHARE_CSS_URL}?f[]=${encodeURIComponent(slug)}@${w}`)).text();
      const m = css.match(/url\(['"]?([^'")]+)['"]?\)\s*format\(['"]?truetype['"]?\)/) || css.match(/url\(['"]?([^'")]+)['"]?\)\s*format\(['"]?woff['"]?\)/);
      return m ? new URL(m[1], 'https:').href : null;
    } catch { return null; }
  },

  addLink(href) {
    if ([...document.querySelectorAll('link[data-font]')].some((l) => l.href === href)) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset.font = '1';
    document.head.appendChild(link);
  },

  /** Charge une police complète (toutes graisses) puis attend qu'elle soit prête */
  async load(font) {
    const full = font.source ? font : (this.find(font.family) || { ...font, source: 'google' });
    if (!this.loaded.has(full.family)) {
      this.addLink(this.cssURL(full));
      this.loaded.add(full.family);
    }
    try { await Promise.race([document.fonts.load(`400 40px "${full.family}"`), new Promise((r) => setTimeout(r, 4000))]); } catch { /* police de secours */ }
  },

  /** Vrai si le navigateur a réellement une police pour ce nom (et pas une police de secours) */
  isAvailable(family) {
    if (SYSTEM_FONTS.has(family)) return true;
    return [...document.fonts].some((f) => f.family.replace(/["']/g, '') === family && f.status === 'loaded');
  },

  recent() {
    try { return JSON.parse(localStorage.getItem(RECENT_FONTS_KEY) || '[]'); } catch { return []; }
  },
  pushRecent(font) {
    const keep = { family: font.family, category: font.category, source: font.source || 'google', slug: font.slug, weights: font.weights, styles: font.styles };
    const list = [keep, ...this.recent().filter((f) => f.family !== font.family)].slice(0, 12);
    try { localStorage.setItem(RECENT_FONTS_KEY, JSON.stringify(list)); } catch { /* ignoré */ }
    this.syncSelect();
  },

  favorites() {
    try { return JSON.parse(localStorage.getItem(FAVORITE_FONTS_KEY) || '[]'); } catch { return []; }
  },
  isFavorite(family) { return this.favorites().some((f) => f.family === family); },
  toggleFavorite(font) {
    const list = this.favorites();
    const next = list.some((f) => f.family === font.family)
      ? list.filter((f) => f.family !== font.family)
      : [{ family: font.family, category: font.category, source: font.source, slug: font.slug, weights: font.weights, styles: font.styles }, ...list];
    try { localStorage.setItem(FAVORITE_FONTS_KEY, JSON.stringify(next)); } catch { /* ignoré */ }
    this.syncSelect();
    return next.some((f) => f.family === font.family);
  },

  /** Ajoute favoris, récentes (et polices du document) au menu Police */
  syncSelect(extra = []) {
    const select = dom.propFontFamily;
    const builtin = new Set([...select.querySelectorAll('optgroup:not([data-dyn]) option')].map((o) => o.value));
    const group = (key, label, fams) => {
      let g = select.querySelector(`optgroup[data-dyn="${key}"]`);
      if (!g) {
        g = document.createElement('optgroup');
        g.label = label;
        g.dataset.dyn = key;
        if (key === 'fav') select.prepend(g); else select.querySelector('optgroup[data-dyn="fav"]')?.after(g) || select.prepend(g);
      }
      g.replaceChildren(...fams.map((f) => {
        const o = document.createElement('option');
        o.value = f;
        o.textContent = f;
        o.style.fontFamily = `'${f}'`;
        return o;
      }));
      g.hidden = !fams.length;
    };
    const favs = this.favorites().map((f) => f.family).filter((f) => !builtin.has(f));
    const shown = new Set([...builtin, ...favs]);
    const recents = [...new Set([...this.recent().map((f) => f.family), ...extra])].filter((f) => f && !shown.has(f));
    group('fav', '★ Favoris', favs);
    group('recent', 'Récentes et du document', recents);
  },

  /** Polices utilisées par le document mais absentes du menu : chargées automatiquement */
  ensureDocumentFonts() {
    FontGuard.check();
  },

  // ---------- Navigateur de polices
  previewText: '',

  /** Texte d'aperçu : celui du texte sélectionné, sinon le dernier saisi */
  defaultPreview() {
    const t = canvas.getActiveObjects().find(isText);
    const fromSel = t?.text?.split('\n')[0]?.trim().slice(0, 40);
    if (fromSel) return fromSel;
    try { return localStorage.getItem(FONT_PREVIEW_KEY) || ''; } catch { return ''; }
  },

  async open() {
    if (this.sheet?.el.open) return;
    const sheet = Sheet.create({
      title: 'Polices',
      wide: true,
      body: `
        <div class="fb-top">
          <input class="input" type="search" id="font-search" placeholder="Rechercher (ex. « garamond », « script », « satoshi »)…" autocomplete="off">
          <input class="input" type="text" id="font-preview" placeholder="Votre texte d'aperçu" maxlength="60" autocomplete="off">
        </div>
        <div class="fb-filters">
          <div class="chips" id="font-sources">${Object.entries(FONT_SOURCES).map(([k, l]) => `<button class="chip${k === 'all' ? ' is-active' : ''}" type="button" data-src="${k}">${l}</button>`).join('')}</div>
          <div class="chips" id="font-cats">${Object.entries(FONT_CATEGORIES).map(([k, l]) => `<button class="chip${k === 'all' ? ' is-active' : ''}" type="button" data-cat="${k}">${l}</button>`).join('')}</div>
        </div>
        <p class="field-note" id="font-count">Chargement des bibliothèques…</p>
        <ul class="font-list fb-list" id="font-list" aria-label="Polices"></ul>
        <p class="field-note fb-legal">Polices gratuites, usage commercial autorisé : Google Fonts (licences OFL / Apache) et Fontshare (ITF Free Font License).</p>`,
      foot: '<span class="fb-target" id="font-target"></span><button class="btn btn-primary" type="button" id="font-done">Terminé</button>',
    });
    this.sheet = sheet;
    const $s = sheet.$;
    sheet.el.classList.add('font-browser');
    sheet.el.addEventListener('close', () => { sheet.el.remove(); this.sheet = null; });
    sheet.$('#font-done').addEventListener('click', () => sheet.close());
    this.previewText = this.defaultPreview();
    $s('#font-preview').value = this.previewText;
    const targetNote = () => {
      const n = canvas.getActiveObjects().filter(isText).length;
      $s('#font-target').textContent = n ? `S'applique au texte sélectionné${n > 1 ? ` (${n})` : ''}` : 'Aucun texte sélectionné : la police servira pour vos prochains textes';
    };
    targetNote();
    sheet.open();

    const fonts = await this.list();
    if (!this.sheet) return; // fermée pendant le chargement
    let src = 'all';
    let cat = 'all';
    let found = [];
    let shown = 0;
    const ul = $s('#font-list');
    const current = () => canvas.getActiveObjects().find(isText)?.fontFamily || TEXT_DEFAULTS_DYNAMIC.fontFamily;

    const io = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (!en.isIntersecting) return;
      const li = en.target;
      io.unobserve(li);
      const font = this.find(li.dataset.family) || { family: li.dataset.family, source: 'google' };
      // Aperçu Google : fichier réduit aux lettres affichées ; Fontshare : graisse normale
      this.addLink(this.cssURL(font, { preview: !this.loaded.has(font.family) }));
    }), { root: ul, rootMargin: '200px' });

    const item = (f) => {
      const fav = this.isFavorite(f.family);
      const li = html(`<li class="font-item fb-item" data-family="${escapeHTML(f.family)}" tabindex="0" role="button" aria-label="Police ${escapeHTML(f.family)}">
        <span class="font-sample"></span>
        <span class="fb-meta"><small>${escapeHTML(f.family)} · ${FONT_CATEGORIES[f.category] || f.category || ''}</small>
          <span class="fb-badge fb-${f.source}">${f.source === 'fontshare' ? 'Fontshare' : 'Google'}</span></span>
        <button class="fb-star${fav ? ' is-on' : ''}" type="button" aria-label="${fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}" aria-pressed="${fav}">${fav ? '★' : '☆'}</button>
      </li>`);
      const sample = li.querySelector('.font-sample');
      sample.textContent = this.previewText || f.family;
      sample.style.fontFamily = `'${f.family}', var(--font)`;
      li.classList.toggle('is-current', f.family === current());
      io.observe(li);
      const pick = async () => {
        await this.apply(f, { quiet: true });
        ul.querySelectorAll('.is-current').forEach((x) => x.classList.remove('is-current'));
        li.classList.add('is-current');
      };
      li.addEventListener('click', (e) => { if (!e.target.closest('.fb-star')) pick(); });
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      li.querySelector('.fb-star').addEventListener('click', (e) => {
        e.stopPropagation();
        const on = this.toggleFavorite(f);
        e.currentTarget.classList.toggle('is-on', on);
        e.currentTarget.textContent = on ? '★' : '☆';
        e.currentTarget.setAttribute('aria-pressed', String(on));
        e.currentTarget.setAttribute('aria-label', on ? 'Retirer des favoris' : 'Ajouter aux favoris');
        if (src === 'favorites' && !on) li.remove();
      });
      return li;
    };

    const more = () => {
      const next = found.slice(shown, shown + FONT_BATCH);
      shown += next.length;
      ul.append(...next.map(item));
    };

    const render = () => {
      const q = $s('#font-search').value.trim().toLowerCase();
      const pool = src === 'favorites' ? this.favorites().map((f) => this.find(f.family) || f)
        : src === 'recent' ? this.recent().map((f) => this.find(f.family) || f)
          : fonts.filter((f) => src === 'all' || f.source === src);
      found = pool.filter((f) => (cat === 'all' || f.category === cat)
        && (!q || f.family.toLowerCase().includes(q) || (FONT_CATEGORIES[f.category] || '').toLowerCase().includes(q) || (f.source || '').includes(q)));
      const offline = [this.offline.google && 'Google', this.offline.fontshare && 'Fontshare'].filter(Boolean);
      $s('#font-count').textContent = `${found.length} police${found.length > 1 ? 's' : ''}${offline.length ? ` — catalogue ${offline.join(' et ')} réduit (connexion ?)` : ''}`;
      if (!found.length && src === 'favorites') $s('#font-count').textContent = 'Aucun favori pour l\'instant : touchez ☆ sur une police pour la retrouver ici.';
      ul.replaceChildren();
      ul.scrollTop = 0;
      shown = 0;
      more();
    };

    ul.addEventListener('scroll', () => { if (ul.scrollTop + ul.clientHeight > ul.scrollHeight - 300 && shown < found.length) more(); });
    $s('#font-search').addEventListener('input', render);
    ['#font-search', '#font-preview'].forEach((id) => $s(id).addEventListener('keydown', (e) => e.stopPropagation()));
    $s('#font-preview').addEventListener('input', (e) => {
      this.previewText = e.target.value;
      try { localStorage.setItem(FONT_PREVIEW_KEY, this.previewText); } catch { /* ignoré */ }
      ul.querySelectorAll('.fb-item').forEach((li) => { li.querySelector('.font-sample').textContent = this.previewText || li.dataset.family; });
    });
    sheet.$$('[data-src]').forEach((b) => b.addEventListener('click', () => {
      src = b.dataset.src;
      sheet.$$('[data-src]').forEach((x) => x.classList.toggle('is-active', x === b));
      render();
    }));
    sheet.$$('[data-cat]').forEach((b) => b.addEventListener('click', () => {
      cat = b.dataset.cat;
      sheet.$$('[data-cat]').forEach((x) => x.classList.toggle('is-active', x === b));
      render();
    }));
    this.targetNote = targetNote;
    render();
    $s('#font-search').focus();
  },

  async apply(font, { quiet = false } = {}) {
    if (!quiet) toast(`Chargement de ${font.family}…`);
    await this.load(font);
    this.pushRecent(font);
    const texts = canvas.getActiveObjects().filter(isText);
    if (texts.length) {
      Properties.apply('fontFamily', font.family);
      texts.forEach((t) => { fabric.util.clearFabricFontCache(font.family); ensureFont(t); });
    } else {
      TEXT_DEFAULTS_DYNAMIC.fontFamily = font.family;
    }
    dom.propFontFamily.value = font.family;
    toast(texts.length ? `Police : ${font.family}` : `${font.family} servira pour vos prochains textes`, 'success');
  },
};

/* ---------- Polices sûres à l'ouverture d'un document ---------- */
const FontGuard = {
  FALLBACKS: { serif: 'Playfair Display', display: 'Bebas Neue', handwriting: 'Dancing Script', monospace: 'Courier New', 'sans-serif': 'Inter' },

  families() {
    const fams = new Set();
    const visit = (o) => {
      if (isText(o)) {
        fams.add(o.fontFamily);
        Object.values(o.styles || {}).forEach((line) => Object.values(line).forEach((st) => st.fontFamily && fams.add(st.fontFamily)));
      }
      (o._objects || []).forEach(visit);
    };
    canvas.getObjects().forEach(visit);
    return [...fams].filter(Boolean);
  },

  /**
   * Charge toutes les polices du document (2,5 s max), redessine les textes,
   * puis signale les polices restées introuvables avec un remplaçant.
   */
  async check() {
    const fams = this.families();
    if (!fams.length) return;
    const builtin = new Set([...dom.propFontFamily.querySelectorAll('optgroup:not([data-dyn]) option')].map((o) => o.value));
    FontCatalog.syncSelect(fams.filter((f) => !builtin.has(f)));
    await FontCatalog.list().catch(() => null);
    await Promise.race([
      Promise.all(fams.map((family) => (SYSTEM_FONTS.has(family) ? null : FontCatalog.load({ family })))),
      new Promise((r) => setTimeout(r, 2500)),
    ]);
    fams.forEach((f) => fabric.util.clearFabricFontCache(f));
    canvas.getObjects().forEach(function redo(o) {
      if (isText(o)) { o.initDimensions?.(); o.setCoords(); }
      (o._objects || []).forEach(redo);
    });
    canvas.requestRenderAll();
    // Introuvable = inconnue des bibliothèques ET non chargée (si connue mais pas chargée : sans doute hors ligne)
    const missing = fams.filter((f) => !FontCatalog.isAvailable(f) && !FontCatalog.find(f) && !builtin.has(f));
    if (missing.length) this.warn(missing);
  },

  suggest(family) {
    const n = family.toLowerCase();
    if (/script|hand|brush|sign|pen|cursive/.test(n)) return this.FALLBACKS.handwriting;
    if (/mono|code|courier/.test(n)) return this.FALLBACKS.monospace;
    if (/serif|garamond|baskerville|bodoni|times|didot|caslon/.test(n) && !/sans/.test(n)) return this.FALLBACKS.serif;
    return this.FALLBACKS['sans-serif'];
  },

  warn(missing) {
    const sheet = Sheet.create({
      title: missing.length > 1 ? 'Polices introuvables' : 'Police introuvable',
      body: `
        <p>Ce document utilise ${missing.length > 1 ? 'des polices qui ne sont' : 'une police qui n\'est'} ni sur cet appareil, ni dans Google Fonts ou Fontshare. Les textes s'affichent avec une police de secours.</p>
        <ul class="fg-list">${missing.map((f) => `
          <li><span class="fg-name">${escapeHTML(f)}</span><span aria-hidden="true">→</span>
            <select class="input" data-missing="${escapeHTML(f)}">${[...new Set([this.suggest(f), ...Object.values(this.FALLBACKS), ...FontCatalog.favorites().map((x) => x.family)])].map((r) => `<option value="${escapeHTML(r)}">${escapeHTML(r)}</option>`).join('')}</select></li>`).join('')}
        </ul>`,
      foot: '<button class="btn" type="button" id="fg-keep">Garder ainsi</button><button class="btn btn-primary" type="button" id="fg-replace">Remplacer</button>',
    });
    sheet.el.addEventListener('close', () => sheet.el.remove());
    sheet.$('#fg-keep').addEventListener('click', () => sheet.close());
    sheet.$('#fg-replace').addEventListener('click', async () => {
      const map = Object.fromEntries(sheet.$$('[data-missing]').map((s) => [s.dataset.missing, s.value]));
      sheet.close();
      await Promise.all(Object.values(map).map((family) => FontCatalog.load({ family })));
      const swap = (o) => {
        if (isText(o)) {
          if (map[o.fontFamily]) o.set('fontFamily', map[o.fontFamily]);
          Object.values(o.styles || {}).forEach((line) => Object.values(line).forEach((st) => { if (map[st.fontFamily]) st.fontFamily = map[st.fontFamily]; }));
          o.initDimensions?.();
          o.setCoords();
        }
        (o._objects || []).forEach(swap);
      };
      canvas.getObjects().forEach(swap);
      canvas.requestRenderAll();
      History.commit();
      toast('Polices remplacées', 'success');
    });
    sheet.open();
  },
};

/** Police des prochains textes (modifiable sans casser TEXT_DEFAULTS, figé) */
const TEXT_DEFAULTS_DYNAMIC = { fontFamily: null };

/* ---------- réglages typographiques ---------- */
const TypoPanel = {
  mountUI() {
    this.el = html(`
      <div class="typo-pro">
        <button class="btn btn-sm btn-block" type="button" id="font-browse">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          Parcourir les polices (Google + Fontshare)
        </button>
        <div class="field">
          <label class="field-label" for="prop-font-weight">Graisse</label>
          <select class="input" id="prop-font-weight">
            ${[[300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold'], [800, 'Extrabold'], [900, 'Black']].map(([v, l]) => `<option value="${v}">${v} · ${l}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <span class="field-label">Alignement</span>
          <div class="seg seg-4" role="group" aria-label="Alignement du texte">
            ${[['left', 'Gauche', 'M4 6h16M4 10h10M4 14h16M4 18h10'], ['center', 'Centré', 'M4 6h16M7 10h10M4 14h16M7 18h10'], ['right', 'Droite', 'M4 6h16M10 10h10M4 14h16M10 18h10'], ['justify', 'Justifié', 'M4 6h16M4 10h16M4 14h16M4 18h16']]
    .map(([k, l, d]) => `<button class="seg-btn" type="button" data-align-text="${k}" title="${l}" aria-label="${l}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></button>`).join('')}
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="prop-char-spacing">Interlettrage <output id="out-char-spacing">0</output></label>
          <input type="range" id="prop-char-spacing" min="-200" max="800" step="5" value="0">
        </div>
        <div class="field">
          <label class="field-label" for="prop-line-height">Interlignage <output id="out-line-height">1.16</output></label>
          <input type="range" id="prop-line-height" min="0.6" max="3" step="0.02" value="1.16">
        </div>
        <div class="field">
          <span class="field-label">Casse</span>
          <div class="seg" role="group" aria-label="Casse">
            <button class="seg-btn" type="button" data-case="upper" title="MAJUSCULES">AA</button>
            <button class="seg-btn" type="button" data-case="title" title="Première Lettre En Majuscule">Aa</button>
            <button class="seg-btn" type="button" data-case="lower" title="minuscules">aa</button>
          </div>
        </div>
      </div>`);
    dom.sectionText.querySelector('.field-note').closest('.field').after(this.el);
    const $e = (s) => this.el.querySelector(s);
    $e('#font-browse').addEventListener('click', () => FontCatalog.open());
    $e('#prop-font-weight').addEventListener('change', (e) => {
      Properties.apply('fontWeight', Number(e.target.value));
      canvas.getActiveObjects().filter(isText).forEach(ensureFont);
      TextStyle.sync();
    });
    this.el.querySelectorAll('[data-align-text]').forEach((b) => b.addEventListener('click', () => {
      const v = b.dataset.alignText;
      canvas.getActiveObjects().filter(isText).forEach((t) => t.set('textAlign', v));
      canvas.requestRenderAll();
      History.queue();
      this.sync();
    }));
    $e('#prop-char-spacing').addEventListener('input', (e) => {
      $e('#out-char-spacing').textContent = e.target.value;
      paintRange(e.target);
      Properties.apply('charSpacing', Number(e.target.value));
    });
    $e('#prop-line-height').addEventListener('input', (e) => {
      $e('#out-line-height').textContent = Number(e.target.value).toFixed(2);
      paintRange(e.target);
      Properties.apply('lineHeight', Number(e.target.value));
    });
    this.el.querySelectorAll('[data-case]').forEach((b) => b.addEventListener('click', () => this.setCase(b.dataset.case)));
    Hooks.on('sync', () => this.sync());
  },

  setCase(mode) {
    const texts = canvas.getActiveObjects().filter(isText);
    texts.forEach((t) => {
      const conv = (s) => (mode === 'upper' ? s.toLocaleUpperCase('fr') : mode === 'lower' ? s.toLocaleLowerCase('fr')
        : s.toLocaleLowerCase('fr').replace(/(^|[\s\-'’«(])(\p{L})/gu, (m, a, c) => a + c.toLocaleUpperCase('fr')));
      if (t.isEditing && t.selectionStart !== t.selectionEnd) {
        const a = t.selectionStart;
        const z = t.selectionEnd;
        const part = conv(t.text.slice(a, z));
        if (part.length === z - a) t.insertChars(part, null, a, z);
      } else {
        const next = conv(t.text);
        if (next.length !== t.text.length) t.styles = {}; // longueur changée (ß → SS) : styles par lettre retirés
        t.set('text', next);
      }
      t.initDimensions();
      t.setCoords();
    });
    canvas.requestRenderAll();
    if (texts.length) History.queue();
  },

  sync() {
    const t = canvas.getActiveObjects().find(isText);
    if (!t) return;
    const $e = (s) => this.el.querySelector(s);
    const w = t.fontWeight === 'bold' ? 700 : t.fontWeight === 'normal' ? 400 : Number(t.fontWeight) || 400;
    $e('#prop-font-weight').value = String(Math.round(w / 100) * 100);
    this.el.querySelectorAll('[data-align-text]').forEach((b) => b.classList.toggle('is-active', b.dataset.alignText === (t.textAlign || 'left')));
    $e('#prop-char-spacing').value = t.charSpacing || 0;
    $e('#out-char-spacing').textContent = t.charSpacing || 0;
    $e('#prop-line-height').value = t.lineHeight || 1.16;
    $e('#out-line-height').textContent = Number(t.lineHeight || 1.16).toFixed(2);
    paintRange($e('#prop-char-spacing'));
    paintRange($e('#prop-line-height'));
    // Police inconnue du menu (catalogue complet) : ajoutée aux récentes
    if (![...dom.propFontFamily.options].some((o) => o.value === t.fontFamily)) FontCatalog.syncSelect([t.fontFamily]);
    dom.propFontFamily.value = t.fontFamily;
  },
};

Hooks.on('init', () => {
  TypoPanel.mountUI();
  FontCatalog.syncSelect();
  // Accès en un clic : bouton « Aa » du rail (posé après la Bibliothèque et l'IA) et ⌘⇧F
  Hooks.on('boot', () => {
    const rail = html('<button class="rail-btn rail-btn-fonts" id="btn-fonts" type="button" title="Polices : Google Fonts + Fontshare (⌘⇧F)" aria-label="Polices"><span aria-hidden="true">Aa</span></button>');
    ($('#btn-ai') || $('#btn-library'))?.after(rail);
    rail.addEventListener('click', () => FontCatalog.open());
  });
  Keys.add((e, { mod, key }) => {
    if (mod && e.shiftKey && key === 'f') { e.preventDefault(); FontCatalog.open(); return true; }
    return false;
  });
  Hooks.on('sync', () => FontCatalog.targetNote?.());
  Hooks.on('docLoaded', () => FontCatalog.ensureDocumentFonts());
  // Police choisie sans sélection : utilisée par les prochains textes
  const baseUp = Tools.text.onMouseUp;
  Tools.text.onMouseUp = function onMouseUp(p, e) {
    baseUp.call(this, p, e);
    const t = canvas.getActiveObject();
    if (TEXT_DEFAULTS_DYNAMIC.fontFamily && isText(t)) { t.set('fontFamily', TEXT_DEFAULTS_DYNAMIC.fontFamily); ensureFont(t); }
  };
});
