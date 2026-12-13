// Importação de arquivos: logos em SVG, logos em imagem (PNG/JPG) e malhas STL.
import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { scope, newCS, fromManifold, centerMesh, toManifold } from './kernel.js';

// ---------------------------------------------------------------------------
// SVG
// ---------------------------------------------------------------------------

/**
 * Lê um SVG e devolve as áreas preenchidas, agrupadas por cor.
 * Segue a ordem de pintura do SVG: o que é desenhado por cima "recorta" o que
 * está embaixo, então cada cor vira uma região separada, sem sobreposição.
 * Retorna { groups: [{ color, contours: [...] , rule }], ... } em unidades do SVG.
 */
export function parseSVG(text) {
  const data = new SVGLoader().parse(text);
  const items = [];
  let strokesOnly = 0;
  for (const path of data.paths) {
    const style = path.userData?.style || {};
    const fill = style.fill;
    const hidden = style.visibility === 'hidden' || style.display === 'none';
    if (hidden || !fill || fill === 'none' || fill === 'transparent' || Number(style.fillOpacity) === 0 || Number(style.opacity) === 0) {
      if (style.stroke && style.stroke !== 'none') strokesOnly++;
      continue;
    }
    const contours = [];
    for (const sp of path.subPaths) {
      const pts = sp.getPoints(16);
      const c = [];
      for (const v of pts) {
        const l = c[c.length - 1];
        if (!l || Math.abs(l[0] - v.x) > 1e-9 || Math.abs(l[1] + v.y) > 1e-9) c.push([v.x, -v.y]);
      }
      if (c.length > 2) {
        const f = c[0], l = c[c.length - 1];
        if (Math.abs(f[0] - l[0]) < 1e-9 && Math.abs(f[1] - l[1]) < 1e-9) c.pop();
      }
      if (c.length > 2) contours.push(c);
    }
    if (!contours.length) continue;
    const color = '#' + path.color.getHexString();
    items.push({ color, contours, rule: style.fillRule === 'evenodd' ? 'EvenOdd' : 'NonZero' });
  }
  return { items, strokesOnly };
}

function isWhite(hex) {
  const c = new THREE.Color(hex);
  const hsl = {};
  c.getHSL(hsl);
  return hsl.l > 0.93;
}

/** Lista de cores encontradas (com a área aproximada de cada uma). */
export function svgColors(parsed) {
  const seen = new Map();
  for (const it of parsed.items) {
    if (!seen.has(it.color)) seen.set(it.color, { color: it.color, white: isWhite(it.color) });
  }
  return [...seen.values()];
}

/**
 * Transforma o SVG em peças 3D.
 * o = { width (mm), thickness (mm), separate (bool), include: Set de cores }
 * Retorna [{ mesh (centrada), center: [x,y,z], color }]
 */
export function svgToMeshes(parsed, o) {
  return scope(() => {
    // Região de cada item, descontando o que é pintado por cima dele.
    const regions = [];
    let covered = null;
    for (let i = parsed.items.length - 1; i >= 0; i--) {
      const it = parsed.items[i];
      const cs = newCS(it.contours, it.rule);
      if (cs.isEmpty()) continue;
      const own = covered ? cs.subtract(covered) : cs;
      covered = covered ? covered.add(cs) : cs;
      if (o.include && !o.include.has(it.color)) continue;
      if (!own.isEmpty()) regions.push({ color: it.color, cs: own });
    }
    if (!regions.length) throw new Error('Nenhuma área preenchida encontrada no SVG.');

    // Junta por cor
    const byColor = new Map();
    for (const r of regions) {
      byColor.set(r.color, byColor.has(r.color) ? byColor.get(r.color).add(r.cs) : r.cs);
    }
    let groups = [...byColor.entries()].map(([color, cs]) => ({ color, cs }));
    if (!o.separate) {
      let all = null;
      for (const g of groups) all = all ? all.add(g.cs) : g.cs;
      groups = [{ color: groups[0].color, cs: all }];
    }

    // Escala para a largura pedida
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const g of groups) {
      const b = g.cs.bounds();
      minX = Math.min(minX, b.min[0]); maxX = Math.max(maxX, b.max[0]);
      minY = Math.min(minY, b.min[1]); maxY = Math.max(maxY, b.max[1]);
    }
    const w = maxX - minX;
    if (!(w > 0)) throw new Error('O desenho do SVG não tem largura.');
    const s = o.width / w;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;

    const out = [];
    for (const g of groups) {
      const cs2 = g.cs.translate([-cx, -cy]).scale([s, s]).simplify(0.005);
      if (cs2.isEmpty()) continue;
      const m = cs2.extrude(o.thickness);
      const { mesh, center } = centerMesh(fromManifold(m));
      out.push({ mesh, center, color: g.color });
    }
    return out;
  });
}

// ---------------------------------------------------------------------------
// Imagem (PNG/JPG): vira relevo pelo contraste
// ---------------------------------------------------------------------------

export async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const max = 700;
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    let transparent = 0;
    for (let i = 3; i < data.data.length; i += 4) if (data.data[i] < 200) transparent++;
    const hasAlpha = transparent > (w * h) * 0.03;
    return { data, w, h, hasAlpha, otsu: otsu(data) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function lum(d, i) {
  return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
}

function otsu(imgData) {
  const hist = new Array(256).fill(0);
  const d = imgData.data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    hist[Math.round(lum(d, i))]++;
    n++;
  }
  if (!n) return 128;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; th = t; }
  }
  return th;
}

/** Máscara (1 = vira relevo). o = { mode: 'dark'|'light'|'alpha', threshold } */
export function imageMask(img, o) {
  const { data, w, h } = img;
  const d = data.data;
  const mask = new Uint8Array(w * h);
  for (let i = 0, p = 0; p < w * h; p++, i += 4) {
    const a = d[i + 3];
    if (o.mode === 'alpha') mask[p] = a >= 128 ? 1 : 0;
    else if (a < 128) mask[p] = 0;
    else {
      const L = lum(d, i);
      mask[p] = o.mode === 'dark' ? (L < o.threshold ? 1 : 0) : (L >= o.threshold ? 1 : 0);
    }
  }
  return mask;
}

/** Transforma a máscara em peça 3D: largura em mm e espessura. */
export function imageToMesh(img, mask, o) {
  const { w, h } = img;
  return scope(() => {
    // Cada trecho contínuo de pixels de uma linha vira um retângulo; trechos
    // iguais em linhas seguidas são juntados num retângulo mais alto.
    const rects = [];
    let open = new Map(); // "x0,x1" -> rect
    for (let y = 0; y < h; y++) {
      const next = new Map();
      let x = 0;
      while (x < w) {
        while (x < w && !mask[y * w + x]) x++;
        if (x >= w) break;
        const x0 = x;
        while (x < w && mask[y * w + x]) x++;
        const key = x0 + ',' + x;
        const r = open.get(key);
        if (r) { r.y1 = y + 1; next.set(key, r); open.delete(key); }
        else { const nr = { x0, x1: x, y0: y, y1: y + 1 }; rects.push(nr); next.set(key, nr); }
      }
      open = next;
    }
    if (!rects.length) throw new Error('Nada para transformar em relevo. Ajuste o contraste.');
    const polys = rects.map((r) => [[r.x0, -r.y1], [r.x1, -r.y1], [r.x1, -r.y0], [r.x0, -r.y0]]);
    let cs = newCS(polys, 'Positive');
    // Suaviza os "degraus" dos pixels
    cs = cs.offset(0.35, 'Round', 2, 16).offset(-0.35, 'Round', 2, 16).simplify(0.45);
    const b = cs.bounds();
    const s = o.width / (b.max[0] - b.min[0]);
    cs = cs.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2]).scale([s, s]);
    const m = cs.extrude(o.thickness);
    return centerMesh(fromManifold(m)).mesh;
  });
}

// ---------------------------------------------------------------------------
// STL
// ---------------------------------------------------------------------------
export function parseSTL(buffer) {
  const geo = new STLLoader().parse(buffer);
  geo.deleteAttribute('normal');
  if (geo.getAttribute('color')) geo.deleteAttribute('color');
  const merged = mergeVertices(geo, 1e-5);
  const positions = new Float32Array(merged.getAttribute('position').array);
  const idx = merged.getIndex();
  const indices = idx ? Uint32Array.from(idx.array) : Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
  geo.dispose();
  merged.dispose();
  const { mesh } = centerMesh({ positions, indices });
  let solid = true;
  try {
    scope(() => toManifold(mesh));
  } catch (_) {
    solid = false;
  }
  return { mesh, solid };
}
