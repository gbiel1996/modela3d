// Roscas e fixadores (parafusos, porcas, arruelas, pote com tampa) para impressão 3D.
//
// Como a rosca é feita: o perfil de um dente (visto em corte) é "varrido" ao
// longo de uma hélice, como num torno, e unido a um cilindro (o núcleo). Depois
// as pontas são aparadas e chanfradas. Para uma rosca interna (furo roscado,
// porca) usa-se um "macho": a mesma rosca, um pouco maior, que é subtraída da peça.
//
// Unidades: mm. Rosca ao longo do eixo Z. Tudo aqui roda dentro de scope().
import { Manifold, CrossSection, toManifold, newCS } from './kernel.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---------------------------------------------------------------------------
// Perfis de rosca. Medidas em frações do passo (P).
//  a1 / a2: ângulo do flanco de baixo / de cima, a partir do plano do raio (graus)
//  wc: largura da crista · hExt / hInt: profundidade do dente (rosca externa / interna)
//  round: crista arredondada
// ---------------------------------------------------------------------------
export const PROFILES = {
  iso: { label: 'Métrica / polegada (60°)', a1: 30, a2: 30, wc: 0.125, hExt: 0.6134, hInt: 0.5413 },
  bsp: { label: 'Whitworth / gás (55°)', a1: 27.5, a2: 27.5, wc: 0.167, hExt: 0.6403, hInt: 0.6403, round: true },
  trap: { label: 'Trapezoidal (30°)', a1: 15, a2: 15, wc: 0.366, hExt: 0.5, hInt: 0.5 },
  square: { label: 'Quadrada', a1: 0, a2: 0, wc: 0.5, hExt: 0.5, hInt: 0.5 },
  round: { label: 'Redonda (pote e tampa)', a1: 40, a2: 40, wc: 0.22, hExt: 0.38, hInt: 0.38, round: true },
  buttress: { label: 'Dente de serra', a1: 30, a2: 3, wc: 0.15, hExt: 0.7, hInt: 0.7 },
  wood: { label: 'Para madeira / plástico (fio cortante)', a1: 30, a2: 30, wc: 0.06, hExt: 0.42, hInt: 0.42 },
};

export const PROFILE_OPTIONS = Object.entries(PROFILES).map(([k, v]) => [k, v.label]);

/** Folga radial de cada peça impressa (mm). */
export const FIT_CLEARANCE = { exact: 0, tight: 0.08, normal: 0.15, loose: 0.25 };
export const FIT_OPTIONS = [
  ['tight', 'Justo (0,08 mm)'],
  ['normal', 'Normal (0,15 mm)'],
  ['loose', 'Folgado (0,25 mm)'],
  ['exact', 'Exato, sem folga (CAD)'],
];
export const fitClearance = (fit) => FIT_CLEARANCE[fit] ?? FIT_CLEARANCE.normal;

// ---------------------------------------------------------------------------
// Catálogo de roscas
// ---------------------------------------------------------------------------
const INCH = 25.4;
const tpi = (n) => INCH / n;

const GROUPS = [
  {
    std: 'mc', label: 'Métrica grossa (ISO)', profile: 'iso',
    items: [
      ['M1.6', 'M1,6', 1.6, 0.35], ['M2', 'M2', 2, 0.4], ['M2.5', 'M2,5', 2.5, 0.45], ['M3', 'M3', 3, 0.5],
      ['M4', 'M4', 4, 0.7], ['M5', 'M5', 5, 0.8], ['M6', 'M6', 6, 1], ['M8', 'M8', 8, 1.25],
      ['M10', 'M10', 10, 1.5], ['M12', 'M12', 12, 1.75], ['M14', 'M14', 14, 2], ['M16', 'M16', 16, 2],
      ['M18', 'M18', 18, 2.5], ['M20', 'M20', 20, 2.5], ['M22', 'M22', 22, 2.5], ['M24', 'M24', 24, 3],
      ['M27', 'M27', 27, 3], ['M30', 'M30', 30, 3.5], ['M36', 'M36', 36, 4],
    ],
  },
  {
    std: 'mf', label: 'Métrica fina (ISO)', profile: 'iso',
    items: [
      ['M6x0.75', 'M6 × 0,75', 6, 0.75], ['M8x1', 'M8 × 1', 8, 1], ['M10x1', 'M10 × 1', 10, 1],
      ['M10x1.25', 'M10 × 1,25', 10, 1.25], ['M12x1.25', 'M12 × 1,25', 12, 1.25], ['M12x1.5', 'M12 × 1,5', 12, 1.5],
      ['M14x1.5', 'M14 × 1,5', 14, 1.5], ['M16x1.5', 'M16 × 1,5', 16, 1.5], ['M18x1.5', 'M18 × 1,5', 18, 1.5],
      ['M20x1.5', 'M20 × 1,5', 20, 1.5], ['M22x1.5', 'M22 × 1,5', 22, 1.5], ['M24x2', 'M24 × 2', 24, 2],
      ['M30x2', 'M30 × 2', 30, 2],
    ],
  },
  {
    std: 'unc', label: 'Polegada grossa (UNC)', profile: 'iso',
    items: [
      ['UNC4', 'nº 4-40 UNC', 2.845, tpi(40)], ['UNC6', 'nº 6-32 UNC', 3.505, tpi(32)], ['UNC8', 'nº 8-32 UNC', 4.166, tpi(32)],
      ['UNC10', 'nº 10-24 UNC', 4.826, tpi(24)], ['UNC1/4', '1/4"-20 UNC (câmera e tripé)', 6.35, tpi(20)],
      ['UNC5/16', '5/16"-18 UNC', 7.938, tpi(18)], ['UNC3/8', '3/8"-16 UNC (cabeça de tripé)', 9.525, tpi(16)],
      ['UNC7/16', '7/16"-14 UNC', 11.113, tpi(14)], ['UNC1/2', '1/2"-13 UNC', 12.7, tpi(13)],
      ['UNC5/8', '5/8"-11 UNC', 15.875, tpi(11)], ['UNC3/4', '3/4"-10 UNC', 19.05, tpi(10)],
    ],
  },
  {
    std: 'unf', label: 'Polegada fina (UNF)', profile: 'iso',
    items: [
      ['UNF10', 'nº 10-32 UNF', 4.826, tpi(32)], ['UNF1/4', '1/4"-28 UNF', 6.35, tpi(28)], ['UNF5/16', '5/16"-24 UNF', 7.938, tpi(24)],
      ['UNF3/8', '3/8"-24 UNF', 9.525, tpi(24)], ['UNF7/16', '7/16"-20 UNF', 11.113, tpi(20)], ['UNF1/2', '1/2"-20 UNF', 12.7, tpi(20)],
    ],
  },
  {
    std: 'bsp', label: 'Gás BSP (G) — canos e conexões', profile: 'bsp',
    items: [
      ['G1/8', 'G 1/8"', 9.728, tpi(28)], ['G1/4', 'G 1/4"', 13.157, tpi(19)], ['G3/8', 'G 3/8"', 16.662, tpi(19)],
      ['G1/2', 'G 1/2"', 20.955, tpi(14)], ['G3/4', 'G 3/4"', 26.441, tpi(14)], ['G1', 'G 1"', 33.249, tpi(11)],
      ['G1.25', 'G 1 1/4"', 41.91, tpi(11)], ['G1.5', 'G 1 1/2"', 47.803, tpi(11)], ['G2', 'G 2"', 59.614, tpi(11)],
    ],
  },
  {
    std: 'tr', label: 'Trapezoidal (Tr) — fusos', profile: 'trap',
    items: [
      ['Tr8x1.5', 'Tr8 × 1,5', 8, 1.5], ['Tr8x2', 'Tr8 × 2', 8, 2], ['Tr8x8', 'Tr8 × 8 (4 entradas, fuso de impressora)', 8, 2, 4],
      ['Tr10x2', 'Tr10 × 2', 10, 2], ['Tr12x3', 'Tr12 × 3', 12, 3], ['Tr14x3', 'Tr14 × 3', 14, 3],
      ['Tr16x4', 'Tr16 × 4', 16, 4], ['Tr20x4', 'Tr20 × 4', 20, 4], ['Tr24x5', 'Tr24 × 5', 24, 5],
      ['Tr30x6', 'Tr30 × 6', 30, 6],
    ],
  },
];

export const THREADS = {};
for (const g of GROUPS) {
  for (const [id, label, D, P, starts] of g.items) {
    THREADS[id] = { id, label, D, P, starts: starts || 1, profile: g.profile, group: g.label, std: g.std };
  }
}

/** Tipos de rosca (o primeiro campo: depois escolhe a medida dentro do tipo). */
export const THREAD_STDS = [
  ['mc', 'Métrica grossa (ISO) — a comum'],
  ['mf', 'Métrica fina (ISO)'],
  ['unc', 'Polegada grossa (UNC)'],
  ['unf', 'Polegada fina (UNF)'],
  ['bsp', 'Gás BSP (G) — canos e conexões'],
  ['tr', 'Trapezoidal (Tr) — fusos'],
  ['custom', 'Personalizada (digite as medidas)'],
];

/** Medidas de um tipo de rosca, para o segundo campo. */
export function threadSizeOptions(std) {
  const g = GROUPS.find((x) => x.std === std) || GROUPS[0];
  return g.items.map(([id, label]) => [id, label]);
}

/** Tipo de rosca de uma medida do catálogo (M8 → métrica grossa). */
export const stdOfThread = (id) => THREADS[id]?.std || (id === 'custom' ? 'custom' : 'mc');

/**
 * Rosca escolhida em campos "tipo de rosca" (std) + "medida" (key). Com std
 * "custom" usa D, P, profile e starts digitados.
 */
export function specOf(p, key = 'size') {
  const std = p.std || stdOfThread(p[key]);
  if (std === 'custom' || p[key] === 'custom') {
    return {
      id: 'custom', label: 'Personalizada', std: 'custom',
      D: Math.max(0.8, p.D || 8), P: Math.max(0.2, p.P || 1.25),
      starts: clamp(Math.round(p.starts || 1), 1, 8), profile: PROFILES[p.profile] ? p.profile : 'iso',
      hand: p.hand || 'right',
    };
  }
  let t = THREADS[p[key]];
  if (!t || t.std !== std) t = THREADS[threadSizeOptions(std)[0][0]];
  return { ...t, hand: p.hand || 'right' };
}

/** Quando o tipo de rosca muda, escolhe a medida mais parecida no tipo novo. */
export function fixThreadStd(p, patch, old, key = 'size') {
  if (!('std' in patch) || patch.std === old.std) return;
  if (p.std === 'custom') {
    const t = THREADS[old[key]];
    if (t) Object.assign(p, { D: t.D, P: Math.round(t.P * 1000) / 1000, starts: t.starts, profile: t.profile });
    return;
  }
  const D = old.std === 'custom' ? old.D : THREADS[old[key]]?.D ?? 8;
  let best = null, bd = Infinity;
  for (const [id] of threadSizeOptions(p.std)) {
    const d = Math.abs(Math.log(THREADS[id].D / D));
    if (d < bd) { bd = d; best = id; }
  }
  p[key] = best;
}

/** Opções do campo "Rosca" (com grupos). */
export function threadOptions(withCustom = true) {
  const list = GROUPS.map((g) => ({ group: g.label, options: g.items.map(([id, label]) => [id, label]) }));
  if (withCustom) list.push(['custom', 'Personalizada (digite as medidas)']);
  return list;
}

/** Rosca escolhida nos parâmetros da barra/luva (campo "thread"). */
export function threadSpec(p) {
  return specOf(p, 'thread');
}

// ---------------------------------------------------------------------------
// Medidas de fixadores métricos (ISO / DIN), em mm.
//  s: chave do sextavado · m: altura da porca (ISO 4032) · mt: porca fina (ISO 4035)
//  k: cabeça sextavada (ISO 4017) · dkS / sS / tS: cabeça cilíndrica Allen (ISO 4762)
//  dkB / kB / sB: cabeça abaulada (ISO 7380) · dkC / sC: escareada (ISO 10642)
//  w: arruela lisa (ISO 7089) [furo, externo, espessura] · wl: arruela larga (ISO 7093) [externo, espessura]
//  hole: furo passante (ISO 273) [justo, normal, folgado] · ins: inserto a quente [furo, profundidade]
//  pilot: furo para parafuso autoatarraxante em plástico
// ---------------------------------------------------------------------------
const MROWS = [
  // id     d    s    m     mt   k    dkS  sS   tS   dkB  kB    sB   dkC   sC   w(d1,d2,h)      wl(d2,h)   hole(f,m,c)       ins(d,t)   pilot
  ['M2', 2, 4, 1.6, 1.2, 1.4, 3.8, 1.5, 1, 3.5, 1.1, 1.3, 4.4, 1.3, [2.2, 5, 0.3], [6, 0.5], [2.2, 2.4, 2.6], [3.2, 4], 1.6],
  ['M2.5', 2.5, 5, 2, 1.6, 1.7, 4.5, 2, 1.1, 4.7, 1.4, 1.5, 5.5, 1.5, [2.7, 6, 0.5], [8, 0.6], [2.7, 2.9, 3.1], [3.6, 5], 2],
  ['M3', 3, 5.5, 2.4, 1.8, 2, 5.5, 2.5, 1.3, 5.7, 1.65, 2, 6.72, 2, [3.2, 7, 0.5], [9, 0.8], [3.2, 3.4, 3.6], [4, 6], 2.5],
  ['M4', 4, 7, 3.2, 2.2, 2.8, 7, 3, 2, 7.6, 2.2, 2.5, 8.96, 2.5, [4.3, 9, 0.8], [12, 1], [4.3, 4.5, 4.8], [5.6, 8], 3.3],
  ['M5', 5, 8, 4.7, 2.7, 3.5, 8.5, 4, 2.5, 9.5, 2.75, 3, 11.2, 3, [5.3, 10, 1], [15, 1.2], [5.3, 5.5, 5.8], [6.4, 10], 4.2],
  ['M6', 6, 10, 5.2, 3.2, 4, 10, 5, 3, 10.5, 3.3, 4, 13.44, 4, [6.4, 12, 1.6], [18, 1.6], [6.4, 6.6, 7], [8, 13], 5],
  ['M8', 8, 13, 6.8, 4, 5.3, 13, 6, 4, 14, 4.4, 5, 17.92, 5, [8.4, 16, 1.6], [24, 2], [8.4, 9, 10], [9.7, 13], 6.8],
  ['M10', 10, 16, 8.4, 5, 6.4, 16, 8, 5, 17.5, 5.5, 6, 22.4, 6, [10.5, 20, 2], [30, 2.5], [10.5, 11, 12], [12, 16], 8.5],
  ['M12', 12, 18, 10.8, 6, 7.5, 18, 10, 6, 21, 6.6, 8, 26.88, 8, [13, 24, 2.5], [37, 3], [13, 13.5, 14.5], [14, 20], 10.2],
  ['M14', 14, 21, 12.8, 7, 8.8, 21, 12, 7, 24, 7.7, 10, 30.8, 10, [15, 28, 2.5], [44, 3], [15, 15.5, 16.5], [16, 22], 12],
  ['M16', 16, 24, 14.8, 8, 10, 24, 14, 8, 28, 8.8, 10, 33.6, 10, [17, 30, 3], [50, 3], [17, 17.5, 18.5], [18, 24], 14],
  ['M20', 20, 30, 18, 10, 12.5, 30, 17, 10, 35, 11, 12, 40.32, 12, [21, 37, 3], [60, 4], [21, 22, 24], [22, 28], 17.5],
  ['M24', 24, 36, 21.5, 12, 15, 36, 19, 12, 42, 13.2, 14, 48, 14, [25, 44, 4], [72, 5], [25, 26, 28], [27, 32], 21],
];

export const METRIC = {};
for (const r of MROWS) {
  const [id, d, s, m, mt, k, dkS, sS, tS, dkB, kB, sB, dkC, sC, w, wl, hole, ins, pilot] = r;
  METRIC[id] = { id, d, P: THREADS[id].P, s, m, mt, k, dkS, sS, tS, dkB, kB, sB, dkC, sC, w, wl, hole, ins, pilot };
}
export const METRIC_OPTIONS = MROWS.map((r) => [r[0], r[0].replace('.', ',')]);

/** Rosca métrica grossa da medida (M3, M4...). */
export function metricThread(size, hand = 'right') {
  const t = THREADS[size] || THREADS.M3;
  return { ...t, hand };
}

/**
 * Medidas de cabeça, porca, arruela e furos para qualquer rosca: as da tabela
 * para as métricas grossas; para as outras, as da métrica mais próxima,
 * proporcionais ao diâmetro.
 */
export function fastenerDims(spec) {
  if (spec?.id && METRIC[spec.id]) return METRIC[spec.id];
  const D = spec?.D || 3;
  let row = MROWS[0], bd = Infinity;
  for (const r of MROWS) {
    const d = Math.abs(Math.log(r[1] / D));
    if (d < bd) { bd = d; row = r; }
  }
  const base = METRIC[row[0]];
  const k = D / base.d;
  const out = { id: null, d: D, P: spec?.P || base.P };
  for (const [key, v] of Object.entries(base)) {
    if (key === 'id' || key === 'd' || key === 'P') continue;
    out[key] = Array.isArray(v) ? v.map((x) => x * k) : v * k;
  }
  return out;
}

/** Furo de passagem (sem rosca) para o parafuso: 0 justo, 1 normal, 2 folgado (ISO 273). */
export function clearanceDia(spec, cls = 1) {
  const i = clamp(Math.round(cls), 0, 2);
  if (spec?.id && METRIC[spec.id]) return METRIC[spec.id].hole[i];
  const D = spec?.D || 3;
  return Math.round([1.06 * D, 1.1 * D + 0.1, 1.2 * D][i] * 10) / 10;
}

// ---------------------------------------------------------------------------
// Geometria da rosca
// ---------------------------------------------------------------------------

/** Lados por volta: mais lados em roscas grossas, sem exagerar no tamanho da malha. */
function segmentsFor(D) {
  return clamp(Math.round((D * Math.PI) / 0.45), 36, 128);
}

/**
 * Perfil (em corte) de um dente: polígono convexo no plano (r, z), centrado em z = 0.
 * c > 0 engorda o dente (macho para furo), c < 0 afina (parafuso), em mm.
 */
function toothProfile(pr, D, P, hFrac, c) {
  const a1 = pr.a1 * DEG, a2 = pr.a2 * DEG;
  const t1 = Math.tan(a1), t2 = Math.tan(a2);
  let R = D / 2 + c;
  let rRoot = D / 2 - hFrac * P + c;
  let wLo = (pr.wc * P) / 2 + c * (1 / Math.cos(a1) - t1);
  let wHi = (pr.wc * P) / 2 + c * (1 / Math.cos(a2) - t2);
  // A crista não pode sumir: se a folga "comeu" a crista, baixa a ponta do dente.
  const minW = 0.04 * P;
  if (wLo + wHi < minW) {
    const need = minW - (wLo + wHi);
    if (t1 + t2 > 1e-6) {
      const dr = need / (t1 + t2);
      R -= dr;
      wLo += dr * t1;
      wHi += dr * t2;
    } else {
      wLo = wHi = minW / 2;
    }
  }
  // Na raiz, o dente tem que ser mais estreito que o passo (senão as voltas se encostam).
  const gap = Math.max(0.03 * P, 0.02);
  if (t1 + t2 > 1e-6) {
    const maxDepth = (P - gap - wLo - wHi) / (t1 + t2);
    if (R - rRoot > maxDepth) rRoot = R - maxDepth;
  } else if (wLo + wHi > P - gap) {
    wLo = wHi = (P - gap) / 2;
  }
  rRoot = Math.min(rRoot, R - 0.02);
  const zLo = -(wLo + (R - rRoot) * t1);
  const zHi = wHi + (R - rRoot) * t2;
  const rIn = Math.max(0.05, rRoot - Math.max(0.08, 0.3 * (R - rRoot)));

  const pts = [[rIn, zLo], [rRoot, zLo]];
  if (pr.round && Math.abs(a1 - a2) < 1e-9 && a1 > 1e-6) {
    // Crista arredondada: arco tangente aos dois flancos que encosta no diâmetro maior.
    const w = (wLo + wHi) / 2;
    const rho = (w * Math.cos(a1)) / (1 - Math.sin(a1));
    const rc = R - rho;
    const phi = Math.PI / 2 - a1;
    const n = 8;
    for (let i = 0; i <= n; i++) {
      const f = -phi + (2 * phi * i) / n;
      pts.push([rc + rho * Math.cos(f), rho * Math.sin(f)]);
    }
  } else {
    pts.push([R, -wLo], [R, wHi]);
  }
  pts.push([rRoot, zHi], [rIn, zHi]);
  return { pts, R, rRoot, zLo, zHi };
}

/** Varre o perfil do dente ao longo da hélice, de th0 a th1 (radianos). */
function sweepTooth(pts, lead, th0, th1, segTurn) {
  const steps = Math.max(2, Math.ceil((Math.abs(th1 - th0) / TAU) * segTurn));
  const M = pts.length;
  const pos = new Float32Array((steps + 1) * M * 3);
  let o = 0;
  for (let i = 0; i <= steps; i++) {
    const th = th0 + ((th1 - th0) * i) / steps;
    const cs = Math.cos(th), sn = Math.sin(th), dz = (th * lead) / TAU;
    for (const [r, z] of pts) {
      pos[o++] = r * cs;
      pos[o++] = r * sn;
      pos[o++] = z + dz;
    }
  }
  const tri = new Uint32Array(steps * M * 6 + (M - 2) * 6);
  let t = 0;
  const id = (i, k) => i * M + (k % M);
  for (let i = 0; i < steps; i++) {
    for (let k = 0; k < M; k++) {
      const a = id(i, k), b = id(i, k + 1), c = id(i + 1, k + 1), d = id(i + 1, k);
      tri[t++] = a; tri[t++] = d; tri[t++] = b;
      tri[t++] = b; tri[t++] = d; tri[t++] = c;
    }
  }
  for (let k = 1; k + 1 < M; k++) {
    tri[t++] = id(0, 0); tri[t++] = id(0, k); tri[t++] = id(0, k + 1);
    tri[t++] = id(steps, 0); tri[t++] = id(steps, k + 1); tri[t++] = id(steps, k);
  }
  return toManifold({ positions: pos, indices: tri }, null, 'A rosca');
}

/** Sólido de revolução a partir de um contorno (r, z). */
export function revolveRZ(pts, seg = 96) {
  return newCS([pts], 'NonZero').revolve(seg);
}

/**
 * Rosca ao longo de Z, de z0 a z1.
 *  - externa (parafuso, barra): o diâmetro fica menor pela folga;
 *  - interna (internal: true): é o "macho" para furar, maior pela folga.
 * chamfer: [embaixo, em cima] — chanfro de 45° nas pontas (só rosca externa).
 * Retorna { solid, info: { R, rRoot } }.
 */
export function threadSolid(spec, z0, z1, { clearance = 0, internal = false, chamfer = [false, false] } = {}) {
  const pr = PROFILES[spec.profile] || PROFILES.iso;
  const P = spec.P;
  const n = clamp(Math.round(spec.starts || 1), 1, 8);
  const lead = P * n;
  const c = internal ? clearance : -clearance;
  const tt = toothProfile(pr, spec.D, P, internal ? pr.hInt : pr.hExt, c);
  const seg = segmentsFor(spec.D);
  const pad = P + (tt.zHi - tt.zLo);
  const th0 = ((z0 - pad) / lead) * TAU;
  const th1 = ((z1 + pad) / lead) * TAU;
  const parts = [Manifold.cylinder(z1 - z0 + 2 * pad, tt.rRoot, tt.rRoot, seg).translate([0, 0, z0 - pad])];
  for (let j = 0; j < n; j++) {
    const s = sweepTooth(tt.pts, lead, th0, th1, seg);
    parts.push(j ? s.rotate([0, 0, (j * 360) / n]) : s);
  }
  let m = Manifold.union(parts);
  if (!internal && (chamfer[0] || chamfer[1])) {
    const Rb = tt.R + 0.5;
    const ch = Rb - tt.rRoot;
    const prof = [[0, z0]];
    if (chamfer[0]) prof.push([tt.rRoot, z0], [Rb, z0 + ch]);
    else prof.push([Rb, z0]);
    if (chamfer[1]) prof.push([Rb, z1 - ch], [tt.rRoot, z1]);
    else prof.push([Rb, z1]);
    prof.push([0, z1]);
    m = m.intersect(revolveRZ(prof, seg));
  } else {
    m = m.trimByPlane([0, 0, 1], z0).trimByPlane([0, 0, -1], -z1);
  }
  if (spec.hand === 'left') m = m.mirror([1, 0, 0]);
  return { solid: m, info: { R: tt.R, rRoot: tt.rRoot, seg } };
}

/** Diâmetro menor de uma rosca interna (o "furo da broca"), já com folga. */
export function tapDrill(spec, clearance = 0) {
  const pr = PROFILES[spec.profile] || PROFILES.iso;
  return spec.D - 2 * pr.hInt * spec.P + 2 * clearance;
}

// ---------------------------------------------------------------------------
// Formas auxiliares
// ---------------------------------------------------------------------------

/** Sextavado com a medida "entre faces" s (chave). */
export function hexCS(s) {
  const R = s / Math.sqrt(3);
  const pts = [];
  for (let i = 0; i < 6; i++) pts.push([R * Math.cos((i * 60) * DEG), R * Math.sin((i * 60) * DEG)]);
  return newCS([pts], 'NonZero');
}

/** Disco recartilhado (com estrias para dar firmeza aos dedos). */
export function knurlCS(R, depth, ridges) {
  const n = Math.max(8, Math.round(ridges));
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (i * Math.PI) / n;
    const r = i % 2 === 0 ? R : R - depth;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return newCS([pts], 'NonZero');
}

/** Chanfro de 30° nos cantos de um sextavado (como nas porcas de verdade). */
function hexChamfer(s, z0, z1, bottom = true, top = true) {
  const rw = 0.475 * s;
  const Rb = s / Math.sqrt(3) + 0.6;
  const dz = (Rb - rw) * Math.tan(30 * DEG);
  const prof = [[0, z0]];
  if (bottom) prof.push([rw, z0], [Rb, z0 + dz]);
  else prof.push([Rb, z0]);
  if (top) prof.push([Rb, z1 - dz], [rw, z1]);
  else prof.push([Rb, z1]);
  prof.push([0, z1]);
  return revolveRZ(prof, 72);
}

/** Cone de entrada (escareado) para furos roscados, na altura z, abrindo para "dir" (+1 ou -1). */
function entryCone(rTop, rBottom, z, dir) {
  const h = Math.max(0.05, rTop - rBottom);
  const ext = 1;
  // de z (raio rTop) até z - dir*h (raio rBottom), mais 1 mm para fora
  const pts = dir > 0
    ? [[0, z - h], [rBottom, z - h], [rTop, z], [rTop, z + ext], [0, z + ext]]
    : [[0, z - ext], [rTop, z - ext], [rTop, z], [rBottom, z + h], [0, z + h]];
  return revolveRZ(pts, 64);
}

/** Furo roscado ao longo de Z (de z0 a z1), com cone de entrada nas pontas pedidas. */
export function tapCutter(spec, z0, z1, clearance, { coneBottom = true, coneTop = true, extBottom = 1, extTop = 1 } = {}) {
  const { solid, info } = threadSolid(spec, z0 - extBottom, z1 + extTop, { clearance, internal: true });
  const list = [solid];
  const cone = Math.min(spec.P * 0.6, 1);
  if (coneBottom) list.push(entryCone(info.R + cone * 0.5, info.rRoot, z0, -1));
  if (coneTop) list.push(entryCone(info.R + cone * 0.5, info.rRoot, z1, 1));
  return Manifold.union(list);
}

// ---------------------------------------------------------------------------
// Porcas
// ---------------------------------------------------------------------------
export const NUT_TYPES = [
  ['hex', 'Sextavada (ISO 4032)'],
  ['thin', 'Sextavada fina / contraporca (ISO 4035)'],
  ['square', 'Quadrada (DIN 562)'],
  ['flange', 'Flangeada (DIN 6923)'],
  ['cap', 'Cega / calota (DIN 1587)'],
  ['wing', 'Borboleta (DIN 315)'],
  ['knurled', 'Recartilhada (aperto com a mão)'],
  ['castle', 'Castelo (DIN 935)'],
];

export function buildNut(p) {
  const spec = specOf(p, 'size');
  const M = fastenerDims(spec);
  const c = fitClearance(p.fit);
  const d = spec.D;
  const tap = (z0, z1, opts) =>
    p.threaded === 'plain'
      ? Manifold.cylinder(z1 - z0 + 2, tapDrill(spec, c) / 2, tapDrill(spec, c) / 2, segmentsFor(d)).translate([0, 0, z0 - 1])
      : tapCutter(spec, z0, z1, c, opts);
  let body, h;
  switch (p.type) {
    case 'thin':
    case 'hex':
    default: {
      h = p.type === 'thin' ? M.mt : M.m;
      body = hexCS(M.s).extrude(h).intersect(hexChamfer(M.s, 0, h));
      return body.subtract(tap(0, h));
    }
    case 'square': {
      h = M.mt;
      body = CrossSection.square([M.s, M.s], true).extrude(h);
      return body.subtract(tap(0, h));
    }
    case 'flange': {
      h = Math.max(M.m, d);
      const dc = Math.max(M.s * 1.35, 2.2 * d);
      const hf = Math.max(0.8, 0.12 * h);
      const flange = revolveRZ([[0, 0], [dc / 2, 0], [dc / 2, hf], [M.s * 0.45, hf + (dc / 2 - M.s * 0.45) * 0.45], [0, hf + 0.1]], 96);
      body = hexCS(M.s).extrude(h).intersect(hexChamfer(M.s, 0, h, false, true)).add(flange);
      return body.subtract(tap(0, h));
    }
    case 'cap': {
      h = M.m;
      const rDome = 0.46 * M.s;
      const dome = Manifold.sphere(rDome, 64).trimByPlane([0, 0, 1], 0).translate([0, 0, h - 0.01]);
      body = hexCS(M.s).extrude(h).intersect(hexChamfer(M.s, 0, h, true, false)).add(dome);
      const top = h + rDome - Math.max(1, 0.25 * d);
      return body.subtract(tap(0, Math.max(h * 0.8, top - rDome * 0.3), { coneTop: false }));
    }
    case 'wing': {
      h = 2 * d + 4;
      const hubR = (1.8 * d + 3) / 2;
      const hubH = Math.max(M.m, 0.55 * h);
      const e = 4 * d + 10;
      const tw = Math.max(1.6, 0.35 * d + 1);
      const r1 = Math.max(1, hubH * 0.35), r2 = Math.max(1.2, h * 0.2);
      const x0 = d / 2 + 0.8; // as asas não podem invadir a passagem do parafuso
      const wing2D = CrossSection.hull([
        CrossSection.circle(r1, 32).translate([x0 + r1, r1]),
        CrossSection.square([0.1, hubH], false).translate([x0, 0]),
        CrossSection.circle(r2, 32).translate([e / 2 - r2, h - r2]),
      ]);
      const wing = wing2D.extrude(tw, 0, 0, [1, 1], true).rotate([90, 0, 0]);
      body = Manifold.union([
        Manifold.cylinder(hubH, hubR, hubR * 0.92, 64),
        wing,
        wing.mirror([1, 0, 0]),
      ]);
      return body.subtract(tap(0, hubH));
    }
    case 'knurled': {
      h = Math.max(3, 0.8 * d + 1.5);
      const R = Math.max(5, 2 * d + 2);
      body = knurlCS(R, Math.min(0.8, R * 0.08), Math.round(R * 2.2)).extrude(h);
      const ch = Math.min(0.8, h * 0.2);
      body = body.intersect(revolveRZ([[0, 0], [R - ch, 0], [R + 0.5, ch + 0.5], [R + 0.5, h - ch - 0.5], [R - ch, h], [0, h]], 96));
      return body.subtract(tap(0, h));
    }
    case 'castle': {
      h = Math.max(M.m * 1.3, d * 1.15);
      body = hexCS(M.s).extrude(h).intersect(hexChamfer(M.s, 0, h));
      const sw = Math.max(0.8, 0.22 * d + 0.4);
      const sd = 0.35 * h;
      const slot = Manifold.cube([M.s * 2, sw, sd + 1], false).translate([-M.s, -sw / 2, h - sd]);
      body = body.subtract(Manifold.union([slot.rotate([0, 0, 90]), slot.rotate([0, 0, 30]), slot.rotate([0, 0, 150])]));
      return body.subtract(tap(0, h));
    }
  }
}

// ---------------------------------------------------------------------------
// Parafusos (cabeça embaixo, na mesa, e a rosca para cima — melhor para imprimir)
// ---------------------------------------------------------------------------
export const BOLT_HEAD_GROUPS = [
  { group: 'Sextavado', options: [['hex', 'Sextavado (ISO 4017)'], ['flange', 'Sextavado flangeado (ISO 4162)']] },
  {
    group: 'Allen (sextavado interno)', options: [
      ['socket', 'Cilíndrico Allen (ISO 4762)'], ['lowsocket', 'Allen cabeça baixa (DIN 7984)'],
      ['button', 'Abaulado Allen (ISO 7380)'], ['countersunk', 'Escareado Allen (ISO 10642)'],
      ['shoulder', 'De ombro / guia (ISO 7379)'], ['set', 'Sem cabeça / grampo (ISO 4026)'],
    ],
  },
  {
    group: 'Fenda e Phillips', options: [
      ['pan', 'Panela Phillips (ISO 7045)'], ['cheese', 'Cilíndrico com fenda (ISO 1207)'],
      ['flatphillips', 'Chato Phillips (ISO 7046)'], ['oval', 'Oval / lentilha Phillips (ISO 7047)'],
    ],
  },
  {
    group: 'Especiais', options: [
      ['wood', 'Para madeira / plástico (com ponta)'], ['knurled', 'Recartilhado (aperto com a mão)'],
      ['wing', 'Borboleta (DIN 316)'], ['eye', 'Olhal (DIN 444)'], ['carriage', 'Francês / cabeça redonda (DIN 603)'],
      ['stud', 'Prisioneiro (rosca nas duas pontas)'],
    ],
  },
];
export const BOLT_HEADS = BOLT_HEAD_GROUPS.flatMap((g) => g.options);

function hexSocket(s, depth) {
  const sc = s + 0.15; // folga para a chave entrar
  return hexCS(sc).extrude(depth + 1).translate([0, 0, -1])
    .add(Manifold.cylinder(sc * 0.35, sc / Math.sqrt(3), 0, 6).translate([0, 0, depth - 0.05]));
}

/** Fenda em cruz (Phillips) ou simples, a partir do topo da cabeça (z = 0). */
function slotCut(len, width, depth, cross = true) {
  const slot = Manifold.cube([len, width, depth + 1], false).translate([-len / 2, -width / 2, -1]);
  return cross ? slot.add(slot.rotate([0, 0, 90])) : slot;
}

/** Cúpula (topo na mesa, em z = 0) que chega ao raio R na altura h. */
function domeRZ(R, h, n = 12) {
  const pts = [[0, 0]];
  for (let i = 1; i <= n; i++) {
    const t = (i / n) * (Math.PI / 2);
    pts.push([R * Math.sin(t), h * (1 - Math.cos(t))]);
  }
  return pts;
}

const SHOULDER = { 3: 4, 4: 5, 5: 6, 6: 8, 8: 10, 10: 12, 12: 16, 16: 20, 20: 24 };
const shoulderDia = (d) => SHOULDER[d] || Math.round(1.25 * d * 2) / 2;

/**
 * Cabeça do parafuso, com o topo em z = 0 e o apoio em z = k.
 * Devolve { k, R (raio máximo, para o rebaixo), csk: { dk, top } (cabeças
 * escareadas), neck (pescoço quadrado), make() }.
 */
function headPlan(head, d, M) {
  const s3 = Math.sqrt(3);
  switch (head) {
    case 'hex':
    default: {
      const k = M.k;
      return { k, R: M.s / s3, make: () => hexCS(M.s).extrude(k).intersect(hexChamfer(M.s, 0, k, true, false)) };
    }
    case 'flange': {
      const k = Math.max(0.95 * d, 1.25 * M.k);
      const dc = Math.max(2.2 * d, 1.4 * M.s);
      const hf = Math.max(0.6, 0.18 * k);
      const rise = (dc / 2 - 0.45 * M.s) * 0.35;
      return {
        k, R: dc / 2,
        make: () => hexCS(M.s).extrude(k).intersect(hexChamfer(M.s, 0, k, true, false))
          .add(revolveRZ([[0, k - hf - rise], [0.45 * M.s, k - hf - rise], [dc / 2, k - hf], [dc / 2, k], [0, k]], 96)),
      };
    }
    case 'socket': {
      const k = d, ch = Math.min(0.5, 0.08 * M.dkS);
      return {
        k, R: M.dkS / 2,
        make: () => revolveRZ([[0, 0], [M.dkS / 2 - ch, 0], [M.dkS / 2, ch], [M.dkS / 2, k], [0, k]], 72).subtract(hexSocket(M.sS, M.tS)),
      };
    }
    case 'lowsocket': {
      const k = 0.6 * d + 0.2, ch = Math.min(0.4, 0.06 * M.dkS);
      return {
        k, R: M.dkS / 2,
        make: () => revolveRZ([[0, 0], [M.dkS / 2 - ch, 0], [M.dkS / 2, ch], [M.dkS / 2, k], [0, k]], 72).subtract(hexSocket(M.sB, 0.6 * k)),
      };
    }
    case 'button': {
      const k = M.kB, rt = M.dkB * 0.27, R = M.dkB / 2;
      return {
        k, R,
        make: () => {
          const prof = [[0, 0]];
          for (let i = 0; i <= 10; i++) {
            const t = (i / 10) * (Math.PI / 2);
            prof.push([rt + (R - rt) * Math.sin(t), 0.8 * k * (1 - Math.cos(t))]);
          }
          prof.push([R, k], [0, k]);
          return revolveRZ(prof, 72).subtract(hexSocket(M.sB, Math.min(k * 0.75, M.sB * 0.7)));
        },
      };
    }
    case 'countersunk': {
      const R = M.dkC / 2, kc = R - d / 2;
      return {
        k: kc + 0.15, R, csk: { dk: M.dkC, top: 0 },
        make: () => revolveRZ([[0, 0], [R, 0], [R, 0.15], [d / 2, kc + 0.15], [0, kc + 0.15]], 72)
          .subtract(hexSocket(M.sC, Math.min(kc * 0.85, M.sC * 0.8))),
      };
    }
    case 'flatphillips':
    case 'wood': {
      const dk = head === 'wood' ? 2 * d : 0.85 * M.dkC;
      const R = dk / 2, kc = R - d / 2;
      return {
        k: kc + 0.15, R, csk: { dk, top: 0 },
        make: () => revolveRZ([[0, 0], [R, 0], [R, 0.15], [d / 2, kc + 0.15], [0, kc + 0.15]], 72)
          .subtract(slotCut(0.6 * dk, Math.max(0.4, 0.15 * dk), 0.6 * kc)),
      };
    }
    case 'oval': {
      const dk = 0.85 * M.dkC, R = dk / 2, f = 0.25 * d, kc = R - d / 2;
      const top = f + 0.15;
      return {
        k: top + kc, R, csk: { dk, top },
        make: () => revolveRZ([...domeRZ(R, f), [R, top], [d / 2, top + kc], [0, top + kc]], 72)
          .subtract(slotCut(0.6 * dk, Math.max(0.4, 0.15 * dk), 0.75 * (f + kc))),
      };
    }
    case 'pan': {
      const dk = 2 * d, rr = 0.3 * 0.7 * d, k = 0.7 * d;
      return {
        k, R: dk / 2,
        make: () => {
          const prof = [[0, 0]];
          for (let i = 0; i <= 6; i++) {
            const t = (i / 6) * (Math.PI / 2);
            prof.push([dk / 2 - rr + rr * Math.sin(t), rr - rr * Math.cos(t)]);
          }
          prof.push([dk / 2, k], [0, k]);
          return revolveRZ(prof, 72).subtract(slotCut(0.62 * dk, Math.max(0.5, 0.18 * dk), 0.55 * k));
        },
      };
    }
    case 'cheese': {
      const dk = M.dkS, k = 0.62 * d + 0.1, ch = Math.min(0.4, 0.06 * dk);
      return {
        k, R: dk / 2,
        make: () => revolveRZ([[0, 0], [dk / 2 - ch, 0], [dk / 2, ch], [dk / 2, k], [0, k]], 72)
          .subtract(slotCut(dk + 2, 0.16 * d + 0.3, 0.5 * k, false)),
      };
    }
    case 'knurled': {
      const k = Math.max(4, 1.3 * d + 1), R = Math.max(5, 1.75 * d + 2);
      return {
        k, R,
        make: () => {
          const ch = Math.min(0.8, k * 0.2);
          return knurlCS(R, Math.min(0.8, R * 0.08), Math.round(R * 2.2)).extrude(k)
            .intersect(revolveRZ([[0, 0], [R - ch, 0], [R + 0.5, ch + 0.5], [R + 0.5, k], [0, k]], 96));
        },
      };
    }
    case 'wing': {
      const h = 2 * d + 4, e = 4 * d + 10;
      return {
        k: h, R: e / 2,
        make: () => wingShape(d, M, h, e).mirror([0, 0, 1]).translate([0, 0, h]),
      };
    }
    case 'eye': {
      const Di = 1.3 * d + 2, wr = 0.55 * d + 1, Do = Di + 2 * wr, t = 0.9 * d + 1;
      const k = Do + 0.3 * d;
      return {
        k, R: Do / 2,
        make: () => CrossSection.circle(Do / 2, 96).subtract(CrossSection.circle(Di / 2, 72)).extrude(t, 0, 0, [1, 1], true)
          .rotate([90, 0, 0]).translate([0, 0, Do / 2])
          .add(Manifold.cylinder(k - (Do - wr * 0.6), 0.85 * d, 0.85 * d, 48).translate([0, 0, Do - wr * 0.6])),
      };
    }
    case 'carriage': {
      const dk = 2.5 * d, kd = 0.55 * d + 0.3, n = 0.6 * d + 0.5;
      return {
        k: kd + n, R: dk / 2, neck: { z0: kd, z1: kd + n, side: d },
        make: () => revolveRZ([...domeRZ(dk / 2, kd), [0, kd]], 96)
          .add(Manifold.cube([0.98 * d, 0.98 * d, n + 0.05], false).translate([-0.49 * d, -0.49 * d, kd - 0.05])),
      };
    }
    case 'shoulder': {
      const ds = shoulderDia(d), dk = 1.6 * ds, k = 0.7 * ds, ch = Math.min(0.5, 0.06 * dk);
      return {
        k, R: dk / 2, ds,
        make: () => revolveRZ([[0, 0], [dk / 2 - ch, 0], [dk / 2, ch], [dk / 2, k], [0, k]], 72).subtract(hexSocket(ds / 2, 0.6 * k)),
      };
    }
    case 'set':
    case 'stud':
      return { k: 0, R: 0, make: () => null };
  }
}

/** Asas da borboleta (como na porca borboleta), sem furo. */
function wingShape(d, M, h, e) {
  const hubR = (1.8 * d + 3) / 2;
  const hubH = Math.max(M.m, 0.55 * h);
  const tw = Math.max(1.6, 0.35 * d + 1);
  const r1 = Math.max(1, hubH * 0.35), r2 = Math.max(1.2, h * 0.2);
  const x0 = d / 2 + 0.8;
  const wing2D = CrossSection.hull([
    CrossSection.circle(r1, 32).translate([x0 + r1, r1]),
    CrossSection.square([0.1, hubH], false).translate([x0, 0]),
    CrossSection.circle(r2, 32).translate([e / 2 - r2, h - r2]),
  ]);
  const wing = wing2D.extrude(tw, 0, 0, [1, 1], true).rotate([90, 0, 0]);
  return Manifold.union([Manifold.cylinder(hubH, hubR, hubR * 0.92, 64), wing, wing.mirror([1, 0, 0])]);
}

/**
 * Plano do parafuso: rosca, cabeça e os trechos do corpo ao longo de Z.
 * trechos: { kind: 'thread' | 'plain' | 'shoulder', z0, z1, r, tip }
 */
export function boltPlan(p) {
  const head = p.head || 'socket';
  let spec = specOf(p, 'size');
  const d = spec.D;
  const M = fastenerDims(spec);
  const c = fitClearance(p.fit);
  const L = Math.max(Math.min(d, 4), p.len || 20);
  if (head === 'wood') {
    spec = { ...spec, id: null, P: Math.round(clamp(0.38 * d + 0.15, 0.6, 4) * 100) / 100, starts: 1, profile: 'wood' };
  }
  const H = headPlan(head, d, M);
  const k = H.k;
  const segs = [];
  if (head === 'stud') {
    const b = p.threadLen > 0 ? Math.min(p.threadLen, L / 2) : Math.min(L / 2, Math.max(1.5 * d + 2, 6));
    segs.push({ kind: 'thread', z0: 0, z1: b });
    if (L - 2 * b > 1e-6) segs.push({ kind: 'plain', z0: b, z1: L - b, r: d / 2 - c });
    segs.push({ kind: 'thread', z0: L - b, z1: L });
  } else if (head === 'shoulder') {
    const tl = p.threadLen > 0 ? p.threadLen : Math.max(1.5 * d, 6);
    segs.push({ kind: 'shoulder', z0: k, z1: k + L, r: H.ds / 2 - Math.min(c, 0.1) });
    segs.push({ kind: 'thread', z0: k + L, z1: k + L + tl });
  } else {
    const plainLen = p.threadLen > 0 && head !== 'set' ? clamp(L - p.threadLen, 0, L - spec.P) : 0;
    if (plainLen > 0) segs.push({ kind: 'plain', z0: k, z1: k + plainLen, r: d / 2 - c });
    segs.push({ kind: 'thread', z0: k + plainLen, z1: k + L, tip: head === 'wood' });
  }
  return { head, spec, d, M, c, L, H, segs, zTop: segs[segs.length - 1].z1 };
}

export function buildBolt(p) {
  const P = boltPlan(p);
  const { H, spec, d, c, segs } = P;
  const parts = [];
  const hs = H.make();
  if (hs) parts.push(hs);
  const seg = segmentsFor(d);
  segs.forEach((g, i) => {
    const first = i === 0, last = i === segs.length - 1;
    if (g.kind === 'thread') {
      const z0 = first && hs ? g.z0 - 0.3 : g.z0;
      let t = threadSolid(spec, z0, g.z1, { clearance: c, chamfer: [first && !hs, last && !g.tip] }).solid;
      if (g.tip) {
        // ponta cônica do parafuso de madeira
        const tl = Math.min(1.3 * d, (g.z1 - g.z0) * 0.6), R = d / 2 + 1;
        t = t.intersect(revolveRZ([[0, z0 - 1], [R, z0 - 1], [R, g.z1 - tl], [0.08 * d, g.z1], [0, g.z1]], seg));
      }
      parts.push(t);
    } else {
      // um tiquinho de sobreposição só para colar nos vizinhos (sem invadir a rosca)
      const a = i === 0 && hs ? 0.3 : 0.05;
      parts.push(Manifold.cylinder(g.z1 - g.z0 + a + 0.05, g.r, g.r, seg).translate([0, 0, g.z0 - a]));
    }
  });
  let m = Manifold.union(parts);
  if (P.head === 'set') m = m.subtract(hexSocket(Math.max(0.9, P.M.sS * 0.6), Math.min(P.L * 0.4, d)));
  if (P.head === 'stud') m = m.subtract(slotCut(d + 2, 0.16 * d + 0.3, 0.3 * d, false));
  return m;
}

/**
 * "Cortador" do furo para este parafuso, nas mesmas coordenadas de buildBolt:
 * rebaixo para a cabeça (ou escareado), pescoço quadrado, e o corpo com rosca
 * (mode 'tap') ou furo liso de passagem (mode 'clear', ISO 273).
 */
export function boltCutter(p, { mode = 'tap', fit = 'normal', cls = 1 } = {}) {
  const P = boltPlan(p);
  const { H, spec, d, segs } = P;
  const E = 80; // abre o rebaixo para fora da peça
  const cc = 0.3; // folga da cabeça
  const seg = segmentsFor(d);
  const parts = [];
  if (H.csk) {
    const Rk = H.csk.dk / 2 + cc;
    parts.push(Manifold.cylinder(E + H.csk.top, Rk, Rk, seg).translate([0, 0, -E]));
    parts.push(revolveRZ([[0, H.csk.top], [Rk, H.csk.top], [d / 2 + cc, H.k + 0.01], [0, H.k + 0.01]], seg));
  } else if (H.R > 0) {
    const z1 = H.neck ? H.neck.z0 + 0.01 : H.k + 0.01;
    parts.push(Manifold.cylinder(E + z1, H.R + cc, H.R + cc, seg).translate([0, 0, -E]));
  }
  if (H.neck) {
    const sd = H.neck.side + 2 * cc;
    parts.push(Manifold.cube([sd, sd, H.neck.z1 - H.neck.z0 + 0.02], false).translate([-sd / 2, -sd / 2, H.neck.z0 - 0.01]));
  }
  const clr = clearanceDia(spec, cls) / 2;
  segs.forEach((g, i) => {
    const last = i === segs.length - 1;
    const z1 = g.z1 + (last ? 0.6 : g.kind === 'thread' ? 0.01 : 0.06);
    const z0 = i === 0 && H.R === 0 && !H.csk ? g.z0 - E : g.z0 - 0.01;
    if (g.kind === 'thread' && mode === 'tap' && !g.tip) {
      parts.push(tapCutter(spec, g.z0, g.z1, fitClearance(fit), {
        coneTop: false, coneBottom: false, extBottom: g.z0 - z0, extTop: z1 - g.z1,
      }));
    } else {
      // corpo liso, ombro, ou rosca sem rosca no furo (passagem); madeira: furo-guia
      let r = g.kind === 'thread' ? clr : g.kind === 'shoulder' ? g.r + 0.15 : Math.max(clr, g.r + 0.2);
      if (g.tip && mode === 'tap') r = tapDrill(spec, 0) / 2;
      parts.push(Manifold.cylinder(z1 - z0, r, r, seg).translate([0, 0, z0]));
    }
  });
  return Manifold.union(parts);
}

/** Cortador para a barra roscada: rosca (com folga) ou furo liso de passagem. */
export function threadRodCutter(p, { mode = 'tap', fit = 'normal', cls = 1 } = {}) {
  const spec = threadSpec(p);
  const L = Math.max(spec.P * 2, p.len || 20);
  if (mode === 'tap') return tapCutter(spec, 0, L, fitClearance(fit), { coneTop: false, coneBottom: false, extBottom: 0.3, extTop: 0.3 });
  const r = clearanceDia(spec, cls) / 2;
  return Manifold.cylinder(L + 0.6, r, r, segmentsFor(spec.D)).translate([0, 0, -0.3]);
}

/** Resumo do parafuso para o painel. */
export function boltSummary(p) {
  const P = boltPlan(p);
  const f = (v) => (Math.round(v * 100) / 100).toString().replace('.', ',');
  const t = P.head === 'wood'
    ? `Rosca para madeira/plástico Ø ${f(P.d)} mm, passo ${f(P.spec.P)} mm`
    : `Rosca ${P.spec.label} (Ø ${f(P.spec.D)} mm · passo ${f(P.spec.P)} mm)`;
  return `${t}. Comprimento total ${f(P.zTop)} mm. A cabeça fica embaixo, na mesa: é a melhor posição para imprimir.`;
}

// ---------------------------------------------------------------------------
// Arruelas e espaçadores
// ---------------------------------------------------------------------------
export const WASHER_TYPES = [
  ['flat', 'Lisa (ISO 7089)'],
  ['large', 'Larga (ISO 7093)'],
  ['spacer', 'Espaçador / bucha (altura livre)'],
];

export function buildWasher(p) {
  const M = METRIC[p.size] || METRIC.M3;
  const c = fitClearance(p.fit);
  const [d1, d2, h1] = M.w;
  let D = d2, h = h1;
  if (p.type === 'large') [D, h] = M.wl;
  if (p.type === 'spacer') { D = p.outer > d1 + 0.8 ? p.outer : d2; h = Math.max(0.2, p.h || 5); }
  const seg = clamp(Math.round(D * 4), 48, 160);
  return CrossSection.circle(D / 2, seg).subtract(CrossSection.circle(d1 / 2 + c, segmentsFor(d1))).extrude(h);
}

// ---------------------------------------------------------------------------
// Barra roscada e luva (rosca interna)
// ---------------------------------------------------------------------------
export function buildThreadPart(p) {
  const spec = threadSpec(p);
  if (!(spec.D > 0)) throw new Error('Escolha a rosca.');
  const c = fitClearance(p.fit);
  const L = Math.max(spec.P * 2, p.len || 20);
  if (p.form === 'sleeve') {
    const outer = Math.max(p.outer || 0, spec.D + 2 * Math.max(1.2, spec.P));
    const seg = clamp(Math.round(outer * 4), 48, 160);
    const body = p.outerShape === 'hex'
      ? hexCS(outer).extrude(L)
      : Manifold.cylinder(L, outer / 2, outer / 2, seg);
    return body.subtract(tapCutter(spec, 0, L, c));
  }
  return threadSolid(spec, 0, L, { clearance: c, chamfer: [true, true] }).solid;
}

/** Resumo da rosca para mostrar no painel. */
export function threadSummary(p) {
  const s = threadSpec(p);
  const f = (v) => (Math.round(v * 1000) / 1000).toString().replace('.', ',');
  let t = `Ø ${f(s.D)} mm · passo ${f(s.P)} mm`;
  if (s.starts > 1) t += ` · ${s.starts} entradas (avanço ${f(s.P * s.starts)} mm)`;
  return t;
}

// ---------------------------------------------------------------------------
// Pote com tampa rosqueada
// ---------------------------------------------------------------------------
export const JAR_SYNC = ['D', 'wall', 'P', 'starts', 'fit', 'neck'];

/** Medidas derivadas do pote (o pescoço e a tampa ficam alinhados por fora). */
function jarDims(p) {
  const D = Math.max(16, p.D || 50);
  const wall = clamp(p.wall || 2, 0.8, D / 6);
  const P = clamp(p.P || 3, 1, D / 6);
  const c = fitClearance(p.fit);
  const prof = PROFILES.round;
  const Ro = D / 2;
  const Rn = Ro - wall - c; // raio nominal da rosca do pescoço
  const hT = prof.hExt * P;
  const neckH = Math.max(p.neck || 0, 2.2 * P * Math.max(1, p.starts || 1) + 2, 6);
  const spec = { D: 2 * Rn, P, starts: clamp(Math.round(p.starts || 1), 1, 6), profile: 'round', hand: 'right' };
  return { D, wall, P, c, Ro, Rn, hT, neckH, spec };
}

export function buildJar(p) {
  const j = jarDims(p);
  if (p.part === 'lid') {
    const top = Math.max(1.6, j.wall);
    const H = j.neckH + top + 0.4;
    const outer = p.grip === 'knurl'
      ? knurlCS(j.Ro, Math.min(0.8, j.wall * 0.4), Math.round(j.Ro * 1.6)).extrude(H)
      : Manifold.cylinder(H, j.Ro, j.Ro, clamp(Math.round(j.D * 3), 64, 200));
    const ch = 0.6;
    const blank = revolveRZ([[0, 0], [j.Ro - ch, 0], [j.Ro + 1, ch + 1], [j.Ro + 1, H], [0, H]], 128);
    const tap = tapCutter(j.spec, top, H, j.c, { coneBottom: false, coneTop: true, extBottom: 0 });
    return outer.intersect(blank).subtract(tap);
  }
  const H = Math.max(j.neckH + 6, p.H || 40);
  const Hb = H - j.neckH;
  const rCore = j.Rn - j.hT - j.c;
  const rIn = Math.max(1, rCore - j.wall);
  const Ri = j.Ro - j.wall;
  const tb = Math.max(1.2, j.wall);
  const dz = Math.max(0, Ri - rIn);
  const zc = Math.max(tb + 0.5, Hb - dz);
  const ch = 0.6;
  const prof = [
    [0, 0], [j.Ro - ch, 0], [j.Ro, ch], [j.Ro, Hb], [rCore, Hb], [rCore, H], [rIn, H], [rIn, zc + (Ri - rIn)],
    [Ri, zc], [Ri, tb], [0, tb],
  ];
  const body = revolveRZ(prof, clamp(Math.round(j.D * 3), 64, 200));
  const th = threadSolid(j.spec, Hb + 0.8, H - 0.3, { clearance: j.c, chamfer: [true, true] });
  // A rosca é uma barra maciça: abre de novo a boca do pote.
  const bore = Manifold.cylinder(H - Hb + 1, rIn, rIn, clamp(Math.round(j.D * 3), 64, 200)).translate([0, 0, Hb]);
  return body.add(th.solid).subtract(bore);
}
