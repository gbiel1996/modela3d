// Linha de comando de CAD da prancheta: digite o comando (ou o atalho) e Enter,
// como no AutoCAD — LINHA (L), MOVER (M), APARAR (TR), DESLOCAR (O), CONCORDAR (F)…
// Pontos podem ser clicados ou digitados: 10;5 (absoluto), @10;0 (relativo),
// @25<90 (distância<ângulo) ou só 25 (na direção do mouse).
// Os métodos daqui são misturados na classe do editor (sketch-editor.js).
import { el, icon, fmt, toast } from './dom.js';
import { shapeOutline, newShapeId } from './sketch.js';
import {
  isWire, isClosedShape, explodeShape, trimEntity, extendEntity, breakEntity, offsetShape, filletSegs, chamferSegs,
  cornerAll, transformShape, Xf, intersectPieces,
} from './cad.js';

const DEG = Math.PI / 180;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angOf = (b, p) => Math.atan2(p[1] - b[1], p[0] - b[0]) / DEG;

export class Cancel extends Error {}

// ---------------------------------------------------------------------------
// Catálogo de comandos (nome em português, atalhos do AutoCAD e nomes em inglês)
// ---------------------------------------------------------------------------
export const COMMANDS = [
  { name: 'LINHA', aliases: ['L', 'LINE'], label: 'Linha', icon: 'segment', group: 'draw', run: 'cmdLine', desc: 'Linhas retas ponto a ponto' },
  { name: 'POLILINHA', aliases: ['PL', 'PLINE'], label: 'Polilinha', icon: 'line', group: 'draw', run: 'cmdPline', desc: 'Contorno numa forma só (fecha no 1º ponto)' },
  { name: 'ARCO', aliases: ['A', 'ARC'], label: 'Arco', icon: 'arc', group: 'draw', run: 'cmdArc', desc: 'Arco por 3 pontos (ou centro, início e fim)' },
  { name: 'CIRCULO', aliases: ['C', 'CIRCLE'], label: 'Círculo', icon: 'circle', group: 'draw', run: 'cmdCircle', desc: 'Centro e raio (ou diâmetro, 2 ou 3 pontos)' },
  { name: 'RETANGULO', aliases: ['REC', 'RET', 'RETANG', 'RECTANG', 'RECTANGLE'], label: 'Retângulo', icon: 'rect', group: 'draw', run: 'cmdRect', desc: 'Dois cantos (ou @largura;altura)' },
  { name: 'POLIGONO', aliases: ['POL', 'POLYGON'], label: 'Polígono', icon: 'polygon', group: 'draw', run: 'cmdPolygon', desc: 'Polígono regular' },
  { name: 'ELIPSE', aliases: ['EL', 'ELLIPSE'], label: 'Elipse', icon: 'ellipse', group: 'draw', run: 'cmdEllipse', desc: 'Centro, eixo e meio-eixo' },
  { name: 'CURVA', aliases: ['SPL', 'SPLINE'], label: 'Curva', icon: 'curve', group: 'draw', run: 'cmdSpline', desc: 'Curva suave pelos pontos' },
  { name: 'MOVER', aliases: ['M', 'MOVE'], label: 'Mover', icon: 'move', group: 'modify', run: 'cmdMove', desc: 'Ponto base e destino' },
  { name: 'COPIAR', aliases: ['CO', 'CP', 'COPY'], label: 'Copiar', icon: 'copy', group: 'modify', run: 'cmdCopy', desc: 'Várias cópias a partir de um ponto base' },
  { name: 'GIRAR', aliases: ['RO', 'ROTACIONAR', 'ROTATE'], label: 'Girar', icon: 'rotate', group: 'modify', run: 'cmdRotate', desc: 'Gira em volta de um ponto' },
  { name: 'ESPELHAR', aliases: ['MI', 'MIRROR'], label: 'Espelhar', icon: 'mirror', group: 'modify', run: 'cmdMirror', desc: 'Espelha numa linha (2 pontos)' },
  { name: 'ESCALA', aliases: ['SC', 'SCALE'], label: 'Escala', icon: 'scale', group: 'modify', run: 'cmdScale', desc: 'Aumenta ou diminui (fator ou referência)' },
  { name: 'APARAR', aliases: ['TR', 'TRIM'], label: 'Aparar', icon: 'trim', group: 'modify', run: 'cmdTrim', desc: 'Apaga o pedaço entre cruzamentos' },
  { name: 'ESTENDER', aliases: ['EX', 'EXTEND'], label: 'Estender', icon: 'extend', group: 'modify', run: 'cmdExtend', desc: 'Leva a ponta até a próxima linha' },
  { name: 'DESLOCAR', aliases: ['O', 'OFFSET', 'PARALELA'], label: 'Deslocar', icon: 'offset', group: 'modify', run: 'cmdOffset', desc: 'Cópia paralela a uma distância (offset)' },
  { name: 'CONCORDAR', aliases: ['F', 'FILLET', 'FILETE', 'ARREDONDAR'], label: 'Concordar', icon: 'fillet', group: 'modify', run: 'cmdFillet', desc: 'Arredonda o canto entre duas linhas' },
  { name: 'CHANFRAR', aliases: ['CHA', 'CHAMFER', 'CHANFRO'], label: 'Chanfrar', icon: 'chamfer', group: 'modify', run: 'cmdChamfer', desc: 'Corta o canto entre duas linhas' },
  { name: 'QUEBRAR', aliases: ['BR', 'BREAK'], label: 'Quebrar', icon: 'breakLine', group: 'modify', run: 'cmdBreak', desc: 'Tira um trecho entre dois pontos' },
  { name: 'MATRIZ', aliases: ['AR', 'ARRAY'], label: 'Matriz', icon: 'repeat', group: 'modify', run: 'cmdArray', desc: 'Cópias em grade ou em círculo' },
  { name: 'EXPLODIR', aliases: ['X', 'EXPLODE'], label: 'Explodir', icon: 'explode', group: 'modify', run: 'cmdExplode', desc: 'Retângulo/polígono viram linhas soltas' },
  { name: 'APAGAR', aliases: ['E', 'ERASE', 'DEL', 'DELETE'], label: 'Apagar', icon: 'trash', group: 'modify', run: 'cmdErase', desc: 'Apaga os objetos' },
  { name: 'DIST', aliases: ['DI', 'MEDIR', 'DISTANCIA', 'MEASURE'], label: 'Medir', icon: 'measure', group: 'tools', run: 'cmdDist', desc: 'Distância e ângulo entre dois pontos' },
  { name: 'EXTRUDAR', aliases: ['EXT', 'EXTRUDE', 'EXTRUSAO'], label: 'Extrudar', icon: 'extrude', group: 'tools', run: 'cmdExtrude', desc: 'Dá altura e cria a peça 3D' },
  { name: 'REVOLUCAO', aliases: ['REV', 'REVOLVE', 'GIRARTORNO'], label: 'Revolução', icon: 'revolve', group: 'tools', run: 'cmdRevolve', desc: 'Gira o perfil no eixo e cria a peça 3D' },
  { name: 'FURO', aliases: ['H', 'HOLE'], label: 'Furo', icon: 'hole', group: 'tools', run: 'cmdHole', desc: 'Liga/desliga: o que desenhar vira furo' },
  { name: 'ORTO', aliases: ['OR', 'ORTHO'], label: 'Orto', icon: 'ortho', group: 'tools', run: 'cmdOrtho', desc: 'Só na horizontal/vertical (F8)' },
  { name: 'DESFAZER', aliases: ['U', 'UNDO'], label: 'Desfazer', icon: 'undo', group: 'tools', run: 'cmdUndo', desc: 'Desfaz (Ctrl+Z)' },
  { name: 'REFAZER', aliases: ['REDO'], label: 'Refazer', icon: 'redo', group: 'tools', run: 'cmdRedo', desc: 'Refaz (Ctrl+Y)' },
  { name: 'ZOOM', aliases: ['Z', 'VERTUDO'], label: 'Ver tudo', icon: 'frame', group: 'tools', run: 'cmdZoom', desc: 'Enquadra o desenho (F)' },
  { name: 'AJUDA', aliases: ['?', 'HELP', 'COMANDOS'], label: 'Ajuda', icon: 'help', group: 'tools', run: 'cmdHelp', desc: 'Lista os comandos' },
];

const plain = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

export function findCommand(text) {
  const t = plain(text);
  if (!t) return null;
  return COMMANDS.find((c) => c.name === t || c.aliases.includes(t)) || null;
}

/** Atalho mais curto de um comando (para mostrar nos botões). */
export const shortcutOf = (c) => [...c.aliases].filter((a) => a.length <= 4 && /^[A-Z?]+$/.test(a)).sort((a, b) => a.length - b.length)[0] || c.name;

const SNAP_NAMES = { end: 'Extremidade', mid: 'Meio', center: 'Centro', quad: 'Quadrante', vertex: 'Vértice', inter: 'Interseção', origin: 'Origem', first: 'Primeiro ponto' };
export { SNAP_NAMES };

// ---------------------------------------------------------------------------
// Métodos misturados no editor
// ---------------------------------------------------------------------------
export const commandMethods = {
  // --- barra de comando -------------------------------------------------------
  buildCommandBar() {
    this.cmd = null;
    this.pending = null;
    this.cmdHistory = [];
    this.histPos = -1;
    this.ortho = false;
    this.logLines = [];
    this.cmdLogEl = el('div', { class: 'sk-cmd-log', 'aria-live': 'polite' });
    this.cmdPromptEl = el('span', { class: 'sk-cmd-prompt' });
    this.cmdKwEl = el('span', { class: 'sk-cmd-kw' });
    this.cmdInput = el('input', {
      class: 'sk-cmd-input', type: 'text', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Linha de comando',
      placeholder: 'Digite um comando (L, C, REC, M, TR, O, F…) e Enter',
    });
    this.cmdInput.addEventListener('input', () => this.render());
    this.orthoBtn = el('button', { class: 'sk-cmd-toggle', title: 'Orto: só na horizontal e na vertical (F8)', onclick: () => this.toggleOrtho() }, 'ORTO');
    this.osnapBtn = el('button', { class: 'sk-cmd-toggle', title: 'Encaixe nos pontos: fim, meio, centro, interseção (F3)', onclick: () => this.toggleOsnap() }, 'ENCAIXE');
    this.coordEl = el('span', { class: 'sk-cmd-coord' });
    this.cmdBar = el('div', { class: 'sk-cmd' },
      this.cmdLogEl,
      el('div', { class: 'sk-cmd-row' },
        el('span', { class: 'sk-cmd-ico' }, icon('terminal')),
        this.cmdPromptEl, this.cmdKwEl, this.cmdInput,
        this.coordEl, this.orthoBtn, this.osnapBtn
      )
    );
    this.updatePrompt();
    this.updateToggles();
    this.log('Digite um comando e Enter (ex.: L para linha, REC para retângulo, TR para aparar). AJUDA mostra todos.', 'muted');
    return this.cmdBar;
  },

  log(text, cls = '') {
    this.logLines.push({ text, cls });
    if (this.logLines.length > 60) this.logLines.shift();
    this.cmdLogEl.replaceChildren(...this.logLines.slice(-3).map((l) => el('div', { class: l.cls }, l.text)));
  },

  updatePrompt() {
    const p = this.pending;
    this.cmdPromptEl.textContent = this.cmd ? `${this.cmd.def.name}  ${p?.prompt || ''}:` : 'Comando:';
    this.cmdPromptEl.classList.toggle('active', !!this.cmd);
    this.cmdKwEl.replaceChildren(...(p?.opts?.keywords || []).map(([k, label]) =>
      el('button', { class: 'sk-kw', title: `Digite ${k} e Enter`, onclick: () => this.answer(k) }, label, el('small', {}, k))
    ));
    if (p?.kind === 'select' || p?.opts?.allowEmpty) {
      this.cmdKwEl.append(el('button', { class: 'sk-kw ok', title: 'Enter (ou botão direito)', onclick: () => this.answer('') }, p.kind === 'select' ? 'Pronto' : 'Terminar', el('small', {}, 'Enter')));
    }
    if (this.cmd) this.cmdKwEl.append(el('button', { class: 'sk-kw', title: 'Esc', onclick: () => this.cancelCommand() }, 'Cancelar', el('small', {}, 'Esc')));
    this.cmdInput.placeholder = this.cmd ? 'Clique na tela ou digite o valor e Enter' : 'Digite um comando (L, C, REC, M, TR, O, F…) e Enter';
    for (const [name, b] of this.cmdBtns || []) b.classList.toggle('on', this.cmd?.def.name === name || (!this.cmd && ((name === 'POLILINHA' && this.tool === 'line') || (name === 'CURVA' && this.tool === 'curve'))));
    this.toolBtns?.get('select')?.classList.toggle('on', !this.cmd && this.tool === 'select');
  },

  updateToggles() {
    this.orthoBtn.classList.toggle('on', this.ortho);
    this.orthoBtn.setAttribute('aria-pressed', String(this.ortho));
    this.osnapBtn.classList.toggle('on', this.snapOn);
    this.osnapBtn.setAttribute('aria-pressed', String(this.snapOn));
  },

  toggleOrtho() {
    this.ortho = !this.ortho;
    this.updateToggles();
    this.log(this.ortho ? '<Orto ligado>' : '<Orto desligado>', 'muted');
    this.render();
  },

  toggleOsnap() {
    this.snapOn = !this.snapOn;
    this.updateToggles();
    this.log(this.snapOn ? '<Encaixe ligado>' : '<Encaixe desligado>', 'muted');
    this.renderSide();
    this.render();
  },

  focusCmd() {
    if (document.activeElement !== this.cmdInput) this.cmdInput.focus({ preventScroll: true });
  },

  /** Enter na linha de comando. */
  submitCmd() {
    const txt = this.cmdInput.value.trim();
    this.cmdInput.value = '';
    if (txt) {
      this.cmdHistory.push(txt);
      if (this.cmdHistory.length > 50) this.cmdHistory.shift();
    }
    this.histPos = -1;
    if (this.pending) {
      this.answer(txt);
      return;
    }
    const legacyDrawing = (this.tool === 'line' || this.tool === 'curve');
    if (legacyDrawing && (!txt || /^[@\d.,;<-]/.test(txt))) {
      if (txt) this.applyTyped(txt);
      else if (this.draft) this.finishDraft();
      this.render();
      return;
    }
    if (!txt) {
      if (this.lastCmd) this.runCommand(this.lastCmd);
      return;
    }
    this.runCommand(txt);
  },

  async runCommand(text) {
    const def = typeof text === 'string' ? findCommand(text) : text;
    if (!def) {
      this.log(`Comando desconhecido: "${text}". Digite AJUDA para ver a lista.`, 'err');
      return;
    }
    if (this.cmd) this.cancelCommand(true);
    if (this.draft) this.finishDraft();
    if (this.tool !== 'select') this.setTool('select');
    const token = (this.cmdToken = (this.cmdToken || 0) + 1);
    this.cmd = { def };
    this.lastCmd = def.name;
    this.startSel = [...this.sel];
    this.log(def.name, 'cmd');
    this.updatePrompt();
    this.renderSide();
    try {
      await this[def.run]();
    } catch (e) {
      if (!(e instanceof Cancel)) {
        console.error(e);
        this.log(e.message || String(e), 'err');
      }
    } finally {
      if (this.cmdToken === token) {
        this.cmd = null;
        this.pending = null;
        this.cmdPreview = null;
        this.hover = null;
        // como no AutoCAD: a seleção usada pelo comando não fica valendo para o próximo
        if (def.group === 'modify') this.sel.clear();
        this.updatePrompt();
        this.render();
        this.renderSide();
      }
    }
  },

  cancelCommand(quiet = false) {
    if (!this.cmd) return;
    const p = this.pending;
    this.pending = null;
    this.cmdPreview = null;
    if (!quiet) this.log('*Cancelado*', 'muted');
    if (p) p.reject(new Cancel());
    else {
      this.cmd = null;
      this.updatePrompt();
    }
  },

  /** Pede algo ao usuário e espera (clique ou digitação). */
  ask(kind, prompt, opts = {}) {
    return new Promise((resolve, reject) => {
      this.pending = { kind, prompt, opts, resolve, reject };
      this.cmdPreview = opts.preview || null;
      this.updatePrompt();
      this.render();
    });
  },

  resolvePending(value) {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    this.cmdPreview = null;
    p.resolve(value);
  },

  /** Resposta digitada (ou palavra-chave clicada). */
  answer(txt) {
    const p = this.pending;
    if (!p) return;
    const t = (txt || '').trim();
    const kws = p.opts.keywords || [];
    if (t) {
      const T = plain(t);
      const kw = kws.find(([k, label]) => plain(k) === T || plain(label) === T || (T.length >= 2 && plain(label).startsWith(T)));
      if (kw) {
        this.log(`${p.prompt}: ${kw[1]}`, 'echo');
        this.resolvePending({ kw: kw[0] });
        return;
      }
    }
    switch (p.kind) {
      case 'point': {
        if (!t) {
          if (p.opts.allowEmpty) this.resolvePending(null);
          return;
        }
        const pt = this.parsePoint(t, p.opts.base);
        if (pt.error) { this.log(pt.error, 'err'); return; }
        this.log(`${p.prompt}: ${t}`, 'echo');
        this.lastPick = pt.p;
        this.resolvePending({ p: pt.p });
        return;
      }
      case 'number': {
        if (!t) {
          if (p.opts.def !== undefined && p.opts.def !== null) { this.resolvePending({ num: p.opts.def }); return; }
          if (p.opts.allowEmpty) this.resolvePending(null);
          return;
        }
        const v = /^[-+]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t) ? parseFloat(t.replace(',', '.')) : NaN;
        if (!isFinite(v)) { this.log('Digite um número (ex.: 12,5).', 'err'); return; }
        if (p.opts.min !== undefined && v < p.opts.min) { this.log(`O valor precisa ser pelo menos ${fmt(p.opts.min)}.`, 'err'); return; }
        this.log(`${p.prompt}: ${t}`, 'echo');
        this.resolvePending({ num: p.opts.int ? Math.round(v) : v });
        return;
      }
      case 'entity':
      case 'select':
        if (!t) {
          if (p.kind === 'select') this.resolvePending({ done: true });
          else if (p.opts.allowEmpty) this.resolvePending(null);
          return;
        }
        this.log('Clique nos objetos na tela (ou use uma das opções).', 'err');
        return;
      case 'keyword':
        if (!t && p.opts.def) { this.resolvePending({ kw: p.opts.def }); return; }
        this.log(`Escolha uma opção: ${kws.map(([k, l]) => `${l} (${k})`).join(', ')}`, 'err');
        return;
    }
  },

  /** 10;5 · @10;0 · @25<90 · 25<90 · 25 (na direção do mouse) */
  parsePoint(txt, base) {
    let t = txt.replace(/\s+/g, '');
    const rel = t.startsWith('@');
    if (rel) t = t.slice(1);
    const num = (s) => parseFloat(s.replace(',', '.'));
    const from = base || this.lastPick || [0, 0];
    if (t.includes('<')) {
      const [d, a] = t.split('<').map(num);
      if (!isFinite(d) || !isFinite(a)) return { error: 'Use distância<ângulo, ex.: 25<90' };
      return { p: [r4(from[0] + d * Math.cos(a * DEG)), r4(from[1] + d * Math.sin(a * DEG))] };
    }
    if (t.includes(';')) {
      const [x, y] = t.split(';').map(num);
      if (!isFinite(x) || !isFinite(y)) return { error: 'Para um ponto digite X;Y, ex.: 10;5 (ou @10;5 a partir do último ponto)' };
      return { p: rel ? [r4(from[0] + x), r4(from[1] + y)] : [r4(x), r4(y)] };
    }
    const d = num(t);
    if (!isFinite(d)) return { error: 'Ponto: digite X;Y (10;5), @X;Y (relativo), distância<ângulo (25<90) ou só a distância (25).' };
    if (!base) return { error: 'Para o primeiro ponto digite X;Y, ex.: 0;0' };
    const cur = this.target || this.cursor;
    let ang = cur && dist(cur, base) > 1e-9 ? Math.atan2(cur[1] - base[1], cur[0] - base[0]) : 0;
    if (this.ortho) ang = Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
    return { p: [r4(base[0] + d * Math.cos(ang)), r4(base[1] + d * Math.sin(ang))] };
  },

  // --- perguntas prontas --------------------------------------------------------
  async getPoint(prompt, opts = {}) {
    const r = await this.ask('point', prompt, opts);
    if (r?.p) this.lastPick = r.p;
    return r;
  },

  getNumber(prompt, opts = {}) {
    const def = opts.def;
    return this.ask('number', def !== undefined && def !== null ? `${prompt} <${fmt(def, 3)}>` : prompt, opts);
  },

  getKeyword(prompt, keywords, def) {
    const d = keywords.find(([k]) => k === def);
    return this.ask('keyword', d ? `${prompt} <${d[1]}>` : prompt, { keywords, def });
  },

  getEntity(prompt, opts = {}) {
    return this.ask('entity', prompt, opts);
  },

  /** Objetos para o comando: os já selecionados, ou pede para escolher. */
  async getSel(prompt = 'Selecione os objetos') {
    const pre = this.startSel?.filter((id) => this.shapes.some((s) => s.id === id)) || [];
    if (pre.length) {
      this.sel = new Set(pre);
      this.startSel = null;
      this.log(`${pre.length} objeto(s) selecionado(s).`, 'muted');
      return this.selShapes();
    }
    this.startSel = null;
    this.sel = new Set();
    this.renderSide();
    for (;;) {
      const r = await this.ask('select', `${prompt} (clique ou arraste; Enter quando terminar)`, {});
      if (r?.done) break;
    }
    const sel = this.selShapes();
    if (!sel.length) {
      this.log('Nada selecionado.', 'muted');
      throw new Cancel();
    }
    this.log(`${sel.length} objeto(s).`, 'muted');
    return sel;
  },

  // --- mouse durante um comando --------------------------------------------------
  /** Ponto do mouse já com encaixe e orto. */
  cmdPoint(raw, e) {
    const base = this.pending?.opts?.base;
    let p = this.snapPoint(raw, { e });
    if (base && !this.snapMark && (this.ortho || e?.shiftKey)) {
      const dx = p[0] - base[0], dy = p[1] - base[1];
      if (this.ortho && !e?.shiftKey) {
        p = Math.abs(dx) >= Math.abs(dy) ? [p[0], base[1]] : [base[0], p[1]];
      } else {
        const ang = Math.round(Math.atan2(dy, dx) / (15 * DEG)) * 15 * DEG;
        const len = Math.hypot(dx, dy);
        p = [r4(base[0] + Math.cos(ang) * len), r4(base[1] + Math.sin(ang) * len)];
      }
    }
    return p;
  },

  cmdDown(e, raw) {
    const p = this.pending;
    if (!p) return;
    if (p.kind === 'point') {
      const pt = this.cmdPoint(raw, e);
      this.downPick = { x: e.clientX, y: e.clientY, kind: 'point' };
      this.lastPick = pt;
      this.resolvePending({ p: pt });
      return;
    }
    if (p.kind === 'number') {
      const base = p.opts.base;
      if (!base) {
        this.log('Digite o valor e Enter.', 'err');
        return;
      }
      const pt = this.cmdPoint(raw, e);
      const v = p.opts.angle ? angOf(base, pt) : dist(base, pt) * (p.opts.factor || 1);
      this.downPick = { x: e.clientX, y: e.clientY, kind: 'number' };
      this.resolvePending({ num: r4(v), p: pt });
      return;
    }
    if (p.kind === 'entity') {
      const sh = this.hitEdge(raw, p.opts.filter);
      if (!sh) {
        this.log('Nenhum objeto aqui. Clique em cima de uma linha.', 'err');
        return;
      }
      this.resolvePending({ shape: sh, p: raw });
      return;
    }
    if (p.kind === 'select') {
      this.drag = { type: 'cmdsel', start: raw, cur: raw, moved: false, sx: e.clientX, sy: e.clientY, shift: e.shiftKey };
      return;
    }
  },

  /** Soltar o botão: arrastar e soltar também conta como o 2º clique. */
  cmdUp(e, raw) {
    const d = this.downPick;
    this.downPick = null;
    if (!d || !this.pending) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) return;
    if (this.pending.kind === 'point' || (this.pending.kind === 'number' && this.pending.opts.base)) this.cmdDown(e, raw);
  },

  cmdSelectUp(d) {
    if (d.moved) {
      const x0 = Math.min(d.start[0], d.cur[0]), x1 = Math.max(d.start[0], d.cur[0]);
      const y0 = Math.min(d.start[1], d.cur[1]), y1 = Math.max(d.start[1], d.cur[1]);
      const crossing = d.cur[0] < d.start[0];
      const inBox = ([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
      for (const sh of this.shapes) {
        const o = shapeOutline(sh);
        if (!o.length) continue;
        const hit = crossing ? o.some(inBox) || this.outlineCrossesBox(o, isClosedShape(sh), [x0, y0, x1, y1]) : o.every(inBox);
        if (hit) this.sel.add(sh.id);
      }
    } else {
      const sh = this.hitEdge(d.start) || this.hitShape(d.start);
      if (sh) {
        if (this.sel.has(sh.id)) this.sel.delete(sh.id);
        else this.sel.add(sh.id);
      }
    }
    this.renderSide();
    this.render();
  },

  outlineCrossesBox(o, closed, [x0, y0, x1, y1]) {
    const edges = [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]].map(([ax, ay, bx, by]) => ({ t: 'L', ax, ay, bx, by }));
    const n = o.length, m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const a = o[i], b = o[(i + 1) % n];
      const L = { t: 'L', ax: a[0], ay: a[1], bx: b[0], by: b[1] };
      for (const E of edges) if (intersectPieces(L, E).length) return true;
    }
    return false;
  },

  /** Objeto cuja linha passa perto do ponto (para aparar, concordar…). */
  hitEdge(p, filter) {
    const tol = 7 / this.view.k;
    let best = null, bd = tol;
    for (let i = this.shapes.length - 1; i >= 0; i--) {
      const sh = this.shapes[i];
      if (filter && !filter(sh)) continue;
      const o = shapeOutline(sh);
      if (o.length < 2) continue;
      const d = this.distToOutline(p, o, isClosedShape(sh));
      if (d < bd) { bd = d; best = sh; }
    }
    return best;
  },

  // --- edição ---------------------------------------------------------------------
  addShapes(list, { select = false } = {}) {
    const before = this.snapshot();
    this.shapes.push(...list);
    if (select) this.sel = new Set(list.map((s) => s.id));
    this.changed(before);
  },

  newSeg(a, b) {
    return { id: newShapeId(), type: 'seg', x1: r4(a[0]), y1: r4(a[1]), x2: r4(b[0]), y2: r4(b[1]), hole: this.holeMode };
  },

  ghost(nodes, shapes, cls = 'sk-ghost') {
    for (const sh of shapes) {
      const o = shapeOutline(sh);
      if (o.length < 2) continue;
      nodes.push(this.svgEl(isClosedShape(sh) ? 'polygon' : 'polyline', { points: o.map(([x, y]) => this.P(x, y)).join(' '), class: cls }));
    }
  },

  rubber(nodes, a, b) {
    nodes.push(this.svgEl('line', { x1: this.sx(a[0]), y1: this.sy(a[1]), x2: this.sx(b[0]), y2: this.sy(b[1]), class: 'sk-rubber' }));
    const len = dist(a, b);
    if (len > 1e-6) {
      this.label(nodes, (this.sx(a[0]) + this.sx(b[0])) / 2, (this.sy(a[1]) + this.sy(b[1])) / 2 - 8, `${fmt(len, 2)} mm · ${fmt(angOf(a, b), 1)}°`);
    }
  },

  /** Troca uma forma pronta (retângulo, polígono…) pelas linhas soltas dela. */
  explodeInPlace(sh) {
    if (isWire(sh) && sh.type !== 'pl') return [sh];
    const ex = explodeShape(sh);
    if (!ex) return null;
    const i = this.shapes.indexOf(sh);
    this.shapes.splice(i, 1, ...ex);
    this.sel.delete(sh.id);
    return ex;
  },

  /** A peça "solta" debaixo do ponto, explodindo formas prontas se precisar. */
  wireAt(sh, p) {
    if (isWire(sh) && sh.type !== 'pl') return sh;
    if (sh.type === 'pl') return sh;
    const ex = this.explodeInPlace(sh);
    if (!ex) return null;
    let best = ex[0], bd = Infinity;
    for (const e of ex) {
      const d = this.distToOutline(p, shapeOutline(e), isClosedShape(e));
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  },

  replaceShape(oldSh, list) {
    const i = this.shapes.indexOf(oldSh);
    if (i < 0) this.shapes.push(...list);
    else this.shapes.splice(i, 1, ...list);
    this.sel.delete(oldSh.id);
  },

  // --- comandos de desenhar ----------------------------------------------------------
  async cmdLine() {
    const r0 = await this.getPoint('Primeiro ponto');
    const start = r0.p;
    let prev = start;
    const made = [];
    for (;;) {
      const kws = [];
      if (made.length >= 2) kws.push(['F', 'Fechar']);
      if (made.length) kws.push(['D', 'Desfazer']);
      const r = await this.getPoint('Próximo ponto', {
        base: prev, keywords: kws, allowEmpty: true,
        preview: (nodes, p) => this.rubber(nodes, prev, p),
      });
      if (!r) break;
      if (r.kw === 'D') {
        const s = made.pop();
        this.edit(() => { this.shapes = this.shapes.filter((x) => x.id !== s.id); });
        prev = made.length ? [made[made.length - 1].x2, made[made.length - 1].y2] : start;
        continue;
      }
      if (r.kw === 'F') {
        const s = this.newSeg(prev, start);
        this.addShapes([s]);
        break;
      }
      if (dist(r.p, prev) < 1e-9) continue;
      const s = this.newSeg(prev, r.p);
      this.addShapes([s]);
      made.push(s);
      prev = r.p;
      if (made.length >= 2 && dist(prev, start) < 1e-9) break;
    }
  },

  cmdPline() {
    this.setTool('line');
    this.log('Clique os pontos do contorno; clique no 1º ponto (ou Enter) para fechar. Digite 25 (comprimento), 25<90 ou 10;5.', 'muted');
  },

  cmdSpline() {
    this.setTool('curve');
    this.log('Clique os pontos: a curva passa suave por eles. Clique no 1º ponto (ou Enter) para fechar.', 'muted');
  },

  async cmdCircle() {
    const r = await this.getPoint('Centro do círculo', { keywords: [['2P', '2 pontos'], ['3P', '3 pontos']] });
    let c, rad;
    if (r.kw === '2P') {
      const a = (await this.getPoint('Primeira ponta do diâmetro')).p;
      const b = (await this.getPoint('Segunda ponta do diâmetro', {
        base: a, preview: (nodes, p) => this.ghost(nodes, [this.circleShape([(a[0] + p[0]) / 2, (a[1] + p[1]) / 2], dist(a, p) / 2)]),
      })).p;
      c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      rad = dist(a, b) / 2;
    } else if (r.kw === '3P') {
      const a = (await this.getPoint('Primeiro ponto do círculo')).p;
      const b = (await this.getPoint('Segundo ponto', { base: a })).p;
      const cc = (await this.getPoint('Terceiro ponto', {
        base: b,
        preview: (nodes, p) => { const k = circumcircle(a, b, p); if (k) this.ghost(nodes, [this.circleShape(k.c, k.r)]); },
      })).p;
      const k = circumcircle(a, b, cc);
      if (!k) throw new Error('Os 3 pontos estão alinhados: não formam um círculo.');
      c = k.c;
      rad = k.r;
    } else {
      c = r.p;
      let v = await this.getNumber('Raio', {
        base: c, def: this.lastRadius, keywords: [['D', 'Diâmetro']], min: 0.01,
        preview: (nodes, p) => { this.ghost(nodes, [this.circleShape(c, dist(c, p))]); this.rubber(nodes, c, p); },
      });
      if (v.kw === 'D') {
        v = await this.getNumber('Diâmetro', {
          base: c, factor: 2, def: this.lastRadius ? this.lastRadius * 2 : undefined, min: 0.01,
          preview: (nodes, p) => this.ghost(nodes, [this.circleShape(c, dist(c, p))]),
        });
        rad = v.num / 2;
      } else rad = v.num;
    }
    if (!(rad > 1e-4)) throw new Error('O raio precisa ser maior que zero.');
    this.lastRadius = r4(rad);
    this.addShapes([this.circleShape(c, rad)]);
  },

  circleShape(c, rad) {
    return { id: newShapeId(), type: 'ellipse', x: r4(c[0]), y: r4(c[1]), w: r4(2 * rad), h: r4(2 * rad), a: 0, hole: this.holeMode };
  },

  async cmdArc() {
    const r = await this.getPoint('Ponto inicial do arco', { keywords: [['C', 'Centro']] });
    let arc;
    if (r.kw === 'C') {
      const c = (await this.getPoint('Centro do arco')).p;
      const s = (await this.getPoint('Ponto inicial', { base: c, preview: (nodes, p) => this.rubber(nodes, c, p) })).p;
      const rad = dist(c, s);
      if (rad < 1e-6) throw new Error('O ponto inicial não pode ser o centro.');
      const make = (p) => ({ id: newShapeId(), type: 'arc', x: r4(c[0]), y: r4(c[1]), r: r4(rad), a0: r4((angOf(c, s) + 360) % 360), a1: r4((angOf(c, p) + 360) % 360), hole: this.holeMode });
      const e = await this.getPoint('Ponto final (o arco vai no sentido anti-horário)', {
        base: c, preview: (nodes, p) => { if (dist(c, p) > 1e-6) this.ghost(nodes, [make(p)]); },
      });
      arc = make(e.p);
    } else {
      const a = r.p;
      const b = (await this.getPoint('Segundo ponto do arco', { base: a, preview: (nodes, p) => this.rubber(nodes, a, p) })).p;
      const e = await this.getPoint('Ponto final do arco', {
        base: b, preview: (nodes, p) => { const k = arc3(a, b, p, this.holeMode); if (k) this.ghost(nodes, [k]); },
      });
      arc = arc3(a, b, e.p, this.holeMode);
      if (!arc) throw new Error('Os 3 pontos estão alinhados: não formam um arco.');
    }
    this.addShapes([arc]);
  },

  async cmdRect() {
    let r = await this.getPoint('Primeiro canto', { keywords: [['R', 'Raio dos cantos']] });
    while (r.kw === 'R') {
      const v = await this.getNumber('Raio dos cantos', { def: this.rectR || 0, min: 0 });
      this.rectR = v.num;
      r = await this.getPoint(`Primeiro canto (cantos com raio ${fmt(this.rectR)} mm)`, { keywords: [['R', 'Raio dos cantos']] });
    }
    const a = r.p;
    const make = (b) => ({
      id: newShapeId(), type: 'rect', x: r4((a[0] + b[0]) / 2), y: r4((a[1] + b[1]) / 2),
      w: r4(Math.abs(b[0] - a[0])), h: r4(Math.abs(b[1] - a[1])), r: this.rectR || 0, a: 0, hole: this.holeMode,
    });
    const b = await this.getPoint('Outro canto (ou digite @largura;altura)', {
      base: a,
      preview: (nodes, p) => {
        const s = make(p);
        if (s.w > 0 && s.h > 0) {
          this.ghost(nodes, [s]);
          this.label(nodes, this.sx(s.x), this.sy(s.y + s.h / 2) - 8, `${fmt(s.w, 2)} × ${fmt(s.h, 2)} mm`);
        }
      },
    });
    const s = make(b.p);
    if (s.w < 1e-4 || s.h < 1e-4) throw new Error('O retângulo precisa ter largura e altura.');
    this.addShapes([s]);
  },

  async cmdPolygon() {
    const n = (await this.getNumber('Número de lados', { def: this.polyN || 6, min: 3, int: true })).num;
    this.polyN = n;
    const c = (await this.getPoint('Centro do polígono')).p;
    const make = (R, a, flat) => ({
      id: newShapeId(), type: 'polygon', x: r4(c[0]), y: r4(c[1]), n,
      d: r4(2 * (flat ? R / Math.cos(Math.PI / n) : R)), a: r4(((a + 540) % 360) - 180), hole: this.holeMode,
    });
    let flat = false;
    let v = await this.getNumber('Raio até o canto', {
      base: c, keywords: [['M', 'Até o meio do lado']], min: 0.01,
      preview: (nodes, p) => this.ghost(nodes, [make(dist(c, p), angOf(c, p) - 90, false)]),
    });
    if (v.kw === 'M') {
      flat = true;
      v = await this.getNumber('Raio até o meio do lado', {
        base: c, min: 0.01,
        preview: (nodes, p) => this.ghost(nodes, [make(dist(c, p), angOf(c, p) - 90 + 180 / n, true)]),
      });
    }
    const ang = v.p ? angOf(c, v.p) - 90 + (flat ? 180 / n : 0) : 0;
    this.addShapes([make(v.num, ang, flat)]);
  },

  async cmdEllipse() {
    const c = (await this.getPoint('Centro da elipse')).p;
    const ax = (await this.getPoint('Ponta do primeiro eixo', { base: c, preview: (nodes, p) => this.rubber(nodes, c, p) })).p;
    const R1 = dist(c, ax);
    if (R1 < 1e-6) throw new Error('O eixo precisa ter tamanho.');
    const a = angOf(c, ax);
    const make = (R2) => ({ id: newShapeId(), type: 'ellipse', x: r4(c[0]), y: r4(c[1]), w: r4(2 * R1), h: r4(2 * R2), a: r4(((a + 540) % 360) - 180), hole: this.holeMode });
    const v = await this.getNumber('Metade do outro eixo', { base: c, min: 0.01, preview: (nodes, p) => this.ghost(nodes, [make(dist(c, p))]) });
    this.addShapes([make(v.num)]);
  },

  // --- comandos de modificar ----------------------------------------------------------
  transformSel(sel, M, copy = false) {
    if (copy) {
      const copies = sel.map((s) => transformShape({ ...structuredClone(s), id: newShapeId() }, M));
      this.shapes.push(...copies);
      return copies;
    }
    for (const s of sel) transformShape(s, M);
    return sel;
  },

  async cmdMove() {
    const sel = await this.getSel('Objetos para mover');
    const b = (await this.getPoint('Ponto base')).p;
    const to = (await this.getPoint('Para onde (segundo ponto)', {
      base: b,
      preview: (nodes, p) => { this.ghost(nodes, sel.map((s) => transformShape(structuredClone(s), Xf.move(p[0] - b[0], p[1] - b[1])))); this.rubber(nodes, b, p); },
    })).p;
    this.edit(() => this.transformSel(sel, Xf.move(to[0] - b[0], to[1] - b[1])));
  },

  async cmdCopy() {
    const sel = await this.getSel('Objetos para copiar');
    const b = (await this.getPoint('Ponto base')).p;
    let n = 0;
    for (;;) {
      const r = await this.getPoint('Onde pôr a cópia', {
        base: b, allowEmpty: n > 0,
        preview: (nodes, p) => { this.ghost(nodes, sel.map((s) => transformShape(structuredClone(s), Xf.move(p[0] - b[0], p[1] - b[1])))); this.rubber(nodes, b, p); },
      });
      if (!r) break;
      this.edit(() => this.transformSel(sel, Xf.move(r.p[0] - b[0], r.p[1] - b[1]), true));
      n += 1;
      this.log(`${n} cópia(s). Clique para mais ou Enter para terminar.`, 'muted');
    }
  },

  async cmdRotate() {
    const sel = await this.getSel('Objetos para girar');
    const b = (await this.getPoint('Centro do giro (ponto base)')).p;
    let copy = false;
    for (;;) {
      const v = await this.getNumber(`Ângulo do giro${copy ? ' (fazendo cópia)' : ''}`, {
        base: b, angle: true, keywords: [['C', copy ? 'Sem cópia' : 'Copiar'], ['R', 'Referência']],
        preview: (nodes, p) => { this.ghost(nodes, sel.map((s) => transformShape(structuredClone(s), Xf.rotate(b[0], b[1], angOf(b, p))))); this.rubber(nodes, b, p); },
      });
      if (v.kw === 'C') { copy = !copy; continue; }
      let ang = v.num;
      if (v.kw === 'R') {
        const ref = (await this.getNumber('Ângulo de referência', { base: b, angle: true, def: 0 })).num;
        const nw = (await this.getNumber('Novo ângulo', {
          base: b, angle: true,
          preview: (nodes, p) => this.ghost(nodes, sel.map((s) => transformShape(structuredClone(s), Xf.rotate(b[0], b[1], angOf(b, p) - ref)))),
        })).num;
        ang = nw - ref;
      }
      this.edit(() => this.transformSel(sel, Xf.rotate(b[0], b[1], ang), copy));
      return;
    }
  },

  async cmdMirror() {
    const sel = await this.getSel('Objetos para espelhar');
    const a = (await this.getPoint('Primeiro ponto da linha de espelho')).p;
    const b = (await this.getPoint('Segundo ponto da linha de espelho', {
      base: a,
      preview: (nodes, p) => {
        if (dist(a, p) < 1e-6) return;
        this.ghost(nodes, sel.map((s) => transformShape(structuredClone(s), Xf.mirror(a[0], a[1], p[0], p[1]))));
        nodes.push(this.svgEl('line', { x1: this.sx(a[0] - (p[0] - a[0]) * 50), y1: this.sy(a[1] - (p[1] - a[1]) * 50), x2: this.sx(a[0] + (p[0] - a[0]) * 50), y2: this.sy(a[1] + (p[1] - a[1]) * 50), class: 'sk-mirror-line' }));
      },
    })).p;
    if (dist(a, b) < 1e-9) throw new Error('Escolha dois pontos diferentes para a linha de espelho.');
    const k = await this.getKeyword('Apagar os objetos de origem? [Sim/Não]', [['S', 'Sim'], ['N', 'Não']], 'N');
    this.edit(() => this.transformSel(sel, Xf.mirror(a[0], a[1], b[0], b[1]), k.kw !== 'S'));
  },

  async cmdScale() {
    const sel = await this.getSel('Objetos para a escala');
    const b = (await this.getPoint('Ponto base (fica parado)')).p;
    let copy = false;
    for (;;) {
      const v = await this.getNumber(`Fator de escala (2 = dobro, 0,5 = metade)${copy ? ' — cópia' : ''}`, {
        keywords: [['R', 'Referência'], ['C', copy ? 'Sem cópia' : 'Copiar']], min: 1e-6,
      });
      if (v.kw === 'C') { copy = !copy; continue; }
      let k = v.num;
      if (v.kw === 'R') {
        const ref = (await this.getNumber('Medida atual (digite, ou clique 2 pontos: o 1º é a base)', { base: b, min: 1e-6 })).num;
        const nw = (await this.getNumber('Medida nova', {
          base: b, min: 1e-6,
          preview: (nodes, p) => this.ghost(nodes, sel.map((s) => transformShape(structuredClone(s), Xf.scale(b[0], b[1], dist(b, p) / ref)))),
        })).num;
        k = nw / ref;
      }
      this.edit(() => this.transformSel(sel, Xf.scale(b[0], b[1], k), copy));
      this.log(`Escala × ${fmt(k, 4)}.`, 'muted');
      return;
    }
  },

  /** Pedaço que "aparar" vai apagar (para mostrar em vermelho antes do clique). */
  trimPreview(sh, p) {
    try {
      let target = sh, others = this.shapes;
      if (!isWire(sh) || sh.type === 'pl') {
        const ex = sh.type === 'pl' ? [sh] : explodeShape(sh);
        if (!ex) return null;
        target = ex.reduce((a, e) => (this.distToOutline(p, shapeOutline(e), isClosedShape(e)) < this.distToOutline(p, shapeOutline(a), isClosedShape(a)) ? e : a));
        others = this.shapes.filter((s) => s !== sh).concat(ex.filter((e) => e !== target));
      }
      const res = trimEntity(target, others, p);
      return res.error ? null : res.removed;
    } catch (_) {
      return null;
    }
  },

  async cmdTrim() {
    this.log('Clique em cada pedaço que quer apagar (entre os cruzamentos). Enter termina.', 'muted');
    for (;;) {
      const r = await this.getEntity('Pedaço para aparar', {
        allowEmpty: true, keywords: [['D', 'Desfazer']],
        hoverPreview: (nodes, sh, p) => { const rm = this.trimPreview(sh, p); if (rm) this.ghost(nodes, [rm], 'sk-trim-ghost'); },
      });
      if (!r) break;
      if (r.kw === 'D') { this.undo(); continue; }
      const before = this.snapshot();
      const target = this.wireAt(r.shape, r.p);
      if (!target) { this.log('Este objeto não pode ser aparado.', 'err'); continue; }
      const res = trimEntity(target, this.shapes, r.p);
      if (res.error) {
        this.shapes = JSON.parse(before);
        this.log(res.error, 'err');
        continue;
      }
      this.replaceShape(target, res.add);
      this.changed(before);
    }
  },

  async cmdExtend() {
    this.log('Clique perto da ponta que quer estender. Enter termina.', 'muted');
    for (;;) {
      const r = await this.getEntity('Ponta para estender', { allowEmpty: true, keywords: [['D', 'Desfazer']] });
      if (!r) break;
      if (r.kw === 'D') { this.undo(); continue; }
      const before = this.snapshot();
      const target = this.wireAt(r.shape, r.p);
      const res = target ? extendEntity(target, this.shapes, r.p) : { error: 'Este objeto não pode ser estendido.' };
      if (res.error) {
        this.shapes = JSON.parse(before);
        this.log(res.error, 'err');
        continue;
      }
      this.replaceShape(target, [res.replace]);
      this.changed(before);
    }
  },

  async cmdOffset() {
    let d = this.offsetDist;
    for (;;) {
      const v = await this.getNumber('Distância do deslocamento', { def: d, min: 1e-4 });
      d = v.num;
      break;
    }
    this.offsetDist = d;
    for (;;) {
      const r = await this.getEntity(`Objeto para deslocar ${fmt(d, 3)} mm`, { allowEmpty: true });
      if (!r) break;
      const sh = r.shape;
      const side = await this.getPoint('Clique do lado para onde vai a cópia', {
        preview: (nodes, p) => { const o = offsetShape(sh, d, p); if (o.shape) this.ghost(nodes, [o.shape]); },
      });
      const o = offsetShape(sh, d, side.p);
      if (o.error) { this.log(o.error, 'err'); continue; }
      this.addShapes([o.shape]);
    }
  },

  /** Concordar e chanfrar: escolhe duas linhas e faz o canto. */
  async cornerCommand(kind) {
    const isF = kind === 'fillet';
    for (;;) {
      const size = isF ? `raio ${fmt(this.filletR || 0, 3)} mm` : `distâncias ${fmt(this.chamD1 ?? 1, 3)} e ${fmt(this.chamD2 ?? this.chamD1 ?? 1, 3)} mm`;
      const r1 = await this.getEntity(`Primeira linha (${size})`, {
        keywords: isF ? [['R', 'Raio'], ['P', 'Polilinha toda']] : [['D', 'Distâncias'], ['P', 'Polilinha toda']],
      });
      if (r1.kw === 'R') {
        this.filletR = (await this.getNumber('Raio da concordância', { def: this.filletR || 0, min: 0 })).num;
        continue;
      }
      if (r1.kw === 'D') {
        this.chamD1 = (await this.getNumber('Primeira distância', { def: this.chamD1 ?? 1, min: 0 })).num;
        this.chamD2 = (await this.getNumber('Segunda distância', { def: this.chamD1, min: 0 })).num;
        continue;
      }
      if (r1.kw === 'P') {
        const r = await this.getEntity('Retângulo, polígono ou polilinha (todos os cantos)');
        const sh = r.shape;
        const s = isF ? this.filletR || 0 : this.chamD1 ?? 1;
        if (sh.type === 'rect' && isF) {
          this.edit(() => { sh.r = r4(s); });
          return;
        }
        const res = cornerAll(sh, s, kind);
        if (res.error) throw new Error(res.error);
        this.edit(() => this.replaceShape(sh, res.add));
        return;
      }
      const r2 = await this.getEntity('Segunda linha', {
        hoverPreview: (nodes, sh, p) => {
          if (sh === r1.shape && isWire(sh)) return;
          const A = isWire(r1.shape) ? r1.shape : null;
          const B = isWire(sh) ? sh : null;
          if (A?.type === 'seg' && B?.type === 'seg') {
            const res = isF ? filletSegs(A, r1.p, B, p, this.filletR || 0) : chamferSegs(A, r1.p, B, p, this.chamD1 ?? 1, this.chamD2 ?? this.chamD1 ?? 1);
            if (!res.error) this.ghost(nodes, [...res.replace, ...res.add], 'sk-ghost');
          }
        },
      });
      const before = this.snapshot();
      const A = this.wireAt(r1.shape, r1.p);
      const B = r2.shape === r1.shape ? this.wireAt(this.hitEdge(r2.p) || r2.shape, r2.p) : this.wireAt(r2.shape, r2.p);
      const res = !A || !B ? { error: 'Escolha duas linhas retas.' }
        : isF ? filletSegs(A, r1.p, B, r2.p, this.filletR || 0)
          : chamferSegs(A, r1.p, B, r2.p, this.chamD1 ?? 1, this.chamD2 ?? this.chamD1 ?? 1);
      if (res.error) {
        this.shapes = JSON.parse(before);
        this.changed();
        throw new Error(res.error);
      }
      this.replaceShape(A, [res.replace[0]]);
      this.replaceShape(B, [res.replace[1], ...res.add]);
      this.changed(before);
      return;
    }
  },

  cmdFillet() { return this.cornerCommand('fillet'); },
  cmdChamfer() { return this.cornerCommand('chamfer'); },

  async cmdBreak() {
    const r = await this.getEntity('Objeto para quebrar (o clique é o 1º ponto da quebra)');
    const p1 = r.p;
    const p2 = (await this.getPoint('Segundo ponto da quebra', { base: p1 })).p;
    const before = this.snapshot();
    const target = this.wireAt(r.shape, p1);
    const res = target ? breakEntity(target, p1, p2) : { error: 'Este objeto não pode ser quebrado.' };
    if (res.error) {
      this.shapes = JSON.parse(before);
      this.changed();
      throw new Error(res.error);
    }
    this.replaceShape(target, res.add);
    this.changed(before);
  },

  async cmdErase() {
    const sel = await this.getSel('Objetos para apagar');
    const ids = new Set(sel.map((s) => s.id));
    this.edit(() => {
      this.shapes = this.shapes.filter((s) => !ids.has(s.id));
      this.sel.clear();
    });
  },

  async cmdExplode() {
    const sel = await this.getSel('Objetos para explodir');
    let n = 0;
    this.edit(() => {
      for (const s of sel) {
        if (isWire(s) && s.type !== 'pl') continue;
        if (this.explodeInPlace(s)) n += 1;
      }
      this.sel.clear();
    });
    this.log(n ? `${n} objeto(s) virou(aram) linhas soltas.` : 'Nada para explodir (já são linhas soltas).', 'muted');
  },

  async cmdArray() {
    const sel = await this.getSel('Objetos para a matriz');
    const k = await this.getKeyword('Tipo de matriz [Retangular/Polar]', [['R', 'Retangular'], ['P', 'Polar (em círculo)']], 'R');
    if (k.kw === 'P') {
      const c = (await this.getPoint('Centro da matriz')).p;
      const n = (await this.getNumber('Quantidade (com o original)', { def: 6, min: 2, int: true })).num;
      const total = (await this.getNumber('Ângulo total', { def: 360 })).num;
      const step = Math.abs(total) >= 360 ? total / n : total / (n - 1);
      this.edit(() => {
        for (let i = 1; i < n; i++) this.transformSel(sel, Xf.rotate(c[0], c[1], step * i), true);
      });
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of sel) for (const [x, y] of shapeOutline(s)) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    const cols = (await this.getNumber('Colunas', { def: 3, min: 1, int: true })).num;
    const rows = (await this.getNumber('Linhas', { def: 2, min: 1, int: true })).num;
    const dx = cols > 1 ? (await this.getNumber('Distância entre colunas (de centro a centro)', { def: r4(maxX - minX + 5) })).num : 0;
    const dy = rows > 1 ? (await this.getNumber('Distância entre linhas (de centro a centro)', { def: r4(maxY - minY + 5) })).num : 0;
    this.edit(() => {
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if (i || j) this.transformSel(sel, Xf.move(dx * i, dy * j), true);
    });
  },

  // --- ferramentas -------------------------------------------------------------------
  async cmdDist() {
    const a = (await this.getPoint('Primeiro ponto')).p;
    const b = (await this.getPoint('Segundo ponto', { base: a, preview: (nodes, p) => this.rubber(nodes, a, p) })).p;
    this.log(`Distância = ${fmt(dist(a, b), 4)} mm · ΔX = ${fmt(b[0] - a[0], 4)} · ΔY = ${fmt(b[1] - a[1], 4)} · ângulo = ${fmt(angOf(a, b), 2)}°`, 'result');
  },

  async cmdExtrude() {
    const v = await this.getNumber('Altura da extrusão', { def: this.opts.h, min: 0.1 });
    this.opts.mode = 'extrude';
    this.opts.h = v.num;
    this.regionDirty = true;
    this.updateHint();
    this.renderSide();
    setTimeout(() => this.finish(), 0);
  },

  async cmdRevolve() {
    const v = await this.getNumber('Ângulo do giro (o eixo é a linha azul X = 0)', { def: this.opts.angle || 360, min: 1 });
    this.opts.mode = 'revolve';
    this.opts.angle = Math.min(360, v.num);
    this.regionDirty = true;
    this.updateHint();
    this.renderSide();
    setTimeout(() => this.finish(), 0);
  },

  cmdHole() {
    this.setHoleMode(!this.holeMode);
    this.log(this.holeMode ? 'Modo FURO ligado: o que desenhar agora vira furo.' : 'Modo FURO desligado.', 'muted');
  },

  cmdOrtho() { this.toggleOrtho(); },
  cmdUndo() { this.undo(); },
  cmdRedo() { this.redo(); },
  cmdZoom() { this.fit(); this.render(); },

  cmdHelp() {
    this.log('Comandos (atalho): ' + COMMANDS.map((c) => `${c.label} (${shortcutOf(c)})`).join(' · '), 'muted');
    this.showCmdHelp = true;
    this.sel.clear();
    this.renderSide();
  },
};

// ---------------------------------------------------------------------------
function circumcircle(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = a[0] * a[0] + a[1] * a[1], b2 = b[0] * b[0] + b[1] * b[1], c2 = c[0] * c[0] + c[1] * c[1];
  const x = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const y = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { c: [x, y], r: Math.hypot(a[0] - x, a[1] - y) };
}

/** Arco que começa em a, passa por b e termina em c. */
function arc3(a, b, c, hole) {
  const k = circumcircle(a, b, c);
  if (!k) return null;
  const A = (angOf(k.c, a) + 360) % 360, B = (angOf(k.c, b) + 360) % 360, C = (angOf(k.c, c) + 360) % 360;
  const ccw = (B - A + 360) % 360 < (C - A + 360) % 360;
  return {
    id: newShapeId(), type: 'arc', x: r4(k.c[0]), y: r4(k.c[1]), r: r4(k.r),
    a0: r4(ccw ? A : C), a1: r4(ccw ? C : A), hole: !!hole,
  };
}

export { circumcircle, arc3 };
