/**
 * ============================================================================
 *  Chloe’s Touch — Sauvegarde en fichier (.ctouch)
 *
 *  Les projets vivent dans le navigateur (IndexedDB) : vider ses données de
 *  navigation, changer d'ordinateur ou de navigateur les fait disparaître.
 *  Ce module permet de les garder en fichier :
 *    - ⌘⇧S : enregistre le projet ouvert dans un fichier « Nom.ctouch » ;
 *    - galerie › « Sauvegarder tout » : tous les projets dans un seul fichier ;
 *    - ouvrir un .ctouch (bouton de la galerie, recherche ⌘K, ou glisser-déposer
 *      sur la page) : les projets sont AJOUTÉS (jamais d'écrasement) ;
 *    - rappel discret si aucune sauvegarde fichier depuis 14 jours.
 *  Format : JSON { format: 'chloes-touch', version: 1, app, exportedAt,
 *  projects: [{ name, createdAt, updatedAt, doc }] } — doc = document Fabric
 *  complet (images comprises), le même qu'enregistre l'app.
 *  ⚠️ Le fichier n'est pas chiffré, même si le coffre (verrou) est activé.
 * ============================================================================
 */
'use strict';

const BACKUP_EXT = '.ctouch';
const BACKUP_FORMAT = 'chloes-touch';
const BACKUP_LAST_KEY = 'studio-chloe-last-backup';
const BACKUP_REMIND_DAYS = 14;

const Backup = {
  lastBackup() {
    try { return Number(localStorage.getItem(BACKUP_LAST_KEY)) || 0; } catch { return 0; }
  },
  markDone() {
    try { localStorage.setItem(BACKUP_LAST_KEY, String(Date.now())); } catch { /* ignoré */ }
  },

  fileName(name) {
    const safe = String(name || 'Projet').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Projet';
    return `${safe}${BACKUP_EXT}`;
  },

  pack(projects) {
    return JSON.stringify({
      format: BACKUP_FORMAT,
      version: 1,
      app: APP_VERSION.number,
      exportedAt: new Date().toISOString(),
      projects,
    });
  },

  download(text, name) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    downloadURL(url, name);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  },

  /** Projet ouvert → fichier .ctouch */
  async saveCurrent() {
    if (!window.Projects?.current) return toast('Aucun projet ouvert.', 'error');
    await Projects.saveNow();
    const meta = Projects.current;
    const doc = ImagePool.expand(Doc.serialize());
    this.download(this.pack([{ name: meta.name, createdAt: meta.createdAt, updatedAt: Date.now(), doc }]), this.fileName(meta.name));
    this.markDone();
    toast(`Copie enregistrée : ${this.fileName(meta.name)}${Vault.enabled ? ' (fichier non chiffré)' : ''}`, 'success', 4500);
  },

  /** Tous les projets → un seul fichier */
  async saveAll() {
    if (Projects.current) await Projects.saveNow();
    const metas = await Projects.listAll();
    if (!metas.length) return toast('Aucun projet à sauvegarder.');
    toast(`Préparation de ${metas.length} projet${metas.length > 1 ? 's' : ''}…`);
    const projects = [];
    for (const m of metas) {
      const doc = await Projects.readDoc(m.id);
      if (doc) projects.push({ name: m.name, createdAt: m.createdAt, updatedAt: m.updatedAt, doc });
    }
    const day = new Date().toISOString().slice(0, 10);
    this.download(this.pack(projects), `Chloe’s Touch — tous les projets ${day}${BACKUP_EXT}`);
    this.markDone();
    toast(`${projects.length} projet${projects.length > 1 ? 's' : ''} sauvegardé${projects.length > 1 ? 's' : ''} dans un fichier${Vault.enabled ? ' (non chiffré)' : ''}`, 'success', 4500);
  },

  /** Lit un fichier .ctouch et ajoute ses projets */
  async importFile(file) {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return toast('Ce fichier n\'est pas une sauvegarde Chloe’s Touch lisible.', 'error');
    }
    // Un document seul (JSON exporté à la main) est accepté aussi
    const projects = data?.format === BACKUP_FORMAT ? data.projects : (data?.objects ? [{ name: file.name.replace(/\.[^.]+$/, ''), doc: data }] : null);
    if (!Array.isArray(projects) || !projects.length) return toast('Aucun projet trouvé dans ce fichier.', 'error');
    if (data.version > 1) toast('Fichier créé par une version plus récente : certains éléments peuvent manquer.');
    let opened = null;
    for (const p of projects) {
      const doc = typeof p.doc === 'string' ? p.doc : JSON.stringify(p.doc);
      if (projects.length === 1) {
        opened = await Projects.createFromDoc(doc, p.name || 'Projet importé');
      } else {
        // Plusieurs projets : écrits directement, sans les ouvrir un par un
        const now = Date.now();
        const meta = { id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`, name: p.name || 'Projet importé', boardIds: [], createdAt: p.createdAt || now, updatedAt: p.updatedAt || now, thumb: null, w: DEFAULT_PAGE.width, h: DEFAULT_PAGE.height };
        try {
          const parsed = JSON.parse(doc);
          if (parsed.page) { meta.w = parsed.page.width; meta.h = parsed.page.height; }
        } catch { /* taille par défaut */ }
        await Projects.writeDoc(meta.id, doc);
        await Projects.writeMeta(meta);
      }
    }
    if (opened) toast(`« ${opened.name} » ouvert depuis le fichier`, 'success');
    else {
      toast(`${projects.length} projets ajoutés à « Mes projets »`, 'success');
      if (typeof Gallery !== 'undefined') Gallery.open();
    }
  },

  pick() {
    const input = html(`<input type="file" accept="${BACKUP_EXT},application/json" hidden>`);
    document.body.appendChild(input);
    input.addEventListener('change', () => {
      if (input.files[0]) this.importFile(input.files[0]);
      input.remove();
    });
    input.click();
  },

  isBackupFile(file) { return /\.ctouch$/i.test(file?.name || ''); },

  /** Rappel discret : pas de sauvegarde fichier depuis 14 jours (une fois par session) */
  async remind() {
    if (!window.Projects) return;
    const last = this.lastBackup();
    const metas = await Projects.listAll().catch(() => []);
    if (!metas.length) return;
    const oldest = Math.min(...metas.map((m) => m.createdAt || Date.now()));
    const since = Date.now() - (last || oldest);
    const worth = metas.some((m) => (m.updatedAt || 0) > last); // du travail non sauvegardé en fichier
    if (since < BACKUP_REMIND_DAYS * 864e5 || !worth) return;
    const bar = html(`
      <div class="backup-nudge" role="status">
        <span>Vos projets ne sont gardés que dans ce navigateur. Pensez à en garder une copie en fichier.</span>
        <button class="btn btn-sm btn-primary" type="button" data-b="all">Sauvegarder tout</button>
        <button class="chip chip-icon" type="button" data-b="later" aria-label="Plus tard" title="Plus tard">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>`);
    document.body.appendChild(bar);
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-b]')?.dataset.b;
      if (!b) return;
      if (b === 'all') this.saveAll();
      else this.markDone(); // « Plus tard » : on redemandera dans 14 jours
      bar.remove();
    });
  },

  mountUI() {
    // Galerie : ouvrir un fichier / tout sauvegarder
    const actions = $('#gallery .gallery-actions');
    if (actions) {
      const buttons = html(`<div class="gallery-backup">
        <button class="pill pill-btn" type="button" id="gallery-import" title="Ouvrir une sauvegarde .ctouch (ou glissez le fichier sur la page)">Ouvrir un fichier</button>
        <button class="pill pill-btn" type="button" id="gallery-backup" title="Tous les projets dans un fichier .ctouch">Sauvegarder tout</button>
      </div>`);
      actions.prepend(buttons);
      buttons.querySelector('#gallery-import').addEventListener('click', () => this.pick());
      buttons.querySelector('#gallery-backup').addEventListener('click', () => this.saveAll());
    }
    // Glisser-déposer d'un .ctouch n'importe où sur la page
    window.addEventListener('drop', (e) => {
      const file = [...(e.dataTransfer?.files || [])].find((f) => this.isBackupFile(f));
      if (!file) return;
      e.preventDefault();
      e.stopPropagation();
      this.importFile(file);
    }, true);
    Keys.add((e, { mod, key }) => {
      if (mod && e.shiftKey && !e.altKey && key === 's') { e.preventDefault(); this.saveCurrent(); return true; }
      if (mod && !e.shiftKey && !e.altKey && key === 's') {
        // ⌘S : pas de « Enregistrer la page » du navigateur ; le projet est déjà enregistré
        e.preventDefault();
        if (Projects.current) Projects.saveNow();
        toast('Enregistré automatiquement dans « Mes projets » · ⌘⇧S pour une copie en fichier .ctouch', 'success', 4500);
        return true;
      }
      return false;
    });
    setTimeout(() => this.remind(), 60000);
  },
};

Hooks.on('boot', () => Backup.mountUI());
