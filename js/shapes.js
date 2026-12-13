// Formas prontas (paramétricas) e textos.
// Cada forma sabe se construir a partir dos seus parâmetros, em milímetros.
import * as opentype from 'opentype';
import { Manifold, CrossSection, newCS, scope, fromManifold, centerMesh } from './kernel.js';
import { SKETCH_DEFAULTS, buildSketch } from './sketch.js';

// ---------------------------------------------------------------------------
// Fontes
// ---------------------------------------------------------------------------
const fontUrl = (id, weight) =>
  `https://cdn.jsdelivr.net/npm/@fontsource/${id}@5/files/${id}-latin-${weight}-normal.woff`;

export const FONTS = [
  { id: 'montserrat', label: 'Montserrat (forte)', url: fontUrl('montserrat', 800) },
  { id: 'roboto', label: 'Roboto (negrito)', url: fontUrl('roboto', 700) },
  { id: 'poppins', label: 'Poppins (negrito)', url: fontUrl('poppins', 700) },
  { id: 'baloo-2', label: 'Baloo (arredondada)', url: fontUrl('baloo-2', 800) },
  { id: 'fredoka', label: 'Fredoka (arredondada)', url: fontUrl('fredoka', 600) },
  { id: 'anton', label: 'Anton (condensada)', url: fontUrl('anton', 400) },
  { id: 'bebas-neue', label: 'Bebas Neue (maiúsculas)', url: fontUrl('bebas-neue', 400) },
  { id: 'oswald', label: 'Oswald', url: fontUrl('oswald', 700) },
  { id: 'pacifico', label: 'Pacifico (cursiva)', url: fontUrl('pacifico', 400) },
  { id: 'lobster', label: 'Lobster (cursiva)', url: fontUrl('lobster', 400) },
];

const fontPromises = new Map();
const fontsLoaded = new Map();
/** Fontes do próprio usuário: id -> { label, data: ArrayBuffer } */
export const customFonts = new Map();

export function fontList() {
  const list = FONTS.map((f) => ({ id: f.id, label: f.label }));
  for (const [id, f] of customFonts) list.push({ id, label: f.label + ' (sua fonte)' });
  return list;
}

export function addCustomFont(fileName, data) {
  const font = opentype.parse(data); // valida antes de guardar
  const label = (font.names?.fullName?.en || fileName.replace(/\.[^.]+$/, '')).trim();
  const id = 'custom:' + label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  customFonts.set(id, { label, data });
  fontsLoaded.set(id, font);
  fontPromises.set(id, Promise.resolve(font));
  return id;
}

export function loadFont(id) {
  if (fontPromises.has(id)) return fontPromises.get(id);
  let p;
  if (customFonts.has(id)) {
    p = Promise.resolve(opentype.parse(customFonts.get(id).data));
  } else {
    const def = FONTS.find((f) => f.id === id) || FONTS[0];
    p = fetch(def.url)
      .then((r) => {
        if (!r.ok) throw new Error('Não foi possível baixar a fonte ' + def.label);
        return r.arrayBuffer();
      })
      .then((buf) => opentype.parse(buf));
  }
  p = p.then((font) => {
    fontsLoaded.set(id, font);
    return font;
  });
  p.catch(() => fontPromises.delete(id));
  fontPromises.set(id, p);
  return p;
}

// ---------------------------------------------------------------------------
// Texto -> contornos 2D
// ---------------------------------------------------------------------------

/** Transforma comandos de caminho (M, L, Q, C, Z) em polígonos. Y é invertido. */
function flattenCommands(cmds, out, tol = 0.12) {
  let cur = null;
  let x0 = 0, y0 = 0;
  const push = () => {
    if (cur && cur.length > 2) {
      const f = cur[0], l = cur[cur.length - 1];
      if (Math.abs(f[0] - l[0]) < 1e-9 && Math.abs(f[1] - l[1]) < 1e-9) cur.pop();
      if (cur.length > 2) out.push(cur);
    }
    cur = null;
  };
  const add = (x, y) => {
    const l = cur[cur.length - 1];
    if (!l || Math.abs(l[0] - x) > 1e-7 || Math.abs(l[1] + y) > 1e-7) cur.push([x, -y]);
  };
  for (const c of cmds) {
    switch (c.type) {
      case 'M':
        push();
        cur = [];
        add(c.x, c.y);
        x0 = c.x; y0 = c.y;
        break;
      case 'L':
        if (!cur) cur = [];
        add(c.x, c.y);
        x0 = c.x; y0 = c.y;
        break;
      case 'Q': {
        if (!cur) cur = [];
        const len = Math.hypot(c.x1 - x0, c.y1 - y0) + Math.hypot(c.x - c.x1, c.y - c.y1);
        const n = Math.min(24, Math.max(2, Math.ceil(Math.sqrt(len / tol))));
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          add(u * u * x0 + 2 * u * t * c.x1 + t * t * c.x, u * u * y0 + 2 * u * t * c.y1 + t * t * c.y);
        }
        x0 = c.x; y0 = c.y;
        break;
      }
      case 'C': {
        if (!cur) cur = [];
        const len = Math.hypot(c.x1 - x0, c.y1 - y0) + Math.hypot(c.x2 - c.x1, c.y2 - c.y1) + Math.hypot(c.x - c.x2, c.y - c.y2);
        const n = Math.min(32, Math.max(2, Math.ceil(Math.sqrt(len / tol) * 1.3)));
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          add(
            u * u * u * x0 + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x,
            u * u * u * y0 + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y
          );
        }
        x0 = c.x; y0 = c.y;
        break;
      }
      case 'Z':
        push();
        break;
    }
  }
  push();
}

/** Contornos de um texto (pode ter várias linhas). Unidades: mm. */
export function textContours(font, p) {
  const size = Math.max(0.5, p.size);
  const scale = size / font.unitsPerEm;
  const lines = String(p.text ?? '').split(/\r?\n/);
  const lineH = size * (p.lineHeight || 1.15);
  const contours = [];
  lines.forEach((line, li) => {
    const glyphs = font.stringToGlyphs(line);
    const placed = [];
    let x = 0;
    for (let i = 0; i < glyphs.length; i++) {
      const g = glyphs[i];
      placed.push({ g, x });
      x += (g.advanceWidth || 0) * scale;
      if (i < glyphs.length - 1) {
        x += font.getKerningValue(g, glyphs[i + 1]) * scale;
        x += p.spacing || 0;
      }
    }
    const width = x;
    const shift = p.align === 'left' ? 0 : p.align === 'right' ? -width : -width / 2;
    const y = li * lineH; // y para baixo (coordenadas da fonte); invertido depois
    for (const { g, x: gx } of placed) {
      const path = g.getPath(gx + shift, y, size);
      flattenCommands(path.commands, contours, size / 120);
    }
  });
  return contours;
}

// ---------------------------------------------------------------------------
// Formas 2D auxiliares
// ---------------------------------------------------------------------------
function heartCS(w) {
  const pts = [];
  const N = 120;
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2;
    const x = 16 * Math.sin(t) ** 3;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push([(x * w) / 32, (y * w) / 32]);
  }
  return newCS([pts], 'NonZero');
}

function starCS(D, n, ratio) {
  const pts = [];
  const R = D / 2, r = R * Math.min(0.95, Math.max(0.05, ratio));
  for (let i = 0; i < n * 2; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / n;
    const rr = i % 2 === 0 ? R : r;
    pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
  }
  return newCS([pts], 'NonZero');
}

function polygonCS(D, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = Math.PI / 2 + (i * 2 * Math.PI) / n;
    pts.push([(Math.cos(a) * D) / 2, (Math.sin(a) * D) / 2]);
  }
  return newCS([pts], 'NonZero');
}

export function roundedRectCS(w, d, r) {
  const rr = Math.max(0, Math.min(r, Math.min(w, d) / 2 - 0.01));
  if (rr <= 0.001) return CrossSection.square([w, d], true);
  return CrossSection.square([w - 2 * rr, d - 2 * rr], true).offset(rr, 'Round', 2, Math.max(24, Math.round(rr * 12)));
}

function tagCS(p) {
  const { w, d } = p;
  let cs = p.shape === 'round' ? CrossSection.circle(0.5, 128).scale([w, d]) : roundedRectCS(w, d, p.r);
  const hd = p.holeD;
  if (p.hole && p.hole !== 'none' && hd > 0) {
    const wall = 2.5;
    const R = hd / 2 + wall;
    let cx = 0, cy = 0;
    if (p.hole === 'left') cx = -w / 2 + R;
    else if (p.hole === 'top') cy = d / 2 - R;
    else if (p.hole === 'left-ear') {
      cx = -w / 2 - hd / 2;
      cs = cs.add(CrossSection.circle(R, 64).translate([cx, 0]));
    } else if (p.hole === 'top-ear') {
      cy = d / 2 + hd / 2;
      cs = cs.add(CrossSection.circle(R, 64).translate([0, cy]));
    }
    cs = cs.subtract(CrossSection.circle(hd / 2, 48).translate([cx, cy]));
  }
  return cs;
}

// ---------------------------------------------------------------------------
// Catálogo de formas
// fields: parâmetros editáveis no painel. bakeSize: parâmetros que acompanham
// as medidas (largura/profundidade/altura) em vez de usar escala.
// ---------------------------------------------------------------------------
const SEG = { k: 'seg', label: 'Suavidade (lados)', min: 3, max: 256, step: 8, int: true };

export const SHAPES = {
  box: {
    label: 'Caixa',
    defaults: { w: 20, d: 20, h: 20, r: 0 },
    bakeSize: ['w', 'd', 'h'],
    fields: [{ k: 'r', label: 'Arredondar cantos', unit: 'mm', min: 0, step: 0.5 }],
    build: (p) => (p.r > 0 ? roundedRectCS(p.w, p.d, p.r).extrude(p.h) : Manifold.cube([p.w, p.d, p.h], true)),
  },
  cylinder: {
    label: 'Cilindro',
    defaults: { d: 20, h: 20, seg: 64 },
    fields: [SEG],
    build: (p) => Manifold.cylinder(p.h, p.d / 2, p.d / 2, p.seg, true),
  },
  cone: {
    label: 'Cone',
    defaults: { d: 20, top: 0, h: 20, seg: 64 },
    fields: [{ k: 'top', label: 'Diâmetro do topo', unit: 'mm', min: 0, step: 1 }, SEG],
    build: (p) => Manifold.cylinder(p.h, p.d / 2, Math.max(0, p.top / 2), p.seg, true),
  },
  sphere: {
    label: 'Esfera',
    defaults: { d: 20, seg: 48 },
    fields: [SEG],
    build: (p) => Manifold.sphere(p.d / 2, p.seg),
  },
  torus: {
    label: 'Rosca',
    defaults: { D: 30, t: 6, seg: 64 },
    fields: [{ k: 't', label: 'Grossura do anel', unit: 'mm', min: 0.2, step: 0.5 }, SEG],
    build: (p) => {
      const t = Math.min(p.t, p.D - 0.1);
      return CrossSection.circle(t / 2, 32).translate([p.D / 2 - t / 2, 0]).revolve(p.seg);
    },
  },
  ring: {
    label: 'Argola',
    defaults: { D: 12, hole: 5, h: 3 },
    fields: [
      { k: 'D', label: 'Diâmetro externo', unit: 'mm', min: 1, step: 0.5 },
      { k: 'hole', label: 'Diâmetro do furo', unit: 'mm', min: 0.2, step: 0.5 },
    ],
    build: (p) =>
      CrossSection.circle(p.D / 2, 96)
        .subtract(CrossSection.circle(Math.min(p.hole, p.D - 0.4) / 2, 64))
        .extrude(p.h),
  },
  heart: {
    label: 'Coração',
    defaults: { w: 30, h: 3 },
    fields: [],
    build: (p) => heartCS(p.w).extrude(p.h),
  },
  star: {
    label: 'Estrela',
    defaults: { D: 30, n: 5, ratio: 0.45, h: 3 },
    fields: [
      { k: 'n', label: 'Pontas', min: 3, max: 60, step: 1, int: true },
      { k: 'ratio', label: 'Miolo (0,1 a 0,9)', min: 0.05, max: 0.95, step: 0.05 },
    ],
    build: (p) => starCS(p.D, p.n, p.ratio).extrude(p.h),
  },
  polygon: {
    label: 'Polígono',
    defaults: { D: 30, n: 6, h: 3 },
    fields: [{ k: 'n', label: 'Lados', min: 3, max: 64, step: 1, int: true }],
    build: (p) => polygonCS(p.D, p.n).extrude(p.h),
  },
  tag: {
    label: 'Chaveiro',
    defaults: { shape: 'rect', w: 50, d: 30, h: 3, r: 5, hole: 'left', holeD: 4.5 },
    bakeSize: ['w', 'd', 'h'],
    fields: [
      { k: 'shape', label: 'Formato', type: 'select', options: [['rect', 'Retangular'], ['round', 'Redondo / oval']] },
      { k: 'r', label: 'Arredondar cantos', unit: 'mm', min: 0, step: 0.5, showIf: (p) => p.shape === 'rect' },
      {
        k: 'hole', label: 'Furo da argola', type: 'select',
        options: [['left', 'Furo à esquerda'], ['top', 'Furo em cima'], ['left-ear', 'Orelha à esquerda'], ['top-ear', 'Orelha em cima'], ['none', 'Sem furo']],
      },
      { k: 'holeD', label: 'Diâmetro do furo', unit: 'mm', min: 1, step: 0.5, showIf: (p) => p.hole !== 'none' },
    ],
    build: (p) => tagCS(p).extrude(p.h),
  },
  text: {
    label: 'Texto',
    needsFont: true,
    defaults: { text: 'Texto', font: 'montserrat', size: 10, h: 2, spacing: 0, align: 'center' },
    fields: [
      { k: 'text', label: 'Texto', type: 'textarea' },
      { k: 'font', label: 'Fonte', type: 'font' },
      { k: 'size', label: 'Tamanho da letra', unit: 'mm', min: 1, step: 1 },
      { k: 'h', label: 'Espessura', unit: 'mm', min: 0.1, step: 0.2 },
      { k: 'spacing', label: 'Espaço entre letras', unit: 'mm', min: -10, step: 0.2 },
      { k: 'align', label: 'Alinhamento', type: 'select', options: [['center', 'Centro'], ['left', 'Esquerda'], ['right', 'Direita']] },
    ],
    build: (p) => {
      const font = fontsLoaded.get(p.font);
      if (!font) throw new Error('Fonte ainda não carregada');
      const contours = textContours(font, p);
      if (!contours.length) throw new Error('Digite algum texto');
      return newCS(contours, 'NonZero').extrude(p.h);
    },
  },
  sketch: {
    label: 'Desenho',
    defaults: SKETCH_DEFAULTS,
    fields: [
      { k: 'h', label: 'Altura (espessura)', unit: 'mm', min: 0.1, step: 0.5, showIf: (p) => p.mode !== 'revolve' },
      {
        k: 'edge', label: 'Borda', type: 'select', showIf: (p) => p.mode !== 'revolve',
        options: [['none', 'Reta'], ['chamfer', 'Chanfrada'], ['round', 'Arredondada']],
      },
      { k: 'edgeSize', label: 'Tamanho da borda', unit: 'mm', min: 0.1, step: 0.2, showIf: (p) => p.mode !== 'revolve' && p.edge !== 'none' },
      {
        k: 'edgeWhere', label: 'Onde fica a borda', type: 'select', showIf: (p) => p.mode !== 'revolve' && p.edge !== 'none',
        options: [['top', 'Só em cima'], ['both', 'Em cima e embaixo']],
      },
      { k: 'angle', label: 'Ângulo do giro', unit: '°', min: 1, max: 360, step: 15, showIf: (p) => p.mode === 'revolve' },
    ],
    build: (p) => buildSketch(p),
  },
};

/** Constrói a malha (centralizada) de uma forma. Para texto, carregue a fonte antes. */
export function buildShapeMesh(kind, params) {
  const def = SHAPES[kind];
  if (!def) throw new Error('Forma desconhecida: ' + kind);
  return scope(() => {
    const m = def.build(params);
    if (!m || m.isEmpty()) throw new Error('A forma ficou vazia — confira as medidas.');
    return centerMesh(fromManifold(m)).mesh;
  });
}

export async function prepareShape(kind, params) {
  if (SHAPES[kind]?.needsFont) await loadFont(params.font);
}
