/**
 * ============================================================================
 *  Chloe’s Touch — Synchronisation des projets entre appareils (Supabase)
 *
 *  Connexion : lien magique par e-mail (ou code à 6 chiffres reçu dans le
 *  même e-mail, pratique quand l'app est installée sur l'écran d'accueil).
 *  Aucune création de compte depuis l'app (shouldCreateUser: false) ; seules
 *  les adresses de la liste serveur public.ct_allowlist peuvent synchroniser
 *  (vérifié par les règles d'accès, pas seulement par l'app).
 *
 *  Stockage (projet Supabase « bYOUdget », séparé des autres apps) :
 *    - table public.ct_projects : une ligne par projet (horodatage de version,
 *      suppression, chiffré ou non, taille…) ;
 *    - fichiers « chloes-touch/<user_id>/<projet>.json » : le projet complet
 *      { v, meta, doc } ou, si le verrou est activé, { v, enc: { iv, data } }
 *      chiffré sur l'appareil (AES-GCM, clé du verrou) ;
 *    - table public.ct_settings : configuration du verrou partagée entre
 *      appareils (clés enveloppées par l'empreinte / le code de secours).
 *
 *  Règles :
 *    - toute écriture locale (enregistrement, renommage, tableaux…) marque le
 *      projet « à envoyer » ; envoi groupé quelques secondes plus tard ;
 *    - récupération à l'ouverture, au retour de la connexion, quand l'app
 *      revient au premier plan et toutes les 2 minutes ;
 *    - conflit (modifié ici ET ailleurs depuis la dernière synchro) : la
 *      version la plus récente gagne, l'autre devient un projet
 *      « … (autre appareil) » — rien n'est perdu ;
 *    - suppression : propagée aux autres appareils (ligne marquée supprimée) ;
 *    - FILET DE SÉCURITÉ : avant que la synchro remplace ou supprime un projet
 *      sur un appareil, la version locale est mise de côté sur cet appareil
 *      pendant 30 jours (« meta » › sync-trash:…), restaurable en un clic ;
 *    - jamais d'envoi qui écrase une version distante inconnue : un projet
 *      présent des deux côtés sans historique commun est traité en conflit.
 *  L'app marche toujours sans connexion : la synchro rattrape ensuite.
 * ============================================================================
 */
'use strict';

const SYNC_CONFIG = Object.freeze({
  url: 'https://pzskvizrlaizfwylqemp.supabase.co',
  // Clé « publishable » : faite pour être dans le code d'une app (les règles d'accès protègent les données)
  key: 'sb_publishable_OHVEXC2CYAWlTjZvxaG-eA_WUJSmSLM',
  lib: 'vendor/supabase-js-2.120.0/supabase.js',
  bucket: 'chloes-touch',
  flag: 'studio-chloe-sync',         // synchro activée sur cet appareil
  pushDelay: 4000,                   // ms après la dernière modification
  every: 120000,                     // récupération périodique (app visible)
  conflictSuffix: ' (autre appareil)',
});

/* ---------- binaire ⇄ base64 (par blocs : pas de dépassement de pile) ---------- */
const b64Encode = (buf) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const b64Decode = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
/** Objet avec des Uint8Array / ArrayBuffer → JSON transportable, et retour */
const packBinary = (v) => {
  if (v instanceof Uint8Array || v instanceof ArrayBuffer) return { $b: b64Encode(v) };
  if (Array.isArray(v)) return v.map(packBinary);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, packBinary(x)]));
  return v;
};
const unpackBinary = (v) => {
  if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.$b === 'string' && Object.keys(v).length === 1) return b64Decode(v.$b);
  if (Array.isArray(v)) return v.map(unpackBinary);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpackBinary(x)]));
  return v;
};

const Sync = {
  client: null,
  user: null,
  allowed: null,
  state: { deviceId: null, projects: {}, last: 0, vaultSig: null, reencryptLocal: false, usage: 0, count: 0 },
  applying: false,  // écritures venues du serveur : à ne pas renvoyer
  running: false,
  again: false,
  timer: null,
  status: 'off',    // off | idle | syncing | offline | error | denied | locked
  message: '',

  /* ---------- état local (IndexedDB, magasin « meta ») ---------- */
  async loadState() {
    try { Object.assign(this.state, (await Store.get('meta', 'sync')) || {}); } catch { /* ignoré */ }
    this.state.projects ||= {};
    this.state.deviceId ||= `${(navigator.platform || 'appareil').replace(/\s+/g, '-').slice(0, 20)}-${Math.random().toString(36).slice(2, 8)}`;
  },
  async saveState() {
    try { await Store.put('meta', this.state, 'sync'); } catch { /* ignoré */ }
  },
  st(id) { return (this.state.projects[id] ||= { remoteAt: 0, dirty: false, gen: 0 }); },
  enabledHere() {
    try { return localStorage.getItem(SYNC_CONFIG.flag) === '1'; } catch { return false; }
  },
  setEnabledHere(on) {
    try { if (on) localStorage.setItem(SYNC_CONFIG.flag, '1'); else localStorage.removeItem(SYNC_CONFIG.flag); } catch { /* ignoré */ }
  },

  /* ---------- connexion ---------- */
  async connect() {
    if (this.client) return this.client;
    if (!window.supabase?.createClient) await loadScript(SYNC_CONFIG.lib);
    this.client = window.supabase.createClient(SYNC_CONFIG.url, SYNC_CONFIG.key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'chloes-touch-auth' },
    });
    this.client.auth.onAuthStateChange((event, session) => {
      const before = this.user?.id;
      this.user = session?.user || null;
      if (this.user && this.user.id !== before) setTimeout(() => this.onSignedIn(), 0);
      if (!this.user && event === 'SIGNED_OUT') this.setStatus('off');
    });
    const { data } = await this.client.auth.getSession();
    this.user = data.session?.user || null;
    return this.client;
  },

  async onSignedIn() {
    this.setEnabledHere(true);
    this.allowed = null;
    if (!(await this.checkAllowed())) return;
    this.setStatus('idle');
    this.kick();
    this.render();
  },

  async checkAllowed() {
    const { data, error } = await this.client.rpc('ct_is_allowed');
    if (error) { this.setStatus('error', 'Vérification du compte impossible.'); return false; }
    this.allowed = data === true;
    if (!this.allowed) {
      this.setStatus('denied', 'Synchronisation réservée : cette adresse n\'est pas autorisée.');
      toast('Synchronisation réservée : cette adresse n\'est pas autorisée. L\'app reste utilisable sur cet appareil.', 'error', 7000);
      await this.signOut({ quiet: true });
      this.setStatus('denied', 'Synchronisation réservée : cette adresse n\'est pas autorisée.');
    }
    return this.allowed;
  },

  async sendLink(email) {
    await this.connect();
    const { error } = await this.client.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname },
    });
    if (error) throw new Error(this.explain(error));
  },

  async verifyCode(email, code) {
    await this.connect();
    const { error } = await this.client.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.replace(/\s/g, ''), type: 'email' });
    if (error) throw new Error(this.explain(error));
  },

  explain(error) {
    const m = String(error?.message || error || '');
    if (/signups? not allowed|not found|user not found/i.test(m)) return 'Synchronisation réservée : cette adresse n\'est pas autorisée.';
    if (/rate limit|too many|security purposes/i.test(m)) return 'Trop de demandes de connexion : réessayez dans quelques minutes.';
    if (/expired|invalid/i.test(m)) return 'Code incorrect ou expiré : demandez un nouvel e-mail.';
    if (/fetch|network/i.test(m)) return 'Pas de connexion internet.';
    return m || 'Connexion impossible.';
  },

  async signOut({ quiet = false } = {}) {
    try { await this.client?.auth.signOut({ scope: 'local' }); } catch { /* hors ligne : session locale effacée quand même */ }
    this.user = null;
    this.setEnabledHere(false);
    // Les projets restent sur l'appareil ; à la prochaine connexion, on compare à nouveau tout
    this.state.projects = {};
    this.state.vaultSig = null;
    await this.saveState();
    if (!quiet) toast('Synchronisation désactivée sur cet appareil. Vos projets y restent.');
    this.setStatus('off');
    this.render();
  },

  /* ---------- suivi des modifications locales ---------- */
  markDirty(id) {
    if (this.applying || !id) return;
    const s = this.st(id);
    s.dirty = true;
    s.gen = (s.gen || 0) + 1;
    delete s.pendingDelete;
    this.saveState();
    this.schedule();
  },
  markDeleted(id) {
    if (this.applying || !id) return;
    const s = this.st(id);
    s.pendingDelete = true;
    s.dirty = false;
    this.saveState();
    this.schedule();
  },

  schedule(delay = SYNC_CONFIG.pushDelay) {
    if (!this.user) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), delay);
  },
  kick() { this.schedule(300); },

  /* ---------- cycle de synchronisation ---------- */
  async run() {
    if (!this.user || !this.client) return;
    if (this.running) { this.again = true; return; }
    if (!navigator.onLine) { this.setStatus('offline'); return; }
    if (!Vault.unlocked || Projects.suspended) { this.setStatus('locked'); return; }
    if (this.allowed === null && !(await this.checkAllowed())) return;
    if (!this.allowed) return;
    this.running = true;
    this.setStatus('syncing');
    try {
      await Projects.flush();
      if (!(await this.syncVault())) return;
      await this.pull();
      await this.push();
      this.state.last = Date.now();
      this.setStatus('idle');
    } catch (err) {
      console.error('[Synchro]', err);
      this.setStatus(navigator.onLine ? 'error' : 'offline', navigator.onLine ? (err.message || 'Erreur de synchronisation') : '');
    } finally {
      this.running = false;
      await this.saveState();
      this.render();
      if (this.again) { this.again = false; this.schedule(1000); }
    }
  },

  path(id) { return `${this.user.id}/${id}.json`; },

  /** Projet local → texte du fichier (chiffré si le verrou est activé) */
  async pack(id) {
    const meta = await Projects.readMeta(await Store.get('projects', id));
    const doc = await Projects.readDoc(id);
    if (!meta || doc == null) return null;
    const body = { v: 1, meta: { name: meta.name, boardIds: meta.boardIds || [], createdAt: meta.createdAt, updatedAt: meta.updatedAt, w: meta.w, h: meta.h, thumb: meta.thumb || null }, doc };
    if (!Vault.enabled) return { meta, text: JSON.stringify(body) };
    const sealed = await Vault.seal(body);
    return { meta, text: JSON.stringify({ v: 1, enc: { iv: b64Encode(sealed.iv), data: b64Encode(sealed.data) } }) };
  },

  async unpack(text) {
    const o = JSON.parse(text);
    if (!o.enc) return o;
    if (!Vault.key) throw new Error('Projet chiffré : déverrouillez avec votre empreinte.');
    return Vault.unseal({ iv: b64Decode(o.enc.iv), data: b64Decode(o.enc.data) });
  },

  async download(id) {
    const { data, error } = await this.client.storage.from(SYNC_CONFIG.bucket).download(this.path(id));
    if (error) throw new Error(`Téléchargement impossible (${error.message || error})`);
    return this.unpack(await data.text());
  },

  /* ---------- filet de sécurité (versions remplacées / supprimées) ---------- */
  TRASH_DAYS: 30,
  TRASH_MAX: 40,

  /** Met de côté la version locale d'un projet avant qu'elle soit remplacée / supprimée */
  async snapshot(id, reason) {
    const body = await this.packLocalBody(id);
    if (!body) return;
    const at = Date.now();
    const key = `sync-trash:${at}:${id}`;
    const entry = { key, id, at, reason, name: body.meta.name || 'Sans titre' };
    entry.body = Vault.enabled && Vault.key ? { sealed: await Vault.seal(body) } : body; // chiffré si le verrou est actif
    await Store.put('meta', entry, key);
    await this.pruneTrash();
  },

  async trash() {
    const all = await Store.all('meta').catch(() => []);
    return all.filter((e) => e && typeof e.key === 'string' && e.key.startsWith('sync-trash:')).sort((a, b) => b.at - a.at);
  },

  async pruneTrash() {
    const list = await this.trash();
    const limit = Date.now() - this.TRASH_DAYS * 864e5;
    const perProject = new Map();
    const drop = list.filter((e, i) => {
      const n = (perProject.get(e.id) || 0) + 1;
      perProject.set(e.id, n);
      return e.at < limit || i >= this.TRASH_MAX || n > 3; // 3 versions au plus par projet
    });
    await Promise.all(drop.map((e) => Store.del('meta', e.key)));
  },

  async restore(key) {
    const entry = (await this.trash()).find((e) => e.key === key);
    if (!entry) return;
    const body = entry.body.sealed ? await Vault.unseal(entry.body.sealed) : entry.body;
    const id = uid();
    const now = Date.now();
    await Projects.writeDoc(id, body.doc);
    await Projects.writeMeta({ ...body.meta, id, name: `${entry.name} (restauré)`, createdAt: now, updatedAt: now });
    await Store.del('meta', key);
    toast(`« ${entry.name} » restauré dans Mes projets`, 'success');
    if (typeof Gallery !== 'undefined' && !$('#gallery')?.hidden) Gallery.refresh();
    this.render();
  },

  /** Écrit un projet reçu sans le renvoyer au serveur */
  async writeLocal(id, body) {
    if (await Store.get('projects', id)) await this.snapshot(id, 'remplacé par la version d\'un autre appareil');
    this.applying = true;
    try {
      await Projects.writeDoc(id, body.doc);
      await Projects.writeMeta({ ...body.meta, id, boardIds: body.meta.boardIds || [] });
    } finally {
      this.applying = false;
    }
    if (Projects.current?.id === id) {
      await Projects.open(id);
      toast('Projet mis à jour depuis un autre appareil');
    }
  },

  /** Garde une version en projet séparé « … (autre appareil) » (envoyé ensuite) */
  async keepCopy(body) {
    const id = uid();
    const meta = { ...body.meta, id, name: `${body.meta.name || 'Sans titre'}${SYNC_CONFIG.conflictSuffix}`, createdAt: Date.now() };
    await Projects.writeDoc(id, body.doc);
    await Projects.writeMeta(meta); // marque le projet « à envoyer »
    toast(`Modifié sur deux appareils : l'autre version est gardée dans « ${meta.name} »`, 'info', 7000);
  },

  async removeLocal(id) {
    await this.snapshot(id, 'supprimé depuis un autre appareil');
    this.applying = true;
    try { await Projects.remove(id); } finally { this.applying = false; }
  },

  /** Serveur → appareil */
  async pull() {
    const { data: rows, error } = await this.client.from('ct_projects').select('id, updated_at, deleted, encrypted, size');
    if (error) throw new Error(error.message);
    const locals = new Map((await Projects.listAll()).map((m) => [m.id, m]));
    this.sizes = new Map(rows.filter((r) => !r.deleted).map((r) => [r.id, Number(r.size) || 0]));
    this.updateUsage();
    for (const r of rows) {
      const s = this.st(r.id);
      const local = locals.get(r.id);
      const remoteAt = Number(r.updated_at) || 0;
      if (r.deleted) {
        if (local && s.dirty && local.updatedAt > remoteAt) continue; // modifié ici après la suppression : on le garde (renvoyé plus bas)
        if (local) await this.removeLocal(r.id);
        this.state.projects[r.id] = { remoteAt, dirty: false, gen: 0, deleted: true };
        continue;
      }
      if (remoteAt <= (s.remoteAt || 0)) continue;           // déjà connu
      if (local && local.updatedAt === remoteAt) { s.remoteAt = remoteAt; continue; } // identique
      if (r.encrypted && !Vault.key) continue;                // chiffré, pas de clé ici (verrou en cours d'adoption)
      const body = await this.download(r.id);
      const changedHere = local && (s.dirty || !s.remoteAt);
      if (changedHere) {
        if (local.updatedAt >= remoteAt) {
          await this.keepCopy(body);                         // la version locale gagne (renvoyée plus bas)
          s.remoteAt = remoteAt;
          s.dirty = true;
          continue;
        }
        const mine = await this.packLocalBody(r.id);          // la version distante gagne
        if (mine) await this.keepCopy(mine);
      }
      await this.writeLocal(r.id, body);
      s.remoteAt = remoteAt;
      s.dirty = false;
    }
    if (typeof Gallery !== 'undefined' && !$('#gallery')?.hidden) Gallery.refresh();
  },

  async packLocalBody(id) {
    const meta = await Projects.readMeta(await Store.get('projects', id));
    const doc = await Projects.readDoc(id);
    return meta && doc != null ? { meta: { ...meta }, doc } : null;
  },

  /** Appareil → serveur */
  async push() {
    const locals = await Projects.listAll();
    for (const meta of locals) {
      const s = this.st(meta.id);
      if (!s.dirty && s.remoteAt === meta.updatedAt) continue;
      if (!s.dirty && s.remoteAt && s.remoteAt >= meta.updatedAt) continue;
      const gen = s.gen || 0;
      const packed = await this.pack(meta.id);
      if (!packed) continue;
      const blob = new Blob([packed.text], { type: 'application/json' });
      const up = await this.client.storage.from(SYNC_CONFIG.bucket).upload(this.path(meta.id), blob, { upsert: true, contentType: 'application/json' });
      if (up.error) throw new Error(`Envoi impossible : ${up.error.message}`);
      const m = packed.meta;
      const { error } = await this.client.from('ct_projects').upsert({
        id: m.id, updated_at: m.updatedAt, created_at: m.createdAt, deleted: false, encrypted: Vault.enabled,
        name: Vault.enabled ? null : m.name, w: m.w || null, h: m.h || null, size: blob.size,
        device: this.state.deviceId, synced_at: new Date().toISOString(),
      }, { onConflict: 'user_id,id' });
      if (error) throw new Error(`Envoi impossible : ${error.message}`);
      s.remoteAt = m.updatedAt;
      this.sizes?.set(m.id, blob.size);
      s.dirty = (s.gen || 0) !== gen; // modifié pendant l'envoi : on renverra
      if (s.dirty) this.again = true;
    }
    // Suppressions faites ici
    for (const [id, s] of Object.entries(this.state.projects)) {
      if (!s.pendingDelete) continue;
      const now = Date.now();
      const { error } = await this.client.from('ct_projects').upsert({ id, updated_at: now, deleted: true, name: null, size: 0, device: this.state.deviceId, synced_at: new Date().toISOString() }, { onConflict: 'user_id,id' });
      if (error) throw new Error(error.message);
      await this.client.storage.from(SYNC_CONFIG.bucket).remove([this.path(id)]);
      this.state.projects[id] = { remoteAt: now, dirty: false, gen: 0, deleted: true };
      this.sizes?.delete(id);
    }
    this.updateUsage();
  },

  updateUsage() {
    if (!this.sizes) return;
    this.state.count = this.sizes.size;
    this.state.usage = [...this.sizes.values()].reduce((a, b) => a + b, 0);
  },

  /* ---------- verrou par empreinte partagé entre appareils ---------- */
  vaultSig(config) {
    if (!config) return null;
    const id = config.credId instanceof Uint8Array ? b64Encode(config.credId) : JSON.stringify(config.credId);
    const salt = config.recovery?.salt ? b64Encode(config.recovery.salt) : '';
    return `${id}:${salt}`;
  },

  /** Renvoie false si la synchro doit s'arrêter (verrou à déverrouiller, verrous différents) */
  async syncVault() {
    const { data: row, error } = await this.client.from('ct_settings').select('vault, vault_at').maybeSingle();
    if (error) throw new Error(error.message);
    const remote = row?.vault ? unpackBinary(row.vault) : null;
    const localSig = this.vaultSig(Vault.config);
    const remoteSig = this.vaultSig(remote);
    const known = this.state.vaultSig ?? null;
    if (localSig === remoteSig) { this.state.vaultSig = localSig; return true; }

    const localChanged = localSig !== known;
    const remoteChanged = remoteSig !== known;
    if (localChanged && !remoteChanged) {
      // Activé / désactivé / remplacé ici → partagé avec les autres appareils
      const { error: e } = await this.client.from('ct_settings').upsert({ vault: Vault.config ? packBinary(Vault.config) : null, vault_at: Date.now(), updated_at: new Date().toISOString() });
      if (e) throw new Error(e.message);
      this.state.vaultSig = localSig;
      return true;
    }
    if (remoteChanged && !localChanged) {
      if (remote && !Vault.config) {
        // Verrou activé sur un autre appareil : on l'adopte, puis on demande l'empreinte
        Vault.config = remote;
        await Store.put('meta', remote, 'vault');
        this.state.vaultSig = remoteSig;
        this.state.reencryptLocal = true;
        await this.saveState();
        await Projects.flush();
        Projects.suspended = true;
        Projects.current = null;
        Doc.open(null);
        LockScreen.show();
        this.offerVaultEscape();
        this.setStatus('locked');
        toast('Le verrou par empreinte est activé sur vos autres appareils : déverrouillez pour retrouver vos projets.', 'info', 8000);
        return false;
      }
      if (!remote && Vault.config && Vault.key) {
        // Verrou désactivé sur un autre appareil : on le désactive ici aussi
        await Vault.disable();
        this.state.vaultSig = null;
        toast('Le verrou par empreinte a été désactivé sur un autre appareil : désactivé ici aussi.');
        return true;
      }
      if (remote && Vault.config && Vault.key) {
        // Nouvelle empreinte / nouveau code ailleurs, même clé maîtresse : on reprend la configuration
        Vault.config = remote;
        await Store.put('meta', remote, 'vault');
        this.state.vaultSig = remoteSig;
        return true;
      }
      return false;
    }
    this.setStatus('error', 'Le verrou a été activé séparément sur deux appareils. Désactivez-le sur cet appareil, puis synchronisez.');
    return false;
  },

  /**
   * Écran de verrouillage d'un verrou venu d'un autre appareil : porte de sortie
   * qui garde les projets locaux accessibles (synchro désactivée ici).
   */
  offerVaultEscape() {
    const card = $('#lock-screen .lock-card');
    if (!card || card.querySelector('#lock-sync-escape')) return;
    const btn = html('<button class="lock-link" type="button" id="lock-sync-escape">Ne pas utiliser le verrou sur cet appareil (synchronisation désactivée ici, projets locaux intacts)</button>');
    card.querySelector('#lock-error').before(btn);
    btn.addEventListener('click', async () => {
      Vault.config = null;
      Vault.key = null;
      await Store.del('meta', 'vault');
      this.state.reencryptLocal = false;
      btn.remove();
      await this.signOut({ quiet: true });
      LockScreen.hide();
      await Projects.boot();
      toast('Synchronisation désactivée sur cet appareil. Vos projets locaux sont intacts.', 'info', 6000);
    });
  },

  /** Après déverrouillage d'un verrou adopté : chiffre aussi les données locales */
  async afterUnlock() {
    if (this.state.reencryptLocal && Vault.key) {
      this.applying = true;
      try { await Projects.reencryptAll(true); } finally { this.applying = false; }
      this.state.reencryptLocal = false;
      await this.saveState();
    }
    $('#lock-sync-escape')?.remove();
    this.kick();
  },

  /* ---------- interface ---------- */
  setStatus(status, message = '') {
    this.status = status;
    this.message = message;
    this.renderBadge();
    if (this.sheet?.el.open) this.renderSheet();
  },

  statusText() {
    const ago = (t) => {
      if (!t) return 'jamais';
      const m = Math.round((Date.now() - t) / 60000);
      return m < 1 ? 'à l\'instant' : m < 60 ? `il y a ${m} min` : new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    };
    return {
      off: 'Synchronisation désactivée sur cet appareil',
      idle: `À jour · dernière synchro ${ago(this.state.last)}`,
      syncing: 'Synchronisation en cours…',
      offline: 'Hors ligne : vos modifications partiront au retour de la connexion',
      error: this.message || 'Erreur de synchronisation',
      denied: this.message || 'Synchronisation réservée',
      locked: 'En attente du déverrouillage',
    }[this.status] || '';
  },

  renderBadge() {
    const chip = $('#btn-project');
    if (!chip) return;
    let b = chip.querySelector('.sync-badge');
    if (!b) { b = html('<span class="sync-badge" aria-hidden="true"></span>'); chip.prepend(b); }
    b.dataset.status = this.status;
    b.hidden = this.status === 'off';
    chip.title = this.status === 'off' ? 'Mes projets (⌘/Ctrl + O)' : `Mes projets — ${this.statusText()}`;
  },

  render() {
    this.renderBadge();
    if (this.sheet?.el.open) this.renderSheet();
  },

  open() {
    if (!this.sheet) {
      this.sheet = Sheet.create({ title: 'Synchroniser mes projets', body: '<div id="sync-body"></div><div id="sync-trash" hidden></div>' });
    }
    this.renderSheet();
    this.sheet.open();
  },

  async renderTrash() {
    const box = this.sheet?.$('#sync-trash');
    if (!box) return;
    const list = await this.trash();
    box.hidden = !list.length;
    if (!list.length) return;
    const when = (t) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    box.innerHTML = `<h3 class="sheet-section">Filet de sécurité (${list.length})</h3>
      <p class="field-note">Versions remplacées ou supprimées par la synchronisation sur cet appareil, gardées ${this.TRASH_DAYS} jours.</p>
      <ul class="sync-trash-list">${list.map((e) => `<li><span><strong>${escapeHTML(e.name)}</strong><small>${escapeHTML(e.reason)} · ${when(e.at)}</small></span>
        <button class="btn btn-sm" type="button" data-restore="${escapeHTML(e.key)}">Restaurer</button></li>`).join('')}</ul>`;
    box.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', () => this.restore(b.dataset.restore)));
  },

  renderSheet() {
    const body = this.sheet.$('#sync-body');
    setTimeout(() => this.renderTrash(), 0);
    const mb = (b) => `${Units.number((b || 0) / 1e6, 1)} Mo`;
    if (this.user) {
      body.innerHTML = `
        <div class="sync-card sync-${this.status}">
          <span class="sync-dot" aria-hidden="true"></span>
          <div><strong>${escapeHTML(this.user.email || '')}</strong><small>${escapeHTML(this.statusText())}</small></div>
        </div>
        <p class="field-note">${this.state.count} projet${this.state.count > 1 ? 's' : ''} en ligne · ${mb(this.state.usage)} utilisés${Vault.enabled ? ' · chiffrés par votre empreinte' : ''}. Vos projets suivent sur tous les appareils où vous êtes connectée ; ils restent aussi sur chaque appareil, utilisables hors ligne.</p>
        <div class="btn-row">
          <button class="btn" type="button" id="sync-out">Se déconnecter ici</button>
          <button class="btn btn-primary" type="button" id="sync-now" ${this.running ? 'disabled' : ''}>Synchroniser maintenant</button>
        </div>`;
      body.querySelector('#sync-now').addEventListener('click', () => this.run());
      body.querySelector('#sync-out').addEventListener('click', () => this.signOut());
      return;
    }
    body.innerHTML = `
      <p>Retrouvez vos projets sur tous vos appareils (Mac, iPhone, iPad…). Connexion sans mot de passe : vous recevez un e-mail.</p>
      <form id="sync-form" class="sync-form">
        <input class="input" type="email" id="sync-email" placeholder="Votre adresse e-mail" autocomplete="email" required>
        <button class="btn btn-primary" type="submit" id="sync-send">Recevoir l'e-mail de connexion</button>
      </form>
      <form id="sync-code-form" class="sync-form" hidden>
        <p class="field-note" id="sync-sent"></p>
        <input class="input" type="text" id="sync-code" inputmode="numeric" autocomplete="one-time-code" placeholder="Code à 6 chiffres reçu par e-mail" maxlength="10">
        <button class="btn" type="submit">Valider le code</button>
      </form>
      <p class="field-note">${this.status === 'denied' ? `<strong>${escapeHTML(this.message)}</strong> ` : ''}Synchronisation réservée aux adresses autorisées. Sans connexion, l'app fonctionne normalement sur cet appareil.</p>
      <p class="sync-error" id="sync-error" role="alert"></p>`;
    const $b = (s) => body.querySelector(s);
    const fail = (err) => { $b('#sync-error').textContent = err.message || String(err); };
    ['#sync-email', '#sync-code'].forEach((s) => $b(s).addEventListener('keydown', (e) => e.stopPropagation()));
    $b('#sync-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = $b('#sync-email').value;
      $b('#sync-send').disabled = true;
      $b('#sync-error').textContent = '';
      try {
        await this.sendLink(email);
        this.pendingEmail = email;
        $b('#sync-code-form').hidden = false;
        $b('#sync-sent').innerHTML = `E-mail envoyé à <strong>${escapeHTML(email)}</strong>. Touchez le lien <strong>sur cet appareil</strong>, ou tapez ici le code qu'il contient (pratique si l'app est installée sur l'écran d'accueil).`;
        $b('#sync-code').focus();
      } catch (err) { fail(err); } finally { $b('#sync-send').disabled = false; }
    });
    $b('#sync-code-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await this.verifyCode(this.pendingEmail || $b('#sync-email').value, $b('#sync-code').value);
        toast('Connectée : synchronisation de vos projets…', 'success');
      } catch (err) { fail(err); }
    });
  },

  mountUI() {
    const actions = $('#gallery .gallery-actions');
    if (actions) {
      const btn = html(`<button class="pill pill-btn" type="button" id="gallery-sync" title="Retrouver mes projets sur tous mes appareils">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a5 5 0 0 1-.5-9.97A6 6 0 0 1 18 8.5a4.5 4.5 0 0 1-.5 9.5z"/><path d="m9.5 13 2 2 3.5-3.5"/></svg>
        Synchroniser</button>`);
      actions.prepend(btn);
      btn.addEventListener('click', () => this.open());
    }
  },

  /* ---------- branchements sur les projets et le verrou ---------- */
  patch() {
    const wrapAfter = (obj, name, after) => {
      const base = obj[name].bind(obj);
      obj[name] = async (...args) => { const r = await base(...args); after(...args); return r; };
    };
    wrapAfter(Projects, 'writeMeta', (meta) => this.markDirty(meta?.id));
    wrapAfter(Projects, 'writeDoc', (id) => this.markDirty(id));
    const baseRemove = Projects.remove.bind(Projects);
    Projects.remove = async (id) => { this.markDeleted(id); return baseRemove(id); };
    ['enable', 'disable', 'replacePasskey', 'newRecovery'].forEach((n) => wrapAfter(Vault, n, () => this.kick()));
    wrapAfter(Projects, 'boot', () => { if (this.user) this.afterUnlock(); });
  },

  async init() {
    // Attend que les projets soient prêts (base ouverte, projet ouvert ou écran de verrouillage)
    const t0 = Date.now();
    while (Date.now() - t0 < 8000 && !(Store.db && (Projects.current || Vault.enabled))) await new Promise((r) => setTimeout(r, 60));
    await this.loadState();
    this.patch();
    this.mountUI();
    this.renderBadge();
    const fromEmailLink = /access_token=|type=magiclink|error_description=/.test(location.hash);
    if (this.enabledHere() || fromEmailLink) {
      try {
        await this.connect();
        if (this.user) await this.onSignedIn();
        else if (this.enabledHere()) this.setStatus('off');
      } catch (err) {
        console.warn('[Synchro]', err);
        this.setStatus(navigator.onLine ? 'error' : 'offline', 'Synchronisation indisponible pour l\'instant.');
      }
    }
    window.addEventListener('online', () => this.kick());
    window.addEventListener('offline', () => { if (this.user) this.setStatus('offline'); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.kick(); });
    setInterval(() => { if (document.visibilityState === 'visible') this.run(); }, SYNC_CONFIG.every);
  },
};

// Après le démarrage des projets (boot de js/projects.js)
Hooks.on('boot', () => { setTimeout(() => Sync.init(), 0); });
