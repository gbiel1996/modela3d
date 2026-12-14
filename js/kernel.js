// Núcleo geométrico do Modela3D.
// Faz a ponte entre as peças (malhas de triângulos) e a biblioteca Manifold,
// que executa as operações booleanas (unir, subtrair, interseção) de forma robusta
// e sempre gera sólidos fechados — o que os fatiadores precisam.
import Module from 'manifold-3d';
import * as THREE from 'three';

export let Manifold = null;
export let CrossSection = null;
let wasm = null;

// ---------------------------------------------------------------------------
// Gerenciamento de memória: objetos do Manifold vivem na memória do WebAssembly
// e precisam ser apagados. Toda operação roda dentro de scope(): tudo o que for
// criado lá dentro é apagado no final. Por isso scope() deve sempre devolver
// dados comuns (arrays), nunca objetos do Manifold.
// ---------------------------------------------------------------------------
let bag = null;

function isGeom(x) {
  return x instanceof Manifold || x instanceof CrossSection;
}

function track(r) {
  if (bag && r) {
    if (Array.isArray(r)) {
      for (const x of r) if (isGeom(x)) bag.push(x);
    } else if (isGeom(r)) {
      bag.push(r);
    }
  }
  return r;
}

function wrapMethods(target) {
  for (const name of Object.getOwnPropertyNames(target)) {
    if (['constructor', 'delete', 'prototype', 'length', 'name', 'arguments', 'caller'].includes(name)) continue;
    const d = Object.getOwnPropertyDescriptor(target, name);
    if (!d || typeof d.value !== 'function' || !d.writable) continue;
    const orig = d.value;
    target[name] = function (...args) {
      return track(orig.apply(this, args));
    };
  }
}

function instrument(cls) {
  wrapMethods(cls);
  // Os métodos ficam na cadeia de protótipos, antes do "ClassHandle" (que tem delete()).
  let p = cls.prototype;
  while (p && p !== Object.prototype && !Object.prototype.hasOwnProperty.call(p, 'delete')) {
    wrapMethods(p);
    p = Object.getPrototypeOf(p);
  }
}

export async function initKernel() {
  wasm = await Module();
  wasm.setup();
  Manifold = wasm.Manifold;
  CrossSection = wasm.CrossSection;
  instrument(Manifold);
  instrument(CrossSection);
}

export function scope(fn) {
  const prev = bag;
  const mine = [];
  bag = mine;
  try {
    return fn();
  } finally {
    bag = prev;
    for (const o of mine) {
      try { o.delete(); } catch (_) { /* já apagado */ }
    }
  }
}

/** Cria uma seção 2D (contornos) a partir de polígonos. */
export function newCS(contours, fillRule = 'Positive') {
  return track(new CrossSection(contours, fillRule));
}

export class GeomError extends Error {}

// ---------------------------------------------------------------------------
// Conversões malha <-> Manifold
// Uma "malha" (MeshData) aqui é { positions: Float32Array, indices: Uint32Array }.
// ---------------------------------------------------------------------------

/** Converte uma malha (opcionalmente transformada por uma Matrix4) em Manifold. */
export function toManifold(md, matrix = null, label = 'A peça') {
  let pos = md.positions;
  let tri = md.indices;
  if (matrix) {
    const e = matrix.elements;
    const p = md.positions;
    pos = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      pos[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
      pos[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      pos[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    if (matrix.determinant() < 0) {
      // Espelhamento inverte a orientação dos triângulos: desfaz isso.
      tri = new Uint32Array(md.indices);
      for (let i = 0; i < tri.length; i += 3) {
        const t = tri[i + 1];
        tri[i + 1] = tri[i + 2];
        tri[i + 2] = t;
      }
    }
  }
  const mesh = new wasm.Mesh({ numProp: 3, vertProperties: pos, triVerts: tri });
  mesh.merge();
  let m;
  try {
    m = track(new Manifold(mesh));
  } catch (e) {
    throw new GeomError(`${label} não é um sólido fechado (a malha tem furos ou falhas), então não dá para usar em operações. Tente consertar o arquivo STL antes de importar.`);
  }
  return m;
}

/** Converte um Manifold de volta para malha comum. */
export function fromManifold(m) {
  const mesh = m.getMesh();
  const np = mesh.numProp;
  const vp = mesh.vertProperties;
  let positions;
  if (np === 3) {
    positions = Float32Array.from(vp);
  } else {
    const nv = vp.length / np;
    positions = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) {
      positions[i * 3] = vp[i * np];
      positions[i * 3 + 1] = vp[i * np + 1];
      positions[i * 3 + 2] = vp[i * np + 2];
    }
  }
  return { positions, indices: Uint32Array.from(mesh.triVerts) };
}

// ---------------------------------------------------------------------------
// Caixas envolventes e transformações
// ---------------------------------------------------------------------------

export function bounds(positions, matrix = null) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const e = matrix ? matrix.elements : null;
  for (let i = 0; i < positions.length; i += 3) {
    let x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (e) {
      const X = e[0] * x + e[4] * y + e[8] * z + e[12];
      const Y = e[1] * x + e[5] * y + e[9] * z + e[13];
      const Z = e[2] * x + e[6] * y + e[10] * z + e[14];
      x = X; y = Y; z = Z;
    }
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  }
  if (!isFinite(min[0])) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

const bboxCache = new WeakMap();
/** Caixa envolvente local (em cache) de uma malha. */
export function meshBBox(md) {
  let b = bboxCache.get(md);
  if (!b) {
    b = bounds(md.positions);
    bboxCache.set(md, b);
  }
  return b;
}

/** Centraliza a malha na origem. Devolve a malha nova e o centro original. */
export function centerMesh(md) {
  const b = bounds(md.positions);
  const c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  const p = new Float32Array(md.positions.length);
  for (let i = 0; i < p.length; i += 3) {
    p[i] = md.positions[i] - c[0];
    p[i + 1] = md.positions[i + 1] - c[1];
    p[i + 2] = md.positions[i + 2] - c[2];
  }
  return { mesh: { positions: p, indices: md.indices }, center: c };
}

const DEG = Math.PI / 180;
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();

export function partMatrix(p) {
  _e.set(p.rotation[0] * DEG, p.rotation[1] * DEG, p.rotation[2] * DEG, 'XYZ');
  _q.setFromEuler(_e);
  _v.set(p.position[0], p.position[1], p.position[2]);
  _s.set(p.scale[0], p.scale[1], p.scale[2]);
  return new THREE.Matrix4().compose(_v, _q, _s);
}

/** Caixa envolvente da peça no mundo (já com posição, rotação e escala). */
export function worldBounds(p) {
  return bounds(p.mesh.positions, partMatrix(p));
}

/** Manifold da peça já posicionado no mundo. */
export function partManifold(p) {
  return toManifold(p.mesh, partMatrix(p), `A peça "${p.name}"`);
}

/** Tamanho visível da peça em mm, nos eixos dela (largura, profundidade, altura). */
export function partSize(p) {
  const b = meshBBox(p.mesh);
  return [0, 1, 2].map((i) => (b.max[i] - b.min[i]) * Math.abs(p.scale[i]));
}

export function unionBounds(list) {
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

const volCache = new WeakMap();
/** Volume (mm³) de uma malha fechada, pelo teorema da divergência. Em cache. */
export function meshVolume(md) {
  let v = volCache.get(md);
  if (v === undefined) {
    const p = md.positions, t = md.indices;
    v = 0;
    for (let i = 0; i < t.length; i += 3) {
      const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
      v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
        - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
        + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    v = Math.abs(v / 6);
    volCache.set(md, v);
  }
  return v;
}

export function triangleCount(md) {
  return md.indices.length / 3;
}
