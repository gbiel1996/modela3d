// Painel "Unir peças": escolhe a base, o tipo de união e mostra o resultado
// na área 3D antes de aplicar.
import { el, icon, fmt, numField, toast } from './dom.js';
import { JOIN_MODES, modeInfo, computeJoin, guessBase, isFastener } from './join.js';
import { MODE_ART } from './icons.js';
import { worldBounds, centerMesh } from './kernel.js';
import { makePart } from './doc.js';
import { prefs } from './store.js';

const DEFAULTS = {
  mode: 'emboss',
  amounts: { emboss: 1.0, flush: 0.6, deboss: 0.6 },
  face: 'top',
  center: false,
  clip: true,
  output: 'merge',
  mirror: true,
  fastener: 'tap', // ao furar com parafuso: 'tap' (com rosca) | 'clear' (sem rosca) | 'exact'
  fastFit: 'normal',
};

export class JoinPanel {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.active = false;
    this.timer = null;
    this.last = null;
  }

  open(parts) {
    const base = guessBase(parts, worldBounds);
    this.parts = parts;
    this.baseId = base.id;
    const saved = prefs.get('joinOpts', {});
    this.o = { ...DEFAULTS, ...saved, amounts: { ...DEFAULTS.amounts, ...(saved.amounts || {}) } };
    this.active = true;
    document.body.classList.add('joining');
    this.app.viewport.setLocked(true);
    this.render();
    this.schedule(0);
  }

  get base() {
    return this.parts.find((p) => p.id === this.baseId);
  }

  get tools() {
    return this.parts.filter((p) => p.id !== this.baseId);
  }

  close() {
    if (!this.active) return;
    this.active = false;
    clearTimeout(this.timer);
    document.body.classList.remove('joining');
    this.app.viewport.clearPreview(true);
    this.app.viewport.setLocked(false);
    this.host.innerHTML = '';
    this.host.hidden = true;
    this.app.ui.showMainPanels();
  }

  save() {
    prefs.set('joinOpts', this.o);
  }

  set(patch) {
    Object.assign(this.o, patch);
    this.save();
    this.render();
    this.schedule();
  }

  render() {
    const o = this.o;
    const mode = modeInfo(o.mode);
    const relief = mode.group === 'relief';
    this.host.hidden = false;
    this.host.innerHTML = '';

    const baseSel = el('select', { id: 'join-base', 'aria-label': 'Peça base' },
      ...this.parts.map((p) => el('option', { value: p.id }, p.name))
    );
    baseSel.value = this.baseId;
    baseSel.addEventListener('change', () => {
      this.baseId = baseSel.value;
      this.render();
      this.schedule();
    });

    const card = (m) =>
      el('button', {
        class: 'mode-card' + (o.mode === m.id ? ' on' : ''),
        'aria-pressed': String(o.mode === m.id),
        onclick: () => this.set({ mode: m.id }),
      },
        el('span', { class: 'mode-art', html: MODE_ART[m.id] }),
        el('span', { class: 'mode-text' }, el('b', {}, m.label), el('small', {}, m.desc))
      );

    this.host.append(
      el('div', { class: 'join-head' },
        el('h2', {}, icon('join'), 'Unir peças'),
        el('button', { class: 'icon-btn', title: 'Cancelar (Esc)', 'aria-label': 'Cancelar', onclick: () => this.close() }, icon('x'))
      ),
      el('section', { class: 'prop-section' },
        el('label', { class: 'field wide' }, el('span', {}, 'Peça base (o chaveiro)'), baseSel),
        el('div', { class: 'tools-line' },
          el('span', { class: 'muted small' }, 'Aplicar na base:'),
          ...this.tools.map((t) => el('span', { class: 'tool-chip' }, el('span', { class: 'dot', style: { background: t.color } }), t.name))
        )
      ),
      el('section', { class: 'prop-section' },
        el('h3', {}, 'Logo ou texto na base'),
        el('div', { class: 'mode-grid' }, ...JOIN_MODES.filter((m) => m.group === 'relief').map(card)),
        el('h3', { class: 'mt' }, 'Outras operações'),
        el('div', { class: 'mode-grid small' }, ...JOIN_MODES.filter((m) => m.group === 'basic').map(card))
      )
    );

    if (relief) {
      const opts = el('section', { class: 'prop-section' }, el('h3', {}, 'Ajustes'));
      if (mode.amountLabel) {
        const amount = o.amounts[o.mode] ?? mode.def;
        const layers = Math.round((amount / 0.2) * 10) / 10;
        opts.append(
          el('label', { class: 'field wide' },
            el('span', {}, mode.amountLabel),
            numField({
              key: 'join.amount', value: amount, min: 0.1, max: 50, step: 0.2, unit: 'mm',
              onCommit: (v) => this.set({ amounts: { ...o.amounts, [o.mode]: v } }),
            })
          ),
          el('div', { class: 'chips' },
            ...[[0.4, '2 camadas'], [0.6, '3 camadas'], [1.0, '5 camadas'], [1.5, '1,5 mm'], [2.0, '2 mm']].map(([v, lab]) =>
              el('button', {
                class: 'chip-btn' + (Math.abs(amount - v) < 1e-6 ? ' on' : ''),
                onclick: () => this.set({ amounts: { ...o.amounts, [o.mode]: v } }),
              }, lab)
            )
          ),
          el('p', { class: 'muted small' }, `≈ ${fmt(layers, 1)} camadas de 0,2 mm. Use múltiplos da altura de camada para um acabamento perfeito.`)
        );
      }
      opts.append(
        el('div', { class: 'field wide' },
          el('span', {}, 'Em qual face?'),
          segmented([['top', 'Em cima'], ['bottom', 'Embaixo']], o.face, (v) => this.set({ face: v }))
        )
      );
      if (o.mode === 'emboss') {
        opts.append(
          el('div', { class: 'field wide' },
            el('span', {}, 'Resultado'),
            segmented([['merge', 'Uma peça só'], ['separate', 'Separado (multicor)']], o.output, (v) => this.set({ output: v }))
          )
        );
      }
      opts.append(
        checkbox('Centralizar na base', o.center, (v) => this.set({ center: v }), 'Move o logo/texto para o centro da base'),
        o.mode === 'emboss' ? checkbox('Cortar o que passar da borda', o.clip, (v) => this.set({ clip: v })) : null,
        o.face === 'bottom' ? checkbox('Espelhar para ler por baixo', o.mirror, (v) => this.set({ mirror: v })) : null
      );
      this.host.append(opts);
    }

    const fasteners = this.tools.filter(isFastener);
    if (o.mode === 'subtract' && fasteners.length) {
      const hasScrew = fasteners.some((t) => t.kind !== 'nut' && t.kind !== 'washer');
      const sec = el('section', { class: 'prop-section' },
        el('h3', {}, 'Furo para o parafuso'),
        el('p', { class: 'muted small' }, `${fasteners.length} peça(s) de fixação: ${fasteners.map((t) => t.name).join(', ')}.`)
      );
      if (hasScrew) {
        sec.append(el('div', { class: 'field wide' },
          el('span', {}, 'O furo leva rosca?'),
          segmented([['tap', 'Com rosca'], ['clear', 'Sem rosca (passa)'], ['exact', 'Formato exato']], o.fastener, (v) => this.set({ fastener: v }))
        ));
      } else if (o.fastener === 'exact') {
        sec.append(checkbox('Encaixe com folga (em vez do formato exato)', false, (v) => this.set({ fastener: v ? 'tap' : 'exact' })));
      }
      if (o.fastener !== 'exact') {
        sec.append(el('div', { class: 'field wide' },
          el('span', {}, 'Folga'),
          segmented([['tight', 'Justa'], ['normal', 'Normal'], ['loose', 'Folgada']], o.fastFit, (v) => this.set({ fastFit: v }))
        ));
      }
      sec.append(el('p', { class: 'muted small' },
        o.fastener === 'exact'
          ? 'Tira o volume exatamente como a peça é (sem folga): o parafuso impresso não vai entrar.'
          : o.fastener === 'tap'
            ? 'Rosca no furo com folga para a impressora, e rebaixo para a cabeça. Porcas e arruelas viram encaixe.'
            : 'Furo liso de passagem (ISO 273) e rebaixo para a cabeça: use com porca. Porcas e arruelas viram encaixe.'
      ));
      this.host.append(sec);
    }

    this.resultBox = el('div', { class: 'result-box', 'aria-live': 'polite' }, el('p', { class: 'muted' }, 'Calculando…'));
    this.applyBtn = el('button', { class: 'btn primary', onclick: () => this.apply(), disabled: true }, icon('check'), 'Aplicar');
    this.host.append(
      el('section', { class: 'prop-section' }, el('h3', {}, 'Resultado'), this.resultBox),
      el('div', { class: 'join-actions' },
        el('button', { class: 'btn', onclick: () => this.close() }, 'Cancelar'),
        this.applyBtn
      )
    );
  }

  schedule(delay = 140) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.compute(), delay);
  }

  options() {
    const o = this.o;
    const mode = modeInfo(o.mode);
    return {
      mode: o.mode,
      amount: o.amounts[o.mode] ?? mode.def ?? 1,
      face: o.face,
      center: o.center,
      clip: o.clip,
      output: o.output,
      mirror: o.mirror,
      fastener: o.fastener,
      fastFit: o.fastFit,
    };
  }

  compute() {
    if (!this.active) return;
    const opts = this.options();
    try {
      const t0 = performance.now();
      const res = computeJoin(this.base, this.tools, opts);
      this.last = { res, opts };
      this.app.viewport.showPreview(res.results, this.parts.map((p) => p.id));
      this.showSummary(res, opts, performance.now() - t0);
      this.applyBtn.disabled = false;
    } catch (e) {
      console.error(e);
      this.last = null;
      this.app.viewport.clearPreview(true);
      this.resultBox.innerHTML = '';
      this.resultBox.append(el('p', { class: 'warn' }, e.message || String(e)));
      this.applyBtn.disabled = true;
    }
  }

  showSummary(res, opts, ms) {
    const n = res.results.length;
    const a = fmt(opts.amount) + ' mm';
    const tools = this.tools.length;
    const lines = {
      emboss: opts.output === 'separate'
        ? `Base + ${tools} peça(s) em relevo de ${a}, separadas para imprimir em outra cor.`
        : `Uma peça só, com relevo de ${a} para fora.`,
      flush: `Base com encaixe + ${n - 1} peça(s) no mesmo nível, com ${a} de profundidade. Imprima cada uma de uma cor.`,
      deboss: `Uma peça só, com o desenho gravado ${a} para dentro.`,
      through: 'Uma peça só, com o desenho recortado de lado a lado.',
      union: 'As peças viram uma só.',
      subtract: this.tools.some(isFastener) && opts.fastener !== 'exact'
        ? `A base fica com o furo ${opts.fastener === 'tap' ? 'roscado' : 'de passagem'} para cada parafuso (e encaixe para porcas e arruelas). Os parafusos continuam no projeto.`
        : 'A base fica com o furo no formato das outras peças.',
      intersect: 'Fica só a parte em comum entre as peças.',
    };
    this.resultBox.innerHTML = '';
    this.resultBox.append(el('p', {}, lines[opts.mode] || ''));
    if (opts.mode === 'flush' || (opts.mode === 'emboss' && opts.output === 'separate')) {
      this.resultBox.append(el('p', { class: 'muted small' }, 'Exporte em 3MF: cada cor vira uma parte do mesmo objeto no fatiador (Bambu Studio, OrcaSlicer, PrusaSlicer).'));
    }
    if (opts.mode === 'deboss') {
      this.resultBox.append(el('p', { class: 'muted small' }, 'Quer o desenho colorido? Use "Faceado": ele preenche a gravação com outra cor.'));
    }
    for (const w of res.warnings) this.resultBox.append(el('p', { class: 'warn' }, w));
    if (ms > 600) this.resultBox.append(el('p', { class: 'muted small' }, `Cálculo levou ${fmt(ms / 1000, 1)} s.`));
  }

  apply() {
    if (!this.last) return;
    const { res } = this.last;
    const app = this.app;
    const doc = app.doc;
    const kept = new Set(res.results.filter((r) => r.keep).map((r) => r.part.id));
    const newParts = [];
    for (const r of res.results) {
      if (r.keep) continue;
      const { mesh, center } = centerMesh(r.mesh);
      newParts.push(makePart({ name: r.name, color: r.color, mesh, position: center, kind: 'mesh' }));
    }
    const removeIds = this.parts.map((p) => p.id).filter((id) => !kept.has(id));
    const modeLabel = modeInfo(this.o.mode).label;
    this.close();
    doc.checkpoint();
    doc.replace(removeIds, newParts, { select: false });
    doc.setSelection([...kept, ...newParts.map((p) => p.id)]);
    toast(`${modeLabel} aplicado. Use Ctrl+Z se quiser voltar.`, 'ok');
  }
}

function segmented(options, value, onChange) {
  return el('div', { class: 'segmented', role: 'group' },
    ...options.map(([v, label]) =>
      el('button', { class: v === value ? 'on' : '', 'aria-pressed': String(v === value), onclick: () => onChange(v) }, label)
    )
  );
}

function checkbox(label, checked, onChange, title) {
  const input = el('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'check', title }, input, el('span', {}, label));
}
