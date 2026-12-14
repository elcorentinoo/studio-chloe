/**
 * ============================================================================
 *  Chloe’s Touch — Recherche d'outils et de commandes (⌘K / Ctrl + K)
 *
 *  Tapez « miroir », « dégradé », « mm », « polices »… puis Entrée.
 *  La liste réunit :
 *    - tous les outils du registre Tools (avec leur raccourci) ;
 *    - des commandes choisies (exports, projets, sauvegarde, unités, vue…) ;
 *    - les boutons visibles de l'interface (rail, barre du haut, panneau) :
 *      ce qui est possible sur la sélection actuelle apparaît tout seul.
 *  Recherche sans accents ni majuscules, sur le nom et des mots-clés ;
 *  les commandes récentes s'affichent en premier quand le champ est vide.
 * ============================================================================
 */
'use strict';

const PALETTE_RECENT_KEY = 'studio-chloe-palette-recent';
const PALETTE_MAX = 40;

/** « Dégradé » → « degrade » */
const normalizeSearch = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, ' ').trim();

const Palette = {
  /** Commandes choisies : [libellé, mots-clés, raccourci, action, disponible ?] */
  curated() {
    const sel = () => canvas.getActiveObjects();
    const one = () => canvas.getActiveObject();
    const list = [
      ['Exporter…', 'telecharger png jpg pdf svg webp enregistrer image', '⌘E', () => ExportDialog.open()],
      ['Contrôle avant impression', 'preflight imprimer impression verifier dpi flou fonds perdus coupe', '', () => Preflight.open()],
      ['Format de la page…', 'taille dimensions a4 a5 instagram story carte mm', '', () => PageFormat.open()],
      ['Polices…', 'typo typographie fonte google fontshare font', '⌘⇧F', () => FontCatalog.open()],
      ['Bibliothèque', 'modeles icones stickers templates', 'K', () => Library.open()],
      ['IA : générer une image', 'intelligence artificielle creer image texte vecteur', '', () => AIStudio.open()],
      ['Mes projets', 'galerie ouvrir projets', '⌘O', () => Gallery.open()],
      ['Nouveau projet', 'creer document vide', '', () => Projects.create({ name: 'Sans titre' })],
      ['Enregistrer une copie en fichier (.ctouch)', 'sauvegarder sauvegarde backup fichier telecharger projet', '⌘⇧S', () => Backup.saveCurrent()],
      ['Sauvegarder tous les projets en fichier', 'sauvegarde backup tout exporter projets', '', () => Backup.saveAll()],
      ['Ouvrir une sauvegarde (.ctouch)…', 'importer restaurer fichier sauvegarde backup', '', () => Backup.pick()],
      ['Unité : millimètres', 'mm unite mesure impression', '', () => Units.set('mm')],
      ['Unité : centimètres', 'cm unite mesure', '', () => Units.set('cm')],
      ['Unité : pixels', 'px unite mesure ecran', '', () => Units.set('px')],
      ['Annuler', 'retour arriere undo', '⌘Z', () => History.undo()],
      ['Rétablir', 'refaire redo', '⌘⇧Z', () => History.redo()],
      ['Tout sélectionner', 'selection tout', '⌘A', () => Arrange.selectAll()],
      ['Grouper', 'groupe assembler', '⌘G', () => Arrange.group(), () => sel().length > 1],
      ['Dissocier', 'degrouper groupe', '⌘⇧G', () => Arrange.ungroup(), () => one()?.type === 'group'],
      ['Dupliquer', 'copie copier double', '⌘D', () => Clipboard.duplicate(), () => sel().length > 0],
      ['Supprimer la sélection', 'effacer retirer', 'Suppr', () => deleteSelection(), () => sel().length > 0],
      ['Aligner à gauche', 'alignement gauche', '', () => Arrange.align('left'), () => sel().length > 0],
      ['Centrer horizontalement', 'alignement centre milieu', '', () => Arrange.align('hcenter'), () => sel().length > 0],
      ['Aligner à droite', 'alignement droite', '', () => Arrange.align('right'), () => sel().length > 0],
      ['Aligner en haut', 'alignement haut', '', () => Arrange.align('top'), () => sel().length > 0],
      ['Centrer verticalement', 'alignement centre milieu', '', () => Arrange.align('vcenter'), () => sel().length > 0],
      ['Aligner en bas', 'alignement bas', '', () => Arrange.align('bottom'), () => sel().length > 0],
      ['Répartir horizontalement', 'distribuer espacer', '', () => Arrange.distribute('h'), () => sel().length > 2],
      ['Répartir verticalement', 'distribuer espacer', '', () => Arrange.distribute('v'), () => sel().length > 2],
      ['Détourer l\'image', 'supprimer fond arriere plan remove background ia', '', () => BackgroundRemover.removeFromSelection(), () => isImage(one())],
      ['Rogner l\'image', 'recadrer crop', 'C', () => Cropper.start(), () => isImage(one())],
      ['Zoom : ajuster à l\'écran', 'vue zoom page entiere', '⌘0', () => Viewport.fit()],
      ['Zoom : 100 %', 'vue zoom taille reelle', '⌘1', () => Viewport.actualSize()],
      ['Thème sombre', 'nuit dark mode', '', () => Theme.apply('dark', true)],
      ['Thème clair', 'jour light mode', '', () => Theme.apply('light', true)],
      ['Raccourcis clavier et aide', 'aide help touches', '', () => Help.open()],
    ];
    return list.map(([label, keywords, shortcut, run, when]) => ({ label, keywords, shortcut, run, when, group: 'Commandes' }));
  },

  /** Outils du registre (rail) */
  tools() {
    const keyOf = {};
    Object.entries(typeof SHORTCUTS !== 'undefined' ? SHORTCUTS : {}).forEach(([k, tool]) => { keyOf[tool] ||= k.toUpperCase(); });
    return Object.keys(Tools)
      .filter((name) => TOOL_LABELS[name])
      .map((name) => ({ label: `Outil ${TOOL_LABELS[name]}`, keywords: `outil ${name}`, shortcut: keyOf[name] || '', run: () => setTool(name), group: 'Outils' }));
  },

  /** Boutons visibles de l'interface (selon la sélection du moment) */
  buttons() {
    const roots = ['.rail', '.topbar', '.panel'].map((s) => $(s)).filter(Boolean);
    const out = [];
    roots.forEach((root) => root.querySelectorAll('button').forEach((b) => {
      if (b.disabled || b.closest('[hidden]') || !b.offsetParent) return;
      if (b.dataset.tool || b.matches('.seg-btn, .chip-icon, [data-ref], .tf-unit, .fb-star')) return;
      const text = (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
      const title = (b.title || '').replace(/\s*\(.*\)\s*$/, '').trim();
      const label = text.length > 2 && text.length < 48 ? text : title;
      if (!label || label.length < 3) return;
      out.push({ label, keywords: `${title} ${text}`, shortcut: (b.title.match(/\(([^)]+)\)\s*$/) || [])[1] || '', run: () => b.click(), group: root.matches('.panel') ? 'Panneau' : 'Interface' });
    }));
    return out;
  },

  all() {
    const seen = new Set();
    return [...this.curated(), ...this.tools(), ...this.buttons()].filter((c) => {
      if (c.when && !c.when()) return false;
      const k = normalizeSearch(c.label).replace(/[^a-z0-9]/g, '');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  },

  score(c, words) {
    const label = normalizeSearch(c.label);
    const keywords = normalizeSearch(c.keywords);
    const hay = `${label} ${keywords}`;
    const keyWords = new Set(keywords.split(/\s+/));
    let total = 0;
    for (const w of words) {
      if (label.startsWith(w)) total += 100;
      else if (keyWords.has(w)) total += 90; // mot-clé exact (« mm », « pdf »…)
      else if (label.split(/[\s:'«»…()-]+/).some((part) => part.startsWith(w))) total += 70;
      else if (label.includes(w)) total += 50;
      else if (hay.includes(w)) total += 30;
      else {
        // lettres dans l'ordre (« dgrd » → « dégradé »)
        let i = 0;
        for (const ch of label) if (ch === w[i]) i += 1;
        if (i < w.length) return 0;
        total += 8;
      }
    }
    return total;
  },

  recent() {
    try { return JSON.parse(localStorage.getItem(PALETTE_RECENT_KEY) || '[]'); } catch { return []; }
  },
  pushRecent(label) {
    const list = [label, ...this.recent().filter((l) => l !== label)].slice(0, 6);
    try { localStorage.setItem(PALETTE_RECENT_KEY, JSON.stringify(list)); } catch { /* ignoré */ }
  },

  open() {
    if (this.el?.open) { this.input.select(); return; }
    this.commands = this.all();
    this.el = html(`
      <dialog class="cmdk" aria-label="Rechercher un outil ou une commande">
        <div class="cmdk-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input type="text" class="cmdk-input" placeholder="Rechercher un outil ou une commande…" autocomplete="off" spellcheck="false" aria-controls="cmdk-list">
          <kbd>Échap</kbd>
        </div>
        <ul class="cmdk-list" id="cmdk-list" role="listbox"></ul>
        <p class="cmdk-foot">↑ ↓ pour choisir · Entrée pour lancer</p>
      </dialog>`);
    document.body.appendChild(this.el);
    this.input = this.el.querySelector('.cmdk-input');
    this.list = this.el.querySelector('.cmdk-list');
    this.active = 0;
    this.el.addEventListener('close', () => { this.el.remove(); this.el = null; });
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.el.close(); });
    this.input.addEventListener('input', () => { this.active = 0; this.render(); });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = this.results.length;
        if (n) this.active = (this.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
        this.highlight();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.run(this.results[this.active]);
      }
    });
    this.render();
    this.el.showModal();
    this.input.focus();
  },

  render() {
    const q = normalizeSearch(this.input.value);
    if (!q) {
      const recent = this.recent().map((l) => this.commands.find((c) => c.label === l)).filter(Boolean).map((c) => ({ ...c, group: 'Récentes' }));
      const rest = this.commands.filter((c) => !recent.some((r) => r.label === c.label) && c.group !== 'Interface');
      this.results = [...recent, ...rest].slice(0, PALETTE_MAX);
    } else {
      const words = q.split(/\s+/).filter(Boolean);
      this.results = this.commands
        .map((c) => ({ c, s: this.score(c, words) }))
        .filter(({ s }) => s > 0)
        .sort((a, b) => b.s - a.s)
        .slice(0, PALETTE_MAX)
        .map(({ c }) => c);
    }
    let lastGroup = null;
    this.list.replaceChildren(...this.results.flatMap((c, i) => {
      const nodes = [];
      if (!q && c.group !== lastGroup) {
        nodes.push(html(`<li class="cmdk-group" role="presentation">${escapeHTML(c.group)}</li>`));
        lastGroup = c.group;
      }
      const li = html(`<li class="cmdk-item" role="option" data-i="${i}"><span>${escapeHTML(c.label)}</span>${c.shortcut ? `<kbd>${escapeHTML(c.shortcut)}</kbd>` : ''}</li>`);
      li.addEventListener('mousemove', () => { if (this.active !== i) { this.active = i; this.highlight(); } });
      li.addEventListener('click', () => this.run(c));
      nodes.push(li);
      return nodes;
    }));
    if (!this.results.length) this.list.append(html('<li class="cmdk-empty">Aucun résultat. Essayez un autre mot (ex. « texte », « export », « miroir »).</li>'));
    this.highlight();
  },

  highlight() {
    this.list.querySelectorAll('.cmdk-item').forEach((li) => {
      const on = Number(li.dataset.i) === this.active;
      li.classList.toggle('is-active', on);
      li.setAttribute('aria-selected', String(on));
      if (on) li.scrollIntoView({ block: 'nearest' });
    });
  },

  run(c) {
    if (!c) return;
    this.pushRecent(c.label);
    this.el?.close();
    // Laisse la fenêtre se fermer avant d'ouvrir une autre fenêtre ou de changer d'outil
    setTimeout(() => {
      try { c.run(); } catch (err) { console.error('[⌘K]', err); toast(`« ${c.label} » n'est pas disponible ici.`, 'error'); }
    }, 0);
  },

  mount() {
    const btn = html(`
      <button class="pill pill-btn cmdk-trigger" type="button" id="btn-cmdk" title="Rechercher un outil ou une commande (⌘K)" aria-label="Rechercher un outil ou une commande">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <span class="hide-sm">Rechercher</span><kbd class="hide-sm">⌘K</kbd>
      </button>`);
    $('.topbar-actions')?.prepend(btn);
    btn.addEventListener('click', () => this.open());
    Keys.add((e, { mod, key }) => {
      if (mod && !e.shiftKey && !e.altKey && key === 'k') { e.preventDefault(); this.open(); return true; }
      return false;
    });
  },
};

Hooks.on('boot', () => Palette.mount());
