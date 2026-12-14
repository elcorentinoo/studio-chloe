/**
 * ============================================================================
 *  Chloe’s Touch — détourage IA dans le navigateur (Web Worker)
 *
 *  Modèle : ISNet « general use » (DIS, licence Apache-2.0), hébergé sur le
 *  site (models/isnet-general-u8-v1.onnx.part1 + .part2, 46 Mo au total,
 *  quantifié en uint8 ; découpé en deux pour l'hébergement, réassemblé ici).
 *  Deux retouches faites une fois pour toutes sur le modèle d'origine :
 *    - ceil_mode = 0 sur les 33 MaxPool (onnxruntime-web refuse ceil_mode = 1 ;
 *      entrée fixe 1024 × 1024 → dimensions paires, résultat identique) ;
 *    - quantification dynamique uint8 (178 Mo → 46 Mo, écart moyen < 1 %).
 *  Moteur : onnxruntime-web 1.22 (MIT), WebAssembly, hébergé dans vendor/. Le calcul tourne ici, hors du
 *  fil principal : l'interface ne se fige pas. Aucune image ne quitte
 *  l'appareil. Le modèle est gardé dans le cache du navigateur après le
 *  premier téléchargement.
 *
 *  Messages reçus  : { id, modelUrl, parts, pixels } — modelUrl = clé du cache,
 *                     parts = morceaux du modèle, pixels RGBA 1024 × 1024
 *  Messages envoyés : { type: 'progress', phase, pct } puis
 *                     { type: 'done', id, mask } (Uint8ClampedArray 1024²)
 *                     ou { type: 'error', id, message }
 * ============================================================================
 */
'use strict';

// Moteur hébergé sur le site (aucun CDN) : vendor/onnxruntime-web-<version>/
const ORT_BASE = new URL('../vendor/onnxruntime-web-1.22.0/', self.location.href).href;
const MODEL_CACHE = 'chloes-touch-models';
const SIZE = 1024;

let sessionPromise = null;

const post = (type, data = {}) => self.postMessage({ type, ...data });

/**
 * Modèle depuis le cache du navigateur, sinon téléchargement des morceaux
 * (en parallèle) avec progression, réassemblage, puis mise en cache.
 */
async function fetchModel(url, parts = [url]) {
  let cache = null;
  try {
    cache = await caches.open(MODEL_CACHE);
    const hit = await cache.match(url);
    if (hit) return hit.arrayBuffer();
  } catch { /* Cache API indisponible (navigation privée…) : on télécharge */ }

  const responses = await Promise.all(parts.map((p) => fetch(p)));
  const bad = responses.find((r) => !r.ok);
  if (bad) throw new Error(`Modèle d'IA introuvable (${bad.status}).`);
  const total = responses.reduce((sum, r) => sum + (Number(r.headers.get('content-length')) || 0), 0);
  const chunks = [];
  let received = 0;
  let lastPct = -1;
  for (const res of responses) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      const pct = total ? Math.min(99, Math.round((received / total) * 100)) : -1;
      if (pct !== lastPct) { lastPct = pct; post('progress', { phase: 'download', pct, mb: Math.round(received / 1e6) }); }
    }
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.length; }
  try {
    await cache?.put(url, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }));
  } catch { /* quota dépassé : on se passe du cache */ }
  return bytes.buffer;
}

function getSession(modelUrl, parts) {
  sessionPromise ||= (async () => {
    post('progress', { phase: 'engine' });
    try {
      self.importScripts(`${ORT_BASE}ort.wasm.min.js`);
    } catch {
      throw new Error('le moteur d\'IA n\'a pas pu être chargé (connexion ?)');
    }
    self.ort.env.wasm.wasmPaths = ORT_BASE;
    // Plusieurs fils seulement si la page est « isolée » (sinon le navigateur l'interdit)
    self.ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
    const model = await fetchModel(modelUrl, parts);
    post('progress', { phase: 'init' });
    return self.ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  })().catch((err) => { sessionPromise = null; throw err; });
  return sessionPromise;
}

self.onmessage = async ({ data }) => {
  const { id, modelUrl, parts, pixels } = data;
  try {
    const session = await getSession(modelUrl, parts);
    post('progress', { phase: 'run' });

    // RGBA 0–255 → tenseur [1, 3, 1024, 1024], normalisation ISNet : x / 255 − 0,5
    const n = SIZE * SIZE;
    const input = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      input[i] = pixels[i * 4] / 255 - 0.5;
      input[i + n] = pixels[i * 4 + 1] / 255 - 0.5;
      input[i + 2 * n] = pixels[i * 4 + 2] / 255 - 0.5;
    }
    const out = await session.run({ [session.inputNames[0]]: new self.ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });
    const y = out[session.outputNames[0]].data;

    // Masque normalisé entre 0 et 255 (comme rembg)
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < n; i++) { if (y[i] < min) min = y[i]; if (y[i] > max) max = y[i]; }
    const k = 255 / ((max - min) || 1);
    const mask = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i++) mask[i] = (y[i] - min) * k;
    self.postMessage({ type: 'done', id, mask }, [mask.buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', id, message: String(err?.message || err) });
  }
};
