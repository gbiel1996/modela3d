// Editor de desenho 2D. Desenhe o contorno da peça com linhas, curvas,
// retângulos, círculos e polígonos — com medidas exatas em mm — e marque formas
// como "furo". No fim o desenho vira peça 3D (dar altura ou girar em volta do eixo).
import { el, icon, fmt, numField, toast, pickFile, confirmDialog } from './dom.js';
import { scope } from './kernel.js';
import { SKETCH_DEFAULTS, shapeOutline, flattenPath, keyPoints, sketchRegion, newShapeId, signedArea } from './sketch.js';
import { prefs } from './store.js';

const NS = 'http://www.w3.org/2000/svg';
function S(tag, attrs = {}, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

const DEG = Math.PI / 180;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const rot = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

function pointInPoly([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function distToPolyline(p, poly, closed) {
  let d = Infinity;
  const n = poly.length;
  for (let i = 0; i < n - 1; i++) d = Math.min(d, distToSeg(p, poly[i], poly[i + 1]));
  if (closed && n > 2) d = Math.min(d, distToSeg(p, poly[n - 1], poly[0]));
  return d;
}

/** Cantos da caixa (sem arredondar) de um retângulo ou oval, já girados. */
function corners(sh) {
  const a = (sh.a || 0) * DEG;
  return [[-sh.w / 2, -sh.h / 2], [sh.w / 2, -sh.h / 2], [sh.w / 2, sh.h / 2], [-sh.w / 2, sh.h / 2]].map(([x, y]) => {
    const [X, Y] = rot(x, y, a);
    return [X + sh.x, Y + sh.y];
  });
}

function moveShape(sh, orig, dx, dy) {
  if (sh.type === 'path') sh.pts = orig.pts.map((p) => ({ ...p, x: r4(p.x + dx), y: r4(p.y + dy) }));
  else {
    sh.x = r4(orig.x + dx);
    sh.y = r4(orig.y + dy);
  }
}

function mirrorShape(sh, axisX) {
  if (sh.type === 'path') {
    sh.pts = sh.pts.map((p) => ({ ...p, x: r4(2 * axisX - p.x) })).reverse();
  } else {
    sh.x = r4(2 * axisX - sh.x);
    sh.a = r4(-(sh.a || 0));
  }
}

const TOOLS = [
  { id: 'select', label: 'Selecionar', key: 'v', icon: 'pointer', hint: 'Clique numa forma para selecionar e arraste para mover. Arraste os quadradinhos para mudar o tamanho ou os pontos.' },
  { id: 'line', label: 'Linha', key: 'l', icon: 'line', hint: 'Clique para marcar os pontos. Medida exata: digite o comprimento + Enter (25), com ângulo (25<90) ou um ponto X;Y (10;5). Clique no primeiro ponto ou Enter para fechar.' },
  { id: 'curve', label: 'Curva', key: 'c', icon: 'curve', hint: 'Clique para marcar os pontos: a linha passa suave por eles. Clique no primeiro ponto ou aperte Enter para fechar.' },
  { id: 'rect', label: 'Retângulo', key: 'r', icon: 'rect', hint: 'Arraste de um canto ao outro (Shift = quadrado). Um clique só cria um quadrado de 20 mm.' },
  { id: 'ellipse', label: 'Círculo', key: 'o', icon: 'circle', hint: 'Arraste do centro para fora. Um clique só cria um círculo de 20 mm.' },
  { id: 'polygon', label: 'Polígono', key: 'p', icon: 'polygon', hint: 'Arraste do centro para fora. Depois escolha o número de lados à direita.' },
];

const TYPE_LABEL = { rect: 'Retângulo', ellipse: 'Círculo / oval', polygon: 'Polígono', path: 'Linha / curva' };

// Imagem de fundo de cada desenho (só para guiar; fica na memória desta sessão).
const backgrounds = new Map();
export function rekeyBackground(from, to) {
  if (backgrounds.has(from)) {
    backgrounds.set(to, backgrounds.get(from));
    backgrounds.delete(from);
  }
}

/** Abre o editor. Devolve os parâmetros da peça desenhada, ou null se cancelar. */
export function openSketchEditor(opts) {
  return new Promise((resolve) => new SketchEditor(opts, resolve));
}

class SketchEditor {
  constructor({ params, editing = false, key = 'new' }, resolve) {
    this.resolve = resolve;
    this.key = key;
    this.editing = editing;
    const base = { ...structuredClone(SKETCH_DEFAULTS), ...structuredClone(params || {}) };
    this.shapes = base.sketch?.shapes || [];
    delete base.sketch;
    this.opts = base;
    this.initial = JSON.stringify({ s: this.shapes, o: this.opts });
    this.sel = new Set();
    this.vsel = -1;
    this.tool = 'select';
    this.holeMode = false;
    this.snapOn = prefs.get('sketchSnap', true);
    this.grid = prefs.get('sketchGrid', 1);
    this.view = { cx: 0, cy: 0, k: 6 };
    this.undoStack = [];
    this.redoStack = [];
    this.draft = null;
    this.drag = null;
    this.hover = null;
    this.cursor = null;
    this.target = null;
    this.snapMark = null;
    this.typed = '';
    this.region = null;
    this.regionDirty = true;
    this.bg = backgrounds.get(key) || null;
    this.build();
    this.fit();
    this.setTool('select');
    this.renderSide();
  }

  // --- montagem da janela ---------------------------------------------------------
  build() {
    const dlg = (this.dlg = el('dialog', { class: 'sketch-dlg', 'aria-label': 'Desenhar peça' }));
    this.svg = S('svg', { tabindex: '-1', role: 'img', 'aria-label': 'Área de desenho' });
    this.statusEl = el('div', { class: 'sk-status' });
    this.lenEl = el('div', { class: 'sk-len', hidden: true });
    this.canvasBox = el('div', { class: 'sk-canvas' }, this.svg, this.statusEl, this.lenEl);
    this.hintEl = el('div', { class: 'sk-hint' });

    this.toolBtns = new Map();
    const tools = el('div', { class: 'sk-tools', role: 'toolbar', 'aria-label': 'Ferramentas de desenho', 'aria-orientation': 'vertical' });
    for (const t of TOOLS) {
      const b = el('button', { class: 'sk-tool', title: `${t.label} (${t.key.toUpperCase()})`, onclick: () => this.setTool(t.id) }, icon(t.icon), el('span', {}, t.label));
      this.toolBtns.set(t.id, b);
      tools.append(b);
    }
    this.holeBtn = el('button', {
      class: 'sk-tool', title: 'Modo furo (H): as próximas formas que você desenhar viram furo', 'aria-pressed': 'false',
      onclick: () => this.setHoleMode(!this.holeMode),
    }, icon('hole'), el('span', {}, 'Furo'));
    this.undoBtn = el('button', { class: 'sk-tool', title: 'Desfazer (Ctrl+Z)', onclick: () => this.undo() }, icon('undo'), el('span', {}, 'Desfazer'));
    this.redoBtn = el('button', { class: 'sk-tool', title: 'Refazer (Ctrl+Y)', onclick: () => this.redo() }, icon('redo'), el('span', {}, 'Refazer'));
    tools.append(
      el('div', { class: 'sk-sep' }),
      this.holeBtn,
      el('div', { class: 'sk-sep' }),
      this.undoBtn,
      this.redoBtn,
      el('button', { class: 'sk-tool', title: 'Ver o desenho todo (F)', onclick: () => { this.fit(); this.render(); } }, icon('frame'), el('span', {}, 'Ver tudo'))
    );

    this.side = el('div', { class: 'sk-side' });
    dlg.append(
      el('div', { class: 'sk' },
        el('header', { class: 'sk-top' },
          el('h2', {}, icon('pen'), this.editing ? 'Editar desenho' : 'Desenhar peça'),
          this.hintEl,
          el('button', { class: 'btn', onclick: () => this.cancel() }, 'Cancelar'),
          el('button', { class: 'btn primary', onclick: () => this.finish() }, icon('check'), this.editing ? 'Aplicar' : 'Criar peça 3D')
        ),
        tools,
        this.canvasBox,
        this.side
      )
    );
    // Esc é tratado no keydown (cancela o desenho atual em vez de fechar a janela)
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    // Se o navegador fechar a janela sozinho (ex.: Esc várias vezes), abre de novo
    // para não perder o desenho.
    dlg.addEventListener('close', () => {
      if (!this.closing && dlg.isConnected) dlg.showModal();
    });
    // Teclas: escuta a janela toda (o foco pode ir para fora quando o painel é redesenhado),
    // menos quando outra janela (ex.: confirmação) está aberta por cima.
    this.keyDown = (e) => {
      if (document.querySelector('dialog.modal[open]')) return;
      this.onKey(e);
    };
    this.keyUp = (e) => { if (e.key === ' ') this.spaceDown = false; };
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp);
    document.body.append(dlg);
    // avisos aparecem por cima da janela
    this.toastHost = document.getElementById('toasts');
    if (this.toastHost) dlg.append(this.toastHost);
    dlg.showModal();
    this.bindPointer();
    this.ro = new ResizeObserver(() => this.render());
    this.ro.observe(this.canvasBox);
  }

  // --- estado ---------------------------------------------------------------------
  selShapes() {
    return this.shapes.filter((s) => this.sel.has(s.id));
  }

  snapshot() {
    return JSON.stringify(this.shapes);
  }

  /** Depois de uma mudança: guarda o "antes" para desfazer e redesenha. */
  changed(before, { side = true } = {}) {
    if (before !== undefined && before !== this.snapshot()) {
      this.undoStack.push(before);
      if (this.undoStack.length > 150) this.undoStack.shift();
      this.redoStack = [];
    }
    this.regionDirty = true;
    this.render();
    if (side) this.renderSide();
  }

  edit(fn) {
    const before = this.snapshot();
    fn();
    this.changed(before);
  }

  cleanSel() {
    const ids = new Set(this.shapes.map((s) => s.id));
    for (const id of [...this.sel]) if (!ids.has(id)) this.sel.delete(id);
    this.vsel = -1;
  }

  undo() {
    if (this.draft) {
      this.draft = null;
      this.typed = '';
      this.render();
      return;
    }
    if (!this.undoStack.length) return;
    this.redoStack.push(this.snapshot());
    this.shapes = JSON.parse(this.undoStack.pop());
    this.cleanSel();
    this.changed();
  }

  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(this.snapshot());
    this.shapes = JSON.parse(this.redoStack.pop());
    this.cleanSel();
    this.changed();
  }

  setTool(id) {
    if (this.draft && id !== this.tool) this.finishDraft();
    this.tool = id;
    for (const [k, b] of this.toolBtns) {
      b.classList.toggle('on', k === id);
      b.setAttribute('aria-pressed', String(k === id));
    }
    this.canvasBox.classList.toggle('select', id === 'select');
    this.snapMark = null;
    this.target = null;
    this.updateHint();
    this.render();
  }

  setHoleMode(on) {
    this.holeMode = on;
    this.holeBtn.classList.toggle('hole-on', on);
    this.holeBtn.setAttribute('aria-pressed', String(on));
    this.updateHint();
  }

  updateHint() {
    const t = TOOLS.find((x) => x.id === this.tool);
    let h = t.hint;
    if (this.tool !== 'select' && this.holeMode) h = 'FURO ligado: ' + h;
    if (this.opts.mode === 'revolve' && this.tool !== 'select') h += ' Para girar, desenhe metade do perfil à direita do eixo azul.';
    this.hintEl.textContent = h;
    this.hintEl.title = h;
  }

  // --- coordenadas ------------------------------------------------------------------
  sx(x) {
    return this.W / 2 + (x - this.view.cx) * this.view.k;
  }

  sy(y) {
    return this.H / 2 - (y - this.view.cy) * this.view.k;
  }

  world(e) {
    const r = this.svg.getBoundingClientRect();
    return [this.view.cx + (e.clientX - r.left - r.width / 2) / this.view.k, this.view.cy - (e.clientY - r.top - r.height / 2) / this.view.k];
  }

  measure() {
    this.W = this.canvasBox.clientWidth || 800;
    this.H = this.canvasBox.clientHeight || 600;
  }

  fit() {
    this.measure();
    const pts = [];
    for (const sh of this.shapes) pts.push(...shapeOutline(sh));
    if (this.bg) {
      const b = this.bg;
      pts.push([b.x - b.w / 2, b.y - b.h / 2], [b.x + b.w / 2, b.y + b.h / 2]);
    }
    if (!pts.length) {
      this.view = { cx: 0, cy: 0, k: Math.max(1, Math.min(this.W, this.H) / 110) };
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const w = Math.max(10, maxX - minX), h = Math.max(10, maxY - minY);
    const k = Math.min((this.W - 90) / w, (this.H - 90) / h);
    this.view = { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, k: Math.max(0.2, Math.min(200, k)) };
  }

  // --- encaixe (snap) --------------------------------------------------------------
  /** Encaixa em pontos das formas (cantos, centros, pontos) ou na grade. */
  snapPoint(p, { e = null, exclude = null } = {}) {
    this.snapMark = null;
    if (!this.snapOn || e?.altKey) return [r4(p[0]), r4(p[1])];
    const tol = 9 / this.view.k;
    let best = null, bd = tol;
    const consider = (q) => {
      const d = dist(p, q);
      if (d < bd) { bd = d; best = q; }
    };
    consider([0, 0]);
    for (const sh of this.shapes) {
      if (exclude && sh === exclude.shape && exclude.all) continue;
      keyPoints(sh).forEach((q, i) => {
        if (exclude && sh === exclude.shape && i === exclude.index) return;
        consider(q);
      });
    }
    if (this.draft) for (const q of this.draft.pts) consider([q.x, q.y]);
    if (best) {
      this.snapMark = best;
      return [r4(best[0]), r4(best[1])];
    }
    const g = this.grid;
    return [r4(Math.round(p[0] / g) * g), r4(Math.round(p[1] / g) * g)];
  }

  /** Ponto onde o próximo clique da linha/curva vai cair. */
  draftTarget(raw, e) {
    const dr = this.draft;
    if (dr && dr.pts.length && e?.shiftKey) {
      // Shift: ângulos de 15 em 15 graus
      const last = dr.pts[dr.pts.length - 1];
      const dx = raw[0] - last.x, dy = raw[1] - last.y;
      const ang = Math.round(Math.atan2(dy, dx) / (15 * DEG)) * 15 * DEG;
      let len = Math.hypot(dx, dy);
      if (this.snapOn && !e.altKey) len = Math.round(len / this.grid) * this.grid;
      this.snapMark = null;
      return [r4(last.x + Math.cos(ang) * len), r4(last.y + Math.sin(ang) * len)];
    }
    if (dr && dr.pts.length >= 3) {
      const f = dr.pts[0];
      if (dist(raw, [f.x, f.y]) * this.view.k < 11) {
        this.snapMark = [f.x, f.y];
        return [f.x, f.y];
      }
    }
    return this.snapPoint(raw, { e });
  }

  // --- acertar o clique -------------------------------------------------------------
  handles() {
    const list = [];
    const sel = this.selShapes();
    if (sel.length !== 1 || this.tool !== 'select') return list;
    const sh = sel[0];
    if (sh.type === 'path') {
      sh.pts.forEach((p, i) => list.push({ kind: 'vertex', shape: sh, index: i, x: p.x, y: p.y }));
      const n = sh.pts.length, segs = sh.closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const a = sh.pts[i], b = sh.pts[(i + 1) % n];
        if (Math.hypot(b.x - a.x, b.y - a.y) * this.view.k < 24) continue;
        list.push({ kind: 'mid', shape: sh, index: i, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      }
    } else if (sh.type === 'polygon') {
      const a = (90 + (sh.a || 0)) * DEG;
      list.push({ kind: 'radius', shape: sh, x: sh.x + (Math.cos(a) * sh.d) / 2, y: sh.y + (Math.sin(a) * sh.d) / 2 });
    } else {
      corners(sh).forEach(([x, y], i) => list.push({ kind: 'corner', shape: sh, index: i, x, y }));
    }
    return list;
  }

  hitHandle(p) {
    const tol = 8 / this.view.k;
    let best = null, bd = tol;
    for (const h of this.handles()) {
      const d = dist(p, [h.x, h.y]) + (h.kind === 'mid' ? 0.5 / this.view.k : 0);
      if (d <= bd) { bd = d; best = h; }
    }
    return best;
  }

  hitShape(p) {
    const tol = 6 / this.view.k;
    for (let i = this.shapes.length - 1; i >= 0; i--) {
      const sh = this.shapes[i];
      const o = shapeOutline(sh);
      const closed = sh.type !== 'path' || sh.closed;
      const extra = sh.type === 'path' && !sh.closed ? (sh.t || 2) / 2 : 0;
      if (o.length > 1 && distToPolyline(p, o, closed) <= tol + extra) return sh;
    }
    // dentro: a menor forma que contém o ponto (assim dá para pegar um furo dentro da peça)
    let best = null, ba = Infinity;
    for (const sh of this.shapes) {
      if (sh.type === 'path' && !sh.closed) continue;
      const o = shapeOutline(sh);
      if (o.length >= 3 && pointInPoly(p, o)) {
        const a = Math.abs(signedArea(o));
        if (a < ba) { ba = a; best = sh; }
      }
    }
    return best;
  }

  // --- mouse --------------------------------------------------------------------------
  bindPointer() {
    const svg = this.svg;
    svg.addEventListener('contextmenu', (e) => e.preventDefault());
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const before = this.world(e);
      const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      this.view.k = Math.min(400, Math.max(0.2, this.view.k * f));
      const after = this.world(e);
      this.view.cx += before[0] - after[0];
      this.view.cy += before[1] - after[1];
      this.render();
    }, { passive: false });
    svg.addEventListener('pointerdown', (e) => this.onDown(e));
    svg.addEventListener('pointermove', (e) => this.onMove(e));
    svg.addEventListener('pointerup', (e) => this.onUp(e));
    svg.addEventListener('pointercancel', (e) => this.onUp(e));
    svg.addEventListener('dblclick', (e) => this.onDbl(e));
    svg.addEventListener('pointerleave', () => {
      if (this.drag) return;
      this.cursor = null;
      this.target = null;
      this.hover = null;
      this.snapMark = null;
      this.status(null);
      this.render();
    });
  }

  onDown(e) {
    this.svg.focus({ preventScroll: true });
    if (e.button === 1 || e.button === 2 || (e.button === 0 && this.spaceDown)) {
      this.drag = { type: 'pan', x: e.clientX, y: e.clientY, cx: this.view.cx, cy: this.view.cy };
      this.svg.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const raw = this.world(e);
    this.svg.setPointerCapture(e.pointerId);

    if (this.tool === 'line' || this.tool === 'curve') {
      this.addDraftPoint(raw, e);
      return;
    }
    if (this.tool === 'rect' || this.tool === 'ellipse' || this.tool === 'polygon') {
      const p = this.snapPoint(raw, { e });
      this.drag = { type: 'create', start: p, cur: p, moved: false, shift: e.shiftKey, sx: e.clientX, sy: e.clientY };
      this.render();
      return;
    }
    // ferramenta Selecionar
    const h = this.hitHandle(raw);
    if (h) {
      this.startHandleDrag(h, e);
      return;
    }
    const sh = this.hitShape(raw);
    if (sh) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        if (this.sel.has(sh.id)) this.sel.delete(sh.id);
        else this.sel.add(sh.id);
        this.vsel = -1;
        this.renderSide();
        this.render();
        return;
      }
      if (!this.sel.has(sh.id)) {
        this.sel = new Set([sh.id]);
        this.vsel = -1;
        this.renderSide();
      }
      this.drag = {
        type: 'move', shapeId: sh.id, start: raw, before: this.snapshot(),
        orig: this.selShapes().map((s) => structuredClone(s)), moved: false, sx: e.clientX, sy: e.clientY,
      };
      this.render();
      return;
    }
    if (!e.shiftKey) {
      this.sel.clear();
      this.vsel = -1;
      this.renderSide();
    }
    this.drag = { type: 'marquee', start: raw, cur: raw, moved: false, sx: e.clientX, sy: e.clientY };
    this.render();
  }

  onMove(e) {
    const raw = this.world(e);
    this.cursor = raw;
    this.cursorPx = [e.clientX, e.clientY];
    const d = this.drag;
    if (d?.type === 'pan') {
      this.view.cx = d.cx - (e.clientX - d.x) / this.view.k;
      this.view.cy = d.cy + (e.clientY - d.y) / this.view.k;
      this.render();
      return;
    }
    if (d && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 3) d.moved = true;
    if (d?.type === 'create') {
      d.cur = this.snapPoint(raw, { e });
      d.shift = e.shiftKey;
      const sh = this.shapeFromDrag(d);
      this.status(d.cur, sh ? this.sizeText(sh) : '');
      this.render();
      return;
    }
    if (d?.type === 'move') {
      if (!d.moved) return;
      let dx = raw[0] - d.start[0], dy = raw[1] - d.start[1];
      if (this.snapOn && !e.altKey) {
        dx = Math.round(dx / this.grid) * this.grid;
        dy = Math.round(dy / this.grid) * this.grid;
      }
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      this.selShapes().forEach((s, i) => moveShape(s, d.orig[i], dx, dy));
      this.regionDirty = true;
      this.status(raw, `movendo ${fmt(dx, 2)} ; ${fmt(dy, 2)} mm`);
      this.render();
      return;
    }
    if (d?.type === 'handle') {
      if (d.moved) this.dragHandle(d, raw, e);
      return;
    }
    if (d?.type === 'marquee') {
      d.cur = raw;
      this.render();
      return;
    }
    // só passando o mouse
    if (this.tool === 'select') {
      this.snapMark = null;
      const h = this.hitHandle(raw);
      const sh = h ? null : this.hitShape(raw);
      this.svg.style.cursor = h ? 'grab' : sh ? 'move' : '';
      const id = sh?.id || null;
      if (id !== this.hover) {
        this.hover = id;
        this.render();
      }
      this.status(raw);
      return;
    }
    this.svg.style.cursor = '';
    this.target = this.tool === 'line' || this.tool === 'curve' ? this.draftTarget(raw, e) : this.snapPoint(raw, { e });
    this.status(this.target);
    this.render();
  }

  onUp(e) {
    const d = this.drag;
    this.drag = null;
    try { this.svg.releasePointerCapture(e.pointerId); } catch (_) { /* ok */ }
    if (!d) return;
    if (d.type === 'create') {
      this.createFromDrag(d);
    } else if (d.type === 'move') {
      if (d.moved) this.changed(d.before);
      else if (this.sel.size > 1 && !e.shiftKey) {
        this.sel = new Set([d.shapeId]);
        this.renderSide();
      }
    } else if (d.type === 'handle') {
      this.changed(d.before);
    } else if (d.type === 'marquee' && d.moved) {
      const x0 = Math.min(d.start[0], d.cur[0]), x1 = Math.max(d.start[0], d.cur[0]);
      const y0 = Math.min(d.start[1], d.cur[1]), y1 = Math.max(d.start[1], d.cur[1]);
      for (const sh of this.shapes) {
        const o = shapeOutline(sh);
        if (o.length && o.every(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) this.sel.add(sh.id);
      }
      this.vsel = -1;
      this.renderSide();
    }
    this.render();
  }

  onDbl(e) {
    if (this.tool === 'line' || this.tool === 'curve') {
      if (this.draft) this.finishDraft();
      return;
    }
    if (this.tool !== 'select') return;
    // duplo clique numa linha: cria um ponto novo ali
    const p = this.world(e);
    const sel = this.selShapes();
    const sh = sel.length === 1 && sel[0].type === 'path' ? sel[0] : null;
    if (!sh) return;
    const n = sh.pts.length, segs = sh.closed ? n : n - 1;
    let best = -1, bd = 8 / this.view.k;
    for (let i = 0; i < segs; i++) {
      const a = sh.pts[i], b = sh.pts[(i + 1) % n];
      const dd = distToSeg(p, [a.x, a.y], [b.x, b.y]);
      if (dd < bd) { bd = dd; best = i; }
    }
    if (best < 0) return;
    this.edit(() => {
      const a = sh.pts[best], b = sh.pts[(best + 1) % n];
      sh.pts.splice(best + 1, 0, { x: r4(p[0]), y: r4(p[1]), s: a.s && b.s });
      this.vsel = best + 1;
    });
  }

  // --- criar formas -------------------------------------------------------------------
  shapeFromDrag(d) {
    let [x0, y0] = d.start;
    let [x1, y1] = d.cur;
    const tiny = !d.moved;
    const base = { id: newShapeId(), hole: this.holeMode };
    if (this.tool === 'rect') {
      if (tiny) return { ...base, type: 'rect', x: x0, y: y0, w: 20, h: 20, r: 0, a: 0 };
      let w = x1 - x0, h = y1 - y0;
      if (d.shift) {
        const s = Math.max(Math.abs(w), Math.abs(h));
        w = Math.sign(w || 1) * s;
        h = Math.sign(h || 1) * s;
      }
      if (Math.abs(w) < 0.2 || Math.abs(h) < 0.2) return null;
      return { ...base, type: 'rect', x: r4(x0 + w / 2), y: r4(y0 + h / 2), w: r4(Math.abs(w)), h: r4(Math.abs(h)), r: 0, a: 0 };
    }
    const R = dist([x0, y0], [x1, y1]);
    if (this.tool === 'ellipse') {
      if (tiny) return { ...base, type: 'ellipse', x: x0, y: y0, w: 20, h: 20, a: 0 };
      if (R < 0.1) return null;
      return { ...base, type: 'ellipse', x: x0, y: y0, w: r4(2 * R), h: r4(2 * R), a: 0 };
    }
    if (this.tool === 'polygon') {
      if (tiny) return { ...base, type: 'polygon', x: x0, y: y0, d: 20, n: 6, a: 0 };
      if (R < 0.1) return null;
      let a = Math.atan2(y1 - y0, x1 - x0) / DEG - 90;
      a = this.snapOn ? Math.round(a / 15) * 15 : Math.round(a);
      return { ...base, type: 'polygon', x: x0, y: y0, d: r4(2 * R), n: 6, a: ((a + 540) % 360) - 180 };
    }
    return null;
  }

  createFromDrag(d) {
    const sh = this.shapeFromDrag(d);
    if (!sh) return;
    const before = this.snapshot();
    this.shapes.push(sh);
    this.sel = new Set([sh.id]);
    this.vsel = -1;
    this.setTool('select');
    this.changed(before);
  }

  addDraftPoint(raw, e) {
    const p = this.draftTarget(raw, e);
    if (!this.draft) this.draft = { smooth: this.tool === 'curve', hole: this.holeMode, pts: [] };
    const dr = this.draft;
    if (dr.pts.length >= 3) {
      const f = dr.pts[0];
      if (dist(p, [f.x, f.y]) < 1e-6) {
        this.finishDraft(true);
        return;
      }
    }
    const last = dr.pts[dr.pts.length - 1];
    if (last && dist(p, [last.x, last.y]) * this.view.k < 3) return; // clique repetido (duplo clique)
    dr.pts.push({ x: r4(p[0]), y: r4(p[1]), s: dr.smooth });
    this.typed = '';
    this.render();
  }

  /** Termina a linha/curva. close: true/false, ou automático (3+ pontos fecha). */
  finishDraft(close = null) {
    const dr = this.draft;
    this.draft = null;
    this.typed = '';
    if (!dr || dr.pts.length < 2) {
      this.render();
      return;
    }
    const closed = close ?? dr.pts.length >= 3;
    const before = this.snapshot();
    const sh = { id: newShapeId(), type: 'path', pts: dr.pts, closed, t: 2, hole: dr.hole };
    this.shapes.push(sh);
    this.sel = new Set([sh.id]);
    this.vsel = -1;
    this.setTool('select');
    this.changed(before);
    if (!closed) toast('Linha aberta: ela vira um "fio" com a espessura escolhida à direita.', 'info', 5000);
  }

  /** Aplica a medida digitada: "25" (na direção do mouse), "25<90" (ângulo) ou "10;5" (ponto exato). */
  applyTyped() {
    const txt = this.typed.replace(/,/g, '.').trim();
    this.typed = '';
    if (txt.includes(';')) {
      const [x, y] = txt.split(';').map(parseFloat);
      if (!isFinite(x) || !isFinite(y)) {
        toast('Para um ponto exato digite X;Y — por exemplo 10;5', 'info');
        this.render();
        return;
      }
      if (!this.draft) this.draft = { smooth: this.tool === 'curve', hole: this.holeMode, pts: [] };
      this.draft.pts.push({ x: r4(x), y: r4(y), s: this.draft.smooth });
      this.render();
      return;
    }
    const dr = this.draft;
    if (!dr || !dr.pts.length) {
      toast('Clique o primeiro ponto (ou digite X;Y e Enter) antes de digitar o comprimento.', 'info', 5000);
      this.render();
      return;
    }
    const [lenTxt, angTxt] = txt.split('<');
    const len = parseFloat(lenTxt);
    if (!(len > 0)) {
      toast('Digite o comprimento em mm, ex.: 25 (ou 25<90 para escolher o ângulo).', 'info', 5000);
      this.render();
      return;
    }
    const last = dr.pts[dr.pts.length - 1];
    let ang;
    if (angTxt !== undefined && angTxt.trim() !== '') ang = parseFloat(angTxt) * DEG;
    else {
      const t = this.target || this.cursor;
      ang = t && dist(t, [last.x, last.y]) > 1e-9 ? Math.atan2(t[1] - last.y, t[0] - last.x) : 0;
    }
    if (!isFinite(ang)) ang = 0;
    dr.pts.push({ x: r4(last.x + Math.cos(ang) * len), y: r4(last.y + Math.sin(ang) * len), s: dr.smooth });
    this.render();
  }

  // --- alças (mudar tamanho / pontos) --------------------------------------------------
  startHandleDrag(h, e) {
    const before = this.snapshot();
    if (h.kind === 'mid') {
      const sh = h.shape;
      const a = sh.pts[h.index], b = sh.pts[(h.index + 1) % sh.pts.length];
      sh.pts.splice(h.index + 1, 0, { x: r4(h.x), y: r4(h.y), s: a.s && b.s });
      h = { kind: 'vertex', shape: sh, index: h.index + 1 };
      this.regionDirty = true;
    }
    if (h.kind === 'vertex') {
      this.vsel = h.index;
      this.renderSide();
    }
    this.drag = { type: 'handle', h, before, orig: structuredClone(h.shape), moved: false, sx: e.clientX, sy: e.clientY };
    this.render();
  }

  dragHandle(d, raw, e) {
    const { h, orig } = d;
    const sh = h.shape;
    if (h.kind === 'vertex') {
      const p = this.snapPoint(raw, { e, exclude: { shape: sh, index: h.index } });
      sh.pts[h.index].x = p[0];
      sh.pts[h.index].y = p[1];
      this.status(p);
    } else if (h.kind === 'radius') {
      const p = this.snapPoint(raw, { e, exclude: { shape: sh, all: true } });
      sh.d = Math.max(0.2, r4(2 * dist(p, [sh.x, sh.y])));
      this.status(p, this.sizeText(sh));
    } else if (h.kind === 'corner') {
      const p = this.snapPoint(raw, { e, exclude: { shape: sh, all: true } });
      const a = (orig.a || 0) * DEG;
      const F = corners(orig)[(h.index + 2) % 4];
      let [lx, ly] = rot(p[0] - F[0], p[1] - F[1], -a);
      if (e.shiftKey) {
        const s = Math.max(Math.abs(lx) / orig.w, Math.abs(ly) / orig.h);
        lx = Math.sign(lx || 1) * orig.w * s;
        ly = Math.sign(ly || 1) * orig.h * s;
      }
      const w = Math.max(0.2, Math.abs(lx)), hh = Math.max(0.2, Math.abs(ly));
      const [cx, cy] = rot(((Math.sign(lx) || 1) * w) / 2, ((Math.sign(ly) || 1) * hh) / 2, a);
      sh.w = r4(w);
      sh.h = r4(hh);
      sh.x = r4(F[0] + cx);
      sh.y = r4(F[1] + cy);
      this.status(p, this.sizeText(sh));
    }
    this.regionDirty = true;
    this.render();
  }

  // --- teclado -------------------------------------------------------------------------
  onKey(e) {
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (typing) t.blur();
      else this.escape();
      return;
    }
    if (typing) return;
    if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); return; }
    if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); this.redo(); return; }
    if (ctrl && k === 'a') {
      e.preventDefault();
      this.sel = new Set(this.shapes.map((s) => s.id));
      this.vsel = -1;
      this.renderSide();
      this.render();
      return;
    }
    if (ctrl && k === 'd') { e.preventDefault(); this.duplicate(); return; }
    if (ctrl) return;
    if (e.key === ' ') {
      e.preventDefault();
      this.spaceDown = true;
      return;
    }
    const drawing = this.tool === 'line' || this.tool === 'curve';
    if (drawing) {
      if (/^[0-9.,<;-]$/.test(e.key)) {
        e.preventDefault();
        this.typed += e.key;
        this.render();
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        if (this.typed) this.typed = this.typed.slice(0, -1);
        else if (this.draft) {
          this.draft.pts.pop();
          if (!this.draft.pts.length) this.draft = null;
        }
        this.render();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (this.typed) this.applyTyped();
        else this.finishDraft();
        return;
      }
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.deleteSel();
      return;
    }
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const s = (e.shiftKey ? 10 : 1) * (e.altKey ? 0.1 : this.grid);
      const dx = e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0;
      const dy = e.key === 'ArrowDown' ? -s : e.key === 'ArrowUp' ? s : 0;
      this.nudge(dx, dy);
      return;
    }
    const tool = TOOLS.find((x) => x.key === k);
    if (tool) {
      this.setTool(tool.id);
      return;
    }
    if (k === 'h') this.setHoleMode(!this.holeMode);
    else if (k === 'f') { this.fit(); this.render(); }
  }

  escape() {
    if (this.drag) return;
    if (this.typed) { this.typed = ''; this.render(); return; }
    if (this.draft) { this.draft = null; this.render(); return; }
    if (this.vsel >= 0) { this.vsel = -1; this.renderSide(); this.render(); return; }
    if (this.sel.size) { this.sel.clear(); this.renderSide(); this.render(); return; }
    if (this.tool !== 'select') this.setTool('select');
  }

  nudge(dx, dy) {
    const sel = this.selShapes();
    if (!sel.length) return;
    this.edit(() => {
      if (sel.length === 1 && sel[0].type === 'path' && this.vsel >= 0) {
        const p = sel[0].pts[this.vsel];
        p.x = r4(p.x + dx);
        p.y = r4(p.y + dy);
      } else {
        for (const s of sel) moveShape(s, structuredClone(s), dx, dy);
      }
    });
  }

  deleteSel() {
    const sel = this.selShapes();
    if (!sel.length) return;
    this.edit(() => {
      if (sel.length === 1 && sel[0].type === 'path' && this.vsel >= 0) {
        const sh = sel[0];
        const min = sh.closed ? 3 : 2;
        if (sh.pts.length > min) {
          sh.pts.splice(this.vsel, 1);
          this.vsel = Math.min(this.vsel, sh.pts.length - 1);
          return;
        }
      }
      this.shapes = this.shapes.filter((s) => !this.sel.has(s.id));
      this.sel.clear();
      this.vsel = -1;
    });
  }

  duplicate() {
    const sel = this.selShapes();
    if (!sel.length) return;
    this.edit(() => {
      const copies = sel.map((s) => {
        const c = structuredClone(s);
        c.id = newShapeId();
        moveShape(c, structuredClone(c), 5, -5);
        return c;
      });
      this.shapes.push(...copies);
      this.sel = new Set(copies.map((c) => c.id));
      this.vsel = -1;
    });
  }

  /** Espelha as formas selecionadas no lugar (vira de lado). */
  flip() {
    const sel = this.selShapes();
    if (!sel.length) return;
    const xs = sel.flatMap((s) => shapeOutline(s).map((p) => p[0]));
    const axis = (Math.min(...xs) + Math.max(...xs)) / 2;
    this.edit(() => {
      sel.forEach((s) => mirrorShape(s, axis));
      this.vsel = -1;
    });
  }

  /** Cria uma cópia espelhada do outro lado do eixo vertical (X = 0). */
  mirrorCopy() {
    const sel = this.selShapes();
    if (!sel.length) return;
    this.edit(() => {
      const copies = sel.map((s) => {
        const c = structuredClone(s);
        c.id = newShapeId();
        mirrorShape(c, 0);
        return c;
      });
      this.shapes.push(...copies);
      this.sel = new Set([...sel.map((s) => s.id), ...copies.map((c) => c.id)]);
      this.vsel = -1;
    });
  }

  // --- desenho na tela ----------------------------------------------------------------
  render() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.dlg.isConnected) this.draw();
    });
  }

  P(x, y) {
    return `${this.sx(x).toFixed(1)},${this.sy(y).toFixed(1)}`;
  }

  getRegion() {
    if (!this.regionDirty) return this.region;
    this.regionDirty = false;
    try {
      this.region = scope(() => {
        const cs = sketchRegion(this.shapes, this.opts.round, this.opts.mode === 'revolve');
        if (!cs) return null;
        const b = cs.bounds();
        return { polys: cs.toPolygons(), area: cs.area(), min: [b.min[0], b.min[1]], max: [b.max[0], b.max[1]] };
      });
    } catch (e) {
      console.warn(e);
      this.region = null;
    }
    return this.region;
  }

  draw() {
    this.measure();
    const { W, H } = this;
    const svg = this.svg;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const nodes = [];
    this.drawGrid(nodes);
    if (this.bg) {
      const b = this.bg;
      nodes.push(S('image', {
        href: b.url, x: this.sx(b.x - b.w / 2), y: this.sy(b.y + b.h / 2), width: b.w * this.view.k, height: b.h * this.view.k,
        opacity: b.opacity, preserveAspectRatio: 'none',
      }));
    }
    if (this.opts.mode === 'revolve') {
      const X = this.sx(0);
      nodes.push(S('line', { x1: X, x2: X, y1: 0, y2: H, class: 'sk-revolve-axis' }));
      nodes.push(S('text', { x: X + 6, y: 28, class: 'sk-axis-label' }, 'eixo do giro'));
    }
    // área final (o que vira peça)
    const region = this.getRegion();
    if (region?.polys?.length) {
      const d = region.polys.map((poly) => 'M' + poly.map(([x, y]) => this.P(x, y)).join('L') + 'Z').join('');
      nodes.push(S('path', { d, class: 'sk-region' }));
    }
    // contornos das formas
    for (const sh of this.shapes) {
      const o = shapeOutline(sh);
      if (o.length < 2) continue;
      const closed = sh.type !== 'path' || sh.closed;
      const cls = 'sk-shape' + (sh.hole ? ' hole' : '') + (this.sel.has(sh.id) ? ' sel' : '') + (this.hover === sh.id && !this.sel.has(sh.id) ? ' hover' : '');
      nodes.push(S(closed ? 'polygon' : 'polyline', { points: o.map(([x, y]) => this.P(x, y)).join(' '), class: cls }));
    }
    // medidas da forma selecionada
    const sel = this.selShapes();
    if (sel.length === 1 && this.tool === 'select') this.drawDims(nodes, sel[0]);
    // alças
    for (const h of this.handles()) {
      const x = this.sx(h.x), y = this.sy(h.y);
      if (h.kind === 'mid') nodes.push(S('circle', { cx: x, cy: y, r: 3.5, class: 'sk-mid' }));
      else if (h.kind === 'vertex' && h.shape.pts[h.index].s) {
        nodes.push(S('circle', { cx: x, cy: y, r: 5, class: 'sk-handle' + (h.index === this.vsel ? ' vsel' : '') }));
      } else {
        nodes.push(S('rect', { x: x - 4.5, y: y - 4.5, width: 9, height: 9, class: 'sk-handle' + (h.kind === 'vertex' && h.index === this.vsel ? ' vsel' : '') }));
      }
    }
    this.drawDraft(nodes);
    if (this.drag?.type === 'create') {
      const sh = this.shapeFromDrag(this.drag);
      if (sh) {
        nodes.push(S('polygon', { points: shapeOutline(sh).map(([x, y]) => this.P(x, y)).join(' '), class: 'sk-draft' + (sh.hole ? ' hole' : '') }));
        this.drawDims(nodes, sh);
      }
    }
    if (this.drag?.type === 'marquee' && this.drag.moved) {
      const d = this.drag;
      const x = Math.min(this.sx(d.start[0]), this.sx(d.cur[0])), y = Math.min(this.sy(d.start[1]), this.sy(d.cur[1]));
      nodes.push(S('rect', { x, y, width: Math.abs(this.sx(d.cur[0]) - this.sx(d.start[0])), height: Math.abs(this.sy(d.cur[1]) - this.sy(d.start[1])), class: 'sk-marquee' }));
    }
    if (this.tool !== 'select' && this.target && !this.drag && !this.draft) {
      nodes.push(S('path', { d: `M${this.sx(this.target[0]) - 7},${this.sy(this.target[1])}h14M${this.sx(this.target[0])},${this.sy(this.target[1]) - 7}v14`, class: 'sk-cross' }));
    }
    if (this.snapMark) nodes.push(S('circle', { cx: this.sx(this.snapMark[0]), cy: this.sy(this.snapMark[1]), r: 7, class: 'sk-snap' }));
    svg.replaceChildren(...nodes);

    this.undoBtn.disabled = !this.undoStack.length && !this.draft;
    this.redoBtn.disabled = !this.redoStack.length;
    this.updateLenBox();
  }

  label(nodes, x, y, text, cls = '') {
    nodes.push(S('text', { x, y, class: 'sk-label ' + cls, 'text-anchor': 'middle' }, text));
  }

  drawDims(nodes, sh) {
    if (sh.type === 'rect' || sh.type === 'ellipse') {
      const c = corners(sh);
      const top = [(c[2][0] + c[3][0]) / 2, (c[2][1] + c[3][1]) / 2];
      const right = [(c[1][0] + c[2][0]) / 2, (c[1][1] + c[2][1]) / 2];
      const off = 14 / this.view.k;
      const a = (sh.a || 0) * DEG;
      const up = rot(0, off, a), rt = rot(off * 1.6, 0, a);
      this.label(nodes, this.sx(top[0] + up[0]), this.sy(top[1] + up[1]) + 4, `${fmt(sh.w, 2)} mm`);
      this.label(nodes, this.sx(right[0] + rt[0]), this.sy(right[1] + rt[1]) + 4, `${fmt(sh.h, 2)} mm`);
    } else if (sh.type === 'polygon') {
      this.label(nodes, this.sx(sh.x), this.sy(sh.y - sh.d / 2) + 16, `Ø ${fmt(sh.d, 2)} mm`);
    }
  }

  drawDraft(nodes) {
    const dr = this.draft;
    if (!dr || !dr.pts.length) return;
    const pts = [...dr.pts];
    const tgt = this.target;
    if (tgt && !this.typed) pts.push({ x: tgt[0], y: tgt[1], s: dr.smooth });
    const poly = flattenPath(pts, false);
    nodes.push(S('polyline', { points: poly.map(([x, y]) => this.P(x, y)).join(' '), class: 'sk-draft' + (dr.hole ? ' hole' : '') }));
    dr.pts.forEach((p, i) => nodes.push(S('circle', { cx: this.sx(p.x), cy: this.sy(p.y), r: i === 0 ? 5.5 : 3.5, class: 'sk-draft-pt' + (i === 0 ? ' first' : '') })));
    if (tgt) {
      const last = dr.pts[dr.pts.length - 1];
      const len = dist(tgt, [last.x, last.y]);
      if (len > 1e-6) {
        const ang = Math.atan2(tgt[1] - last.y, tgt[0] - last.x) / DEG;
        this.label(nodes, (this.sx(last.x) + this.sx(tgt[0])) / 2, (this.sy(last.y) + this.sy(tgt[1])) / 2 - 8, `${fmt(len, 2)} mm · ${fmt(ang, 0)}°`);
      }
    }
  }

  drawGrid(nodes) {
    const { W, H } = this;
    const k = this.view.k;
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    const minor = steps.find((s) => s * k >= 8) || 1000;
    const major = steps.find((s) => s >= minor * 5 && s * k >= 50) || minor * 10;
    const x0 = this.view.cx - W / 2 / k, x1 = this.view.cx + W / 2 / k;
    const y0 = this.view.cy - H / 2 / k, y1 = this.view.cy + H / 2 / k;
    const isMajor = (v) => Math.abs(Math.round(v / major) * major - v) < minor * 1e-3;
    let dMin = '', dMaj = '';
    const ruler = [];
    for (let i = Math.ceil(x0 / minor); i * minor <= x1; i++) {
      const v = i * minor, X = this.sx(v).toFixed(1);
      if (isMajor(v)) {
        dMaj += `M${X},0V${H}`;
        ruler.push(S('text', { x: +X + 3, y: 12 }, fmt(v, 1)));
      } else dMin += `M${X},0V${H}`;
    }
    for (let i = Math.ceil(y0 / minor); i * minor <= y1; i++) {
      const v = i * minor, Y = this.sy(v).toFixed(1);
      if (isMajor(v)) {
        dMaj += `M0,${Y}H${W}`;
        ruler.push(S('text', { x: 4, y: +Y - 3 }, fmt(v, 1)));
      } else dMin += `M0,${Y}H${W}`;
    }
    nodes.push(S('path', { d: dMin, class: 'sk-grid-minor' }), S('path', { d: dMaj, class: 'sk-grid-major' }));
    nodes.push(S('line', { x1: 0, x2: W, y1: this.sy(0), y2: this.sy(0), class: 'sk-axis-x' }));
    nodes.push(S('line', { x1: this.sx(0), x2: this.sx(0), y1: 0, y2: H, class: 'sk-axis-y' }));
    const g = S('g', { class: 'sk-ruler' });
    g.append(...ruler);
    nodes.push(g);
  }

  updateLenBox() {
    const box = this.lenEl;
    const drawing = this.tool === 'line' || this.tool === 'curve';
    if (!drawing || !this.typed) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.textContent = `${this.typed.replace(/\./g, ',')} ↵`;
    const r = this.canvasBox.getBoundingClientRect();
    const [px, py] = this.cursorPx || [r.left + r.width / 2, r.top + r.height / 2];
    box.style.left = Math.min(r.width - 120, px - r.left + 16) + 'px';
    box.style.top = Math.max(4, py - r.top + 16) + 'px';
  }

  status(p, extra = '') {
    this.statusEl.textContent = p ? `X ${fmt(p[0], 2)}   Y ${fmt(p[1], 2)} mm${extra ? '   ·   ' + extra : ''}` : '';
  }

  sizeText(sh) {
    if (sh.type === 'rect') return `${fmt(sh.w, 2)} × ${fmt(sh.h, 2)} mm`;
    if (sh.type === 'ellipse') return sh.w === sh.h ? `Ø ${fmt(sh.w, 2)} mm` : `${fmt(sh.w, 2)} × ${fmt(sh.h, 2)} mm`;
    if (sh.type === 'polygon') return `Ø ${fmt(sh.d, 2)} mm`;
    return '';
  }

  // --- painel da direita ----------------------------------------------------------------
  renderSide() {
    const active = document.activeElement;
    const focusKey = active && this.side.contains(active) ? active.dataset.key : null;
    this.side.replaceChildren();
    const sel = this.selShapes();
    if (sel.length === 1) this.side.append(this.shapeSection(sel[0]));
    else if (sel.length > 1) this.side.append(this.multiSection(sel));
    else this.side.append(this.helpSection());
    this.side.append(this.drawingSection(), this.solidSection());
    if (focusKey) this.side.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
  }

  section(title, ...content) {
    return el('section', { class: 'prop-section' }, title ? el('h3', {}, title) : null, ...content);
  }

  num(key, label, value, onCommit, opts = {}) {
    return el('label', { class: 'field' }, el('span', {}, label), numField({ key, value, step: 1, unit: 'mm', onCommit, ...opts }));
  }

  segmented(options, value, onPick) {
    return el('div', { class: 'segmented' },
      ...options.map(([v, label]) =>
        el('button', { class: v === value ? 'on' : '', 'aria-pressed': String(v === value), onclick: () => onPick(v) }, label)
      )
    );
  }

  kindSeg(shapes) {
    const all = shapes.every((s) => s.hole), none = shapes.every((s) => !s.hole);
    return this.segmented([['solid', 'Peça'], ['hole', 'Furo']], all ? 'hole' : none ? 'solid' : null, (v) =>
      this.edit(() => shapes.forEach((s) => { s.hole = v === 'hole'; }))
    );
  }

  shapeActions() {
    const b = (ic, label, title, fn, cls = '') => el('button', { class: 'act ' + cls, title, onclick: fn }, icon(ic), el('span', {}, label));
    return el('div', { class: 'acts' },
      b('copy', 'Duplicar', 'Duplicar (Ctrl+D)', () => this.duplicate()),
      b('mirror', 'Espelhar', 'Virar de lado (espelhar na horizontal)', () => this.flip()),
      b('mirror', 'Cópia espelhada', 'Criar uma cópia espelhada do outro lado do eixo verde (X = 0) — para peças simétricas', () => this.mirrorCopy()),
      b('trash', 'Apagar', 'Apagar (Delete)', () => this.deleteSel(), 'danger')
    );
  }

  shapeSection(sh) {
    const set = (k) => (v) => this.edit(() => { sh[k] = v; });
    const rows = [];
    if (sh.type === 'path') {
      const closed = el('input', { type: 'checkbox' });
      closed.checked = !!sh.closed;
      closed.addEventListener('change', () => {
        if (closed.checked && sh.pts.length < 3) {
          closed.checked = false;
          toast('Para fechar, a linha precisa de pelo menos 3 pontos.', 'info');
          return;
        }
        this.edit(() => { sh.closed = closed.checked; });
      });
      rows.push(el('label', { class: 'check' }, closed, el('span', {}, 'Forma fechada')));
      if (!sh.closed) rows.push(el('div', { class: 'grid2' }, this.num('t', 'Espessura da linha', sh.t || 2, set('t'), { min: 0.2, step: 0.5 })));
      const allSmooth = sh.pts.every((p) => p.s), allCorner = sh.pts.every((p) => !p.s);
      rows.push(el('div', { class: 'field wide mt-s' }, el('span', {}, 'Trechos'),
        this.segmented([['corner', 'Retos'], ['smooth', 'Curvos']], allCorner ? 'corner' : allSmooth ? 'smooth' : null, (v) =>
          this.edit(() => sh.pts.forEach((p) => { p.s = v === 'smooth'; }))
        )
      ));
      if (this.vsel >= 0 && sh.pts[this.vsel]) {
        const p = sh.pts[this.vsel];
        rows.push(
          el('h4', { class: 'sk-sub' }, `Ponto ${this.vsel + 1} de ${sh.pts.length}`),
          el('div', { class: 'grid2' },
            this.num('px', 'X', p.x, (v) => this.edit(() => { p.x = v; })),
            this.num('py', 'Y', p.y, (v) => this.edit(() => { p.y = v; }))
          ),
          el('div', { class: 'field wide mt-s' }, el('span', {}, 'Tipo do ponto'),
            this.segmented([['corner', 'Canto'], ['smooth', 'Suave']], p.s ? 'smooth' : 'corner', (v) => this.edit(() => { p.s = v === 'smooth'; }))
          )
        );
      } else {
        rows.push(el('p', { class: 'muted small' }, 'Clique num ponto para editar as medidas dele. Arraste as bolinhas do meio para criar pontos novos.'));
      }
    } else {
      rows.push(el('div', { class: 'grid2' },
        this.num('x', 'Centro X', sh.x, set('x')),
        this.num('y', 'Centro Y', sh.y, set('y'))
      ));
      if (sh.type === 'polygon') {
        rows.push(el('div', { class: 'grid2' },
          this.num('d', 'Diâmetro', sh.d, set('d'), { min: 0.2 }),
          this.num('n', 'Lados', sh.n, set('n'), { min: 3, max: 64, int: true, unit: '' })
        ));
      } else {
        rows.push(el('div', { class: 'grid2' },
          this.num('w', 'Largura', sh.w, set('w'), { min: 0.2 }),
          this.num('h', 'Altura', sh.h, set('h'), { min: 0.2 })
        ));
      }
      rows.push(el('div', { class: 'grid2' },
        sh.type === 'rect' ? this.num('r', 'Arredondar cantos', sh.r || 0, set('r'), { min: 0, step: 0.5 }) : null,
        this.num('a', 'Girar', sh.a || 0, (v) => this.edit(() => { sh.a = ((v + 540) % 360) - 180; }), { step: 15, unit: '°' })
      ));
      if (sh.type === 'ellipse' && sh.w !== sh.h) {
        rows.push(el('button', { class: 'chip-btn mt-s', onclick: () => this.edit(() => { sh.h = sh.w; }) }, 'Virar círculo (altura = largura)'));
      }
    }
    return el('div', {},
      el('div', { class: 'prop-head' }, el('h2', {}, TYPE_LABEL[sh.type]), el('span', { class: 'chip' + (sh.hole ? ' chip-hole' : '') }, sh.hole ? 'Furo' : 'Peça')),
      this.section('', el('div', { class: 'field wide' }, el('span', {}, 'Esta forma é'), this.kindSeg([sh]))),
      this.section('Medidas', ...rows),
      this.section('Ações', this.shapeActions())
    );
  }

  multiSection(sel) {
    return el('div', {},
      el('div', { class: 'prop-head' }, el('h2', {}, `${sel.length} formas selecionadas`)),
      this.section('', el('div', { class: 'field wide' }, el('span', {}, 'Estas formas são'), this.kindSeg(sel))),
      this.section('Ações', this.shapeActions())
    );
  }

  helpSection() {
    const k = (t) => el('kbd', {}, t);
    return el('div', { class: 'sk-help' },
      el('h2', {}, this.shapes.length ? 'Nenhuma forma selecionada' : 'Como desenhar'),
      el('ol', {},
        el('li', {}, 'Escolha uma ferramenta à esquerda: ', el('b', {}, 'Linha, Curva, Retângulo, Círculo'), ' ou ', el('b', {}, 'Polígono'), '.'),
        el('li', {}, 'Para medidas exatas, selecione a forma e digite os números aqui. Na Linha, digite o comprimento (ex.: ', k('25'), ' ', k('Enter'), ').'),
        el('li', {}, 'Para fazer um ', el('b', {}, 'furo'), ', ligue o botão Furo antes de desenhar — ou troque a forma para "Furo" depois.'),
        el('li', {}, 'Clique em ', el('b', {}, 'Criar peça 3D'), '.')
      ),
      el('p', { class: 'muted small' },
        'Rodinha: zoom · Botão direito arrastando: mover a vista · ', k('Shift'), ' ângulos de 15° · ', k('Alt'), ' sem encaixe · ', k('Esc'), ' cancelar'
      )
    );
  }

  drawingSection() {
    const r = this.getRegion();
    const sizeTxt = r
      ? this.opts.mode === 'revolve'
        ? `Perfil: ${fmt(r.max[0] - Math.max(0, r.min[0]), 1)} × ${fmt(r.max[1] - r.min[1], 1)} mm`
        : `Tamanho: ${fmt(r.max[0] - r.min[0], 1)} × ${fmt(r.max[1] - r.min[1], 1)} mm · área ${fmt(r.area / 100, 2)} cm²`
      : this.shapes.length && this.shapes.every((s) => s.hole)
        ? 'Só há furos: desenhe também uma forma "Peça" para furar.'
        : this.opts.mode === 'revolve' && this.shapes.length
          ? 'Nada do lado direito do eixo azul — é só essa parte que gira.'
          : 'Ainda não há nenhuma forma fechada.';
    const gridSel = el('select', { 'aria-label': 'Tamanho da grade' },
      ...[0.1, 0.5, 1, 2, 5, 10].map((g) => el('option', { value: String(g) }, `${fmt(g, 1)} mm`))
    );
    gridSel.value = String(this.grid);
    gridSel.addEventListener('change', () => {
      this.grid = parseFloat(gridSel.value);
      prefs.set('sketchGrid', this.grid);
    });
    const snap = el('input', { type: 'checkbox' });
    snap.checked = this.snapOn;
    snap.addEventListener('change', () => {
      this.snapOn = snap.checked;
      prefs.set('sketchSnap', this.snapOn);
    });
    const bgRows = [];
    if (this.bg) {
      const op = el('input', { type: 'range', min: 5, max: 100, value: Math.round(this.bg.opacity * 100), 'aria-label': 'Transparência da imagem' });
      op.addEventListener('input', () => { this.bg.opacity = op.value / 100; this.render(); });
      bgRows.push(
        el('div', { class: 'grid2' },
          this.num('bgw', 'Largura da imagem', this.bg.w, (v) => { this.bg.h = v * this.bg.aspect; this.bg.w = v; this.render(); }, { min: 1 }),
          el('label', { class: 'field' }, el('span', {}, 'Visibilidade'), op)
        ),
        el('div', { class: 'grid2' },
          this.num('bgx', 'Centro X', this.bg.x, (v) => { this.bg.x = v; this.render(); }),
          this.num('bgy', 'Centro Y', this.bg.y, (v) => { this.bg.y = v; this.render(); })
        ),
        el('button', { class: 'chip-btn mt-s', onclick: () => { this.bg = null; backgrounds.delete(this.key); this.render(); this.renderSide(); } }, 'Tirar imagem de fundo')
      );
    } else {
      bgRows.push(el('button', { class: 'act wide-act', title: 'Põe uma foto ou logo atrás do desenho para você copiar o contorno', onclick: () => this.loadBg() }, icon('image'), el('span', {}, 'Imagem de fundo para copiar')));
    }
    return this.section('Desenho',
      el('p', { class: 'small sk-size' }, sizeTxt),
      el('div', { class: 'grid2' },
        el('label', { class: 'field' }, el('span', {}, 'Grade'), gridSel),
        this.num('round', 'Arredondar todos os cantos', this.opts.round, (v) => { this.opts.round = v; this.regionDirty = true; this.render(); this.renderSide(); }, { min: 0, step: 0.5 })
      ),
      el('label', { class: 'check' }, snap, el('span', {}, 'Encaixar na grade e nos pontos')),
      ...bgRows
    );
  }

  solidSection() {
    const o = this.opts;
    const set = (k) => (v) => { o[k] = v; this.renderSide(); };
    const rows = [
      this.segmented([['extrude', 'Dar altura'], ['revolve', 'Girar (torno)']], o.mode, (v) => {
        o.mode = v;
        this.regionDirty = true;
        this.updateHint();
        this.render();
        this.renderSide();
      }),
    ];
    const r = this.getRegion();
    if (o.mode === 'revolve') {
      rows.push(
        el('p', { class: 'muted small' }, 'O desenho gira em volta do eixo azul (como num torno). Desenhe só a metade do perfil, à direita do eixo — bom para copos, vasos, pinos e botões.'),
        el('div', { class: 'grid2' }, this.num('angle', 'Ângulo do giro', o.angle, set('angle'), { min: 1, max: 360, step: 15, unit: '°' }))
      );
      if (r) rows.push(el('p', { class: 'small sk-size' }, `Peça final: Ø ${fmt(2 * r.max[0], 1)} × ${fmt(r.max[1] - r.min[1], 1)} mm de altura`));
    } else {
      const edgeSel = el('select', { 'aria-label': 'Acabamento da borda' },
        el('option', { value: 'none' }, 'Reta'),
        el('option', { value: 'chamfer' }, 'Chanfrada'),
        el('option', { value: 'round' }, 'Arredondada')
      );
      edgeSel.value = o.edge;
      edgeSel.addEventListener('change', () => { o.edge = edgeSel.value; this.renderSide(); });
      rows.push(el('div', { class: 'grid2' },
        this.num('hgt', 'Altura (espessura)', o.h, set('h'), { min: 0.1, step: 0.5 }),
        el('label', { class: 'field' }, el('span', {}, 'Borda'), edgeSel)
      ));
      if (o.edge !== 'none') {
        const where = el('select', { 'aria-label': 'Onde fica a borda' },
          el('option', { value: 'top' }, 'Só em cima'),
          el('option', { value: 'both' }, 'Em cima e embaixo')
        );
        where.value = o.edgeWhere;
        where.addEventListener('change', () => { o.edgeWhere = where.value; });
        rows.push(el('div', { class: 'grid2' },
          this.num('edge', 'Tamanho da borda', o.edgeSize, set('edgeSize'), { min: 0.1, step: 0.2 }),
          el('label', { class: 'field' }, el('span', {}, 'Onde'), where)
        ));
      }
      if (r) rows.push(el('p', { class: 'small sk-size' }, `Peça final: ${fmt(r.max[0] - r.min[0], 1)} × ${fmt(r.max[1] - r.min[1], 1)} × ${fmt(o.h, 1)} mm`));
    }
    return this.section('Virar peça 3D', ...rows);
  }

  async loadBg() {
    const f = await pickFile('.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg', this.dlg);
    if (!f) return;
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch (_) { /* tratado abaixo */ }
    if (!img.naturalWidth) {
      toast('Não foi possível abrir esta imagem.', 'error');
      return;
    }
    const aspect = img.naturalHeight / img.naturalWidth;
    const w = 60;
    this.bg = { url, w, h: w * aspect, aspect, x: 0, y: 0, opacity: 0.45 };
    backgrounds.set(this.key, this.bg);
    this.fit();
    this.render();
    this.renderSide();
    toast('Imagem colocada atrás do desenho. Ajuste a largura dela à direita e desenhe por cima.', 'ok', 6000);
  }

  // --- terminar ------------------------------------------------------------------------
  finish() {
    if (this.draft) this.finishDraft();
    this.regionDirty = true;
    const r = this.getRegion();
    if (!r) {
      toast(this.opts.mode === 'revolve'
        ? 'Para girar, desenhe uma forma fechada do lado direito do eixo azul.'
        : 'Desenhe pelo menos uma forma fechada que seja "Peça" (não só furos).', 'error', 6000);
      return;
    }
    this.close({ ...this.opts, sketch: { shapes: this.shapes } });
  }

  async cancel() {
    const now = JSON.stringify({ s: this.shapes, o: this.opts });
    if (now !== this.initial || this.draft) {
      const ok = await confirmDialog('Sair sem salvar?', 'As mudanças neste desenho serão perdidas.', 'Sair sem salvar', true);
      if (!ok) return;
    }
    this.close(null);
  }

  close(value) {
    this.closing = true;
    window.removeEventListener('keydown', this.keyDown);
    window.removeEventListener('keyup', this.keyUp);
    this.ro.disconnect();
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.toastHost) document.body.append(this.toastHost);
    this.dlg.close();
    this.dlg.remove();
    this.resolve(value);
  }
}
