// Ações do programa: tudo o que os botões, menus e atalhos fazem.
import { Doc, makePart, newId, clonePart } from './doc.js';
import { Viewport } from './viewport.js';
import { SHAPES, buildShapeMesh, prepareShape, addCustomFont, customFonts, fontList } from './shapes.js';
import { worldBounds, partSize, unionBounds, centerMesh, partMatrix } from './kernel.js';
import { computeOutlineBase, guessBase } from './join.js';
import { parseSVG, svgToMeshes, loadImage, imageToMesh, parseSTL } from './importers.js';
import {
  download, exportSTLSingle, exportSTLPerColor, export3MF, serializeProject, deserializeProject,
} from './exporters.js';
import { toast, confirmDialog, pickFile } from './dom.js';
import { svgImportDialog, imageImportDialog, outlineDialog, nameDialog, repeatDialog } from './dialogs.js';
import { SKETCH_DEFAULTS, sketchCenter } from './sketch.js';
import { openSketchEditor, rekeyBackground } from './sketch-editor.js';
import * as store from './store.js';
import { prefs } from './store.js';

export class App {
  constructor(stage) {
    this.doc = new Doc();
    const bed = prefs.get('bed', null);
    if (bed) this.doc.bed = bed;
    this.name = prefs.get('projectName', 'meu-chaveiro');
    this.viewport = new Viewport(stage, this.doc);
    this.regenSeq = new Map();
    this.doc.addEventListener('change', (e) => this.onChange(e.detail.type));
    this.viewport.addEventListener('gizmostart', () => this.doc.checkpoint());
    this.viewport.addEventListener('gizmochange', () => this.doc.emit('transform'));
    this.viewport.addEventListener('gizmoend', () => this.afterGizmo());
    this.viewport.addEventListener('editpart', (e) => {
      const part = this.doc.get(e.detail.id);
      if (part?.kind === 'sketch') this.editSketch(part);
    });
  }

  onChange(type) {
    if (type === 'transform') this.viewport.syncTransforms();
    else this.viewport.sync();
    this.ui?.onDocChange(type);
    this.scheduleAutosave();
  }

  // --- helpers ---------------------------------------------------------------
  selected() {
    return this.doc.selected();
  }

  /** Mantém a parte de baixo da peça na mesma altura depois de mudar a forma. */
  keepBottom(part, fn) {
    const before = worldBounds(part).min[2];
    fn();
    const after = worldBounds(part).min[2];
    part.position[2] += before - after;
  }

  /**
   * Área livre em cima de uma peça (vista de cima), descontando o furo da argola
   * dos chaveiros e uma margem nas bordas.
   */
  usableArea(target) {
    const t = worldBounds(target);
    const a = { min: [t.min[0], t.min[1]], max: [t.max[0], t.max[1]] };
    const p = target.params;
    const plain = target.kind === 'tag' && p && target.rotation.every((r) => Math.abs(r) < 1e-6) && target.scale.every((s) => s > 0);
    if (plain && p.hole && p.hole !== 'none') {
      const hd = p.holeD, wall = 2.5;
      if (p.hole === 'left') a.min[0] += hd + 2 * wall;
      else if (p.hole === 'left-ear') a.min[0] += hd + wall;
      else if (p.hole === 'top') a.max[1] -= hd + 2 * wall;
      else if (p.hole === 'top-ear') a.max[1] -= hd + wall;
    }
    const m = Math.min(2.5, (a.max[0] - a.min[0]) * 0.08, (a.max[1] - a.min[1]) * 0.08);
    a.min[0] += m; a.min[1] += m; a.max[0] -= m; a.max[1] -= m;
    return a;
  }

  /** Cor que aparece bem em cima da cor da base. */
  contrastColor(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#222222' : '#f4f4f4';
  }

  /** Diminui o texto, se preciso, para caber em cima da peça. */
  async fitTextOnTarget(part, target) {
    const a = this.usableArea(target);
    const b = worldBounds(part);
    const k = Math.min((a.max[0] - a.min[0]) / (b.max[0] - b.min[0]), (a.max[1] - a.min[1]) / (b.max[1] - b.min[1]));
    if (k < 1 && k > 0) {
      const params = { ...part.params, size: Math.max(1, Math.floor(part.params.size * k * 2) / 2) };
      await prepareShape(part.kind, params);
      part.params = params;
      part.mesh = buildShapeMesh(part.kind, params);
    }
  }

  /** Posiciona uma peça nova: em cima da peça selecionada, ou livre na mesa. */
  placeNew(parts, target) {
    const b = unionBounds(parts.map(worldBounds));
    const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2;
    let dx, dy, dz;
    if (target) {
      const t = worldBounds(target);
      const a = this.usableArea(target);
      dx = (a.min[0] + a.max[0]) / 2 - cx;
      dy = (a.min[1] + a.max[1]) / 2 - cy;
      dz = t.max[2] - b.min[2];
    } else {
      dx = -cx;
      dy = -cy;
      dz = -b.min[2];
      const others = this.doc.parts.filter((p) => p.visible && !parts.includes(p));
      if (others.length) {
        const ob = unionBounds(others.map(worldBounds));
        const w = b.max[0] - b.min[0];
        dx = ob.max[0] + 8 + w / 2 - cx;
        dy = (ob.min[1] + ob.max[1]) / 2 - cy;
        if (ob.max[0] + 8 + w > this.doc.bed.w / 2) {
          dx = -cx;
          dy = ob.min[1] - 8 - (b.max[1] - b.min[1]) / 2 - cy;
        }
      }
    }
    for (const p of parts) {
      p.position[0] += dx;
      p.position[1] += dy;
      p.position[2] += dz;
    }
  }

  singleTarget() {
    const sel = this.selected();
    return sel.length === 1 ? sel[0] : null;
  }

  // --- adicionar formas -----------------------------------------------------------
  async newShapePart(kind, overrides = {}, extra = {}) {
    const params = { ...SHAPES[kind].defaults, ...overrides };
    await prepareShape(kind, params);
    const mesh = buildShapeMesh(kind, params);
    return makePart({
      kind, params, mesh,
      name: extra.name || SHAPES[kind].label,
      color: extra.color || this.doc.nextColor(),
    });
  }

  async addShape(kind, overrides = {}, extra = {}) {
    try {
      const target = extra.noTarget ? null : this.singleTarget();
      const onTop = target && ['text', 'heart', 'star', 'polygon'].includes(kind);
      if (onTop && !extra.color) extra = { ...extra, color: this.contrastColor(target.color) };
      const wasEmpty = this.doc.parts.length === 0;
      const part = await this.newShapePart(kind, overrides, extra);
      if (kind === 'text' && onTop) await this.fitTextOnTarget(part, target);
      if (kind === 'ring' && target) {
        // Argola: o furo fica logo fora da lateral esquerda da peça selecionada,
        // e o aro entra na peça para as duas se unirem.
        const t = worldBounds(target);
        const b = worldBounds(part);
        const holeR = part.params.hole / 2;
        part.position[0] += t.min[0] - holeR - (b.min[0] + b.max[0]) / 2;
        part.position[1] += (t.min[1] + t.max[1]) / 2 - (b.min[1] + b.max[1]) / 2;
        part.position[2] += t.min[2] - b.min[2];
      } else {
        this.placeNew([part], onTop ? target : null);
      }
      this.doc.checkpoint();
      this.doc.add(part);
      if (wasEmpty) this.viewport.frame();
      if (target && kind === 'text') toast('Texto colocado em cima da peça selecionada. Edite o texto à direita.', 'info');
      return part;
    } catch (e) {
      console.error(e);
      toast(e.message || 'Não foi possível criar a forma.', 'error');
      return null;
    }
  }

  async addTemplate(id, opts = {}) {
    if (id === 'tag-rect') {
      return this.addShape('tag', { shape: 'rect', w: 50, d: 30, h: 3, r: 5, hole: 'left' }, { name: 'Chaveiro', noTarget: true, color: '#1e88e5' });
    }
    if (id === 'tag-round') {
      return this.addShape('tag', { shape: 'round', w: 40, d: 40, h: 3, hole: 'top' }, { name: 'Chaveiro redondo', noTarget: true, color: '#1e88e5' });
    }
    if (id === 'name') {
      const answer = opts.text ? opts : await nameDialog(fontList());
      if (!answer) return null;
      try {
        const text = await this.newShapePart('text', { text: answer.text, font: answer.font, size: 14, h: 2 }, { name: answer.text, color: '#f4f4f4' });
        this.placeNew([text], null);
        const res = computeOutlineBase([text], { margin: 3, thickness: 3, hole: 'left', holeD: 4.5, fillHoles: true }, worldBounds);
        const { mesh, center } = centerMesh(res.mesh);
        const base = makePart({ name: 'Base do nome', color: '#1e88e5', mesh, position: center });
        text.position[2] += res.thickness;
        const wasEmpty = this.doc.parts.length === 0;
        this.doc.checkpoint();
        this.doc.add([base, text], { select: false });
        this.doc.setSelection([base.id, text.id]);
        if (wasEmpty) this.viewport.frame();
        toast('Pronto! Agora clique em "Unir peças" e escolha alto relevo, faceado ou relevo negativo.', 'ok', 7000);
      } catch (e) {
        console.error(e);
        toast(e.message, 'error');
      }
    }
    return null;
  }

  // --- desenhar ------------------------------------------------------------------
  async drawNew() {
    if (this.drawing) return;
    this.drawing = true;
    try {
      const params = await openSketchEditor({ params: structuredClone(SKETCH_DEFAULTS), key: 'new' });
      if (!params) return;
      const mesh = buildShapeMesh('sketch', params);
      const part = makePart({ kind: 'sketch', params, mesh, name: 'Desenho', color: this.doc.nextColor() });
      rekeyBackground('new', part.id);
      this.placeNew([part], null);
      this.doc.checkpoint();
      this.doc.add(part);
      this.viewport.frame();
      toast('Peça criada! Para mudar o desenho, dê dois cliques nela ou use "Editar desenho".', 'ok', 6000);
    } catch (e) {
      console.error(e);
      toast(e.message || 'Não foi possível criar a peça.', 'error', 6000);
    } finally {
      this.drawing = false;
    }
  }

  async editSketch(part) {
    if (this.drawing) return;
    this.drawing = true;
    try {
      const params = await openSketchEditor({ params: part.params, editing: true, key: part.id });
      if (!params || !this.doc.get(part.id)) return;
      const mesh = buildShapeMesh('sketch', params);
      // Mantém o desenho no mesmo lugar: compensa a mudança do centro da peça.
      const c0 = sketchCenter(part.params), c1 = sketchCenter(params);
      const d = [c1[0] - c0[0], c1[1] - c0[1], c1[2] - c0[2]];
      const e = partMatrix(part).elements;
      this.doc.checkpoint();
      this.keepBottom(part, () => {
        part.params = params;
        part.mesh = mesh;
      });
      part.position[0] += e[0] * d[0] + e[4] * d[1] + e[8] * d[2];
      part.position[1] += e[1] * d[0] + e[5] * d[1] + e[9] * d[2];
      this.doc.emit('params');
    } catch (e) {
      console.error(e);
      toast(e.message || 'Não foi possível atualizar o desenho.', 'error', 6000);
    } finally {
      this.drawing = false;
    }
  }

  /** Cópias em grade (linhas × colunas), centralizadas na mesa. */
  async repeat(parts) {
    parts = parts.filter((p) => p.visible);
    if (!parts.length) return;
    const b = unionBounds(parts.map(worldBounds));
    const w = b.max[0] - b.min[0], d = b.max[1] - b.min[1];
    const o = await repeatDialog({ w, d, bed: this.doc.bed });
    if (!o || o.cols * o.rows < 2) return;
    this.doc.checkpoint();
    const created = [];
    let n = 1;
    for (let r = 0; r < o.rows; r++) {
      for (let c = 0; c < o.cols; c++) {
        if (!r && !c) continue;
        n += 1;
        for (const p of parts) {
          const cp = clonePart(p);
          cp.id = newId();
          cp.name = `${p.name.replace(/ \(\d+\)$/, '')} (${n})`;
          cp.position[0] += c * (w + o.gap);
          cp.position[1] -= r * (d + o.gap);
          created.push(cp);
        }
      }
    }
    const all = [...parts, ...created];
    // Mesa só com estas peças: centraliza tudo. Com outras peças na mesa: as cópias
    // crescem a partir da original, para não ficarem por cima das outras.
    const others = this.doc.parts.filter((p) => p.visible && !parts.includes(p));
    if (!others.length) {
      const ab = unionBounds(all.map(worldBounds));
      const dx = -(ab.min[0] + ab.max[0]) / 2, dy = -(ab.min[1] + ab.max[1]) / 2;
      for (const p of all) {
        p.position[0] += dx;
        p.position[1] += dy;
      }
    }
    this.doc.add(created, { select: false });
    this.doc.setSelection(all.map((p) => p.id));
    this.viewport.frame(all);
    const ab = unionBounds(all.map(worldBounds));
    const out = ab.min[0] < -this.doc.bed.w / 2 - 0.01 || ab.max[0] > this.doc.bed.w / 2 + 0.01 ||
      ab.min[1] < -this.doc.bed.d / 2 - 0.01 || ab.max[1] > this.doc.bed.d / 2 + 0.01;
    if (out) toast(`${n} no total. Atenção: parte das cópias passou da mesa — use "Centralizar" ou mova as peças. (Ctrl+Z desfaz)`, 'warn', 7000);
    else toast(`${n} no total${others.length ? '' : ', centralizados na mesa'}. Para desfazer: Ctrl+Z.`, 'ok', 5000);
  }

  /** "+ Usar minha fonte" no campo de fonte do texto. */
  async loadCustomFont(part) {
    const file = await pickFile('.ttf,.otf,.woff');
    if (!file) return;
    try {
      const id = addCustomFont(file.name, await file.arrayBuffer());
      toast(`Fonte "${customFonts.get(id).label}" adicionada.`, 'ok');
      await this.updateParams(part, { font: id });
    } catch (e) {
      console.error(e);
      toast('Não foi possível ler esta fonte. Use um arquivo .ttf, .otf ou .woff.', 'error', 6000);
    }
  }

  // --- edição de propriedades ----------------------------------------------------
  rename(part, name) {
    name = name.trim() || part.name;
    if (name === part.name) return;
    this.doc.checkpoint();
    part.name = name;
    this.doc.emit('props');
  }

  setColor(parts, color) {
    this.doc.checkpoint();
    for (const p of parts) p.color = color;
    this.doc.emit('props');
  }

  toggleVisible(part) {
    this.doc.checkpoint();
    part.visible = !part.visible;
    if (!part.visible) this.doc.selection = this.doc.selection.filter((id) => id !== part.id);
    this.doc.emit('structure');
  }

  /** Muda parâmetros da forma (texto, cantos, furo...) e reconstrói a malha. */
  async updateParams(part, patch, { live = false } = {}) {
    const params = { ...part.params, ...patch };
    const seq = (this.regenSeq.get(part.id) || 0) + 1;
    this.regenSeq.set(part.id, seq);
    try {
      await prepareShape(part.kind, params);
      if (this.regenSeq.get(part.id) !== seq) return; // outra edição mais nova já está a caminho
      const mesh = buildShapeMesh(part.kind, params);
      if (!live) this.doc.checkpoint();
      this.keepBottom(part, () => {
        part.params = params;
        part.mesh = mesh;
      });
      this.doc.emit('params');
    } catch (e) {
      if (this.regenSeq.get(part.id) !== seq) return;
      toast(e.message || 'Não foi possível atualizar a forma.', 'error');
      this.doc.emit('params');
    }
  }

  setSize(part, axis, value, lock) {
    const size = partSize(part);
    if (!(value > 0) || !(size[axis] > 0)) return;
    const factor = value / size[axis];
    const newSize = lock ? size.map((s) => s * factor) : size.map((s, i) => (i === axis ? value : s));
    this.doc.checkpoint();
    this.keepBottom(part, () => this.applySize(part, newSize));
    this.doc.emit('params');
  }

  /** Aplica um tamanho: formas com cantos arredondados são reconstruídas, as outras usam escala. */
  applySize(part, newSize) {
    const def = SHAPES[part.kind];
    if (part.kind === 'sketch' && part.params && part.params.mode !== 'revolve') {
      // Desenho: a altura muda o parâmetro (bordas continuam certas); largura/profundidade usam escala
      const size = partSize(part);
      const params = { ...part.params, h: Math.max(0.1, newSize[2]) };
      if (Math.abs(params.h - part.params.h) > 1e-9) {
        part.mesh = buildShapeMesh('sketch', params);
        part.params = params;
      }
      part.scale = [
        size[0] > 1e-9 ? part.scale[0] * (newSize[0] / size[0]) : part.scale[0],
        size[1] > 1e-9 ? part.scale[1] * (newSize[1] / size[1]) : part.scale[1],
        part.scale[2] < 0 ? -1 : 1,
      ];
      return;
    }
    if (def?.bakeSize && part.params) {
      const params = { ...part.params };
      def.bakeSize.forEach((k, i) => { params[k] = Math.max(0.01, newSize[i]); });
      part.mesh = buildShapeMesh(part.kind, params);
      part.params = params;
      part.scale = part.scale.map((s) => (s < 0 ? -1 : 1));
    } else {
      const size = partSize(part);
      part.scale = part.scale.map((s, i) => (size[i] > 1e-9 ? s * (newSize[i] / size[i]) : s));
    }
  }

  afterGizmo() {
    // Depois de esticar com as setas, reconstrói formas com cantos arredondados
    for (const part of this.selected()) {
      const def = SHAPES[part.kind];
      const stretched = part.scale.some((s) => Math.abs(Math.abs(s) - 1) > 1e-6);
      if (def?.bakeSize && part.params && stretched) {
        try {
          this.applySize(part, partSize(part));
        } catch (e) {
          toast(e.message, 'error');
        }
      }
    }
    this.doc.emit('params');
  }

  setPos(part, axis, v) {
    this.doc.checkpoint();
    if (axis === 2) part.position[2] += v - worldBounds(part).min[2];
    else part.position[axis] = v;
    this.doc.emit('transform');
  }

  setRot(part, axis, v) {
    this.doc.checkpoint();
    this.keepBottom(part, () => { part.rotation[axis] = v; });
    this.doc.emit('transform');
  }

  // --- ações rápidas ------------------------------------------------------------
  dropToBed(parts) {
    if (!parts.length) return;
    this.doc.checkpoint();
    const minZ = Math.min(...parts.map((p) => worldBounds(p).min[2]));
    if (parts.length === 1) parts[0].position[2] -= minZ;
    else for (const p of parts) p.position[2] -= minZ;
    this.doc.emit('transform');
  }

  centerOnBed(parts) {
    if (!parts.length) return;
    this.doc.checkpoint();
    const b = unionBounds(parts.map(worldBounds));
    const dx = -(b.min[0] + b.max[0]) / 2, dy = -(b.min[1] + b.max[1]) / 2;
    for (const p of parts) { p.position[0] += dx; p.position[1] += dy; }
    this.doc.emit('transform');
  }

  rotate90(parts) {
    this.doc.checkpoint();
    for (const p of parts) this.keepBottom(p, () => { p.rotation[2] = ((p.rotation[2] + 90 + 180) % 360) - 180; });
    this.doc.emit('transform');
  }

  mirror(parts, axis) {
    this.doc.checkpoint();
    for (const p of parts) p.scale[axis] *= -1;
    this.doc.emit('transform');
  }

  duplicate(parts) {
    if (!parts.length) return;
    this.doc.checkpoint();
    const b = unionBounds(parts.map(worldBounds));
    const shift = b.max[0] - b.min[0] + 5;
    const copies = parts.map((p) => {
      const c = clonePart(p);
      c.id = newId();
      c.name = p.name.replace(/ \(cópia( \d+)?\)$/, '') + ' (cópia)';
      c.position[0] += shift;
      return c;
    });
    this.doc.add(copies);
  }

  remove(parts) {
    if (!parts.length) return;
    this.doc.checkpoint();
    this.doc.remove(parts.map((p) => p.id));
  }

  alignCenters(parts) {
    if (parts.length < 2) return;
    this.doc.checkpoint();
    const base = guessBase(parts, worldBounds);
    const t = worldBounds(base);
    const tx = (t.min[0] + t.max[0]) / 2, ty = (t.min[1] + t.max[1]) / 2;
    for (const p of parts) {
      if (p === base) continue;
      const b = worldBounds(p);
      p.position[0] += tx - (b.min[0] + b.max[0]) / 2;
      p.position[1] += ty - (b.min[1] + b.max[1]) / 2;
    }
    this.doc.emit('transform');
  }

  nudge(dx, dy, dz) {
    const parts = this.selected();
    if (!parts.length) return;
    const now = performance.now();
    if (!this.lastNudge || now - this.lastNudge > 800) this.doc.checkpoint();
    this.lastNudge = now;
    for (const p of parts) {
      p.position[0] += dx;
      p.position[1] += dy;
      p.position[2] += dz;
    }
    this.doc.emit('transform');
  }

  selectAll() {
    this.doc.setSelection(this.doc.parts.filter((p) => p.visible).map((p) => p.id));
  }

  undo() {
    if (!this.doc.undo()) toast('Nada para desfazer.', 'info', 1800);
  }

  redo() {
    if (!this.doc.redo()) toast('Nada para refazer.', 'info', 1800);
  }

  setBed(w, d) {
    this.doc.bed = { w, d };
    prefs.set('bed', this.doc.bed);
    this.viewport.setBed(w, d);
  }

  // --- unir e base contornada ------------------------------------------------------
  openJoin() {
    const parts = this.selected().filter((p) => p.visible);
    if (parts.length < 2) {
      toast('Selecione 2 ou mais peças: a base e o logo/texto (segure Shift e clique).', 'info', 5000);
      return;
    }
    this.ui.openJoin(parts);
  }

  async outlineBase(parts) {
    if (!parts.length) return;
    const o = await outlineDialog();
    if (!o) return;
    try {
      const res = computeOutlineBase(parts, o, worldBounds);
      const { mesh, center } = centerMesh(res.mesh);
      const base = makePart({ name: 'Base contornada', color: '#1e88e5', mesh, position: center });
      this.doc.checkpoint();
      for (const p of parts) p.position[2] += res.thickness;
      const idx = Math.min(...parts.map((p) => this.doc.parts.indexOf(p)));
      this.doc.parts.splice(Math.max(0, idx), 0, base);
      this.doc.selection = [base.id, ...parts.map((p) => p.id)];
      this.doc.emit('structure');
      toast('Base criada! Agora clique em "Unir peças" para escolher o tipo de relevo.', 'ok', 6000);
    } catch (e) {
      console.error(e);
      toast(e.message || 'Não foi possível criar a base.', 'error');
    }
  }

  // --- importar ----------------------------------------------------------------
  async importDialog(type) {
    const accept = {
      svg: '.svg,image/svg+xml',
      image: '.png,.jpg,.jpeg,.webp,.bmp,.gif',
      stl: '.stl',
      project: '.modela3d,.json',
      any: '.svg,.png,.jpg,.jpeg,.webp,.stl,.modela3d,.json,.ttf,.otf,.woff',
    }[type];
    const file = await pickFile(accept);
    if (file) await this.importFile(file);
  }

  async importFile(file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    try {
      if (ext === 'svg') return await this.importSVG(file);
      if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'].includes(ext)) return await this.importImage(file);
      if (ext === 'stl') return await this.importSTL(file);
      if (ext === 'modela3d' || ext === 'json') return await this.openProjectFile(file);
      if (['ttf', 'otf', 'woff'].includes(ext)) {
        const id = addCustomFont(file.name, await file.arrayBuffer());
        toast(`Fonte "${customFonts.get(id).label}" adicionada. Ela aparece na lista de fontes do texto.`, 'ok');
        const t = this.singleTarget();
        if (t?.kind === 'text') await this.updateParams(t, { font: id });
        else this.ui?.props.render();
        return;
      }
      toast('Formato não suportado: .' + ext, 'error');
    } catch (e) {
      console.error(e);
      toast(e.message || 'Não foi possível importar o arquivo.', 'error', 6000);
    }
  }

  /** Largura sugerida para um logo: cabe dentro da peça selecionada. */
  fitWidth(target, aspect) {
    if (!target) return { width: 40, fitted: false };
    const a = this.usableArea(target);
    const w = Math.min(a.max[0] - a.min[0], (a.max[1] - a.min[1]) / Math.max(aspect, 1e-6));
    return { width: Math.max(2, Math.round(w * 10) / 10), fitted: true };
  }

  async importSVG(file) {
    const text = await file.text();
    const parsed = parseSVG(text);
    if (!parsed.items.length) throw new Error('Este SVG não tem áreas preenchidas. Converta os contornos em preenchimento no programa de desenho.');
    const target = this.singleTarget();
    let aspect = 1;
    try {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const it of parsed.items) for (const c of it.contours) for (const [x, y] of c) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      aspect = (maxY - minY) / (maxX - minX);
    } catch (_) { /* ignora */ }
    const fit = this.fitWidth(target, aspect);
    const o = await svgImportDialog(text, parsed, { width: fit.width, thickness: 2, fitted: fit.fitted });
    if (!o) return;
    const results = svgToMeshes(parsed, o);
    const baseName = file.name.replace(/\.svg$/i, '');
    const parts = results.map((r, i) =>
      makePart({
        name: results.length > 1 ? `${baseName} (cor ${i + 1})` : baseName,
        color: r.color,
        mesh: r.mesh,
        position: r.center,
      })
    );
    this.placeNew(parts, target);
    this.doc.checkpoint();
    this.doc.add(parts);
    toast(target ? 'Logo colocado em cima da peça selecionada.' : 'Logo importado.', 'ok');
  }

  async importImage(file) {
    const img = await loadImage(file);
    const target = this.singleTarget();
    const fit = this.fitWidth(target, img.h / img.w);
    const o = await imageImportDialog(img, { width: fit.width, thickness: 2 });
    if (!o) return;
    const mesh = imageToMesh(img, o.mask, o);
    const part = makePart({ name: file.name.replace(/\.[^.]+$/, ''), color: this.doc.nextColor(), mesh });
    this.placeNew([part], target);
    this.doc.checkpoint();
    this.doc.add(part);
    toast(target ? 'Logo colocado em cima da peça selecionada.' : 'Logo importado.', 'ok');
  }

  async importSTL(file) {
    const { mesh, solid } = parseSTL(await file.arrayBuffer());
    const part = makePart({ name: file.name.replace(/\.stl$/i, ''), color: this.doc.nextColor(), mesh });
    this.placeNew([part], null);
    this.doc.checkpoint();
    this.doc.add(part);
    this.viewport.frame();
    if (!solid) toast('Atenção: este STL tem falhas na malha. Ele pode ser exportado, mas talvez não funcione em "Unir peças".', 'warn', 7000);
  }

  // --- projeto -------------------------------------------------------------------
  async newProject() {
    if (this.doc.parts.length) {
      const ok = await confirmDialog('Novo projeto', 'Começar um projeto novo? As peças atuais serão apagadas. (Se quiser guardar, clique em Salvar antes.)', 'Começar do zero', true);
      if (!ok) return;
    }
    this.doc.reset();
    this.setName('meu-chaveiro');
    this.viewport.frame();
  }

  setName(name) {
    this.name = (name || '').trim() || 'meu-chaveiro';
    prefs.set('projectName', this.name);
    if (this.ui) this.ui.nameInput.value = this.name;
  }

  fileBase() {
    return this.name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'modela3d';
  }

  saveProject() {
    const json = serializeProject(this.doc);
    download(new Blob([json], { type: 'application/json' }), this.fileBase() + '.modela3d');
    toast('Projeto salvo na pasta de downloads.', 'ok');
  }

  async openProjectFile(file) {
    const data = deserializeProject(await file.text());
    if (this.doc.parts.length) {
      const ok = await confirmDialog('Abrir projeto', 'Abrir este projeto vai substituir as peças atuais. Continuar?', 'Abrir');
      if (!ok) return;
    }
    this.loadProjectData(data);
    this.setName(file.name.replace(/\.(modela3d|json)$/i, ''));
    toast('Projeto aberto.', 'ok');
  }

  loadProjectData(data) {
    for (const [id, f] of Object.entries(data.fonts || {})) {
      if (!customFonts.has(id)) {
        try { addCustomFont(f.label + '.ttf', f.data); } catch (_) { /* fonte inválida */ }
      }
    }
    this.doc.reset();
    if (data.bed) {
      this.setBed(data.bed.w, data.bed.d);
      this.ui?.syncBed();
    }
    this.doc.add(data.parts, { select: false });
    this.viewport.frame();
  }

  async export(kind) {
    const parts = this.doc.parts.filter((p) => p.visible);
    if (!parts.length) {
      toast('Não há peças visíveis para exportar.', 'info');
      return;
    }
    try {
      document.body.classList.add('busy');
      await new Promise((r) => setTimeout(r, 30));
      const base = this.fileBase();
      if (kind === 'stl') download(exportSTLSingle(parts), base + '.stl');
      else if (kind === 'stl-zip') download(await exportSTLPerColor(parts, base), base + '-cores.zip');
      else download(export3MF(parts, base), base + '.3mf');
      const colors = new Set(parts.map((p) => p.color.toLowerCase())).size;
      toast(
        kind === 'stl'
          ? 'STL exportado (pasta de downloads).'
          : `Exportado com ${colors} cor(es). No fatiador, escolha o filamento de cada parte.`,
        'ok', 6000
      );
    } catch (e) {
      console.error(e);
      toast('Erro ao exportar: ' + (e.message || e), 'error');
    } finally {
      document.body.classList.remove('busy');
    }
  }

  // --- salvamento automático ----------------------------------------------------------
  scheduleAutosave() {
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => this.autosave(), 1500);
  }

  async autosave() {
    try {
      const fontsUsed = new Set(this.doc.parts.filter((p) => p.kind === 'text').map((p) => p.params?.font));
      const fonts = {};
      for (const [id, f] of customFonts) if (fontsUsed.has(id)) fonts[id] = { label: f.label, data: f.data };
      await store.put('autosave', {
        version: 1,
        bed: this.doc.bed,
        fonts,
        parts: this.doc.parts.map((p) => ({ ...p, params: p.params ? structuredClone(p.params) : null })),
      });
    } catch (e) {
      console.warn('Salvamento automático falhou', e);
    }
  }

  async restoreAutosave() {
    try {
      const data = await store.get('autosave');
      if (!data || !data.parts?.length) return false;
      this.loadProjectData({ ...data, parts: data.parts.map((p) => makePart(p)) });
      return true;
    } catch (e) {
      console.warn('Não foi possível recuperar o projeto anterior', e);
      return false;
    }
  }
}
