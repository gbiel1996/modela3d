// Painel "Assistente de furo": escolhe o tipo e as medidas do furo, marca as
// posições clicando na peça e mostra o resultado na área 3D antes de aplicar.
import { el, icon, fmt, numField, toast } from './dom.js';
import {
  HOLE_TYPES, HOLE_DEFAULTS, THREADABLE, CSK_TYPES, CB_TYPES, BEARING_OPTIONS,
  holeDims, computeHoles, markerRadius, snapNormal, faceName, magnetPauseZ, migrateHoleOpts,
} from './holes.js';
import {
  FIT_OPTIONS, PROFILE_OPTIONS, THREAD_STDS, threadSizeOptions, fixThreadStd, tapDrill, fitClearance,
} from './threads.js';
import { HOLE_ART } from './icons.js';
import { worldBounds, centerMesh } from './kernel.js';
import { makePart } from './doc.js';
import { prefs } from './store.js';

const CHAMFER_TYPES = ['simple', 'cbore', 'insert', 'self', 'slot', 'bearing'];
const TEARDROP_TYPES = ['simple', 'csk', 'cbore', 'insert', 'nut', 'self'];
const SCREW_TYPES = ['simple', 'csk', 'cbore', 'insert', 'nut', 'self', 'slot'];
const OVERRIDES = ['cskD', 'cbD', 'cbDepth', 'insD', 'insDepth', 'nutDepth', 'bearDepth'];

export class HolePanel {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.active = false;
    this.timer = null;
    this.last = null;
    this.points = [];
    this.pattern = null; // 'circle' | 'corners' | null
    this.pat = { n: 4, dia: 20, margin: 5 };
  }

  get vp() {
    return this.app.viewport;
  }

  open(part) {
    this.part = part;
    const saved = migrateHoleOpts(prefs.get('holeOpts', {}));
    this.o = { ...HOLE_DEFAULTS, ...saved };
    for (const k of OVERRIDES) this.o[k] = 0;
    this.points = [];
    this.pattern = null;
    this.active = true;
    document.body.classList.add('joining');
    this.vp.setLocked(true);
    this.vp.setPickHandler((e) => this.onPick(e));
    this.addCenter(true);
    this.render();
    this.schedule(0);
  }

  close() {
    if (!this.active) return;
    this.active = false;
    clearTimeout(this.timer);
    document.body.classList.remove('joining');
    this.vp.setPickHandler(null);
    this.vp.clearMarkers();
    this.vp.clearPreview(true);
    this.vp.setLocked(false);
    this.host.innerHTML = '';
    this.host.hidden = true;
    this.app.ui.showMainPanels();
  }

  save() {
    const keep = { ...this.o };
    for (const k of OVERRIDES) delete keep[k];
    prefs.set('holeOpts', keep);
  }

  set(patch, { rerender = true } = {}) {
    const old = { ...this.o };
    Object.assign(this.o, patch);
    fixThreadStd(this.o, patch, old, 'size');
    if ('size' in patch || 'type' in patch || 'std' in patch || 'cskType' in patch || 'cbType' in patch || 'bearing' in patch) {
      for (const k of OVERRIDES) this.o[k] = 0;
    }
    this.save();
    if (rerender) this.render();
    this.updateMarkers();
    this.schedule();
  }

  // --- posições ---------------------------------------------------------------
  /** Encaixa o ponto na grade de 0,5 mm (no plano da face), se o encaixe estiver ligado. */
  snapPoint(p, n) {
    if (!this.vp.snap) return p;
    return p.map((v, i) => (Math.abs(n[i]) < 1e-9 ? Math.round(v * 2) / 2 : Math.round(v * 1000) / 1000));
  }

  addPoint(hit, quiet = false) {
    const n = snapNormal(hit.normal);
    const p = this.snapPoint(hit.point, n);
    if (this.points.some((q) => Math.hypot(q.p[0] - p[0], q.p[1] - p[1], q.p[2] - p[2]) < 0.05)) {
      if (!quiet) toast('Já existe um furo neste ponto.', 'info', 2000);
      return false;
    }
    this.points.push({ p, n });
    return true;
  }

  onPick(e) {
    const hit = this.vp.hitPart(this.part.id, { event: e });
    if (!hit) {
      toast(`Clique em cima da peça "${this.part.name}" para marcar um furo.`, 'info', 2500);
      return;
    }
    if (this.addPoint(hit)) this.changedPoints();
  }

  /** Lança um raio de cima para baixo em (x, y) e acha a superfície de cima. */
  surfaceAt(x, y) {
    const b = worldBounds(this.part);
    return this.vp.hitPart(this.part.id, { origin: [x, y, b.max[2] + 20], dir: [0, 0, -1] });
  }

  topCenter() {
    const b = worldBounds(this.part);
    return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
  }

  addCenter(quiet = false) {
    const [x, y] = this.topCenter();
    const hit = this.surfaceAt(x, y);
    if (!hit) {
      if (!quiet) toast('O centro da peça é vazado: clique na peça para marcar o furo.', 'info', 4000);
      return;
    }
    if (this.addPoint(hit, quiet) && !quiet) this.changedPoints();
  }

  addPattern() {
    const b = worldBounds(this.part);
    const xy = [];
    if (this.pattern === 'circle') {
      const [cx, cy] = this.topCenter();
      const n = Math.max(2, Math.round(this.pat.n));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        xy.push([cx + (Math.cos(a) * this.pat.dia) / 2, cy + (Math.sin(a) * this.pat.dia) / 2]);
      }
    } else if (this.pattern === 'corners') {
      const m = this.pat.margin;
      xy.push([b.min[0] + m, b.min[1] + m], [b.max[0] - m, b.min[1] + m], [b.max[0] - m, b.max[1] - m], [b.min[0] + m, b.max[1] - m]);
    }
    let added = 0, missed = 0;
    for (const [x, y] of xy) {
      const hit = this.surfaceAt(x, y);
      if (!hit) { missed += 1; continue; }
      if (this.addPoint(hit, true)) added += 1;
    }
    if (missed) toast(`${missed} posição(ões) caíram fora da peça e foram puladas.`, 'warn', 4000);
    this.pattern = null;
    if (added) this.changedPoints();
    else this.render();
  }

  removePoint(i) {
    this.points.splice(i, 1);
    this.changedPoints();
  }

  changedPoints() {
    this.render();
    this.updateMarkers();
    this.schedule();
  }

  updateMarkers() {
    if (!this.active) return;
    const r = markerRadius(this.o);
    this.vp.showMarkers(this.points.map((pt) => ({ p: pt.p, n: pt.n, r })));
  }

  // --- interface ---------------------------------------------------------------
  render() {
    const o = this.o;
    const type = HOLE_TYPES.find((t) => t.id === o.type) || HOLE_TYPES[0];
    this.host.hidden = false;
    this.host.innerHTML = '';

    const card = (t) =>
      el('button', {
        class: 'mode-card' + (o.type === t.id ? ' on' : ''),
        'aria-pressed': String(o.type === t.id),
        title: t.desc,
        onclick: () => this.set({ type: t.id }),
      },
        el('span', { class: 'mode-art', html: HOLE_ART[t.id] }),
        el('span', { class: 'mode-text' }, el('b', {}, t.label))
      );

    this.host.append(
      el('div', { class: 'join-head' },
        el('h2', {}, icon('holeWizard'), 'Assistente de furo'),
        el('button', { class: 'icon-btn', title: 'Cancelar (Esc)', 'aria-label': 'Cancelar', onclick: () => this.close() }, icon('x'))
      ),
      el('div', { class: 'tools-line' },
        el('span', { class: 'muted small' }, 'Peça:'),
        el('span', { class: 'tool-chip' }, el('span', { class: 'dot', style: { background: this.part.color } }), this.part.name)
      ),
      el('section', { class: 'prop-section' },
        el('h3', {}, 'Tipo de furo'),
        el('div', { class: 'mode-grid small hole-grid' }, ...HOLE_TYPES.map(card)),
        el('p', { class: 'muted small type-desc' }, type.desc)
      ),
      this.renderSpecs(),
      this.renderPositions()
    );

    this.resultBox = el('div', { class: 'result-box', 'aria-live': 'polite' }, el('p', { class: 'muted' }, 'Calculando…'));
    this.applyBtn = el('button', { class: 'btn primary', onclick: () => this.apply(), disabled: true }, icon('check'), 'Aplicar');
    this.host.append(
      el('section', { class: 'prop-section' }, el('h3', {}, 'Resultado'), this.resultBox),
      el('div', { class: 'join-actions' },
        el('button', { class: 'btn', onclick: () => this.close() }, 'Cancelar'),
        this.applyBtn
      )
    );
    if (this.last && this.last.ok) this.showSummary();
  }

  num(label, key, opts = {}, value) {
    return el('label', { class: 'field' + (opts.wide ? ' wide' : '') },
      el('span', {}, label),
      numField({
        key: 'hole.' + key, value: value ?? this.o[key], min: opts.min ?? 0.1, max: opts.max ?? 500, step: opts.step ?? 0.5,
        unit: opts.unit ?? 'mm', int: opts.int,
        title: opts.title,
        onCommit: (v) => this.set({ [key]: v }, { rerender: !!opts.rerender }),
      })
    );
  }

  select(label, key, options, { wide = true, number = false } = {}) {
    if (typeof options === 'function') options = options(this.o);
    const s = el('select', { dataset: { key: 'hole.' + key } },
      ...options.map((x) => (Array.isArray(x)
        ? el('option', { value: x[0] }, x[1])
        : el('optgroup', { label: x.group }, ...x.options.map(([v, l]) => el('option', { value: v }, l)))))
    );
    s.value = String(this.o[key]);
    s.addEventListener('change', () => this.set({ [key]: number ? +s.value : s.value }));
    s.dataset.key = 'hole.' + key;
    return el('label', { class: 'field' + (wide ? ' wide' : '') }, el('span', {}, label), s);
  }

  check(label, key, title) {
    const input = el('input', { type: 'checkbox' });
    input.checked = !!this.o[key];
    input.addEventListener('change', () => this.set({ [key]: input.checked }));
    return el('label', { class: 'check', title }, input, el('span', {}, label));
  }

  /** Botões lado a lado (segmentado). */
  seg(label, key, options) {
    const o = this.o;
    return el('div', { class: 'field wide' }, el('span', {}, label),
      el('div', { class: 'segmented' },
        ...options.map(([v, l]) => el('button', {
          class: o[key] === v ? 'on' : '', 'aria-pressed': String(o[key] === v), onclick: () => this.set({ [key]: v }),
        }, l))
      )
    );
  }

  /** Parafuso: tipo de rosca + medida (e as medidas digitadas na rosca personalizada). */
  screwRows(label = 'Parafuso') {
    const o = this.o;
    const threaded = o.threaded && THREADABLE.includes(o.type);
    const allowDia = (o.type === 'simple' || o.type === 'slot') && !threaded;
    const rows = [this.select(`${label}: tipo de rosca`, 'std', THREAD_STDS)];
    if (o.std === 'custom') {
      rows.push(el('div', { class: 'grid2 tight' },
        this.num('Diâmetro', 'D', { step: 0.5, rerender: true }),
        this.num('Passo', 'P', { step: 0.25, rerender: true })
      ));
      if (threaded) {
        rows.push(el('div', { class: 'grid2 tight' },
          this.select('Perfil do dente', 'profile', PROFILE_OPTIONS, { wide: false }),
          this.num('Entradas', 'starts', { step: 1, min: 1, max: 8, int: true, unit: '' })
        ));
      }
    } else {
      const opts = [...threadSizeOptions(o.std), ...(allowDia ? [['dia', 'Outro diâmetro (furo liso)…']] : [])];
      const sel = el('select', { dataset: { key: 'hole.size' } }, ...opts.map(([v, l]) => el('option', { value: v }, l)));
      sel.value = o.custom && allowDia ? 'dia' : o.size;
      sel.addEventListener('change', () => {
        if (sel.value === 'dia') this.set({ custom: true });
        else this.set({ custom: false, size: sel.value });
      });
      rows.push(el('label', { class: 'field wide' }, el('span', {}, 'Medida'), sel));
    }
    return rows;
  }

  /** Com ou sem rosca no furo (e as opções de cada um). */
  threadRows(d) {
    const o = this.o;
    const rows = [this.seg('Rosca no furo', 'threaded', [[false, 'Sem rosca (o parafuso passa)'], [true, 'Com rosca']])];
    if (o.threaded) {
      const spec = d.spec;
      rows.push(
        el('p', { class: 'muted small' }, `Rosca ${spec.label}: Ø ${fmt(spec.D)} mm · passo ${fmt(spec.P, 3)} mm · furo da broca ≈ ${fmt(tapDrill(spec, fitClearance(o.fit)), 2)} mm`),
        el('div', { class: 'grid2 tight' },
          this.select('Folga para impressão', 'fit', FIT_OPTIONS, { wide: false }),
          this.select('Sentido', 'hand', [['right', 'Direita'], ['left', 'Esquerda']], { wide: false })
        )
      );
    } else {
      rows.push(this.passRow(d));
    }
    return rows;
  }

  /** Furo liso: folga ISO 273 (ou o diâmetro digitado). */
  passRow(d) {
    const o = this.o;
    if (o.custom && (o.type === 'simple' || o.type === 'slot')) return this.num('Diâmetro do furo', 'dia', { step: 0.1, wide: true });
    return this.select(`Folga do furo (Ø ${fmt(d.pass)} mm)`, 'fitClass', [[0, 'Justa'], [1, 'Normal'], [2, 'Folgada']], { number: true });
  }

  renderSpecs() {
    const o = this.o;
    const d = holeDims(o);
    const rows = [];
    const depthRows = (label = 'Profundidade') => [
      this.seg(label, 'through', [[true, 'Passante'], [false, 'Cego (com fundo)']]),
      o.through ? null : this.num('Profundidade do furo', 'depth', { wide: true, step: 1 }),
    ];

    switch (o.type) {
      case 'simple':
        rows.push(...this.screwRows('Parafuso ou rosca'), ...this.threadRows(d), ...depthRows());
        break;
      case 'csk':
        rows.push(
          this.select('Tipo de parafuso', 'cskType', CSK_TYPES),
          ...this.screwRows(),
          ...this.threadRows(d),
          this.num(`Ø do escareado (${d.cskAngle}°)`, 'cskD', { wide: true, step: 0.2 }, d.cskD),
          ...depthRows()
        );
        break;
      case 'cbore':
        rows.push(
          this.select('Tipo de parafuso', 'cbType', CB_TYPES),
          ...this.screwRows(),
          ...this.threadRows(d),
          el('div', { class: 'grid2 tight' },
            this.num('Ø do rebaixo', 'cbD', { step: 0.2 }, d.cbD),
            this.num('Fundo do rebaixo', 'cbDepth', { step: 0.2 }, d.cbDepth)
          ),
          ...depthRows()
        );
        break;
      case 'insert':
        rows.push(...this.screwRows('Inserto para parafuso'),
          el('div', { class: 'grid2 tight' },
            this.num('Ø do furo', 'insD', { step: 0.1 }, d.insD),
            this.num('Profundidade', 'insDepth', { step: 0.5 }, d.insDepth)
          ),
          el('p', { class: 'muted small' }, 'Medidas de insertos comuns (tipo Ruthex/CNC Kitchen). Confira na embalagem do seu inserto.'),
          this.seg('Profundidade', 'through', [[false, 'Do inserto'], [true, 'Passante']]));
        break;
      case 'nut':
        rows.push(...this.screwRows(),
          this.select(`Folga do furo do parafuso (Ø ${fmt(d.pass)} mm)`, 'fitClass', [[0, 'Justa'], [1, 'Normal'], [2, 'Folgada']], { number: true }),
          this.seg('Como a porca entra', 'nutPos', [['face', 'Por cima (na face)'], ['side', 'Pelo lado (rasgo)']]));
        if (o.nutPos === 'side') {
          rows.push(el('div', { class: 'grid2 tight' },
            this.num('Da face até a porca', 'nutAt', { step: 0.5 }),
            this.select('Saída do rasgo', 'nutAngle', [[0, '0°'], [90, '90°'], [180, '180°'], [270, '270°']], { wide: false, number: true })
          ));
        } else {
          rows.push(this.num('Fundo do encaixe', 'nutDepth', { wide: true, step: 0.2 }, d.nutDepth));
        }
        rows.push(el('p', { class: 'muted small' }, `Porca ${d.spec.label}: chave ${fmt(d.M.s, 1)} mm (encaixe com ${fmt(d.nutS, 1)} mm).`), ...depthRows('Furo do parafuso'));
        break;
      case 'self':
        rows.push(...this.screwRows(), el('p', { class: 'muted small' }, `Furo-guia de ${fmt(d.pilot)} mm. Parafusos para plástico (tipo PT) seguram melhor.`), ...depthRows());
        break;
      case 'magnet':
        rows.push(
          el('div', { class: 'grid2 tight' },
            this.num('Ø do ímã', 'magD', { step: 0.5 }),
            this.num('Altura do ímã', 'magH', { step: 0.5 })
          ),
          el('div', { class: 'chips mt-s' },
            ...[[3, 2], [5, 2], [6, 2], [6, 3], [8, 2], [8, 3], [10, 2], [10, 3], [12, 3], [15, 3], [20, 3]].map(([D, H]) =>
              el('button', {
                class: 'chip-btn' + (o.magD === D && o.magH === H ? ' on' : ''),
                onclick: () => this.set({ magD: D, magH: H }),
              }, `${D}×${H}`))
          ),
          this.num('Folga em volta', 'magClr', { wide: true, step: 0.05, min: 0 }),
          this.check('Ímã escondido dentro da peça (pausar a impressão)', 'hidden'),
          o.hidden ? this.num('Camada por cima do ímã', 'cover', { wide: true, step: 0.2, min: 0.2 }) : null
        );
        break;
      case 'slot':
        rows.push(...this.screwRows(), this.passRow(d),
          el('div', { class: 'grid2 tight' },
            this.num('Comprimento', 'slotLen', { step: 1, min: 0 }),
            this.num('Ângulo', 'slotAngle', { step: 15, unit: '°', min: -360, max: 360 })
          ),
          ...depthRows());
        break;
      case 'bearing': {
        const b = d.bearing;
        rows.push(
          this.select('Rolamento', 'bearing', BEARING_OPTIONS),
          this.select('Encaixe', 'bearFit', [['press', 'Apertado (prensado)'], ['normal', 'Normal'], ['loose', 'Folgado (entra com a mão)']]),
          el('p', { class: 'muted small' }, `Encaixe Ø ${fmt(b.D + 2 * b.clr, 2)} mm × ${fmt(b.B)} mm de fundo.`),
          this.num('Fundo do encaixe', 'bearDepth', { wide: true, step: 0.5 }, b.B),
          this.seg('Furo para o eixo', 'bearShaft', [[true, `Passante (Ø ${fmt(b.d + 1.5)} mm)`], [false, 'Sem furo']])
        );
        break;
      }
    }
    if (CHAMFER_TYPES.includes(o.type) || (o.type === 'simple' && o.threaded)) rows.push(this.check('Chanfro na entrada (encaixa mais fácil)', 'chamfer'));
    if (TEARDROP_TYPES.includes(o.type) && !(o.threaded && THREADABLE.includes(o.type))) {
      rows.push(this.check('Formato gota (furo deitado imprime sem suporte)', 'teardrop', 'Para furos na lateral da peça: a ponta da gota fica para cima'));
    }
    return el('section', { class: 'prop-section' }, el('h3', {}, 'Medidas'), ...rows.filter(Boolean));
  }

  renderPositions() {
    const sec = el('section', { class: 'prop-section' },
      el('h3', {}, `Posições (${this.points.length})`),
      el('p', { class: 'muted small' }, 'Clique na peça, em qualquer face, para pôr um furo. O furo entra reto na face clicada.'),
      el('div', { class: 'chips' },
        el('button', { class: 'chip-btn', onclick: () => this.addCenter() }, '+ Centro'),
        el('button', { class: 'chip-btn' + (this.pattern === 'corners' ? ' on' : ''), onclick: () => { this.pattern = this.pattern === 'corners' ? null : 'corners'; this.render(); } }, '4 cantos'),
        el('button', { class: 'chip-btn' + (this.pattern === 'circle' ? ' on' : ''), onclick: () => { this.pattern = this.pattern === 'circle' ? null : 'circle'; this.render(); } }, 'Em círculo'),
        this.points.length ? el('button', { class: 'chip-btn', onclick: () => { this.points = []; this.changedPoints(); } }, 'Limpar') : null
      )
    );
    if (this.pattern) {
      const pnum = (label, key, opts) => el('label', { class: 'field' }, el('span', {}, label),
        numField({ value: this.pat[key], min: opts.min, max: opts.max ?? 1000, step: opts.step, int: opts.int, unit: opts.unit ?? 'mm', onCommit: (v) => { this.pat[key] = v; } }));
      sec.append(el('div', { class: 'pattern-box' },
        this.pattern === 'circle'
          ? el('div', { class: 'grid2 tight' }, pnum('Quantidade', 'n', { min: 2, max: 72, step: 1, int: true, unit: '' }), pnum('Ø do círculo', 'dia', { min: 1, step: 1 }))
          : pnum('Distância da borda', 'margin', { min: 0, step: 0.5 }),
        el('p', { class: 'muted small' }, 'Na face de cima, em volta do centro da peça.'),
        el('button', { class: 'btn primary small', onclick: () => this.addPattern() }, 'Criar furos')
      ));
    }
    const list = el('div', { class: 'hole-list' });
    this.points.slice(0, 40).forEach((pt, i) => {
      const fields = [0, 1, 2].map((k) => el('label', { class: 'field' },
        el('span', {}, el('em', { class: 'ax ax' + k }, 'XYZ'[k])),
        numField({
          value: pt.p[k], step: 1, unit: '',
          onCommit: (v) => { pt.p[k] = v; this.updateMarkers(); this.schedule(); },
        })
      ));
      list.append(el('div', { class: 'hole-row' },
        el('div', { class: 'hole-row-head' },
          el('b', {}, `Furo ${i + 1}`),
          el('span', { class: 'muted small' }, `face ${faceName(pt.n)}`),
          el('button', { class: 'icon-btn small', title: 'Tirar este furo', 'aria-label': `Tirar furo ${i + 1}`, onclick: () => this.removePoint(i) }, icon('trash'))
        ),
        el('div', { class: 'grid3' }, ...fields)
      ));
    });
    if (this.points.length > 40) list.append(el('p', { class: 'muted small' }, `… e mais ${this.points.length - 40} furos.`));
    sec.append(list);
    return sec;
  }

  // --- cálculo --------------------------------------------------------------------
  schedule(delay = 160) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.compute(), delay);
  }

  compute() {
    if (!this.active) return;
    if (!this.points.length) {
      this.last = null;
      this.vp.clearPreview(true);
      this.resultBox.innerHTML = '';
      this.resultBox.append(el('p', { class: 'muted' }, 'Clique na peça para marcar onde vai cada furo.'));
      this.applyBtn.disabled = true;
      return;
    }
    try {
      document.body.classList.add('busy');
      const t0 = performance.now();
      const res = computeHoles(this.part, this.o, this.points);
      this.last = { ok: true, res, ms: performance.now() - t0 };
      this.vp.showPreview([{ mesh: res.mesh, color: this.part.color }], [this.part.id]);
      this.updateMarkers();
      this.showSummary();
      this.applyBtn.disabled = false;
    } catch (e) {
      console.error(e);
      this.last = null;
      this.vp.clearPreview(true);
      this.resultBox.innerHTML = '';
      this.resultBox.append(el('p', { class: 'warn' }, e.message || String(e)));
      this.applyBtn.disabled = true;
    } finally {
      document.body.classList.remove('busy');
    }
  }

  showSummary() {
    const { res, ms } = this.last;
    const o = this.o;
    const type = HOLE_TYPES.find((t) => t.id === o.type);
    const n = this.points.length;
    this.resultBox.innerHTML = '';
    const d = holeDims(o);
    const what = d.threaded ? ` com rosca ${d.spec.label}` : '';
    this.resultBox.append(el('p', {}, `${n} ${n > 1 ? 'furos' : 'furo'} do tipo "${type.label}"${what}: ${n > 1 ? 'tiram' : 'tira'} ${fmt(res.removed / 1000, 2)} cm³ da peça.`));
    if (o.type === 'magnet' && o.hidden) {
      const zs = this.points.map((pt) => magnetPauseZ(o, pt)).filter((z) => z != null);
      if (zs.length) {
        const z = Math.min(...zs);
        this.resultBox.append(el('p', { class: 'muted small' }, `Pause a impressão quando ela chegar perto de Z = ${fmt(z, 2)} mm (antes de fechar o encaixe), coloque o ímã e continue.`));
      }
    }
    if (this.part.kind !== 'mesh') {
      this.resultBox.append(el('p', { class: 'muted small' }, 'Depois de aplicar, as medidas da forma não podem mais ser editadas (Ctrl+Z desfaz).'));
    }
    for (const w of res.warnings) this.resultBox.append(el('p', { class: 'warn' }, w));
    if (ms > 600) this.resultBox.append(el('p', { class: 'muted small' }, `Cálculo levou ${fmt(ms / 1000, 1)} s.`));
  }

  apply() {
    if (!this.last?.ok) return;
    const { mesh, center } = centerMesh(this.last.res.mesh);
    const part = this.part;
    const np = makePart({ name: part.name, color: part.color, mesh, position: center, kind: 'mesh' });
    const n = this.points.length;
    this.close();
    const doc = this.app.doc;
    doc.checkpoint();
    doc.replace([part.id], [np]);
    toast(`${n} furo(s) aplicado(s). Use Ctrl+Z se quiser voltar.`, 'ok');
  }
}
