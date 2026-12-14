# Modèle de détourage

`isnet-general-u8-v1.onnx` (en deux morceaux `.part1` / `.part2` de 23 Mo, réassemblés par
`js/cutout-worker.js` : un seul envoi de 46 Mo était refusé à l'hébergement) — ISNet « general use » (Dichotomous Image Segmentation,
Qin et al., https://github.com/xuebinqin/DIS), **licence Apache-2.0**.
Fichier d'origine : `isnet-general-use.onnx` des versions publiées de rembg
(https://github.com/danielgatis/rembg).

Modifications (graphe seulement, aucun ré-entraînement) :
1. `ceil_mode = 0` sur les 33 nœuds MaxPool : onnxruntime-web ne gère pas `ceil_mode = 1`.
   L'entrée est fixe (1 × 3 × 1024 × 1024), toutes les dimensions intermédiaires sont paires :
   résultat strictement identique (écart max mesuré : 0).
2. Une seule sortie conservée (`output_image`).
3. Quantification dynamique uint8 (onnxruntime) : 178 Mo → 46 Mo ; écart moyen du masque < 1 %.

Utilisé par `js/cutout-worker.js`. Pour changer de modèle, changer le nom des fichiers
(cache navigateur « immutable ») et `CUTOUT_MODEL_URL` / `CUTOUT_MODEL_PARTS` dans `app.js`.
