/**
 * ============================================================================
 *  Chloe’s Touch — Contrôle avant impression
 *
 *  Lancé automatiquement avant un export PDF (et depuis ⌘K) : liste ce qui
 *  risque de mal s'imprimer, du plus grave au moins grave. Un clic sur une
 *  ligne sélectionne l'objet concerné.
 *    - Image floue : résolution réelle à sa taille sur la page
 *      (dpi de la page ÷ agrandissement) < 150 dpi = floue, < 250 = juste ;
 *      sur un format écran : image agrandie au-delà de sa taille d'origine.
 *    - Texte trop près du bord de coupe (< 3 mm), texte très petit (< 6 pt).
 *    - Objet qui dépasse de la page (coupé) ou totalement hors page (absent).
 *    - Fond qui touche le bord : conseil d'activer les fonds perdus (3 mm).
 *    - Trait trop fin pour l'impression (< 0,1 mm).
 *    - Police non chargée (le texte sortirait dans une police de secours).
 * ============================================================================
 */
'use strict';

const PREFLIGHT = { SAFE_MM: 3, BLUR_DPI: 150, OK_DPI: 250, THIN_MM: 0.1, TINY_PT: 6 };
const PREFLIGHT_LEVELS = { error: { label: 'À corriger', icon: '!' }, warn: { label: 'À vérifier', icon: '?' }, info: { label: 'Conseils', icon: 'i' } };

const Preflight = {
  bypass: false,

  mmToPx(mm) { return (mm / 25.4) * Units.dpi(); },
  pxToMm(px) { return (px / Units.dpi()) * 25.4; },

  areas() {
    return typeof Artboards !== 'undefined' ? Artboards.all() : [{ name: 'Page', left: 0, top: 0, width: state.page.width, height: state.page.height }];
  },

  /** Échelle réelle d'un objet, groupes parents compris */
  scaleOf(o) {
    const d = fabric.util.qrDecompose(o.calcTransformMatrix());
    return { x: Math.abs(d.scaleX), y: Math.abs(d.scaleY) };
  },

  name(o) {
    if (o.name) return `« ${o.name} »`;
    if (isText(o)) return `Texte « ${String(o.text || '').split('\n')[0].slice(0, 24)}${(o.text || '').length > 24 ? '…' : ''} »`;
    return { image: 'Image', rect: 'Rectangle', ellipse: 'Ellipse', circle: 'Cercle', path: 'Tracé', group: 'Groupe', triangle: 'Triangle', polygon: 'Polygone', line: 'Ligne' }[o.type] || 'Objet';
  },

  scan() {
    const issues = [];
    const print = Boolean(state.page.dpi);
    const dpi = Units.dpi();
    const areas = this.areas();
    const safe = this.mmToPx(PREFLIGHT.SAFE_MM);
    const objects = canvas.getObjects().filter((o) => o.visible !== false && !o.excludeFromExport);
    let bleedHint = null;

    if (!objects.length) issues.push({ level: 'info', title: 'La page est vide', detail: 'Rien ne sera imprimé.' });

    const overlapOf = (b, a) => Math.max(0, Math.min(b.left + b.width, a.left + a.width) - Math.max(b.left, a.left))
      * Math.max(0, Math.min(b.top + b.height, a.top + a.height) - Math.max(b.top, a.top));

    objects.forEach((o) => {
      const b = o.getBoundingRect(true, true);
      const area = areas.map((a) => ({ a, v: overlapOf(b, a) })).sort((x, y) => y.v - x.v)[0];
      if (!area || area.v <= 0) {
        issues.push({ level: 'warn', obj: o, title: `${this.name(o)} est hors de la page`, detail: 'Il ne sera pas imprimé.' });
        return;
      }
      const a = area.a;
      const out = b.left < a.left - 0.5 || b.top < a.top - 0.5 || b.left + b.width > a.left + a.width + 0.5 || b.top + b.height > a.top + a.height + 0.5;
      const coversAll = b.left <= a.left + 1 && b.top <= a.top + 1 && b.left + b.width >= a.left + a.width - 1 && b.top + b.height >= a.top + a.height - 1;
      const touchesEdge = b.left <= a.left + 0.5 || b.top <= a.top + 0.5 || b.left + b.width >= a.left + a.width - 0.5 || b.top + b.height >= a.top + a.height - 0.5;
      if (out && !coversAll && !isText(o)) {
        issues.push({ level: 'info', obj: o, title: `${this.name(o)} dépasse du bord`, detail: 'La partie hors page sera coupée. Normal pour un élément « à fond perdu ».' });
      }
      if (print && touchesEdge && !isText(o)) bleedHint ||= o;

      // Texte : bord de coupe, taille minimale, police
      const texts = isText(o) ? [o] : (o._objects || []).filter(isText);
      texts.forEach((t) => {
        const tb = t.getBoundingRect(true, true);
        if (print) {
          const gap = Math.min(tb.left - a.left, tb.top - a.top, a.left + a.width - (tb.left + tb.width), a.top + a.height - (tb.top + tb.height));
          if (gap < 0) issues.push({ level: 'error', obj: t, title: `${this.name(t)} est coupé par le bord`, detail: 'Une partie du texte sort de la page.' });
          else if (gap < safe) issues.push({ level: 'warn', obj: t, title: `${this.name(t)} est trop près du bord`, detail: `${Units.number(this.pxToMm(gap), 1)} mm du bord de coupe : gardez au moins ${PREFLIGHT.SAFE_MM} mm, la découpe n'est jamais parfaite.` });
          const pt = ((t.fontSize || 0) * this.scaleOf(t).y / dpi) * 72;
          if (pt && pt < PREFLIGHT.TINY_PT) issues.push({ level: 'warn', obj: t, title: `${this.name(t)} est très petit`, detail: `${Units.number(pt, 1)} pt : en dessous de ${PREFLIGHT.TINY_PT} pt, il sera difficile à lire.` });
        }
        if (t.fontFamily && typeof FontCatalog !== 'undefined' && !FontCatalog.isAvailable(t.fontFamily)) {
          issues.push({ level: 'error', obj: t, title: `Police « ${t.fontFamily} » non chargée`, detail: 'Le texte sortirait dans une police de secours. Vérifiez la connexion, ou changez de police.' });
        }
      });

      // Images : résolution réelle
      const images = isImage(o) ? [o] : (o._objects || []).filter(isImage);
      images.forEach((img) => {
        const s = Math.max(this.scaleOf(img).x, this.scaleOf(img).y);
        if (!s) return;
        if (print) {
          const eff = Math.round(dpi / s);
          if (eff < PREFLIGHT.BLUR_DPI) issues.push({ level: 'error', obj: img, title: `${this.name(img)} sera floue`, detail: `${eff} dpi à cette taille (300 recommandés). Réduisez-la ou utilisez une image plus grande.` });
          else if (eff < PREFLIGHT.OK_DPI) issues.push({ level: 'warn', obj: img, title: `${this.name(img)} est juste en résolution`, detail: `${eff} dpi à cette taille (300 recommandés) : correct de loin, un peu doux de près.` });
        } else if (s > 1.25) {
          issues.push({ level: 'warn', obj: img, title: `${this.name(img)} est agrandie à ${Math.round(s * 100)} %`, detail: 'Au-delà de sa taille d\'origine, elle peut paraître floue.' });
        }
      });

      // Traits trop fins
      if (print && o.stroke && o.strokeWidth && !isText(o) && !isImage(o)) {
        const w = o.strokeUniform ? o.strokeWidth : o.strokeWidth * Math.max(this.scaleOf(o).x, this.scaleOf(o).y);
        const mm = this.pxToMm(w);
        if (mm < PREFLIGHT.THIN_MM) issues.push({ level: 'warn', obj: o, title: `Contour très fin sur ${this.name(o)}`, detail: `${Units.number(mm, 2)} mm : en dessous de ${Units.number(PREFLIGHT.THIN_MM, 2)} mm, il peut disparaître à l'impression.` });
      }
    });

    if (bleedHint && !(typeof PrintMarks !== 'undefined' && PrintMarks.opts.bleed)) {
      issues.push({ level: 'info', obj: bleedHint, title: 'Des éléments touchent le bord de la page', detail: 'Pour éviter un liseré blanc à la découpe, cochez « Fonds perdus (3 mm) » dans l\'export PDF.' });
    }
    if (!print && objects.length) {
      issues.push({ level: 'info', title: 'Format écran (96 dpi)', detail: 'Pour imprimer, choisissez un format d\'impression (A4, A5, carte…) : 300 dpi et tailles en mm.' });
    }
    const order = { error: 0, warn: 1, info: 2 };
    return issues.sort((x, y) => order[x.level] - order[y.level]);
  },

  /** Fenêtre de résultats ; onContinue = « Exporter quand même » */
  open({ onContinue } = {}) {
    const issues = this.scan();
    const counts = { error: 0, warn: 0, info: 0 };
    issues.forEach((i) => { counts[i.level] += 1; });
    const ok = !counts.error && !counts.warn;
    const groups = Object.entries(PREFLIGHT_LEVELS).map(([lvl, meta]) => {
      const list = issues.map((it, idx) => ({ it, idx })).filter(({ it }) => it.level === lvl);
      if (!list.length) return '';
      return `<h3 class="sheet-section">${meta.label} (${list.length})</h3><ul class="pf-list">${list.map(({ it, idx }) => `
        <li class="pf-item pf-${lvl}${it.obj ? ' is-clickable' : ''}" data-i="${idx}" ${it.obj ? 'tabindex="0" role="button"' : ''}>
          <span class="pf-icon" aria-hidden="true">${meta.icon}</span>
          <span><strong>${escapeHTML(it.title)}</strong><small>${escapeHTML(it.detail || '')}</small></span>
        </li>`).join('')}</ul>`;
    }).join('');
    const sheet = Sheet.create({
      title: 'Contrôle avant impression',
      body: `
        <p class="pf-summary${ok ? ' is-ok' : ''}">${ok ? '✓ Rien de bloquant : le document est prêt à imprimer.' : `${counts.error ? `${counts.error} point${counts.error > 1 ? 's' : ''} à corriger` : ''}${counts.error && counts.warn ? ' · ' : ''}${counts.warn ? `${counts.warn} à vérifier` : ''}. Touchez une ligne pour sélectionner l'élément.`}</p>
        ${groups}`,
      foot: `${onContinue ? `<button class="btn" type="button" id="pf-continue">${ok ? 'Exporter' : 'Exporter quand même'}</button>` : ''}<button class="btn btn-primary" type="button" id="pf-close">${onContinue && !ok ? 'Corriger' : 'Fermer'}</button>`,
    });
    sheet.el.addEventListener('close', () => sheet.el.remove());
    sheet.$('#pf-close').addEventListener('click', () => sheet.close());
    sheet.$('#pf-continue')?.addEventListener('click', () => { sheet.close(); onContinue(); });
    sheet.$$('.pf-item.is-clickable').forEach((li) => {
      const go = () => {
        const it = issues[Number(li.dataset.i)];
        sheet.close();
        document.querySelectorAll('dialog[open]').forEach((d) => d.close()); // ferme aussi l'export
        const top = canvas.getObjects().includes(it.obj) ? it.obj : canvas.getObjects().find((o) => o._objects?.includes(it.obj)) || it.obj;
        canvas.setActiveObject(top);
        canvas.requestRenderAll();
        Properties.sync();
        toast(it.title);
      };
      li.addEventListener('click', go);
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    });
    sheet.open();
  },

  mount() {
    // Avant tout export PDF : contrôle automatique (si quelque chose est à corriger ou vérifier)
    const ED = ExportDialog;
    const baseRun = ED.run.bind(ED);
    ED.run = async () => {
      if (ED.opts.format === 'pdf' && !this.bypass) {
        const issues = this.scan();
        if (issues.some((i) => i.level !== 'info')) {
          this.open({ onContinue: () => { this.bypass = true; baseRun().finally(() => { this.bypass = false; }); } });
          return undefined;
        }
      }
      return baseRun();
    };
  },
};

Hooks.on('boot', () => Preflight.mount());
