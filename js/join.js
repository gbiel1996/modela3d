// Unir peças: o coração do Modela3D para chaveiros e brindes de marcas.
//
// A "base" é a peça principal (o chaveiro). As outras peças (logo, texto...)
// são aplicadas sobre uma face da base de um destes jeitos:
//
//   Alto relevo      -> o desenho fica saltado, acima da superfície
//   Faceado          -> o desenho fica no mesmo nível da superfície, como peça
//                       separada (para imprimir em outra cor)
//   Relevo negativo  -> o desenho fica gravado, afundado na base
//   Vazado           -> o desenho atravessa a base inteira
//
// Nos modos de relevo só importa o contorno (vista de cima) das peças aplicadas:
// a espessura delas é ajustada automaticamente para a altura/profundidade escolhida.
import { Manifold, scope, partManifold, partMatrix, fromManifold, newCS } from './kernel.js';
import { buildBolt, boltCutter, buildThreadPart, threadRodCutter, buildNut, buildWasher } from './threads.js';

/** Peças que, ao "Furar", podem virar um furo de verdade (com folga, rosca, rebaixo). */
export function isFastener(p) {
  return p.params && (p.kind === 'bolt' || p.kind === 'nut' || p.kind === 'washer' || (p.kind === 'thread' && p.params.form !== 'sleeve'));
}

/**
 * Cortador de uma peça de fixação, já no lugar dela (mundo).
 *  - parafuso / barra: furo com rosca (mode 'tap') ou de passagem ('clear'), com rebaixo da cabeça;
 *  - porca / arruela: encaixe (o contorno de fora, com folga), sem deixar o miolo.
 * Use dentro de scope().
 */
export function fastenerCutter(part, mode, fitKey) {
  const p = part.params;
  const fit = fitKey || 'normal';
  const cls = { tight: 0, normal: 1, loose: 2 }[fit] ?? 1;
  let solid, cutter;
  if (part.kind === 'bolt') {
    solid = buildBolt(p);
    cutter = boltCutter(p, { mode, fit, cls });
  } else if (part.kind === 'thread') {
    solid = buildThreadPart(p);
    cutter = threadRodCutter(p, { mode, fit, cls });
  } else {
    solid = part.kind === 'nut' ? buildNut(p) : buildWasher(p);
    // encaixe: o contorno de fora (casco convexo) um pouco maior
    const hull = solid.hull();
    const b = hull.boundingBox();
    const c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    const gap = { tight: 0.12, normal: 0.2, loose: 0.35 }[fit] ?? 0.2;
    const sx = (b.max[0] - b.min[0] + 2 * gap) / (b.max[0] - b.min[0]);
    const sy = (b.max[1] - b.min[1] + 2 * gap) / (b.max[1] - b.min[1]);
    const sz = (b.max[2] - b.min[2] + 2 * gap) / (b.max[2] - b.min[2]);
    cutter = hull.translate([-c[0], -c[1], -c[2]]).scale([sx, sy, sz]).translate(c);
  }
  // A malha da peça foi centralizada: aplica o mesmo deslocamento ao cortador
  const b = solid.boundingBox();
  const center = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  return cutter.translate([-center[0], -center[1], -center[2]]).transform(Array.from(partMatrix(part).elements));
}

export const JOIN_MODES = [
  {
    id: 'emboss', group: 'relief', label: 'Alto relevo',
    desc: 'O logo/texto fica saltado, acima da superfície.',
    amountLabel: 'Altura do relevo', def: 1.0,
  },
  {
    id: 'flush', group: 'relief', label: 'Faceado',
    desc: 'Fica no mesmo nível da superfície, em outra cor. Ideal para multicor.',
    amountLabel: 'Profundidade da cor', def: 0.6,
  },
  {
    id: 'deboss', group: 'relief', label: 'Relevo negativo',
    desc: 'Fica gravado, afundado dentro da peça.',
    amountLabel: 'Profundidade', def: 0.6,
  },
  {
    id: 'through', group: 'relief', label: 'Vazado',
    desc: 'O desenho atravessa a peça de um lado ao outro.',
  },
  { id: 'union', group: 'basic', label: 'Juntar', desc: 'Une as peças como estão, virando uma só.' },
  { id: 'subtract', group: 'basic', label: 'Furar', desc: 'Tira da base o volume das outras peças.' },
  { id: 'intersect', group: 'basic', label: 'Só o comum', desc: 'Fica só a parte onde as peças se cruzam.' },
];

export function modeInfo(id) {
  return JOIN_MODES.find((m) => m.id === id) || JOIN_MODES[0];
}

function boxOf(list) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const b of list) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], b.min[i]);
      max[i] = Math.max(max[i], b.max[i]);
    }
  }
  return { min, max };
}

/** Achata/estica a peça no eixo Z para ocupar exatamente de z0 a z1. */
function slab(T, z0, z1) {
  const b = T.boundingBox();
  const h = b.max[2] - b.min[2];
  if (h < 1e-6) return T.translate([0, 0, z0 - b.min[2]]);
  return T.translate([0, 0, -b.min[2]]).scale([1, 1, (z1 - z0) / h]).translate([0, 0, z0]);
}

/** Se duas peças aplicadas se sobrepõem, a que veio depois "ganha" a área em comum. */
function withoutOverlaps(list) {
  const out = new Array(list.length);
  let covered = null;
  for (let i = list.length - 1; i >= 0; i--) {
    out[i] = covered ? list[i].subtract(covered) : list[i];
    covered = covered ? covered.add(list[i]) : list[i];
  }
  return out;
}

/** Escolhe como base a peça com a maior área vista de cima. */
export function guessBase(parts, worldBoundsFn) {
  let best = null, bestArea = -1;
  for (const p of parts) {
    const b = worldBoundsFn(p);
    const area = (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]);
    if (area > bestArea) { bestArea = area; best = p; }
  }
  return best;
}

/**
 * Calcula a união. Não altera o documento: devolve as malhas resultantes no
 * espaço do mundo, para pré-visualizar ou aplicar.
 *
 * o = { mode, amount, face: 'top'|'bottom', center, clip, output: 'merge'|'separate', mirror }
 * Retorna { results: [{ mesh, name, color, from } | { keep: true, part }], warnings: [] }
 */
export function computeJoin(base, tools, o) {
  const mode = modeInfo(o.mode);
  return scope(() => {
    const warnings = [];
    const B = partManifold(base);
    const bb = B.boundingBox();
    const baseH = bb.max[2] - bb.min[2];
    let Ts = tools.map((t) => partManifold(t));
    const relief = mode.group === 'relief';

    if (relief) {
      if (o.center) {
        const tb = boxOf(Ts.map((T) => T.boundingBox()));
        const dx = (bb.min[0] + bb.max[0]) / 2 - (tb.min[0] + tb.max[0]) / 2;
        const dy = (bb.min[1] + bb.max[1]) / 2 - (tb.min[1] + tb.max[1]) / 2;
        Ts = Ts.map((T) => T.translate([dx, dy, 0]));
      }
      if (o.face === 'bottom' && o.mirror) {
        // Na face de baixo o desenho é visto "por trás": espelha para ler certo.
        const tb = boxOf(Ts.map((T) => T.boundingBox()));
        const cx = (tb.min[0] + tb.max[0]) / 2;
        Ts = Ts.map((T) => T.translate([-cx, 0, 0]).mirror([1, 0, 0]).translate([cx, 0, 0]));
      }
      // Avisos: peça fora da base ou passando da borda
      const bfp = B.project();
      tools.forEach((t, i) => {
        const tfp = Ts[i].project();
        const ta = tfp.area();
        if (ta < 1e-6) {
          warnings.push(`"${t.name}" não tem área vista de cima (está em pé?). Deite a peça antes de unir.`);
          return;
        }
        const inter = tfp.intersect(bfp).area();
        if (inter < ta * 0.01) {
          warnings.push(`"${t.name}" está fora da base. Marque "Centralizar na base" ou mova a peça para cima da base.`);
        } else if (inter < ta * 0.995) {
          warnings.push(
            o.mode === 'emboss' && o.clip
              ? `Uma parte de "${t.name}" passa da borda ou do furo da base e será cortada.`
              : `Uma parte de "${t.name}" passa da borda ou do furo da base.`
          );
        }
      });
    }

    const top = !relief || o.face !== 'bottom';
    const S = top ? bb.max[2] : bb.min[2]; // altura da superfície escolhida
    const a = Math.max(0.05, Number(o.amount) || 0);
    if ((o.mode === 'deboss' || o.mode === 'flush') && a >= baseH - 0.05) {
      warnings.push(
        `A profundidade (${fmtMM(a)}) é igual ou maior que a espessura da base (${fmtMM(baseH)}): o desenho vai atravessar a peça.`
      );
    }
    const cutter = (T) => (top ? slab(T, S - a, S + 1) : slab(T, S - 1, S + a));

    const out = [];
    const res = (man, from, extra = {}) => out.push({ man, from, ...extra });

    switch (o.mode) {
      case 'emboss': {
        const merge = o.output !== 'separate';
        // Ao juntar numa peça só, o relevo entra um pouquinho na base para colar bem.
        const ov = merge ? Math.min(0.2, baseH / 2) : 0;
        let Rs = Ts.map((T) => (top ? slab(T, S - ov, S + a) : slab(T, S - a, S + ov)));
        if (o.clip) {
          const z0 = top ? S - ov - 1 : S - a - 1;
          const z1 = top ? S + a + 1 : S + ov + 1;
          const prism = B.project().extrude(z1 - z0).translate([0, 0, z0]);
          Rs = Rs.map((R) => R.intersect(prism));
        }
        if (merge) {
          res(Manifold.union([B, ...Rs]), base);
        } else {
          res(B, base, { keep: true });
          withoutOverlaps(Rs).forEach((R, i) => res(R, tools[i]));
        }
        break;
      }
      case 'deboss': {
        res(B.subtract(Manifold.union(Ts.map(cutter))), base);
        break;
      }
      case 'flush': {
        res(B.subtract(Manifold.union(Ts.map(cutter))), base);
        const inserts = Ts.map((T) => (top ? slab(T, S - a, S) : slab(T, S, S + a)).intersect(B));
        withoutOverlaps(inserts).forEach((R, i) => res(R, tools[i]));
        break;
      }
      case 'through': {
        res(B.subtract(Manifold.union(Ts.map((T) => slab(T, bb.min[2] - 1, bb.max[2] + 1)))), base);
        break;
      }
      case 'union':
        res(Manifold.union([B, ...Ts]), base);
        break;
      case 'subtract': {
        // Parafusos, porcas e barras roscadas viram furos de verdade (a não ser no "formato exato")
        const smart = o.fastener && o.fastener !== 'exact';
        const cut = tools.map((t, i) => (smart && isFastener(t) ? fastenerCutter(t, o.fastener, o.fastFit) : Ts[i]));
        res(B.subtract(Manifold.union(cut)), base);
        // os parafusos e porcas continuam no projeto (são peças para imprimir ou conferir a montagem)
        if (smart) tools.forEach((t, i) => { if (isFastener(t)) res(Ts[i], t, { keep: true }); });
        break;
      }
      case 'intersect':
        res(Ts.reduce((acc, T) => acc.intersect(T), B), base);
        break;
      default:
        throw new Error('Modo desconhecido');
    }

    const results = [];
    for (const r of out) {
      if (r.keep) {
        results.push({ keep: true, part: r.from });
        continue;
      }
      if (r.man.isEmpty() || Math.abs(r.man.volume()) < 1e-4) {
        if (r.from === base) throw new Error('O resultado ficou vazio. Confira se as peças estão se tocando.');
        warnings.push(`"${r.from.name}" não ficou com nenhum volume (está fora da base?).`);
        continue;
      }
      results.push({ mesh: fromManifold(r.man), name: r.from.name, color: r.from.color, from: r.from.id });
    }
    return { results, warnings };
  });
}

function fmtMM(v) {
  return (Math.round(v * 100) / 100).toString().replace('.', ',') + ' mm';
}

function signedArea(poly) {
  let a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

/**
 * Cria uma base que contorna as peças (vista de cima), como nos chaveiros de nome.
 * o = { margin, thickness, fillHoles, hole: 'none'|'left'|'top', holeD }
 * Retorna { mesh (mundo), z0 } — a base fica de z0 até z0 + espessura.
 */
export function computeOutlineBase(parts, o, worldBoundsFn) {
  const z0 = Math.min(...parts.map((p) => worldBoundsFn(p).min[2]));
  return scope(() => {
    let fp = null;
    for (const p of parts) {
      const pr = partManifold(p).project();
      fp = fp ? fp.add(pr) : pr;
    }
    const smooth = 1.2; // arredonda os cantinhos entre as letras
    let cs = fp.offset(Math.max(0, o.margin) + smooth, 'Round', 2, 48).offset(-smooth, 'Round', 2, 48);
    if (o.fillHoles) {
      const outer = cs.toPolygons().filter((poly) => signedArea(poly) > 0);
      cs = newCS(outer, 'Positive');
    }
    if (o.hole && o.hole !== 'none') {
      const hd = Math.max(1, o.holeD || 4.5);
      const R = hd / 2 + 2.5;
      const b = cs.bounds();
      const midX = (b.min[0] + b.max[0]) / 2;
      const midY = (b.min[1] + b.max[1]) / 2;
      let cx, cy, bridge;
      if (o.hole === 'top') {
        cx = midX;
        cy = b.max[1] + hd / 2 + 0.6;
        bridge = newCS([[[cx - R, cy], [cx + R, cy], [cx + R, b.max[1] - 2 * R], [cx - R, b.max[1] - 2 * R]]], 'NonZero');
      } else {
        cx = b.min[0] - hd / 2 - 0.6;
        cy = midY;
        bridge = newCS([[[cx, cy - R], [b.min[0] + 2 * R, cy - R], [b.min[0] + 2 * R, cy + R], [cx, cy + R]]], 'NonZero');
      }
      // A "ponte" só pode preencher dentro da área do contorno ampliado
      const ear = newCS([circlePts(cx, cy, R, 64)], 'NonZero');
      const holeCS = newCS([circlePts(cx, cy, hd / 2, 48)], 'NonZero');
      cs = cs.add(ear).add(bridge.intersect(cs.offset(R, 'Round').add(ear))).subtract(holeCS);
    }
    const t = Math.max(0.2, o.thickness);
    const m = cs.extrude(t).translate([0, 0, z0]);
    return { mesh: fromManifold(m), z0, thickness: t };
  });
}

function circlePts(cx, cy, r, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}
