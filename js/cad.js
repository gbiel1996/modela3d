// Geometria de CAD 2D para a prancheta: linhas soltas (segmentos, arcos,
// círculos), interseções e as operações de modificar do AutoCAD — aparar,
// estender, deslocar (offset), concordar (filete), chanfrar, quebrar, explodir,
// mover, girar, espelhar e escala. Também acha os contornos fechados que viram
// peça (como no SolidWorks: contorno dentro de contorno vira furo).
//
// Entidades novas do desenho (mm, graus, Y para cima):
//   { type: 'seg',  x1, y1, x2, y2 }          segmento de reta
//   { type: 'arc',  x, y, r, a0, a1 }         arco, anti-horário de a0 até a1
//   { type: 'circ', x, y, r }                 círculo (aparece ao aparar/explodir)
//   { type: 'pl',   pts: [[x, y]...], closed } curva aproximada (elipse/curva explodida)
import { CrossSection, newCS, scope } from './kernel.js';
import { shapeOutline, flattenPath, newShapeId } from './sketch.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const hyp = Math.hypot;
// Tolerância de encontro (mm). As medidas são arredondadas a 0,0001 mm, então
// pontas que "se tocam" podem diferir uns 0,00005 mm: isso ainda conta como encontro.
const GEPS = 2e-4;

export const WIRE_TYPES = ['seg', 'arc', 'circ', 'pl'];
export const isWire = (sh) => WIRE_TYPES.includes(sh.type);

/** A forma tem contorno fechado? */
export function isClosedShape(sh) {
  switch (sh.type) {
    case 'rect': case 'ellipse': case 'polygon': case 'circ': return true;
    case 'path': case 'pl': return !!sh.closed;
    default: return false;
  }
}

/** Ângulo varrido pelo arco (graus), entre 0 e 360. */
export function arcSweep(sh) {
  let s = (sh.a1 - sh.a0) % 360;
  if (s <= 1e-9) s += 360;
  return s;
}

const norm = (a) => ((a % TAU) + TAU) % TAU;

function arcSegs(r, sweepDeg) {
  const full = Math.max(24, Math.min(180, Math.round(r * 8) + 16));
  return Math.max(2, Math.ceil((full * sweepDeg) / 360));
}

/** Contorno (pontos) das entidades novas. */
export function wireOutline(sh) {
  switch (sh.type) {
    case 'seg': return [[sh.x1, sh.y1], [sh.x2, sh.y2]];
    case 'arc': {
      const sw = arcSweep(sh), n = arcSegs(sh.r, sw), pts = [];
      for (let i = 0; i <= n; i++) {
        const a = (sh.a0 + (sw * i) / n) * DEG;
        pts.push([sh.x + sh.r * Math.cos(a), sh.y + sh.r * Math.sin(a)]);
      }
      return pts;
    }
    case 'circ': {
      const n = arcSegs(sh.r, 360), pts = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        pts.push([sh.x + sh.r * Math.cos(a), sh.y + sh.r * Math.sin(a)]);
      }
      return pts;
    }
    case 'pl': return (sh.pts || []).map((p) => [p[0], p[1]]);
  }
  return [];
}

/** Pontos de encaixe da forma: [x, y, tipo] — fim, meio, centro, quadrante, vértice. */
export function snapPointsOf(sh) {
  const out = [];
  switch (sh.type) {
    case 'seg':
      out.push([sh.x1, sh.y1, 'end'], [sh.x2, sh.y2, 'end'], [(sh.x1 + sh.x2) / 2, (sh.y1 + sh.y2) / 2, 'mid']);
      break;
    case 'arc': {
      const sw = arcSweep(sh);
      const at = (deg) => [sh.x + sh.r * Math.cos(deg * DEG), sh.y + sh.r * Math.sin(deg * DEG)];
      out.push([...at(sh.a0), 'end'], [...at(sh.a0 + sw), 'end'], [...at(sh.a0 + sw / 2), 'mid'], [sh.x, sh.y, 'center']);
      for (let q = 0; q < 360; q += 90) if (((q - sh.a0 + 360) % 360) < sw - 1e-6) out.push([...at(q), 'quad']);
      break;
    }
    case 'circ':
      out.push([sh.x, sh.y, 'center']);
      for (let q = 0; q < 4; q++) out.push([sh.x + sh.r * Math.cos(q * 90 * DEG), sh.y + sh.r * Math.sin(q * 90 * DEG), 'quad']);
      break;
    case 'pl': {
      const pts = sh.pts || [];
      pts.forEach((p, i) => out.push([p[0], p[1], sh.closed || (i > 0 && i < pts.length - 1) ? 'vertex' : 'end']));
      break;
    }
    case 'rect': {
      out.push([sh.x, sh.y, 'center']);
      const o = shapeOutline({ ...sh, r: 0 });
      o.forEach((p, i) => {
        out.push([p[0], p[1], 'end']);
        const q = o[(i + 1) % o.length];
        out.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 'mid']);
      });
      break;
    }
    case 'ellipse': {
      out.push([sh.x, sh.y, 'center']);
      const a = (sh.a || 0) * DEG, c = Math.cos(a), s = Math.sin(a);
      for (const [lx, ly] of [[sh.w / 2, 0], [0, sh.h / 2], [-sh.w / 2, 0], [0, -sh.h / 2]]) {
        out.push([sh.x + lx * c - ly * s, sh.y + lx * s + ly * c, 'quad']);
      }
      break;
    }
    case 'polygon': {
      out.push([sh.x, sh.y, 'center']);
      const o = shapeOutline(sh);
      o.forEach((p, i) => {
        out.push([p[0], p[1], 'end']);
        const q = o[(i + 1) % o.length];
        out.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 'mid']);
      });
      break;
    }
    case 'path': {
      const pts = sh.pts || [];
      pts.forEach((p, i) => out.push([p.x, p.y, 'end']));
      if (!pts.some((p) => p.s)) {
        const n = pts.length, segs = sh.closed ? n : n - 1;
        for (let i = 0; i < segs; i++) {
          const a = pts[i], b = pts[(i + 1) % n];
          out.push([(a.x + b.x) / 2, (a.y + b.y) / 2, 'mid']);
        }
      }
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Peças elementares (reta 'L' ou arco de círculo 'C') para as interseções
// ---------------------------------------------------------------------------

function polyPieces(pts, closed) {
  const out = [];
  const n = pts.length;
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    if (hyp(b[0] - a[0], b[1] - a[1]) > 1e-12) out.push({ t: 'L', ax: a[0], ay: a[1], bx: b[0], by: b[1] });
  }
  return out;
}

/** Peças exatas da forma (retas e arcos), usadas como "arestas de corte". */
export function pieces(sh) {
  switch (sh.type) {
    case 'seg': return [{ t: 'L', ax: sh.x1, ay: sh.y1, bx: sh.x2, by: sh.y2 }];
    case 'arc': return [{ t: 'C', cx: sh.x, cy: sh.y, r: sh.r, a0: norm(sh.a0 * DEG), sw: arcSweep(sh) * DEG }];
    case 'circ': return [{ t: 'C', cx: sh.x, cy: sh.y, r: sh.r, a0: 0, sw: TAU }];
    case 'pl': return polyPieces(sh.pts || [], !!sh.closed);
    case 'ellipse':
      if (Math.abs(sh.w - sh.h) < 1e-9) return [{ t: 'C', cx: sh.x, cy: sh.y, r: sh.w / 2, a0: 0, sw: TAU }];
      return polyPieces(shapeOutline(sh), true);
    case 'rect':
    case 'polygon':
    case 'path': {
      const ex = explodeShape(sh);
      if (ex) return ex.flatMap((e) => pieces(e));
      return polyPieces(shapeOutline(sh), isClosedShape(sh));
    }
  }
  return [];
}

const cross = (ax, ay, bx, by) => ax * by - ay * bx;

function onArc(C, x, y) {
  if (C.sw >= TAU - 1e-12) return true;
  const tol = GEPS / Math.max(C.r, 1e-9);
  const a = norm(Math.atan2(y - C.cy, x - C.cx) - C.a0);
  return a <= C.sw + tol || a >= TAU - tol;
}

function interLL(p, q, out) {
  const d1x = p.bx - p.ax, d1y = p.by - p.ay, d2x = q.bx - q.ax, d2y = q.by - q.ay;
  const den = cross(d1x, d1y, d2x, d2y);
  const l1 = hyp(d1x, d1y), l2 = hyp(d2x, d2y);
  const e1 = GEPS / l1, e2 = GEPS / l2;
  if (Math.abs(den) < 1e-9 * l1 * l2) {
    // paralelas: se forem colineares, as pontas de uma sobre a outra contam
    if (Math.abs(cross(d1x, d1y, q.ax - p.ax, q.ay - p.ay)) / l1 > GEPS) return;
    const onP = (x, y) => {
      const t = ((x - p.ax) * d1x + (y - p.ay) * d1y) / (l1 * l1);
      return t >= -e1 && t <= 1 + e1;
    };
    const onQ = (x, y) => {
      const t = ((x - q.ax) * d2x + (y - q.ay) * d2y) / (l2 * l2);
      return t >= -e2 && t <= 1 + e2;
    };
    if (onP(q.ax, q.ay)) out.push([q.ax, q.ay]);
    if (onP(q.bx, q.by)) out.push([q.bx, q.by]);
    if (onQ(p.ax, p.ay)) out.push([p.ax, p.ay]);
    if (onQ(p.bx, p.by)) out.push([p.bx, p.by]);
    return;
  }
  const wx = q.ax - p.ax, wy = q.ay - p.ay;
  const t = cross(wx, wy, d2x, d2y) / den;
  const u = cross(wx, wy, d1x, d1y) / den;
  if (t >= -e1 && t <= 1 + e1 && u >= -e2 && u <= 1 + e2) out.push([p.ax + t * d1x, p.ay + t * d1y]);
}

function interLC(L, C, out, infinite = false) {
  const dx = L.bx - L.ax, dy = L.by - L.ay;
  const fx = L.ax - C.cx, fy = L.ay - C.cy;
  const a = dx * dx + dy * dy, b = 2 * (fx * dx + fy * dy), c = fx * fx + fy * fy - C.r * C.r;
  const len = Math.sqrt(a);
  // distância do centro à reta: se passar raspando (dentro da tolerância), conta como tangente
  const dLine = Math.abs(cross(dx, dy, -fx, -fy)) / len;
  if (dLine > C.r + GEPS) return;
  const disc = Math.max(0, b * b - 4 * a * c);
  const sq = Math.sqrt(disc);
  const ts = sq < 1e-9 * a ? [-b / (2 * a)] : [(-b - sq) / (2 * a), (-b + sq) / (2 * a)];
  const e = GEPS / len;
  for (const t of ts) {
    if (!infinite && (t < -e || t > 1 + e)) continue;
    const x = L.ax + t * dx, y = L.ay + t * dy;
    if (onArc(C, x, y)) out.push([x, y]);
  }
}

function interCC(A, B, out, fullA = false) {
  const dx = B.cx - A.cx, dy = B.cy - A.cy;
  const d = hyp(dx, dy);
  if (d < 1e-12) return; // concêntricos
  if (d > A.r + B.r + GEPS || d < Math.abs(A.r - B.r) - GEPS) return;
  const a = (A.r * A.r - B.r * B.r + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, A.r * A.r - a * a));
  const mx = A.cx + (a * dx) / d, my = A.cy + (a * dy) / d;
  const pts = h < GEPS / 10 ? [[mx, my]] : [[mx + (h * dy) / d, my - (h * dx) / d], [mx - (h * dy) / d, my + (h * dx) / d]];
  for (const [x, y] of pts) if ((fullA || onArc(A, x, y)) && onArc(B, x, y)) out.push([x, y]);
}

/** Pontos onde duas peças se cruzam. */
export function intersectPieces(p, q, out = []) {
  if (p.t === 'L' && q.t === 'L') interLL(p, q, out);
  else if (p.t === 'L') interLC(p, q, out);
  else if (q.t === 'L') interLC(q, p, out);
  else interCC(p, q, out);
  return out;
}

function pieceBox(p) {
  if (p.t === 'L') return [Math.min(p.ax, p.bx), Math.min(p.ay, p.by), Math.max(p.ax, p.bx), Math.max(p.ay, p.by)];
  return [p.cx - p.r, p.cy - p.r, p.cx + p.r, p.cy + p.r];
}

const boxHit = (a, b, m = 1e-6) => a[0] <= b[2] + m && b[0] <= a[2] + m && a[1] <= b[3] + m && b[1] <= a[3] + m;

/** Todas as interseções entre formas diferentes (para o encaixe "Interseção"). */
export function allIntersections(shapes, limit = 4000) {
  const list = shapes.map((sh) => {
    const ps = pieces(sh).map((p) => ({ p, box: pieceBox(p) }));
    let box = null;
    for (const { box: b } of ps) box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
    return { ps, box };
  });
  const out = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const A = list[i], B = list[j];
      if (!A.box || !B.box || !boxHit(A.box, B.box)) continue;
      for (const a of A.ps) {
        for (const b of B.ps) {
          if (!boxHit(a.box, b.box)) continue;
          intersectPieces(a.p, b.p, out);
          if (out.length > limit) return out;
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Parâmetro ao longo de uma entidade (comprimento desde o início)
// ---------------------------------------------------------------------------
function plLengths(sh) {
  const pts = sh.pts, n = pts.length, m = sh.closed ? n : n - 1;
  const acc = [0];
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    acc.push(acc[i] + hyp(b[0] - a[0], b[1] - a[1]));
  }
  return acc;
}

export function entityLength(sh) {
  switch (sh.type) {
    case 'seg': return hyp(sh.x2 - sh.x1, sh.y2 - sh.y1);
    case 'arc': return sh.r * arcSweep(sh) * DEG;
    case 'circ': return sh.r * TAU;
    case 'pl': { const a = plLengths(sh); return a[a.length - 1]; }
  }
  return 0;
}

/** Parâmetro (mm desde o início) do ponto da entidade mais perto de (x, y). */
export function paramAt(sh, x, y) {
  switch (sh.type) {
    case 'seg': {
      const dx = sh.x2 - sh.x1, dy = sh.y2 - sh.y1, L = hyp(dx, dy);
      if (L < 1e-12) return 0;
      return Math.max(0, Math.min(L, ((x - sh.x1) * dx + (y - sh.y1) * dy) / L));
    }
    case 'arc': {
      const sw = arcSweep(sh) * DEG;
      let a = norm(Math.atan2(y - sh.y, x - sh.x) - sh.a0 * DEG);
      if (a > sw) a = a - sw < TAU - a ? sw : 0;
      return a * sh.r;
    }
    case 'circ':
      return norm(Math.atan2(y - sh.y, x - sh.x)) * sh.r;
    case 'pl': {
      const pts = sh.pts, n = pts.length, m = sh.closed ? n : n - 1;
      const acc = plLengths(sh);
      let best = 0, bd = Infinity;
      for (let i = 0; i < m; i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
        let t = L2 ? ((x - a[0]) * dx + (y - a[1]) * dy) / L2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = hyp(a[0] + t * dx - x, a[1] + t * dy - y);
        if (d < bd) { bd = d; best = acc[i] + t * Math.sqrt(L2); }
      }
      return best;
    }
  }
  return 0;
}

export function pointAtParam(sh, s) {
  switch (sh.type) {
    case 'seg': {
      const L = entityLength(sh) || 1, t = s / L;
      return [sh.x1 + (sh.x2 - sh.x1) * t, sh.y1 + (sh.y2 - sh.y1) * t];
    }
    case 'arc': case 'circ': {
      const a = (sh.type === 'arc' ? sh.a0 * DEG : 0) + s / sh.r;
      return [sh.x + sh.r * Math.cos(a), sh.y + sh.r * Math.sin(a)];
    }
    case 'pl': {
      const pts = sh.pts, n = pts.length, acc = plLengths(sh);
      for (let i = 0; i < acc.length - 1; i++) {
        if (s <= acc[i + 1] + 1e-12) {
          const a = pts[i], b = pts[(i + 1) % n], L = acc[i + 1] - acc[i] || 1, t = (s - acc[i]) / L;
          return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        }
      }
      return [...pts[sh.closed ? 0 : n - 1]];
    }
  }
  return [0, 0];
}

/** Pedaço aberto da entidade, de s0 até s1 (em fechadas, s1 < s0 dá a volta). */
export function subEntity(sh, s0, s1) {
  const id = newShapeId();
  const hole = !!sh.hole;
  const L = entityLength(sh);
  switch (sh.type) {
    case 'seg': {
      const a = pointAtParam(sh, s0), b = pointAtParam(sh, s1);
      return { id, type: 'seg', x1: r4(a[0]), y1: r4(a[1]), x2: r4(b[0]), y2: r4(b[1]), hole };
    }
    case 'arc': case 'circ': {
      const base = sh.type === 'arc' ? sh.a0 : 0;
      let e = s1;
      if (sh.type === 'circ' && e <= s0) e += L;
      const a0 = base + (s0 / sh.r) / DEG, a1 = base + (e / sh.r) / DEG;
      return { id, type: 'arc', x: sh.x, y: sh.y, r: sh.r, a0: r4(((a0 % 360) + 360) % 360), a1: r4(((a1 % 360) + 360) % 360), hole };
    }
    case 'pl': {
      const pts = sh.pts, n = pts.length, acc = plLengths(sh);
      const out = [pointAtParam(sh, s0)];
      const wrap = sh.closed && s1 <= s0;
      const end = wrap ? s1 + L : s1;
      const nSeg = acc.length - 1;
      for (let k = 0; k < (wrap ? 2 : 1) * nSeg; k++) {
        const i = k % nSeg, off = k >= nSeg ? L : 0;
        const sv = acc[i + 1] + off;
        if (sv > s0 + 1e-9 && sv < end - 1e-9) out.push([...pts[(i + 1) % n]]);
      }
      out.push(pointAtParam(sh, s1));
      return { id, type: 'pl', pts: out.map(([x, y]) => [r4(x), r4(y)]), closed: false, hole };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Explodir: formas prontas viram linhas e arcos que podem ser aparados
// ---------------------------------------------------------------------------
export function explodeShape(sh) {
  const hole = !!sh.hole;
  const seg = (a, b) => ({ id: newShapeId(), type: 'seg', x1: r4(a[0]), y1: r4(a[1]), x2: r4(b[0]), y2: r4(b[1]), hole });
  const segsOf = (pts, closed) => {
    const out = [];
    const n = pts.length, m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      if (hyp(b[0] - a[0], b[1] - a[1]) > 1e-9) out.push(seg(a, b));
    }
    return out;
  };
  switch (sh.type) {
    case 'rect': {
      const w = Math.abs(sh.w), h = Math.abs(sh.h);
      const r = Math.max(0, Math.min(sh.r || 0, Math.min(w, h) / 2 - 1e-4));
      const a = (sh.a || 0) * DEG, c = Math.cos(a), s = Math.sin(a);
      const P = (x, y) => [sh.x + x * c - y * s, sh.y + x * s + y * c];
      if (r < 1e-3) return segsOf([P(w / 2, h / 2), P(-w / 2, h / 2), P(-w / 2, -h / 2), P(w / 2, -h / 2)], true);
      const out = [];
      const cs = [[w / 2 - r, h / 2 - r], [-w / 2 + r, h / 2 - r], [-w / 2 + r, -h / 2 + r], [w / 2 - r, -h / 2 + r]];
      cs.forEach(([cx, cy], q) => {
        const cc = P(cx, cy);
        out.push({ id: newShapeId(), type: 'arc', x: r4(cc[0]), y: r4(cc[1]), r: r4(r), a0: r4(((q * 90 + (sh.a || 0)) % 360 + 360) % 360), a1: r4((((q + 1) * 90 + (sh.a || 0)) % 360 + 360) % 360), hole });
        const [nx, ny] = cs[(q + 1) % 4];
        const ang = (q + 1) * 90 * DEG;
        const from = P(cx + r * Math.cos(ang), cy + r * Math.sin(ang));
        const to = P(nx + r * Math.cos(ang), ny + r * Math.sin(ang));
        out.push(seg(from, to));
      });
      return out;
    }
    case 'polygon':
      return segsOf(shapeOutline(sh), true);
    case 'ellipse':
      if (Math.abs(sh.w - sh.h) < 1e-9) return [{ id: newShapeId(), type: 'circ', x: sh.x, y: sh.y, r: r4(sh.w / 2), hole }];
      return [{ id: newShapeId(), type: 'pl', pts: shapeOutline(sh).map(([x, y]) => [r4(x), r4(y)]), closed: true, hole }];
    case 'path': {
      const pts = sh.pts || [];
      if (!pts.some((p) => p.s)) return segsOf(pts.map((p) => [p.x, p.y]), !!sh.closed);
      return [{ id: newShapeId(), type: 'pl', pts: flattenPath(pts, !!sh.closed).map(([x, y]) => [r4(x), r4(y)]), closed: !!sh.closed, hole }];
    }
    case 'pl':
      if ((sh.pts || []).length <= 60) return segsOf(sh.pts, !!sh.closed);
      return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Aparar, estender, quebrar
// ---------------------------------------------------------------------------
const PEPS = 1e-5; // mm

function cutParams(target, others) {
  const tp = pieces(target).map((p) => ({ p, box: pieceBox(p) }));
  const pts = [];
  for (const o of others) {
    if (o === target || o.id === target.id) continue;
    for (const q of pieces(o)) {
      const qb = pieceBox(q);
      for (const { p, box } of tp) if (boxHit(box, qb)) intersectPieces(p, q, pts);
    }
  }
  const L = entityLength(target);
  const closed = isClosedShape(target);
  const s = [];
  for (const [x, y] of pts) {
    const v = paramAt(target, x, y);
    if (!closed && (v < PEPS || v > L - PEPS)) continue;
    if (!s.some((w) => Math.abs(w - v) < PEPS || (closed && Math.abs(Math.abs(w - v) - L) < PEPS))) s.push(v);
  }
  return s.sort((a, b) => a - b);
}

/**
 * Aparar: apaga o pedaço da entidade (linha solta) entre as interseções mais
 * próximas do ponto clicado. Sem nenhuma interseção, apaga a entidade inteira.
 * Retorna { add: [...] } (as partes que sobram) ou { error }.
 */
export function trimEntity(target, others, pick) {
  const L = entityLength(target);
  const cuts = cutParams(target, others);
  const sp = paramAt(target, pick[0], pick[1]);
  if (!isClosedShape(target)) {
    const lo = Math.max(0, ...cuts.filter((c) => c < sp));
    const hi = Math.min(L, ...cuts.filter((c) => c > sp));
    const add = [];
    if (lo > PEPS) add.push(subEntity(target, 0, lo));
    if (hi < L - PEPS) add.push(subEntity(target, hi, L));
    return { add, whole: !add.length, removed: add.length ? subEntity(target, lo, hi) : target };
  }
  if (!cuts.length) return { add: [], whole: true, removed: target };
  if (cuts.length === 1) return { error: 'Para aparar uma forma fechada, ela precisa cruzar outras linhas em pelo menos 2 pontos.' };
  const before = cuts.filter((c) => c < sp);
  const after = cuts.filter((c) => c > sp);
  const lo = before.length ? before[before.length - 1] : cuts[cuts.length - 1];
  const hi = after.length ? after[0] : cuts[0];
  return { add: [subEntity(target, hi, lo)], removed: subEntity(target, lo, hi) };
}

/** Quebrar: tira o trecho entre dois pontos da entidade. */
export function breakEntity(target, p1, p2) {
  const L = entityLength(target);
  let s1 = paramAt(target, p1[0], p1[1]), s2 = paramAt(target, p2[0], p2[1]);
  if (!isClosedShape(target)) {
    if (s1 > s2) [s1, s2] = [s2, s1];
    const add = [];
    if (s1 > PEPS) add.push(subEntity(target, 0, s1));
    if (s2 < L - PEPS) add.push(subEntity(target, s2, L));
    return { add };
  }
  if (Math.abs(s1 - s2) < PEPS) return { error: 'Escolha dois pontos diferentes.' };
  return { add: [subEntity(target, s2, s1)] }; // tira de s1 até s2 (anti-horário)
}

/** Estender: leva a ponta mais perto do clique até a próxima linha. */
export function extendEntity(target, others, pick) {
  const ps = others.filter((o) => o.id !== target.id).flatMap((o) => pieces(o));
  if (target.type === 'seg') {
    const d1 = hyp(pick[0] - target.x1, pick[1] - target.y1), d2 = hyp(pick[0] - target.x2, pick[1] - target.y2);
    const endB = d2 <= d1;
    const [ex, ey] = endB ? [target.x2, target.y2] : [target.x1, target.y1];
    const [ox, oy] = endB ? [target.x1, target.y1] : [target.x2, target.y2];
    const L = hyp(ex - ox, ey - oy);
    if (L < 1e-9) return { error: 'Linha sem comprimento.' };
    const ux = (ex - ox) / L, uy = (ey - oy) / L;
    const BIG = 1e5;
    const ray = { t: 'L', ax: ex, ay: ey, bx: ex + ux * BIG, by: ey + uy * BIG };
    let best = Infinity, bp = null;
    for (const q of ps) {
      const out = [];
      intersectPieces(ray, q, out);
      for (const [x, y] of out) {
        const d = (x - ex) * ux + (y - ey) * uy;
        if (d > 1e-6 && d < best) { best = d; bp = [x, y]; }
      }
    }
    if (!bp) return { error: 'Não há nenhuma linha no caminho para estender até ela.' };
    const n = { ...target };
    if (endB) { n.x2 = r4(bp[0]); n.y2 = r4(bp[1]); } else { n.x1 = r4(bp[0]); n.y1 = r4(bp[1]); }
    return { replace: n };
  }
  if (target.type === 'arc') {
    const sw = arcSweep(target);
    const at = (deg) => [target.x + target.r * Math.cos(deg * DEG), target.y + target.r * Math.sin(deg * DEG)];
    const pa = at(target.a0), pb = at(target.a0 + sw);
    const endB = hyp(pick[0] - pb[0], pick[1] - pb[1]) <= hyp(pick[0] - pa[0], pick[1] - pa[1]);
    const full = { t: 'C', cx: target.x, cy: target.y, r: target.r, a0: 0, sw: TAU };
    let best = Infinity;
    for (const q of ps) {
      const out = [];
      if (q.t === 'L') interLC(q, full, out); else interCC(full, q, out, true);
      for (const [x, y] of out) {
        const a = Math.atan2(y - target.y, x - target.x) / DEG;
        const d = endB ? (((a - (target.a0 + sw)) % 360) + 360) % 360 : (((target.a0 - a) % 360) + 360) % 360;
        if (d > 1e-6 && d < 360 - sw - 1e-6 && d < best) best = d;
      }
    }
    if (!isFinite(best)) return { error: 'Não há nenhuma linha no caminho do arco.' };
    const n = { ...target };
    if (endB) n.a1 = r4((((target.a0 + sw + best) % 360) + 360) % 360);
    else n.a0 = r4((((target.a0 - best) % 360) + 360) % 360);
    return { replace: n };
  }
  return { error: 'Estender funciona em linhas e arcos.' };
}

// ---------------------------------------------------------------------------
// Concordar (filete) e chanfrar entre duas linhas retas
// ---------------------------------------------------------------------------
function lineCorner(A, pA, B, pB) {
  const dAx = A.x2 - A.x1, dAy = A.y2 - A.y1, dBx = B.x2 - B.x1, dBy = B.y2 - B.y1;
  const den = cross(dAx, dAy, dBx, dBy);
  if (Math.abs(den) < 1e-12 * hyp(dAx, dAy) * hyp(dBx, dBy)) return { error: 'As linhas são paralelas: não dá para fazer o canto.' };
  const t = cross(B.x1 - A.x1, B.y1 - A.y1, dBx, dBy) / den;
  const X = [A.x1 + t * dAx, A.y1 + t * dAy];
  // De que lado de X o usuário clicou: é esse lado que fica
  const side = (S, p) => {
    const dx = S.x2 - S.x1, dy = S.y2 - S.y1, L = hyp(dx, dy);
    let ux = dx / L, uy = dy / L;
    const proj = (p[0] - X[0]) * ux + (p[1] - X[1]) * uy;
    if (proj < 0) { ux = -ux; uy = -uy; }
    // ponta que fica: a mais longe de X na direção escolhida
    const e1 = (S.x1 - X[0]) * ux + (S.y1 - X[1]) * uy, e2 = (S.x2 - X[0]) * ux + (S.y2 - X[1]) * uy;
    const far = e1 >= e2 ? [S.x1, S.y1] : [S.x2, S.y2];
    return { u: [ux, uy], far, farD: Math.max(e1, e2) };
  };
  return { X, a: side(A, pA), b: side(B, pB) };
}

export function filletSegs(A, pA, B, pB, r) {
  if (A.type !== 'seg' || B.type !== 'seg') return { error: 'A concordância funciona entre duas linhas retas.' };
  if (A.id === B.id) return { error: 'Escolha duas linhas diferentes.' };
  const k = lineCorner(A, pA, B, pB);
  if (k.error) return k;
  const { X, a, b } = k;
  const mk = (S, far, end) => ({ ...S, x1: r4(far[0]), y1: r4(far[1]), x2: r4(end[0]), y2: r4(end[1]) });
  if (!(r > 1e-9)) {
    return { replace: [mk(A, a.far, X), mk(B, b.far, X)], add: [] };
  }
  const cosT = a.u[0] * b.u[0] + a.u[1] * b.u[1];
  const th = Math.acos(Math.max(-1, Math.min(1, cosT)));
  if (th < 1e-6 || th > Math.PI - 1e-6) return { error: 'As linhas estão alinhadas: não há canto para arredondar.' };
  const t = r / Math.tan(th / 2);
  if (t > a.farD + 1e-6 || t > b.farD + 1e-6) return { error: `Raio grande demais para estas linhas (máximo ≈ ${(Math.min(a.farD, b.farD) * Math.tan(th / 2)).toFixed(2).replace('.', ',')} mm).` };
  const TA = [X[0] + a.u[0] * t, X[1] + a.u[1] * t];
  const TB = [X[0] + b.u[0] * t, X[1] + b.u[1] * t];
  const bx = a.u[0] + b.u[0], by = a.u[1] + b.u[1], bl = hyp(bx, by);
  const dC = r / Math.sin(th / 2);
  const C = [X[0] + (bx / bl) * dC, X[1] + (by / bl) * dC];
  let a0 = Math.atan2(TA[1] - C[1], TA[0] - C[0]) / DEG, a1 = Math.atan2(TB[1] - C[1], TB[0] - C[0]) / DEG;
  if ((((a1 - a0) % 360) + 360) % 360 > 180) [a0, a1] = [a1, a0];
  const arc = { id: newShapeId(), type: 'arc', x: r4(C[0]), y: r4(C[1]), r: r4(r), a0: r4((a0 + 360) % 360), a1: r4((a1 + 360) % 360), hole: !!A.hole };
  return { replace: [mk(A, a.far, TA), mk(B, b.far, TB)], add: [arc] };
}

export function chamferSegs(A, pA, B, pB, d1, d2) {
  if (A.type !== 'seg' || B.type !== 'seg') return { error: 'O chanfro funciona entre duas linhas retas.' };
  if (A.id === B.id) return { error: 'Escolha duas linhas diferentes.' };
  const k = lineCorner(A, pA, B, pB);
  if (k.error) return k;
  const { X, a, b } = k;
  if (d1 > a.farD + 1e-6 || d2 > b.farD + 1e-6) return { error: 'Distância do chanfro maior que a linha.' };
  const CA = [X[0] + a.u[0] * d1, X[1] + a.u[1] * d1];
  const CB = [X[0] + b.u[0] * d2, X[1] + b.u[1] * d2];
  const mk = (S, far, end) => ({ ...S, x1: r4(far[0]), y1: r4(far[1]), x2: r4(end[0]), y2: r4(end[1]) });
  const add = d1 > 1e-9 || d2 > 1e-9
    ? [{ id: newShapeId(), type: 'seg', x1: r4(CA[0]), y1: r4(CA[1]), x2: r4(CB[0]), y2: r4(CB[1]), hole: !!A.hole }]
    : [];
  return { replace: [mk(A, a.far, CA), mk(B, b.far, CB)], add };
}

/**
 * Arredonda (ou chanfra) todos os cantos de um contorno feito de retas
 * (polígono, polilinha). Devolve as linhas e arcos novos.
 */
export function cornerAll(sh, size, kind = 'fillet') {
  const ex = explodeShape(sh);
  if (!ex || !ex.every((e) => e.type === 'seg')) return { error: 'Use num retângulo, polígono ou polilinha de retas.' };
  const closed = isClosedShape(sh);
  const segs = ex.map((e) => ({ ...e }));
  const n = segs.length;
  const add = [];
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const A = segs[i], B = segs[(i + 1) % n];
    const mid = (S) => [(S.x1 + S.x2) / 2, (S.y1 + S.y2) / 2];
    const res = kind === 'fillet' ? filletSegs(A, mid(A), B, mid(B), size) : chamferSegs(A, mid(A), B, mid(B), size, size);
    if (res.error) return res;
    segs[i] = res.replace[0];
    segs[(i + 1) % n] = res.replace[1];
    add.push(...res.add);
  }
  return { add: [...segs, ...add] };
}

// ---------------------------------------------------------------------------
// Deslocar (offset)
// ---------------------------------------------------------------------------
function pointInPoly([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Linha paralela a uma polilinha aberta (cantos em quina). */
function offsetOpen(pts, d) {
  const n = pts.length;
  const lines = [];
  for (let i = 0; i < n - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const L = hyp(bx - ax, by - ay);
    if (L < 1e-12) continue;
    const nx = -(by - ay) / L, ny = (bx - ax) / L;
    lines.push({ ax: ax + nx * d, ay: ay + ny * d, bx: bx + nx * d, by: by + ny * d });
  }
  if (!lines.length) return null;
  const out = [[lines[0].ax, lines[0].ay]];
  for (let i = 0; i < lines.length - 1; i++) {
    const p = lines[i], q = lines[i + 1];
    const d1x = p.bx - p.ax, d1y = p.by - p.ay, d2x = q.bx - q.ax, d2y = q.by - q.ay;
    const den = cross(d1x, d1y, d2x, d2y);
    if (Math.abs(den) < 1e-12) { out.push([p.bx, p.by]); continue; }
    const t = cross(q.ax - p.ax, q.ay - p.ay, d2x, d2y) / den;
    out.push([p.ax + t * d1x, p.ay + t * d1y]);
  }
  const last = lines[lines.length - 1];
  out.push([last.bx, last.by]);
  return out;
}

/** Nova forma paralela a "sh", à distância d, do lado do ponto "side". */
export function offsetShape(sh, d, side) {
  const id = newShapeId();
  const hole = !!sh.hole;
  switch (sh.type) {
    case 'seg': {
      const dx = sh.x2 - sh.x1, dy = sh.y2 - sh.y1, L = hyp(dx, dy);
      if (L < 1e-12) return { error: 'Linha sem comprimento.' };
      let nx = -dy / L, ny = dx / L;
      if ((side[0] - sh.x1) * nx + (side[1] - sh.y1) * ny < 0) { nx = -nx; ny = -ny; }
      return { shape: { id, type: 'seg', x1: r4(sh.x1 + nx * d), y1: r4(sh.y1 + ny * d), x2: r4(sh.x2 + nx * d), y2: r4(sh.y2 + ny * d), hole } };
    }
    case 'arc': case 'circ': {
      const out = hyp(side[0] - sh.x, side[1] - sh.y) > sh.r;
      const r = out ? sh.r + d : sh.r - d;
      if (r <= 1e-4) return { error: 'A distância é maior que o raio: não cabe para dentro.' };
      return { shape: { ...sh, id, r: r4(r) } };
    }
    case 'ellipse': {
      const out = !pointInPoly(side, shapeOutline(sh));
      if (Math.abs(sh.w - sh.h) < 1e-9) {
        const w = out ? sh.w + 2 * d : sh.w - 2 * d;
        if (w <= 1e-3) return { error: 'A distância é maior que o raio: não cabe para dentro.' };
        return { shape: { ...sh, id, w: r4(w), h: r4(w) } };
      }
      break;
    }
    case 'rect': {
      const out = !pointInPoly(side, shapeOutline(sh));
      const s = out ? 1 : -1;
      const w = sh.w + 2 * s * d, h = sh.h + 2 * s * d;
      if (w <= 1e-3 || h <= 1e-3) return { error: 'A distância é grande demais para dentro do retângulo.' };
      const r = sh.r > 0 ? Math.max(0, sh.r + s * d) : 0;
      return { shape: { ...sh, id, w: r4(w), h: r4(h), r: r4(r) } };
    }
    case 'polygon': {
      const out = !pointInPoly(side, shapeOutline(sh));
      const n = Math.max(3, Math.round(sh.n || 6));
      const dd = sh.d + ((out ? 2 : -2) * d) / Math.cos(Math.PI / n);
      if (dd <= 1e-3) return { error: 'A distância é grande demais para dentro do polígono.' };
      return { shape: { ...sh, id, d: r4(dd) } };
    }
  }
  // Polilinhas, curvas, elipses: fechadas pelo motor de contornos; abertas linha a linha
  const pts = sh.type === 'pl' ? sh.pts : shapeOutline(sh);
  if (isClosedShape(sh)) {
    const out = !pointInPoly(side, pts);
    const res = scope(() => {
      const smooth = sh.type === 'ellipse' || (sh.type === 'path' && sh.pts.some((p) => p.s)) || sh.type === 'pl';
      const cs = newCS([pts], 'NonZero').offset(out ? d : -d, smooth ? 'Round' : 'Miter', 4, 64);
      return cs.isEmpty() ? null : cs.toPolygons();
    });
    if (!res || !res.length) return { error: 'A distância é grande demais para dentro desta forma.' };
    let best = res[0], ba = 0;
    for (const poly of res) {
      let a = 0;
      for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
      if (Math.abs(a) > ba) { ba = Math.abs(a); best = poly; }
    }
    const P = best.map(([x, y]) => [r4(x), r4(y)]);
    if (sh.type === 'path' && !sh.pts.some((p) => p.s)) return { shape: { id, type: 'path', pts: P.map(([x, y]) => ({ x, y, s: false })), closed: true, t: sh.t, hole } };
    return { shape: { id, type: 'pl', pts: P, closed: true, hole } };
  }
  // aberta: decide o lado pelo trecho mais perto do clique
  let bi = 0, bd = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((side[0] - a[0]) * dx + (side[1] - a[1]) * dy) / L2));
    const dd = hyp(a[0] + t * dx - side[0], a[1] + t * dy - side[1]);
    if (dd < bd) { bd = dd; bi = i; }
  }
  const a = pts[bi], b = pts[bi + 1];
  const left = cross(b[0] - a[0], b[1] - a[1], side[0] - a[0], side[1] - a[1]) > 0;
  const P = offsetOpen(pts, left ? d : -d);
  if (!P) return { error: 'Não foi possível deslocar esta linha.' };
  if (sh.type === 'path' && !sh.pts.some((p) => p.s)) return { shape: { ...sh, id, pts: P.map(([x, y]) => ({ x: r4(x), y: r4(y), s: false })) } };
  return { shape: { id, type: 'pl', pts: P.map(([x, y]) => [r4(x), r4(y)]), closed: false, hole } };
}

// ---------------------------------------------------------------------------
// Transformações (mover, girar, escala, espelhar) para qualquer forma
// x' = a·x + c·y + e ;  y' = b·x + d·y + f   (semelhança: giro, escala uniforme, espelho)
// ---------------------------------------------------------------------------
export const Xf = {
  move: (dx, dy) => ({ a: 1, b: 0, c: 0, d: 1, e: dx, f: dy }),
  rotate: (cx, cy, deg) => {
    const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
    return { a: c, b: s, c: -s, d: c, e: cx - c * cx + s * cy, f: cy - s * cx - c * cy };
  },
  scale: (cx, cy, k) => ({ a: k, b: 0, c: 0, d: k, e: cx - k * cx, f: cy - k * cy }),
  mirror: (x1, y1, x2, y2) => {
    const th = Math.atan2(y2 - y1, x2 - x1);
    const c = Math.cos(2 * th), s = Math.sin(2 * th);
    return { a: c, b: s, c: s, d: -c, e: x1 - c * x1 - s * y1, f: y1 - s * x1 + c * y1 };
  },
};

const ap = (M, x, y) => [M.a * x + M.c * y + M.e, M.b * x + M.d * y + M.f];
const det = (M) => M.a * M.d - M.b * M.c;
const scl = (M) => Math.sqrt(Math.abs(det(M)));
const dirAngle = (M, deg) => {
  const [x, y] = [M.a * Math.cos(deg * DEG) + M.c * Math.sin(deg * DEG), M.b * Math.cos(deg * DEG) + M.d * Math.sin(deg * DEG)];
  return Math.atan2(y, x) / DEG;
};
const wrap180 = (a) => r4(((((a + 180) % 360) + 360) % 360) - 180);
const wrap360 = (a) => r4(((a % 360) + 360) % 360);

/** Aplica a transformação na forma (no lugar). */
export function transformShape(sh, M) {
  const k = scl(M);
  const flip = det(M) < 0;
  switch (sh.type) {
    case 'seg': {
      const [a, b] = [ap(M, sh.x1, sh.y1), ap(M, sh.x2, sh.y2)];
      Object.assign(sh, { x1: r4(a[0]), y1: r4(a[1]), x2: r4(b[0]), y2: r4(b[1]) });
      break;
    }
    case 'arc': {
      const sw = arcSweep(sh);
      const c = ap(M, sh.x, sh.y);
      const s0 = dirAngle(M, sh.a0), s1 = dirAngle(M, sh.a0 + sw);
      Object.assign(sh, { x: r4(c[0]), y: r4(c[1]), r: r4(sh.r * k) });
      if (flip) { sh.a0 = wrap360(s1); sh.a1 = wrap360(s0); } else { sh.a0 = wrap360(s0); sh.a1 = wrap360(s1); }
      break;
    }
    case 'circ': {
      const c = ap(M, sh.x, sh.y);
      Object.assign(sh, { x: r4(c[0]), y: r4(c[1]), r: r4(sh.r * k) });
      break;
    }
    case 'pl':
      sh.pts = sh.pts.map(([x, y]) => ap(M, x, y).map(r4));
      if (flip) sh.pts.reverse();
      break;
    case 'path':
      sh.pts = sh.pts.map((p) => { const [x, y] = ap(M, p.x, p.y); return { ...p, x: r4(x), y: r4(y) }; });
      if (flip) sh.pts.reverse();
      if (sh.t) sh.t = r4(sh.t * k);
      break;
    case 'rect': case 'ellipse': {
      const c = ap(M, sh.x, sh.y);
      Object.assign(sh, { x: r4(c[0]), y: r4(c[1]), w: r4(sh.w * k), h: r4(sh.h * k), a: wrap180(dirAngle(M, sh.a || 0)) });
      if (sh.type === 'rect' && sh.r) sh.r = r4(sh.r * k);
      break;
    }
    case 'polygon': {
      const c = ap(M, sh.x, sh.y);
      Object.assign(sh, { x: r4(c[0]), y: r4(c[1]), d: r4(sh.d * k), a: wrap180(dirAngle(M, 90 + (sh.a || 0)) - 90) });
      break;
    }
  }
  return sh;
}

// ---------------------------------------------------------------------------
// Contornos fechados (o que vira peça)
//
// Todas as linhas viram um "mapa": cada cruzamento vira um nó. Pontas soltas
// são ignoradas (e mostradas em vermelho). Cada grupo de linhas ligadas vale
// pelo contorno de fora; um grupo dentro do outro vira furo (par/ímpar),
// como no SolidWorks.
// ---------------------------------------------------------------------------
export function contourLoops(sources) {
  // 1. segmentos
  const segs = [];
  for (const { pts, closed } of sources) {
    const n = pts.length, m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      if (hyp(b[0] - a[0], b[1] - a[1]) > 1e-9) segs.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], ts: [0, 1] });
    }
  }
  if (!segs.length) return { loops: [], openEnds: [] };
  // 2. pares candidatos por uma grade
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of segs) {
    minX = Math.min(minX, s.ax, s.bx); maxX = Math.max(maxX, s.ax, s.bx);
    minY = Math.min(minY, s.ay, s.by); maxY = Math.max(maxY, s.ay, s.by);
  }
  const cell = Math.max(0.5, Math.hypot(maxX - minX, maxY - minY) / 64);
  const grid = new Map();
  segs.forEach((s, i) => {
    const x0 = Math.floor((Math.min(s.ax, s.bx) - minX) / cell), x1 = Math.floor((Math.max(s.ax, s.bx) - minX) / cell);
    const y0 = Math.floor((Math.min(s.ay, s.by) - minY) / cell), y1 = Math.floor((Math.max(s.ay, s.by) - minY) / cell);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = x * 100003 + y;
      let c = grid.get(k);
      if (!c) grid.set(k, (c = []));
      c.push(i);
    }
  });
  const seen = new Set();
  const tOn = (s, x, y) => {
    const dx = s.bx - s.ax, dy = s.by - s.ay;
    return ((x - s.ax) * dx + (y - s.ay) * dy) / (dx * dx + dy * dy);
  };
  const tmp = [];
  for (const list of grid.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i] < list[j] ? list[i] : list[j], b = list[i] < list[j] ? list[j] : list[i];
        const key = a * segs.length + b;
        if (seen.has(key)) continue;
        seen.add(key);
        const p = segs[a], q = segs[b];
        tmp.length = 0;
        interLL({ ax: p.ax, ay: p.ay, bx: p.bx, by: p.by }, { ax: q.ax, ay: q.ay, bx: q.bx, by: q.by }, tmp);
        for (const [x, y] of tmp) {
          p.ts.push(Math.max(0, Math.min(1, tOn(p, x, y))));
          q.ts.push(Math.max(0, Math.min(1, tOn(q, x, y))));
        }
      }
    }
  }
  // 3. nós (juntando pontos muito próximos) e arestas
  const TOL = GEPS;
  const vmap = new Map();
  const verts = [];
  const vid = (x, y) => {
    const gx = Math.round(x / TOL), gy = Math.round(y / TOL);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const v = vmap.get((gx + dx) + ',' + (gy + dy));
      if (v !== undefined && hyp(verts[v][0] - x, verts[v][1] - y) <= TOL * 1.5) return v;
    }
    verts.push([x, y]);
    vmap.set(gx + ',' + gy, verts.length - 1);
    return verts.length - 1;
  };
  const edges = new Map();
  for (const s of segs) {
    const ts = [...new Set(s.ts.map((t) => Math.round(t * 1e9) / 1e9))].sort((a, b) => a - b);
    let prev = vid(s.ax + (s.bx - s.ax) * ts[0], s.ay + (s.by - s.ay) * ts[0]);
    for (let k = 1; k < ts.length; k++) {
      const v = vid(s.ax + (s.bx - s.ax) * ts[k], s.ay + (s.by - s.ay) * ts[k]);
      if (v !== prev) {
        const key = prev < v ? prev + ',' + v : v + ',' + prev;
        if (!edges.has(key)) edges.set(key, [prev, v]);
      }
      prev = v;
    }
  }
  // 4. tira as pontas soltas (e o que ficar pendurado nelas)
  const adj = verts.map(() => new Set());
  for (const [u, v] of edges.values()) { adj[u].add(v); adj[v].add(u); }
  const openEnds = [];
  const stack = [];
  adj.forEach((s, i) => { if (s.size === 1) { stack.push(i); openEnds.push(verts[i]); } });
  while (stack.length) {
    const v = stack.pop();
    for (const u of adj[v]) {
      adj[u].delete(v);
      if (adj[u].size === 1) stack.push(u);
    }
    adj[v].clear();
  }
  // 5. percorre as faces; os contornos de fora (área negativa) são os que valem
  const out = verts.map((p, i) => [...adj[i]].map((j) => ({ to: j, ang: Math.atan2(verts[j][1] - p[1], verts[j][0] - p[0]) })).sort((a, b) => a.ang - b.ang));
  const idx = out.map((list) => new Map(list.map((h, k) => [h.to, k])));
  const used = out.map((list) => list.map(() => false));
  const loops = [];
  for (let u = 0; u < out.length; u++) {
    for (let k = 0; k < out[u].length; k++) {
      if (used[u][k]) continue;
      const cyc = [];
      let cu = u, ck = k, guard = 0;
      while (!used[cu][ck] && guard++ < 1e6) {
        used[cu][ck] = true;
        cyc.push(verts[cu]);
        const v = out[cu][ck].to;
        const back = idx[v].get(cu);
        const n = out[v].length;
        ck = (back - 1 + n) % n;
        cu = v;
      }
      let area = 0;
      for (let i = 0; i < cyc.length; i++) {
        const p = cyc[i], q = cyc[(i + 1) % cyc.length];
        area += p[0] * q[1] - q[0] * p[1];
      }
      if (area < -1e-9 && cyc.length >= 3) loops.push(cyc.reverse());
    }
  }
  return { loops, openEnds };
}

/** Região (CrossSection) dos contornos fechados. Use dentro de scope(). */
export function contourRegion(sources, info) {
  const { loops, openEnds } = contourLoops(sources);
  if (info) info.openEnds = (info.openEnds || []).concat(openEnds);
  if (!loops.length) return null;
  const cs = newCS(loops, 'EvenOdd');
  return cs.isEmpty() ? null : cs;
}

export { CrossSection };
