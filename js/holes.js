// Assistente de furo: os tipos de furo e a geometria do "cortador" de cada um.
//
// Cada furo é montado num sistema local: o eixo +Z aponta para fora da
// superfície (a normal da face) e o material fica em z < 0. Depois o cortador
// é levado para cada posição marcada na peça e subtraído dela.
import * as THREE from 'three';
import { Manifold, CrossSection, scope, partManifold, fromManifold, newCS, worldBounds } from './kernel.js';
import {
  tapCutter, hexCS, fitClearance, revolveRZ, PROFILES, THREADS, specOf, stdOfThread, fastenerDims, clearanceDia,
} from './threads.js';

const DEG = Math.PI / 180;

export const HOLE_TYPES = [
  { id: 'simple', label: 'Simples', desc: 'Furo redondo, com ou sem rosca: para parafuso, pino ou eixo.' },
  { id: 'csk', label: 'Escareado', desc: 'Para parafuso de cabeça chata: a cabeça fica rente à superfície. Com ou sem rosca.' },
  { id: 'cbore', label: 'Rebaixado', desc: 'A cabeça do parafuso entra num degrau e fica escondida. Com ou sem rosca.' },
  { id: 'insert', label: 'Inserto', desc: 'Para inserto metálico com rosca, colocado com o ferro de solda.' },
  { id: 'nut', label: 'Porca', desc: 'Encaixe sextavado para prender uma porca (por cima ou pelo lado).' },
  { id: 'self', label: 'Autoatarr.', desc: 'Furo-guia para parafuso autoatarraxante: ele abre a rosca no plástico.' },
  { id: 'magnet', label: 'Ímã', desc: 'Encaixe para ímã redondo de neodímio. Pode ficar escondido dentro da peça.' },
  { id: 'slot', label: 'Rasgo', desc: 'Furo alongado (oblongo), para ajustar a posição do parafuso.' },
  { id: 'bearing', label: 'Rolamento', desc: 'Encaixe para rolamento (608 de skate, 625, 6001…) com furo para o eixo.' },
];

/** Tipos que podem ter rosca no furo. */
export const THREADABLE = ['simple', 'csk', 'cbore'];

/** Tipos de parafuso (definem o tamanho da cabeça). */
export const CSK_TYPES = [
  ['iso10642', 'Allen escareado (ISO 10642)'],
  ['iso7046', 'Chato Phillips ou fenda (ISO 7046)'],
  ['oval', 'Oval / lentilha (ISO 7047)'],
  ['wood', 'Para madeira / plástico (cabeça chata)'],
  ['inch82', 'Polegada, cabeça chata 82°'],
];
export const CB_TYPES = [
  ['iso4762', 'Allen cilíndrico (ISO 4762)'],
  ['din7984', 'Allen cabeça baixa (DIN 7984)'],
  ['iso7380', 'Abaulado Allen (ISO 7380)'],
  ['iso4017', 'Sextavado (ISO 4017), com espaço para a chave'],
  ['iso7045', 'Panela Phillips (ISO 7045)'],
  ['iso1207', 'Cilíndrico com fenda (ISO 1207)'],
];

/** Rolamentos: [código, eixo d, Ø externo D, largura B] (mm). */
export const BEARINGS = [
  ['608', 8, 22, 7, 'skate, carretel, spinner'], ['625', 5, 16, 5, 'impressora 3D'], ['623', 3, 10, 4], ['624', 4, 13, 5],
  ['626', 6, 19, 6], ['688', 8, 16, 5], ['6000', 10, 26, 8], ['6001', 12, 28, 8], ['6002', 15, 32, 9],
  ['6200', 10, 30, 9], ['6201', 12, 32, 10], ['6202', 15, 35, 11], ['6203', 17, 40, 12], ['6204', 20, 47, 14],
  ['MR85', 5, 8, 2.5], ['MR105', 5, 10, 4], ['MR126', 6, 12, 4], ['MR128', 8, 12, 3.5],
];
export const BEARING_OPTIONS = BEARINGS.map(([id, d, D, B, note]) => [id, `${id} — eixo ${d}, Ø ${D} × ${B} mm${note ? ` (${note})` : ''}`.replace(/\./g, ',')]);
export const BEARING_FITS = { press: 0.03, normal: 0.08, loose: 0.18 };

export const HOLE_DEFAULTS = {
  type: 'simple',
  std: 'mc', // tipo de rosca do parafuso
  size: 'M3', // medida
  D: 8, P: 1.25, profile: 'iso', starts: 1, // rosca personalizada
  threaded: false, // rosca no furo
  custom: false, // diâmetro livre (furo liso)
  dia: 3.4,
  fitClass: 1, // furo passante ISO 273: 0 justo, 1 normal, 2 folgado
  through: true,
  depth: 8,
  chamfer: true,
  teardrop: false,
  fit: 'normal',
  hand: 'right',
  cskType: 'iso10642',
  cbType: 'iso4762',
  bearing: '608',
  bearFit: 'normal',
  bearShaft: true,
  bearDepth: 0,
  cskD: 0, // 0 = automático pela tabela
  cbD: 0,
  cbDepth: 0,
  insD: 0,
  insDepth: 0,
  nutPos: 'face',
  nutDepth: 0,
  nutAt: 4,
  nutAngle: 0,
  magD: 6,
  magH: 2,
  magClr: 0.1,
  hidden: false,
  cover: 0.6,
  slotLen: 8,
  slotAngle: 0,
};

/** Opções salvas de versões antigas (tipo "Roscado" separado) viram as novas. */
export function migrateHoleOpts(o) {
  const out = { ...o };
  if (out.type === 'tapped') {
    out.type = 'simple';
    out.threaded = true;
    if (out.thread && THREADS[out.thread]) { out.std = stdOfThread(out.thread); out.size = out.thread; }
  }
  delete out.thread;
  if (!HOLE_TYPES.some((t) => t.id === out.type)) out.type = 'simple';
  return out;
}

/** Rosca/parafuso escolhido no assistente. */
export const holeSpec = (o) => specOf(o, 'size');

const r1 = (v) => Math.round(v * 10) / 10;

/** Medidas efetivas do furo (tabela + o que o usuário digitou). */
export function holeDims(o) {
  const spec = holeSpec(o);
  const M = fastenerDims(spec);
  const d = spec.D;
  const threaded = o.threaded && THREADABLE.includes(o.type);
  const pass = o.custom && !threaded ? Math.max(0.3, o.dia) : clearanceDia(spec, o.fitClass);
  // cabeça escareada: diâmetro e ângulo, conforme o tipo de parafuso
  const dk = { iso10642: M.dkC, iso7046: 0.85 * M.dkC, oval: 0.85 * M.dkC, wood: 2 * d, inch82: 1.9 * d }[o.cskType] ?? M.dkC;
  // rebaixo: [diâmetro, profundidade] conforme o tipo de parafuso
  const cb = {
    iso4762: [M.dkS + Math.max(1, 0.1 * M.dkS), d + 0.4],
    din7984: [M.dkS + Math.max(1, 0.1 * M.dkS), 0.6 * d + 0.6],
    iso7380: [M.dkB + 1, M.kB + 0.4],
    iso4017: [(2 * M.s) / Math.sqrt(3) + 2.5, M.k + 0.4],
    iso7045: [2 * d + 1, 0.7 * d + 0.4],
    iso1207: [M.dkS + 1, 0.62 * d + 0.5],
  }[o.cbType] || [M.dkS + Math.max(1, 0.1 * M.dkS), d + 0.4];
  const bearing = BEARINGS.find((b) => b[0] === o.bearing) || BEARINGS[0];
  return {
    M,
    spec,
    threaded,
    bore: threaded ? d : pass, // diâmetro do corpo do furo (na rosca, o nominal)
    pass,
    cskD: o.cskD > 0 ? o.cskD : r1(dk + 0.4),
    cskAngle: o.cskType === 'inch82' ? 82 : 90,
    cbD: o.cbD > 0 ? o.cbD : r1(cb[0]),
    cbDepth: o.cbDepth > 0 ? o.cbDepth : r1(cb[1]),
    insD: o.insD > 0 ? o.insD : r1(M.ins[0]),
    insDepth: o.insDepth > 0 ? o.insDepth : r1(M.ins[1]),
    nutS: M.s + 0.3,
    nutDepth: o.nutDepth > 0 ? o.nutDepth : M.m + 0.3,
    pilot: M.id ? M.pilot : r1(0.83 * d),
    bearing: { id: bearing[0], d: bearing[1], D: bearing[2], B: o.bearDepth > 0 ? o.bearDepth : bearing[3], clr: BEARING_FITS[o.bearFit] ?? 0.08 },
  };
}

/** Raio que aparece na marca do furo (o maior diâmetro na superfície). */
export function markerRadius(o) {
  const d = holeDims(o);
  switch (o.type) {
    case 'csk': return d.cskD / 2;
    case 'cbore': return d.cbD / 2;
    case 'bearing': return d.bearing.D / 2;
    case 'insert': return d.insD / 2;
    case 'nut': return o.nutPos === 'face' ? d.nutS / Math.sqrt(3) : d.pass / 2;
    case 'self': return d.pilot / 2;
    case 'magnet': return o.magD / 2 + o.magClr;
    case 'slot': return (o.custom ? o.dia : d.pass) / 2;
    default: return d.bore / 2;
  }
}

// ---------------------------------------------------------------------------
// Peças do cortador (no sistema local do furo)
// ---------------------------------------------------------------------------
const segs = (r) => Math.max(24, Math.min(96, Math.round(r * 16)));

/** Círculo, ou "gota" com a ponta para +Y (furo deitado que imprime sem suporte). */
function roundCS(r, teardrop) {
  const c = CrossSection.circle(r, segs(r));
  if (!teardrop) return c;
  const k = Math.SQRT1_2 * r;
  return c.add(newCS([[[-k, k], [k, k], [0, r * Math.SQRT2]]], 'NonZero'));
}

/** Cilindro (ou gota) de z0 até z1. */
function bore(r, z0, z1, teardrop = false) {
  return roundCS(r, teardrop).extrude(z1 - z0).translate([0, 0, z0]);
}

/** Cone de r0 (em z0) até r1 (em z1), com z0 > z1. */
function cone(r0, z0, r1, z1) {
  return revolveRZ([[0, z1], [r1, z1], [r0, z0], [0, z0]], segs(Math.max(r0, r1)));
}

/** Chanfro de 45° na boca do furo. */
function entryChamfer(r, size) {
  return cone(r + size, 0, r, -size).add(bore(r + size, 0, 1));
}

/**
 * Cortador do furo no sistema local. thru = profundidade usada quando o furo
 * é passante (maior que a peça).
 */
export function holeCutter(o, thru) {
  const d = holeDims(o);
  const ext = 1; // passa 1 mm para fora da superfície
  const depth = o.through ? thru : Math.max(0.2, o.depth);
  const td = !!o.teardrop;
  const parts = [];
  switch (o.type) {
    case 'simple':
    default: {
      if (d.threaded) {
        parts.push(tapCutter(d.spec, -depth, 0, fitClearance(o.fit), {
          coneTop: o.chamfer, coneBottom: o.through, extBottom: o.through ? 1 : 0, extTop: ext,
        }));
        break;
      }
      const r = d.pass / 2;
      parts.push(bore(r, -depth, ext, td));
      if (o.chamfer) parts.push(entryChamfer(r, Math.min(0.6, r * 0.3)));
      break;
    }
    case 'csk': {
      const R = d.cskD / 2;
      const r = d.threaded ? d.spec.D / 2 : d.pass / 2;
      const h = (R - r) / Math.tan((d.cskAngle / 2) * DEG);
      parts.push(cone(R, 0, r, -h), bore(R, 0, ext));
      if (d.threaded) {
        parts.push(tapCutter(d.spec, -depth, -Math.min(h, depth * 0.5), fitClearance(o.fit), {
          coneTop: false, coneBottom: o.through, extBottom: o.through ? 1 : 0, extTop: 0.2,
        }));
      } else parts.push(bore(r, -depth, ext, td));
      break;
    }
    case 'cbore': {
      parts.push(bore(d.cbD / 2, -d.cbDepth, ext));
      if (d.threaded) {
        if (depth > d.cbDepth + 0.2) {
          parts.push(tapCutter(d.spec, -depth, -d.cbDepth, fitClearance(o.fit), {
            coneTop: o.chamfer, coneBottom: o.through, extBottom: o.through ? 1 : 0, extTop: 0.2,
          }));
        }
      } else parts.push(bore(d.pass / 2, -depth, ext, td));
      break;
    }
    case 'bearing': {
      const b = d.bearing;
      const R = b.D / 2 + b.clr;
      parts.push(bore(R, -b.B, ext));
      if (o.chamfer) parts.push(entryChamfer(R, 0.4));
      // furo para o eixo: livre, sem encostar no anel de dentro
      if (o.bearShaft) parts.push(bore(b.d / 2 + 0.75, -thru, ext));
      break;
    }
    case 'insert': {
      const r = d.insD / 2;
      const dep = o.through ? thru : Math.max(0.5, d.insDepth);
      parts.push(bore(r, -dep, ext, td));
      if (o.chamfer) parts.push(entryChamfer(r, 0.4));
      break;
    }
    case 'nut': {
      const r = d.pass / 2;
      parts.push(bore(r, -depth, ext, td));
      const hex = hexCS(d.nutS);
      if (o.nutPos === 'side') {
        const h = d.M.m + 0.4;
        const zc = -Math.max(h / 2 + 0.4, o.nutAt);
        const slot = CrossSection.square([thru * 2, d.nutS], false).translate([0, -d.nutS / 2]);
        const pocket = hex.add(slot).rotate(o.nutAngle || 0);
        parts.push(pocket.extrude(h).translate([0, 0, zc - h / 2]));
      } else {
        parts.push(hex.extrude(d.nutDepth + ext).translate([0, 0, -d.nutDepth]));
      }
      break;
    }
    case 'self': {
      const r = d.pilot / 2;
      parts.push(bore(r, -depth, ext, td));
      if (o.chamfer) parts.push(entryChamfer(r, Math.min(0.5, r * 0.3)));
      break;
    }
    case 'magnet': {
      const r = o.magD / 2 + o.magClr;
      const h = o.magH + 0.1;
      if (o.hidden) parts.push(bore(r, -(o.cover + h), -o.cover));
      else parts.push(bore(r, -h, ext));
      break;
    }
    case 'slot': {
      const r = (o.custom ? Math.max(0.3, o.dia) : d.pass) / 2;
      const L = Math.max(0, o.slotLen);
      const cs = CrossSection.hull([
        CrossSection.circle(r, segs(r)).translate([-L / 2, 0]),
        CrossSection.circle(r, segs(r)).translate([L / 2, 0]),
      ]).rotate(o.slotAngle || 0);
      parts.push(cs.extrude(depth + ext).translate([0, 0, -depth]));
      if (o.chamfer) {
        // Chanfro de 45° em 3 degraus finos (na impressão fica igual a um chanfro)
        const c = Math.min(0.6, r * 0.3), n = 3;
        parts.push(cs.offset(c, 'Round', 2, 24).extrude(ext));
        for (let i = 0; i < n; i++) {
          parts.push(cs.offset(c * (1 - (i + 0.5) / n), 'Round', 2, 24).extrude(c / n + 0.01).translate([0, 0, -(c * (i + 1)) / n]));
        }
      }
      break;
    }
  }
  return parts.length === 1 ? parts[0] : Manifold.union(parts);
}

// ---------------------------------------------------------------------------
// Posições e cálculo
// ---------------------------------------------------------------------------

/** Encaixa a normal no eixo mais próximo (até ~5°), para furos retinhos. */
export function snapNormal(n) {
  const v = new THREE.Vector3(...n).normalize();
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const a of axes) {
    if (v.dot(new THREE.Vector3(...a)) > 0.996) return a;
  }
  return v.toArray();
}

/** Sistema local do furo: Z = normal (para fora); Y aponta para cima quando o furo é deitado. */
export function holeFrame(p, n) {
  const Z = new THREE.Vector3(...n).normalize();
  let X, Y;
  if (Math.abs(Z.z) > 0.99) {
    X = new THREE.Vector3(1, 0, 0);
    Y = Z.clone().cross(X).normalize();
    X = Y.clone().cross(Z).normalize();
  } else {
    Y = new THREE.Vector3(0, 0, 1).addScaledVector(Z, -Z.z).normalize();
    X = Y.clone().cross(Z).normalize();
  }
  return new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(new THREE.Vector3(...p));
}

/** Nome da face a partir da normal. */
export function faceName(n) {
  const s = snapNormal(n);
  const k = s.join(',');
  return {
    '0,0,1': 'em cima', '0,0,-1': 'embaixo', '0,-1,0': 'na frente', '0,1,0': 'atrás',
    '1,0,0': 'à direita', '-1,0,0': 'à esquerda',
  }[k] || 'inclinada';
}

/** Profundidade de um furo passante: o quanto a peça vai além do ponto, na direção do furo. */
export function throughDepth(base, points) {
  const b = worldBounds(base);
  let d = 0;
  for (const { p, n } of points) {
    for (let k = 0; k < 8; k++) {
      const c = [k & 1 ? b.max[0] : b.min[0], k & 2 ? b.max[1] : b.min[1], k & 4 ? b.max[2] : b.min[2]];
      d = Math.max(d, (p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1] + (p[2] - c[2]) * n[2]);
    }
  }
  return d + 1.5;
}

/**
 * Faz os furos na peça. Não muda o documento: devolve a malha (no mundo) e avisos.
 * points: [{ p: [x,y,z], n: [x,y,z] }]
 */
export function computeHoles(base, o, points) {
  const warnings = [];
  const thru = throughDepth(base, points);
  if (o.threaded && THREADABLE.includes(o.type)) {
    const spec = holeSpec(o);
    if (spec.D < 4.5) warnings.push('Roscas menores que M5 costumam não sair boas na impressão. Para M2–M4, prefira "Inserto" ou "Autoatarr.".');
    if (PROFILES[spec.profile] && spec.P < 0.6) warnings.push('Passo muito fino para a impressora: use camada de 0,12 mm ou menos e imprima o furo na vertical.');
  }
  if (o.type === 'magnet' && o.hidden) {
    warnings.push('Ímã escondido: pause a impressão logo antes da camada que fecha o encaixe para colocar o ímã.');
  }
  const res = scope(() => {
    const B = partManifold(base);
    const v0 = B.volume();
    const cutter = holeCutter(o, thru);
    const cuts = points.map((pt) => cutter.transform(Array.from(holeFrame(pt.p, pt.n).elements)));
    const out = B.subtract(cuts.length === 1 ? cuts[0] : Manifold.union(cuts));
    if (out.isEmpty() || out.volume() < 1e-3) throw new Error('Os furos tirariam a peça inteira. Confira as medidas.');
    const removed = v0 - out.volume();
    // Cada furo precisa tirar algum material
    let missed = 0;
    if (points.length > 1 && points.length <= 40) {
      for (const c of cuts) if (B.intersect(c).volume() < 1e-4) missed += 1;
    } else if (removed < 1e-4) {
      missed = points.length;
    }
    return { mesh: fromManifold(out), removed, missed };
  });
  if (res.missed) warnings.push(res.missed === points.length ? 'Nenhum furo encostou na peça.' : `${res.missed} furo(s) ficaram fora da peça.`);
  return { mesh: res.mesh, removed: res.removed, warnings };
}

/** Ponto em que um furo escondido de ímã é fechado (para saber onde pausar). */
export function magnetPauseZ(o, pt) {
  const n = snapNormal(pt.n);
  if (n[2] !== 1) return null;
  return pt.p[2] - o.cover;
}
