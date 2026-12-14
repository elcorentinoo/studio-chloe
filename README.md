# Chloe’s Touch

*(anciennement Studio Chloé)*

Éditeur vectoriel dans le navigateur, façon Illustrator : formes, plume et courbure, crayon, pinceaux artistiques, texte avancé (sur tracé, dans une forme, vectorisation, toutes les Google Fonts), Pathfinder, concepteur de forme, masques, symboles et couleurs globales, motifs, dégradés, effets de déformation, plans de travail multiples, import PDF / .ai / SVG, exports (PNG, JPG, WebP, SVG optimisé, PDF avec fonds perdus), IA gratuite (détourage local, génération d'images), collaboration en direct, application installable (PWA).

- **Stack** : HTML / CSS / JavaScript vanilla + [Fabric.js 5.3](http://fabricjs.com/) (CDN). Bibliothèques gratuites chargées à la demande : paper.js, opentype.js, pdf.js, jsPDF, JSZip, ImageTracer, Yjs + y-webrtc. Détourage : onnxruntime-web + modèle ISNet, hébergés dans `vendor/` et `models/`.
- **Déploiement** : site statique, aucun build — Netlify publie la branche `main` (voir `netlify.toml`).

## Raccourcis
Liste complète dans l'app : bouton **i** (ou touche **?**).

| Touche | Action |
| --- | --- |
| V / A | Flèche noire (objets) / flèche blanche (points) |
| Y / Q | Baguette magique / lasso |
| R / E / L | Rectangle, ellipse, ligne (menu Formes : arc, spirale, grilles…) |
| P / Maj P | Plume / Courbure — + / − ajouter / supprimer un point, C ciseaux |
| B / N / Maj B / Maj E | Pinceau, crayon, pinceau artistique, gomme |
| T | Texte (glisser : zone de texte) — J : graphique |
| Maj R / O / S | Rotation, miroir, mise à l'échelle |
| Maj H / Maj V | Miroir horizontal / vertical de la sélection |
| Maj W / Maj M / Maj K / Maj S | Largeur, concepteur de forme, pot de peinture, pulvérisateur |
| Maj C / Maj O | Rognage rapide / plan de travail |
| ⌘/Ctrl + 7, ⌘/Ctrl + Alt + 7 | Créer / libérer un masque d'écrêtage |
| ⌘/Ctrl + Maj + U / − | Pathfinder : unir / soustraire |
| ⌘/Ctrl + Maj + O | Vectoriser le texte |
| ⌘/Ctrl + G / Maj G | Grouper / dissocier |
| ⌘/Ctrl + ; (Alt : verrouiller) | Afficher / masquer les repères |
| ⌘/Ctrl + C, X, V, D | Copier, couper, coller, dupliquer |
| ⌘/Ctrl + Z, ⌘/Ctrl + Maj + Z | Annuler, rétablir |
| ⌘/Ctrl + E / O | Exporter / mes projets |
| ⌘/Ctrl + molette ou pincer, ⌘/Ctrl + 0 / 1, ⌘/Ctrl + Alt + 0 | Zoom, ajuster, 100 %, tous les plans |
| Espace + glisser | Se déplacer |

Les projets sont sauvegardés automatiquement dans le navigateur (IndexedDB), chiffrables par empreinte. Feuille de route : `ROADMAP.md`.

## Synchronisation entre appareils
Galerie › « Synchroniser » : connexion par e-mail (lien magique ou code), projets copiés en ligne dans le projet Supabase « bYOUdget » (tables `ct_*`, stockage privé `chloes-touch`), réservée aux adresses de `ct_allowlist`. Ajouter une adresse : `insert into public.ct_allowlist (email) values ('adresse@exemple.fr');` (le compte doit déjà exister dans Supabase › Authentication).

## Détourage
- **100 % dans le navigateur, sans service externe ni clé** : modèle ISNet (Apache-2.0, `models/`, 46 Mo, voir `models/README.md`) exécuté par onnxruntime-web (MIT, `vendor/`) dans un Web Worker (`js/cutout-worker.js`). L'image ne quitte pas l'appareil ; le modèle est téléchargé au premier détourage puis gardé en cache (« chloes-touch-models »).

## IA, collaboration, application
- **Génération d'images** : service gratuit Pollinations (sans clé) ; « Texte → vecteur » vectorise automatiquement le résultat.
- **Collaboration** : bouton « Collaborer » → lien secret ; échanges pair à pair chiffrés (WebRTC). Seul le projet partagé circule.
- **PWA** : installable (bouton du rail quand le navigateur le propose), fonctionne hors ligne après la première visite (`sw.js`).

## Le quotidien façon Illustrator (0.5.0 « Bourgeon »)
- **Panneau Transformation** en tête des propriétés : X / Y / L / H / angle, point de référence, calculs (« 200*2 »).
- **Mode isolation** : double-clic sur un groupe ; Échap pour sortir. La flèche blanche (A) atteint directement un élément d'un groupe.
- **Sélectionner › Même** (bouton du panneau) : remplissage, contour, épaisseur, opacité, mode de fusion, type, police, symbole ; inverser.
- **Modes de fusion**, **styles de paragraphe / caractère**, **Recolorer la composition**, **effets modifiables** (arrondis, zigzag, distorsion, contracter / dilater, lueur).

## Les outils fréquents (0.6.0 « Fleur »)
- **Formes dynamiques** : widgets d'angle sur les rectangles (arrondi, inversé, chanfrein, angle par angle).
- **Calques en dossiers** (onglet Calques), **Joindre** ⌘J / **Moyenne** ⌘⌥J, **outil Dégradé** G sur l'objet.
- **Styles graphiques** (onglet Symboles), **Exporter les éléments** ⌘⌥E (multi-tailles, ZIP).
- **Répétition** radiale / grille / miroir modifiable, **habillage du texte** autour des objets.

Versions : voir `ROADMAP.md` (numéro et nom affichés dans l'aide, bouton i).
