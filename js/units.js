/**
 * ============================================================================
 *  Chloe’s Touch — Unités du document & bulle de mesure
 *
 *  - Unité par document : px, mm ou cm (state.page.unit, enregistrée avec le
 *    document). Par défaut : mm pour les formats d'impression (300 dpi),
 *    px pour les formats écran. La conversion utilise la résolution de la
 *    page (state.page.dpi, 96 par défaut) : 1 mm = dpi / 25,4 px.
 *  - Le panneau Transformation, les règles, les mesures entre objets et la
 *    bulle affichent les valeurs dans cette unité.
 *  - Bulle près de l'objet pendant qu'on le manipule : L × H quand on
 *    l'agrandit, X / Y quand on le déplace, angle quand on le tourne.
 *  - On peut taper une valeur avec son unité dans le panneau
 *    Transformation : « 50mm », « 2,5 cm », « 300px ».
 * ============================================================================
 */
'use strict';

const UNIT_INFO = {
  px: { label: 'px', name: 'Pixels', panelDecimals: 1, hudDecimals: 0 },
  mm: { label: 'mm', name: 'Millimètres', panelDecimals: 1, hudDecimals: 1 },
  cm: { label: 'cm', name: 'Centimètres', panelDecimals: 2, hudDecimals: 2 },
};

const Units = {
  /** Unité courante du document */
  unit() {
    const u = state.page?.unit;
    if (UNIT_INFO[u]) return u;
    return state.page?.dpi ? 'mm' : 'px';
  },

  dpi() { return state.page?.dpi || 96; },

  /** Pixels du document → unité */
  toUnit(px, unit = this.unit()) {
    if (unit === 'px') return px;
    const mm = (px / this.dpi()) * 25.4;
    return unit === 'mm' ? mm : mm / 10;
  },

  /** Unité → pixels du document */
  toPx(value, unit = this.unit()) {
    if (unit === 'px') return value;
    const mm = unit === 'mm' ? value : value * 10;
    return (mm / 25.4) * this.dpi();
  },

  /** Nombre formaté à la française (virgule), zéros inutiles retirés */
  number(value, decimals) {
    const k = 10 ** decimals;
    return String(Math.round(value * k) / k).replace('.', ',');
  },

  /** « 12,5 mm » à partir d'une longueur en px */
  format(px, { decimals, unit = this.unit(), suffix = true } = {}) {
    const d = decimals ?? UNIT_INFO[unit].hudDecimals;
    const n = this.number(this.toUnit(px, unit), d);
    return suffix ? `${n} ${UNIT_INFO[unit].label}` : n;
  },

  /**
   * Lit une saisie (« 50mm », « 2,5 cm », « 120+30 », « 300px ») et renvoie
   * des px du document ; NaN si illisible. Sans unité : unité du document.
   */
  parse(raw) {
    let txt = String(raw).trim().toLowerCase().replace(/,/g, '.').replace(/\s/g, '');
    let unit = this.unit();
    const m = txt.match(/(px|mm|cm)$/);
    if (m) { unit = m[1]; txt = txt.slice(0, -m[1].length); }
    txt = txt.replace(/(px|mm|cm)/g, ''); // « 10mm+5mm »
    if (!/^[-+*/().\d]+$/.test(txt)) return NaN;
    let value;
    try { value = Function(`"use strict";return (${txt});`)(); } catch { return NaN; }
    return Number.isFinite(value) ? this.toPx(value, unit) : NaN;
  },

  /** Change l'unité du document (annulable, enregistrée avec le projet) */
  set(unit) {
    if (!UNIT_INFO[unit] || unit === this.unit()) return;
    state.page = { ...state.page, unit };
    History.commit();
    Hooks.emit('unitChange', unit);
    Properties.sync();
    canvas.requestRenderAll();
  },

  /* ---------- Bulle de mesure ---------- */
  hud: null, // { kind: 'size' | 'move' | 'angle', target }

  hudText({ kind, target }) {
    if (kind === 'angle') return `${Math.round(((target.angle % 360) + 360) % 360)}°`;
    if (kind === 'move') {
      const b = target.getBoundingRect(true, true);
      return `X ${this.format(b.left, { suffix: false })}  Y ${this.format(b.top)}`;
    }
    const w = target.getScaledWidth();
    const h = target.getScaledHeight();
    return `${this.format(w, { suffix: false })} × ${this.format(h)}`;
  },

  drawHud({ ctx }) {
    const hud = this.hud;
    if (!hud || state.exporting || !hud.target.canvas) return;
    const v = canvas.viewportTransform;
    const b = hud.target.getBoundingRect(true, true);
    const text = this.hudText(hud);
    ctx.save();
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    const padX = 8;
    const w = ctx.measureText(text).width + padX * 2;
    const h = 22;
    const cx = (b.left + b.width / 2) * v[0] + v[4];
    let y = (b.top + b.height) * v[3] + v[5] + 12;
    if (y + h > canvas.getHeight() - 8) y = b.top * v[3] + v[5] - h - 12; // pas de place dessous : au-dessus
    const x = Math.max(6, Math.min(canvas.getWidth() - w - 6, cx - w / 2));
    ctx.fillStyle = '#c73527';
    ctx.shadowColor = 'rgba(74, 22, 24, 0.25)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, 7); else ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + padX, y + h / 2 + 0.5);
    ctx.restore();
  },

  /* ---------- Tuile Page : choix de l'unité ---------- */
  mountUI() {
    const pageTile = $('#section-page');
    if (pageTile) {
      this.pageControl = html(`
        <div class="unit-row">
          <span class="field-label">Unité</span>
          <div class="segmented" role="group" aria-label="Unité du document">
            ${Object.entries(UNIT_INFO).map(([k, u]) => `<button type="button" data-unit="${k}" title="${u.name}">${u.label}</button>`).join('')}
          </div>
        </div>`);
      pageTile.querySelector('#btn-page-format').before(this.pageControl);
      this.pageControl.querySelectorAll('[data-unit]').forEach((b) => b.addEventListener('click', () => this.set(b.dataset.unit)));
    }
    const refresh = () => this.pageControl?.querySelectorAll('[data-unit]').forEach((b) => {
      const on = b.dataset.unit === this.unit();
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    Hooks.on('sync', refresh);
    Hooks.on('docLoaded', refresh);
    Hooks.on('unitChange', refresh);
    refresh();
  },

  bind() {
    const show = (kind) => ({ target }) => { this.hud = { kind, target }; };
    canvas.on('object:scaling', show('size'));
    canvas.on('object:resizing', show('size'));
    canvas.on('object:moving', show('move'));
    canvas.on('object:rotating', show('angle'));
    const hide = () => { if (this.hud) { this.hud = null; canvas.requestRenderAll(); } };
    canvas.on('mouse:up', hide);
    canvas.on('selection:cleared', hide);
    canvas.on('after:render', (e) => this.drawHud(e));
  },
};

Hooks.on('init', () => {
  Units.mountUI();
  Units.bind();
});
