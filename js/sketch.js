// Desenho 2D (esboço) -> peça 3D.
//
// Um desenho é uma lista de formas, em milímetros, com Y para cima:
//   { id, type: 'rect',    x, y, w, h, r, a, hole }   x,y = centro · r = raio dos cantos · a = rotação (graus)
//   { id, type: 'ellipse', x, y, w, h, a, hole }
//   { id, type: 'polygon', x, y, d, n, a, hole }      d = diâmetro · n = lados
//   { id, type: 'path',    pts: [{ x, y, s }], closed, t, hole }
//                          s = ponto suave (curva) · t = espessura da linha quando ela é aberta
// e as linhas soltas de CAD (veja cad.js): 'seg' (reta), 'arc', 'circ' e 'pl'.
//
// Desenhos novos (cad: true) funcionam como no SolidWorks: as linhas que fecham
// um contorno viram peça e um contorno dentro de outro vira furo. Pontas soltas
// não contam. Formas marcadas como "furo" sempre furam. Linhas abertas da
// polilinha viram um "fio" com espessura.
// Desenhos antigos (sem cad) somam as formas "peça" e tiram as formas "furo".
// Depois a área vira 3D dando altura (extrudar) ou girando em volta do eixo (torno).
import { Manifold, CrossSection, newCS, scope } from './kernel.js';
import { isWire, isClosedShape, wireOutline, contourRegion, snapPointsOf } from './cad.js';

export const SKETCH_DEFAULTS = {
  mode: 'extrude', // 'extrude' (dar altura) | 'revolve' (girar em volta do eixo)
  h: 4,
  edge: 'none', // 'none' | 'chamfer' | 'round'
  edgeSize: 0.8,
  edgeWhere: 'top', // 'top' | 'both'
  angle: 360,
  round: 0,
  cad: true, // regras de CAD (contorno dentro de contorno = furo)
  twist: 0, // torcer ao subir (graus)
  taper: 100, // tamanho do topo em % da base (afunilar / abrir)
  shell: 0, // oco: espessura da parede (0 = maciço)
  open: 'top', // 'top' (aberto em cima) | 'closed'
  sketch: { shapes: [] },
};

/** O desenho usa torção ou afunilamento? (aí as bordas chanfradas não se aplicam) */
export function isShaped(p) {
  return Math.abs(Number(p.twist) || 0) > 1e-6 || Math.abs((p.taper ?? 100) - 100) > 1e-6;
}

let counter = 0;
export function newShapeId() {
  counter += 1;
  return 's' + Date.now().toString(36) + counter.toString(36);
}

const DEG = Math.PI / 180;

function rot(x, y, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
}

function place(pts, sh) {
  const a = (sh.a || 0) * DEG;
  return pts.map(([x, y]) => {
    const [X, Y] = rot(x, y, a);
    return [X + sh.x, Y + sh.y];
  });
}

function circleSegs(r) {
  return Math.max(24, Math.min(160, Math.round(r * 8) + 16));
}

export function signedArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

/**
 * Transforma os pontos de uma linha em polígono. Pontos "suaves" (s) fazem a
 * linha passar curvada por eles; pontos de canto deixam o trecho reto.
 */
export function flattenPath(pts, closed) {
  const n = pts.length;
  if (n < 2) return pts.map((p) => [p.x, p.y]);
  const P = (i) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const tan = (i) => {
    if (!P(i).s) return [0, 0];
    const a = P(i - 1), b = P(i + 1);
    return [(b.x - a.x) / 2, (b.y - a.y) / 2];
  };
  const out = [[pts[0].x, pts[0].y]];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const A = P(i), B = P(i + 1);
    if (!A.s && !B.s) {
      out.push([B.x, B.y]);
      continue;
    }
    const tA = tan(i), tB = tan(i + 1);
    const c1 = [A.x + tA[0] / 3, A.y + tA[1] / 3];
    const c2 = [B.x - tB[0] / 3, B.y - tB[1] / 3];
    const len = Math.hypot(c1[0] - A.x, c1[1] - A.y) + Math.hypot(c2[0] - c1[0], c2[1] - c1[1]) + Math.hypot(B.x - c2[0], B.y - c2[1]);
    const k = Math.max(4, Math.min(48, Math.ceil(len / 0.5)));
    for (let j = 1; j <= k; j++) {
      const t = j / k, u = 1 - t;
      out.push([
        u * u * u * A.x + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * B.x,
        u * u * u * A.y + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * B.y,
      ]);
    }
  }
  if (closed) out.pop(); // o último ponto é o primeiro de novo
  return out;
}

/** Contorno da forma (polígono). Para uma linha aberta, devolve a linha do meio. */
export function shapeOutline(sh) {
  switch (sh.type) {
    case 'rect': {
      const w = Math.abs(sh.w), h = Math.abs(sh.h);
      const r = Math.max(0, Math.min(sh.r || 0, Math.min(w, h) / 2 - 1e-4));
      let pts;
      if (r < 1e-3) {
        pts = [[w / 2, h / 2], [-w / 2, h / 2], [-w / 2, -h / 2], [w / 2, -h / 2]];
      } else {
        pts = [];
        const n = Math.max(3, Math.round(circleSegs(r) / 4));
        const centers = [[w / 2 - r, h / 2 - r], [-w / 2 + r, h / 2 - r], [-w / 2 + r, -h / 2 + r], [w / 2 - r, -h / 2 + r]];
        centers.forEach(([cx, cy], q) => {
          for (let i = 0; i <= n; i++) {
            const a = (q * 90 + (90 * i) / n) * DEG;
            pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
          }
        });
      }
      return place(pts, sh);
    }
    case 'ellipse': {
      const rx = Math.abs(sh.w) / 2, ry = Math.abs(sh.h) / 2;
      const n = circleSegs(Math.max(rx, ry));
      const pts = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pts.push([rx * Math.cos(a), ry * Math.sin(a)]);
      }
      return place(pts, sh);
    }
    case 'polygon': {
      const n = Math.max(3, Math.round(sh.n || 6));
      const R = Math.abs(sh.d) / 2;
      const pts = [];
      for (let i = 0; i < n; i++) {
        const a = Math.PI / 2 + (i * 2 * Math.PI) / n;
        pts.push([R * Math.cos(a), R * Math.sin(a)]);
      }
      return place(pts, sh);
    }
    case 'path':
      return flattenPath(sh.pts || [], !!sh.closed);
    case 'seg': case 'arc': case 'circ': case 'pl':
      return wireOutline(sh);
  }
  return [];
}

/** Pontos importantes da forma (para encaixar o mouse neles). */
export function keyPoints(sh) {
  if (isWire(sh)) return snapPointsOf(sh).map((q) => [q[0], q[1]]);
  if (sh.type === 'path') return (sh.pts || []).map((p) => [p.x, p.y]);
  const pts = [[sh.x, sh.y]];
  if (sh.type === 'rect') {
    pts.push(...place([[sh.w / 2, sh.h / 2], [-sh.w / 2, sh.h / 2], [-sh.w / 2, -sh.h / 2], [sh.w / 2, -sh.h / 2]], sh));
  } else if (sh.type === 'ellipse') {
    pts.push(...place([[sh.w / 2, 0], [0, sh.h / 2], [-sh.w / 2, 0], [0, -sh.h / 2]], sh));
  } else if (sh.type === 'polygon') {
    pts.push(...shapeOutline(sh));
  }
  return pts;
}

/** Linha aberta com espessura: uma "cápsula" por trecho (pontas e emendas arredondadas). */
function strokeContours(poly, width) {
  const r = Math.max(0.05, width / 2);
  const out = [];
  const n = 10;
  for (let i = 0; i + 1 < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[i + 1];
    if (Math.hypot(bx - ax, by - ay) < 1e-9) continue;
    const ang = Math.atan2(by - ay, bx - ax);
    const c = [];
    for (let j = 0; j <= n; j++) {
      const t = ang - Math.PI / 2 + (Math.PI * j) / n;
      c.push([bx + r * Math.cos(t), by + r * Math.sin(t)]);
    }
    for (let j = 0; j <= n; j++) {
      const t = ang + Math.PI / 2 + (Math.PI * j) / n;
      c.push([ax + r * Math.cos(t), ay + r * Math.sin(t)]);
    }
    out.push(c);
  }
  return out;
}

function shapeCS(sh) {
  if (isWire(sh)) return null;
  const o = shapeOutline(sh);
  if (sh.type === 'path' && !sh.closed) {
    if (o.length < 2) return null;
    const c = strokeContours(o, sh.t || 2);
    return c.length ? newCS(c, 'NonZero') : null;
  }
  if (o.length < 3 || Math.abs(signedArea(o)) < 1e-6) return null;
  return newCS([o], 'NonZero');
}

function unionCS(list) {
  return list.length === 1 ? list[0] : list.reduce((a, b) => a.add(b));
}

/**
 * Área final do desenho (CrossSection), ou null se não houver nada fechado.
 * Use dentro de scope(). halfPlane: só o lado direito do eixo (para girar).
 */
export function sketchRegion(shapes, round = 0, halfPlane = false, cad = false, info = null) {
  const solids = [], holes = [];
  const srcSolid = [], srcHole = [];
  for (const sh of shapes || []) {
    const strokeLine = sh.type === 'path' && !sh.closed;
    if (!strokeLine && (cad || isWire(sh))) {
      const o = shapeOutline(sh);
      if (o.length >= 2) (sh.hole ? srcHole : srcSolid).push({ pts: o, closed: isClosedShape(sh) });
      continue;
    }
    const cs = shapeCS(sh);
    if (cs && !cs.isEmpty()) (sh.hole ? holes : solids).push(cs);
  }
  const rs = contourRegion(srcSolid, info);
  if (rs) solids.push(rs);
  const rh = contourRegion(srcHole, info);
  if (rh) holes.push(rh);
  if (!solids.length) return null;
  let cs = unionCS(solids);
  if (holes.length) cs = cs.subtract(unionCS(holes));
  if (round > 0) {
    cs = cs.offset(-round, 'Round', 2, 32).offset(round, 'Round', 2, 32); // cantos de fora
    cs = cs.offset(round, 'Round', 2, 32).offset(-round, 'Round', 2, 32); // cantos de dentro
  }
  if (halfPlane) cs = cs.intersect(CrossSection.square([1e4, 2e4]).translate([0, -1e4]));
  return cs.isEmpty() ? null : cs;
}

/** Constrói o sólido (Manifold) do desenho. Chamado dentro de scope(). */
export function buildSketch(p) {
  const revolve = p.mode === 'revolve';
  const cs = sketchRegion(p.sketch?.shapes, p.round, revolve, !!p.cad);
  if (!cs) {
    throw new Error(revolve
      ? 'Para girar, o desenho precisa ficar do lado direito do eixo.'
      : 'O desenho ainda não tem nenhuma forma fechada.');
  }
  if (revolve) {
    return cs.revolve(96, Math.max(1, Math.min(360, p.angle || 360)));
  }
  const h = Math.max(0.1, p.h);
  const t = p.shell > 0 ? p.shell : 0;
  if (isShaped(p)) return shapedExtrude(cs, p, h, t);
  const solid = edgedExtrude(cs, p, h);
  if (!t) return solid;
  const inner = cs.offset(-t, 'Miter', 2, 16);
  if (inner.isEmpty()) throw new Error('A parede do oco ficou mais grossa que o desenho. Diminua a espessura.');
  const z1 = p.open === 'closed' ? h - t : h + 1;
  if (z1 - t < 0.2) throw new Error('A parede do oco ficou mais grossa que a altura. Diminua a espessura.');
  return solid.subtract(inner.extrude(z1 - t).translate([0, 0, t]));
}

/**
 * Extrusão com torção e/ou afunilamento (como "extrusão com ângulo de saída" e
 * "torcer" dos programas de CAD). A torção e a escala são em volta do centro do desenho.
 */
function shapedExtrude(cs, p, h, t) {
  const twist = Number(p.twist) || 0;
  const top = Math.max(0, p.taper ?? 100) / 100;
  const b = cs.bounds();
  const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2;
  const c0 = cs.translate([-cx, -cy]);
  const scaleAt = (z) => 1 + ((top - 1) * z) / h;
  const piece = (c, z0, z1) => {
    const s0 = scaleAt(z0), s1 = Math.max(0, scaleAt(z1));
    const a0 = (twist * z0) / h, a1 = (twist * z1) / h;
    const nDiv = Math.min(360, Math.ceil(Math.abs(a1 - a0) / 3));
    // (a escala do topo vai como [x, y]: um número só zera o Y nesta versão do Manifold)
    return c.scale([s0, s0]).rotate(a0).extrude(z1 - z0, nDiv, a1 - a0, [s1 / s0, s1 / s0]).translate([cx, cy, z0]);
  };
  const outer = piece(c0, 0, h);
  if (!t) return outer;
  const inner = c0.offset(-t, 'Miter', 2, 16);
  if (inner.isEmpty()) throw new Error('A parede do oco ficou mais grossa que o desenho. Diminua a espessura.');
  let z1 = p.open === 'closed' ? h - t : h + 1;
  if (scaleAt(z1) <= 0.02) z1 = h;
  if (z1 - t < 0.2) throw new Error('A parede do oco ficou mais grossa que a altura. Diminua a espessura.');
  return outer.subtract(piece(inner, t, z1));
}

/** Dar altura com borda reta, chanfrada ou arredondada. */
function edgedExtrude(cs, p, h) {
  if (p.edge === 'none' || !(p.edgeSize > 0)) return cs.extrude(h);
  const both = p.edgeWhere === 'both';
  const e = Math.min(p.edgeSize, both ? h / 2 - 0.01 : h - 0.01);
  if (e <= 0.02) return cs.extrude(h);
  // Borda chanfrada/arredondada feita em fatias finas (cerca de 0,2 mm, a altura
  // de uma camada) — na impressão fica igual a uma borda contínua.
  const n = Math.max(3, Math.min(10, Math.ceil(e / 0.2)));
  const dz = e / n;
  const z0 = both ? e : 0, z1 = h - e;
  const list = [cs.extrude(z1 - z0).translate([0, 0, z0])];
  const inset = (t) => (p.edge === 'chamfer' ? e * t : e - Math.sqrt(Math.max(0, e * e - (e * t) ** 2)));
  const base = cs.simplify(0.02);
  for (let i = 0; i < n; i++) {
    const sl = base.offset(-inset((i + 0.5) / n), 'Miter', 2, 16);
    if (sl.isEmpty()) break;
    const ex = sl.extrude(dz);
    list.push(ex.translate([0, 0, z1 + i * dz]));
    if (both) list.push(ex.translate([0, 0, z0 - (i + 1) * dz]));
  }
  return Manifold.union(list);
}

/** Centro da peça nas coordenadas do desenho (para a peça não "pular" ao editar). */
export function sketchCenter(p) {
  try {
    return scope(() => {
      const revolve = p.mode === 'revolve';
      const cs = sketchRegion(p.sketch?.shapes, p.round, revolve, !!p.cad);
      if (!cs) return [0, 0, 0];
      const b = cs.bounds();
      const cy = (b.min[1] + b.max[1]) / 2;
      if (revolve) return [0, 0, cy];
      return [(b.min[0] + b.max[0]) / 2, cy, p.h / 2];
    });
  } catch (_) {
    return [0, 0, 0];
  }
}
