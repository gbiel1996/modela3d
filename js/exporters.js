// Exportação (STL, 3MF multicor), arquivo de projeto e download.
import { scope, partManifold, fromManifold, Manifold, partMatrix, bounds } from './kernel.js';
import { makePart } from './doc.js';
import { customFonts } from './shapes.js';

export function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Malha da peça já transformada para o mundo (sem operações booleanas). */
function worldMesh(p) {
  const m = partMatrix(p);
  const e = m.elements;
  const src = p.mesh.positions;
  const pos = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    pos[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    pos[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    pos[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  let idx = p.mesh.indices;
  if (m.determinant() < 0) {
    idx = new Uint32Array(idx);
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  }
  return { positions: pos, indices: idx };
}

/** Junta as peças de cada cor numa malha só (união de verdade quando possível). */
export function meshesByColor(parts) {
  const groups = new Map();
  for (const p of parts) {
    const key = p.color.toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const out = [];
  for (const [color, list] of groups) {
    let mesh;
    try {
      mesh = scope(() => fromManifold(list.length === 1 ? partManifold(list[0]) : Manifold.union(list.map(partManifold))));
    } catch (_) {
      mesh = concatMeshes(list.map(worldMesh));
    }
    out.push({ color, mesh, names: list.map((p) => p.name) });
  }
  return out;
}

function concatMeshes(list) {
  let nv = 0, nt = 0;
  for (const m of list) { nv += m.positions.length; nt += m.indices.length; }
  const positions = new Float32Array(nv);
  const indices = new Uint32Array(nt);
  let ov = 0, ot = 0;
  for (const m of list) {
    positions.set(m.positions, ov);
    const base = ov / 3;
    for (let i = 0; i < m.indices.length; i++) indices[ot + i] = m.indices[i] + base;
    ov += m.positions.length;
    ot += m.indices.length;
  }
  return { positions, indices };
}

/** Coloca o conjunto em cima da mesa (Z mínimo = 0) para o fatiador. */
function dropToBed(meshes) {
  let minZ = Infinity;
  for (const m of meshes) minZ = Math.min(minZ, bounds(m.positions).min[2]);
  if (!isFinite(minZ) || Math.abs(minZ) < 1e-6) return meshes;
  return meshes.map((m) => {
    const p = new Float32Array(m.positions);
    for (let i = 2; i < p.length; i += 3) p[i] -= minZ;
    return { positions: p, indices: m.indices };
  });
}

// ---------------------------------------------------------------------------
// STL binário
// ---------------------------------------------------------------------------
export function stlBlob(meshList) {
  let tris = 0;
  for (const m of meshList) tris += m.indices.length / 3;
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  const header = 'Modela3D - STL binario';
  for (let i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i));
  dv.setUint32(80, tris, true);
  let o = 84;
  for (const m of meshList) {
    const P = m.positions, I = m.indices;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
      o += 12;
      for (const v of [a, b, c]) {
        dv.setFloat32(o, P[v], true); dv.setFloat32(o + 4, P[v + 1], true); dv.setFloat32(o + 8, P[v + 2], true);
        o += 12;
      }
      dv.setUint16(o, 0, true);
      o += 2;
    }
  }
  return new Blob([buf], { type: 'model/stl' });
}

export function exportSTLSingle(parts) {
  const meshes = dropToBed(meshesByColor(parts).map((g) => g.mesh));
  return stlBlob(meshes);
}

export function exportSTLPerColor(parts, baseName) {
  const groups = meshesByColor(parts);
  const meshes = dropToBed(groups.map((g) => g.mesh));
  const enc = new TextEncoder();
  const files = [];
  const readme = ['Modela3D - um STL por cor.', 'No fatiador, abra TODOS os arquivos juntos e responda "Sim" para', 'carregar como um único objeto com várias partes. Depois escolha a cor de cada parte.', ''];
  groups.forEach((g, i) => {
    const name = `${baseName}-cor${i + 1}-${g.color.replace('#', '')}.stl`;
    readme.push(`${name}: ${g.names.join(', ')}`);
    files.push({ name, data: new Uint8Array(0), blob: stlBlob([meshes[i]]) });
  });
  return Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.blob.arrayBuffer()) }))).then((list) => {
    list.push({ name: 'LEIA-ME.txt', data: enc.encode(readme.join('\r\n')) });
    return zipBlob(list);
  });
}

// ---------------------------------------------------------------------------
// 3MF: um objeto com uma parte por cor (Bambu Studio, OrcaSlicer, PrusaSlicer)
// ---------------------------------------------------------------------------
const COLOR_NAMES = {
  '#f4f4f4': 'Branco', '#222222': 'Preto', '#9aa3ad': 'Cinza', '#e53935': 'Vermelho', '#fb8c00': 'Laranja',
  '#fdd835': 'Amarelo', '#43a047': 'Verde', '#1e88e5': 'Azul', '#8e24aa': 'Roxo', '#ec407a': 'Rosa',
  '#8d6e63': 'Marrom', '#c9a227': 'Dourado',
};

function xmlEscape(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}

function num(v) {
  return (Math.round(v * 10000) / 10000).toString();
}

export function export3MF(parts, title) {
  const groups = meshesByColor(parts);
  const meshes = dropToBed(groups.map((g) => g.mesh));
  const enc = new TextEncoder();
  const chunks = [];
  chunks.push('<?xml version="1.0" encoding="UTF-8"?>\n');
  chunks.push('<model unit="millimeter" xml:lang="pt-BR" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n');
  chunks.push(`<metadata name="Title">${xmlEscape(title)}</metadata>\n<metadata name="Application">Modela3D</metadata>\n`);
  chunks.push('<resources>\n<basematerials id="1">\n');
  groups.forEach((g, i) => {
    const nm = COLOR_NAMES[g.color] || `Cor ${i + 1}`;
    chunks.push(`<base name="${xmlEscape(nm)}" displaycolor="${g.color.toUpperCase()}FF"/>\n`);
  });
  chunks.push('</basematerials>\n');
  groups.forEach((g, i) => {
    const id = i + 2;
    const nm = `${COLOR_NAMES[g.color] || 'Cor ' + (i + 1)} - ${g.names.join(', ')}`;
    chunks.push(`<object id="${id}" type="model" pid="1" pindex="${i}" name="${xmlEscape(nm)}">\n<mesh>\n<vertices>\n`);
    const P = meshes[i].positions;
    const parts2 = [];
    for (let v = 0; v < P.length; v += 3) parts2.push(`<vertex x="${num(P[v])}" y="${num(P[v + 1])}" z="${num(P[v + 2])}"/>`);
    chunks.push(parts2.join('\n'));
    chunks.push('\n</vertices>\n<triangles>\n');
    const I = meshes[i].indices;
    const tris = [];
    for (let t = 0; t < I.length; t += 3) tris.push(`<triangle v1="${I[t]}" v2="${I[t + 1]}" v3="${I[t + 2]}"/>`);
    chunks.push(tris.join('\n'));
    chunks.push('\n</triangles>\n</mesh>\n</object>\n');
  });
  let buildId = 2;
  if (groups.length > 1) {
    buildId = groups.length + 2;
    chunks.push(`<object id="${buildId}" type="model" name="${xmlEscape(title)}">\n<components>\n`);
    groups.forEach((_, i) => chunks.push(`<component objectid="${i + 2}"/>\n`));
    chunks.push('</components>\n</object>\n');
  }
  chunks.push(`</resources>\n<build>\n<item objectid="${buildId}"/>\n</build>\n</model>\n`);

  const files = [
    {
      name: '[Content_Types].xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n' +
        '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n</Types>\n'
      ),
    },
    {
      name: '_rels/.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n' +
        '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n'
      ),
    },
    { name: '3D/3dmodel.model', data: enc.encode(chunks.join('')) },
  ];
  return zipBlob(files, 'model/3mf');
}

// ---------------------------------------------------------------------------
// ZIP simples (sem compressão) — suficiente para 3MF e pacotes de STL
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipBlob(files, type = 'application/zip') {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true);
    lh.setUint16(10, dosTime, true);
    lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, f.data.length, true);
    lh.setUint32(22, f.data.length, true);
    lh.setUint16(26, name.length, true);
    lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true);
    ch.setUint16(12, dosTime, true);
    ch.setUint16(14, dosDate, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, f.data.length, true);
    ch.setUint32(24, f.data.length, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + f.data.length;
  }
  let csize = 0;
  for (const c of central) csize += c.byteLength;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type });
}

// ---------------------------------------------------------------------------
// Arquivo de projeto (.modela3d) — JSON com as malhas em base64
// ---------------------------------------------------------------------------
function toB64(typed) {
  const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  let s = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(s);
}

function fromB64(str, Type) {
  const bin = atob(str);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Type(bytes.buffer);
}

export function serializeProject(doc) {
  const fontsUsed = new Set(doc.parts.filter((p) => p.kind === 'text').map((p) => p.params?.font));
  const fonts = {};
  for (const [id, f] of customFonts) if (fontsUsed.has(id)) fonts[id] = { label: f.label, data: toB64(new Uint8Array(f.data)) };
  return JSON.stringify({
    app: 'Modela3D',
    version: 1,
    bed: doc.bed,
    fonts,
    parts: doc.parts.map((p) => ({
      ...p,
      mesh: { positions: toB64(p.mesh.positions), indices: toB64(p.mesh.indices) },
    })),
  });
}

export function deserializeProject(text) {
  const j = JSON.parse(text);
  if (j.app !== 'Modela3D' || !Array.isArray(j.parts)) throw new Error('Este arquivo não é um projeto do Modela3D.');
  const parts = j.parts.map((p) =>
    makePart({
      ...p,
      mesh: { positions: fromB64(p.mesh.positions, Float32Array), indices: fromB64(p.mesh.indices, Uint32Array) },
    })
  );
  const fonts = {};
  for (const [id, f] of Object.entries(j.fonts || {})) fonts[id] = { label: f.label, data: fromB64(f.data, Uint8Array).buffer };
  return { parts, bed: j.bed, fonts };
}
