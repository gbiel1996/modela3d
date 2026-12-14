// Painéis da interface: formas (esquerda), propriedades e lista de peças (direita).
import { el, icon, fmt, numField } from './dom.js';
import { SHAPES, fontList } from './shapes.js';
import { FILAMENT_COLORS } from './doc.js';
import { partSize, worldBounds, triangleCount, meshVolume } from './kernel.js';
import { prefs } from './store.js';

export const BEDS = [
  { id: '256', label: 'Bambu Lab A1 / P1 / X1 (256 × 256)', w: 256, d: 256 },
  { id: '180', label: 'Bambu Lab A1 mini (180 × 180)', w: 180, d: 180 },
  { id: '220', label: 'Ender 3 e similares (220 × 220)', w: 220, d: 220 },
  { id: '250x210', label: 'Prusa MK3 / MK4 (250 × 210)', w: 250, d: 210 },
  { id: '235', label: 'Ender 3 V2/V3 (235 × 235)', w: 235, d: 235 },
  { id: '300', label: 'Grande (300 × 300)', w: 300, d: 300 },
];

// ---------------------------------------------------------------------------
// Paleta de formas (esquerda)
// ---------------------------------------------------------------------------
export function buildPalette(app, host) {
  const tile = (iconName, label, title, onclick) =>
    el('button', { class: 'tile', title, onclick }, icon(iconName), el('span', {}, label));

  host.append(
    el('div', { class: 'pal-section' },
      el('button', { class: 'draw-btn', title: 'Desenhar uma peça do zero, com medidas (D)', onclick: () => app.drawNew() },
        icon('pen'),
        el('span', {}, el('b', {}, 'Desenhar peça'), el('small', {}, 'Linhas, curvas, furos e medidas'))
      )
    ),
    el('div', { class: 'pal-section' },
      el('h3', {}, 'Chaveiros prontos'),
      el('div', { class: 'tiles' },
        tile('tag', 'Retangular', 'Chaveiro retangular com furo para argola', () => app.addTemplate('tag-rect')),
        tile('tagRound', 'Redondo', 'Chaveiro redondo com furo para argola', () => app.addTemplate('tag-round')),
        tile('nameTag', 'Com nome', 'Nome em letra cursiva com base contornando as letras', () => app.addTemplate('name'))
      )
    ),
    el('div', { class: 'pal-section' },
      el('h3', {}, 'Logo e texto'),
      el('div', { class: 'tiles' },
        tile('text', 'Texto', 'Adicionar um texto', () => app.addShape('text')),
        tile('svgLogo', 'Logo SVG', 'Importar um logo em SVG (vetor) — o melhor resultado', () => app.importDialog('svg')),
        tile('image', 'Logo imagem', 'Importar um logo em PNG ou JPG (de preferência com fundo branco ou transparente)', () => app.importDialog('image'))
      )
    ),
    el('div', { class: 'pal-section' },
      el('h3', {}, 'Furos, roscas e fixadores'),
      el('div', { class: 'tiles' },
        tile('holeWizard', 'Furo…', 'Assistente de furo: furo simples, escareado, rebaixado, roscado, para inserto, porca, ímã… (H)', () => app.openHoles()),
        tile('bolt', 'Parafuso', 'Parafuso com rosca de verdade: sextavado, Allen, escareado, recartilhado…', () => app.addShape('bolt', {}, { noTarget: true })),
        tile('nut', 'Porca', 'Porca: sextavada, quadrada, flangeada, cega, borboleta, recartilhada, castelo…', () => app.addShape('nut', {}, { noTarget: true })),
        tile('washer', 'Arruela', 'Arruela lisa, larga ou espaçador', () => app.addShape('washer', {}, { noTarget: true })),
        tile('threadRod', 'Barra roscada', 'Barra roscada: métrica, polegada, gás (BSP), trapezoidal, redonda, quadrada…', () => app.addShape('thread', {}, { noTarget: true, name: 'Barra roscada' })),
        tile('sleeve', 'Luva roscada', 'Luva / bucha com rosca por dentro', () => app.addShape('thread', { form: 'sleeve' }, { noTarget: true, name: 'Luva roscada' })),
        tile('jar', 'Pote c/ tampa', 'Pote com tampa de rosca (as duas peças)', () => app.addTemplate('jar'))
      )
    ),
    el('div', { class: 'pal-section' },
      el('h3', {}, 'Formas'),
      el('div', { class: 'tiles' },
        ...['box', 'cylinder', 'cone', 'sphere', 'ring', 'torus', 'heart', 'star', 'polygon'].map((k) =>
          tile(k, SHAPES[k].label, 'Adicionar ' + SHAPES[k].label.toLowerCase(), () => app.addShape(k))
        ),
        tile('stl', 'Arquivo STL', 'Importar uma peça pronta em STL', () => app.importDialog('stl'))
      )
    )
  );

  const bedSel = el('select', { id: 'bed-select', 'aria-label': 'Mesa da impressora' },
    ...BEDS.map((b) => el('option', { value: b.id }, b.label))
  );
  const current = BEDS.find((b) => b.w === app.doc.bed.w && b.d === app.doc.bed.d) || BEDS[0];
  bedSel.value = current.id;
  bedSel.addEventListener('change', () => {
    const b = BEDS.find((x) => x.id === bedSel.value);
    app.setBed(b.w, b.d);
  });
  host.append(el('div', { class: 'pal-section pal-bed' }, el('h3', {}, 'Mesa da impressora'), bedSel));
  return { bedSel };
}

// ---------------------------------------------------------------------------
// Propriedades (direita)
// ---------------------------------------------------------------------------
const KIND_LABEL = Object.fromEntries(Object.entries(SHAPES).map(([k, v]) => [k, v.label]));
KIND_LABEL.mesh = 'Malha';

function kindLabel(part) {
  const def = SHAPES[part.kind];
  if (def?.chip && part.params) return def.chip(part.params);
  return KIND_LABEL[part.kind] || 'Peça';
}

/** Densidade dos filamentos mais comuns (g/cm³). */
const DENSITY = [['PLA', 1.24], ['PETG', 1.27], ['ABS', 1.04]];

function selectOptions(opts) {
  return opts.map((o) => (Array.isArray(o)
    ? el('option', { value: o[0] }, o[1])
    : el('optgroup', { label: o.group }, ...o.options.map(([v, l]) => el('option', { value: v }, l)))));
}

const AXES = ['X', 'Y', 'Z'];

export class PropsPanel {
  constructor(app, host) {
    this.app = app;
    this.doc = app.doc;
    this.host = host;
    this.fields = new Map();
    this.lock = prefs.get('lockRatio', false);
  }

  addField(key, get, wrap) {
    this.fields.set(key, { get, input: wrap.input });
    return wrap;
  }

  refreshValues() {
    for (const f of this.fields.values()) {
      try { f.input.setValue(f.get()); } catch (_) { /* peça sumiu */ }
    }
  }

  render() {
    const active = document.activeElement;
    const focusKey = active && this.host.contains(active) ? active.dataset.key : null;
    this.host.innerHTML = '';
    this.fields = new Map();
    const sel = this.doc.selected();
    if (!sel.length) this.renderEmpty();
    else if (sel.length === 1) this.renderSingle(sel[0]);
    else this.renderMulti(sel);
    if (focusKey) {
      const e = this.host.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
      if (e) e.focus();
    }
  }

  renderEmpty() {
    const n = this.doc.parts.length;
    this.host.append(
      el('div', { class: 'panel-empty' },
        el('h2', {}, n ? 'Nenhuma peça selecionada' : 'Comece por aqui'),
        n
          ? el('p', {}, 'Clique numa peça para editar. Use Shift + clique para selecionar várias.')
          : el('p', {}, 'Escolha um chaveiro pronto ou uma forma no painel da esquerda.'),
        el('div', { class: 'howto' },
          el('h3', {}, 'Logo ou texto no chaveiro'),
          el('ol', {},
            el('li', {}, 'Adicione a base (chaveiro) e o logo ou texto.'),
            el('li', {}, 'Selecione os dois (Shift + clique).'),
            el('li', {}, 'Clique em ', el('b', {}, 'Unir peças'), ' e escolha: alto relevo, faceado ou relevo negativo.')
          )
        )
      )
    );
  }

  section(title, ...content) {
    return el('section', { class: 'prop-section' }, title ? el('h3', {}, title) : null, ...content);
  }

  colorRow(parts) {
    const current = parts[0].color.toLowerCase();
    const custom = el('input', { type: 'color', value: current, title: 'Outra cor', 'aria-label': 'Escolher outra cor' });
    custom.addEventListener('change', () => this.app.setColor(parts, custom.value));
    return el('div', { class: 'swatches' },
      ...FILAMENT_COLORS.map(([hex, name]) =>
        el('button', {
          class: 'swatch' + (hex === current ? ' on' : ''),
          style: { background: hex },
          title: name,
          'aria-label': name,
          onclick: () => this.app.setColor(parts, hex),
        })
      ),
      el('label', { class: 'swatch custom', title: 'Outra cor' }, custom)
    );
  }

  renderSingle(part) {
    const app = this.app;
    const name = el('input', { type: 'text', class: 'name-input', value: part.name, 'aria-label': 'Nome da peça', dataset: { key: 'name' } });
    name.addEventListener('change', () => app.rename(part, name.value));
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });

    this.host.append(
      el('div', { class: 'prop-head' }, name, el('span', { class: 'chip' }, kindLabel(part))),
      this.section('Cor', this.colorRow([part]))
    );

    // Parâmetros da forma
    const def = SHAPES[part.kind];
    if (def && part.params) {
      const rows = [];
      if (part.kind === 'sketch') {
        rows.push(el('button', { class: 'btn primary block', title: 'Abrir o desenho desta peça (ou dê dois cliques na peça)', onclick: () => app.editSketch(part) }, icon('pen'), 'Editar desenho'));
      }
      for (const f of def.fields) {
        if (f.showIf && !f.showIf({ ...def.defaults, ...part.params })) continue;
        rows.push(this.paramRow(part, f));
      }
      if (def.info) rows.push(el('p', { class: 'muted small param-info' }, def.info({ ...def.defaults, ...part.params })));
      const title = part.kind === 'text' ? 'Texto' : part.kind === 'sketch' ? 'Peça desenhada' : 'Ajustes da forma';
      if (rows.length) this.host.append(this.section(title, ...rows));
    }

    // Medidas
    const lockBtn = el('button', {
      class: 'icon-btn small' + (this.lock ? ' on' : ''),
      title: this.lock ? 'Proporção travada: mudar uma medida muda as outras' : 'Travar proporção',
      'aria-pressed': String(this.lock),
      onclick: () => {
        this.lock = !this.lock;
        prefs.set('lockRatio', this.lock);
        this.render();
      },
    }, icon(this.lock ? 'lock' : 'unlock'));
    const sizeLabels = ['Largura', 'Profund.', 'Altura'];
    const fixed = !!def?.noScale;
    const sizeField = (i) => {
      const w = numField({ key: 'size' + i, value: partSize(part)[i], min: 0.01, step: 1, onCommit: (v) => app.setSize(part, i, v, this.lock) });
      if (fixed) {
        w.input.readOnly = true;
        w.input.title = 'Esta peça tem medidas padronizadas: mude em "Ajustes da forma".';
      }
      return w;
    };
    this.host.append(
      el('section', { class: 'prop-section' },
        el('h3', {}, 'Medidas (mm)', fixed ? null : lockBtn),
        el('div', { class: 'grid3' },
          ...[0, 1, 2].map((i) =>
            el('label', { class: 'field' },
              el('span', {}, sizeLabels[i] + ' ', el('em', { class: 'ax ax' + i }, AXES[i])),
              this.addField('size' + i, () => partSize(part)[i], sizeField(i))
            )
          )
        ),
        fixed ? el('p', { class: 'muted small' }, 'Medidas padronizadas (a rosca não pode ser esticada). Mude a medida e o comprimento em "Ajustes da forma".') : null
      )
    );

    // Posição
    const posLabels = ['X', 'Y', 'Z (chão)'];
    const posGet = [() => part.position[0], () => part.position[1], () => worldBounds(part).min[2]];
    this.host.append(
      this.section('Posição (mm)',
        el('div', { class: 'grid3' },
          ...[0, 1, 2].map((i) =>
            el('label', { class: 'field', title: i === 2 ? 'Altura da parte de baixo da peça em relação à mesa' : '' },
              el('span', {}, el('em', { class: 'ax ax' + i }, posLabels[i])),
              this.addField('pos' + i, posGet[i], numField({ key: 'pos' + i, value: posGet[i](), step: 1, onCommit: (v) => app.setPos(part, i, v) }))
            )
          )
        )
      )
    );

    // Rotação
    this.host.append(
      this.section('Rotação (graus)',
        el('div', { class: 'grid3' },
          ...[0, 1, 2].map((i) =>
            el('label', { class: 'field' },
              el('span', {}, el('em', { class: 'ax ax' + i }, AXES[i])),
              this.addField('rot' + i, () => part.rotation[i],
                numField({ key: 'rot' + i, value: part.rotation[i], step: 15, onCommit: (v) => app.setRot(part, i, v) })
              )
            )
          )
        )
      )
    );

    this.host.append(this.actions([part]));
    this.host.append(this.massSection([part]));

    if (part.kind === 'mesh') {
      this.host.append(el('p', { class: 'muted small' }, `Malha com ${triangleCount(part.mesh).toLocaleString('pt-BR')} triângulos.`));
    }
  }

  /** Volume e peso aproximado (como "Propriedades de massa" dos programas de CAD). */
  massSection(parts) {
    let vol = 0;
    for (const p of parts) vol += meshVolume(p.mesh) * Math.abs(p.scale[0] * p.scale[1] * p.scale[2]);
    const cm3 = vol / 1000;
    let mat = prefs.get('material', 'PLA');
    const line = el('p', { class: 'mass-line' });
    const update = () => {
      const dens = (DENSITY.find((d) => d[0] === mat) || DENSITY[0])[1];
      line.textContent = `${fmt(cm3, cm3 < 10 ? 2 : 1)} cm³ · maciça ≈ ${fmt(cm3 * dens, cm3 * dens < 10 ? 1 : 0)} g de ${mat}`;
    };
    const sel = el('select', { class: 'mass-mat', 'aria-label': 'Material' }, ...DENSITY.map(([m]) => el('option', { value: m }, m)));
    sel.value = mat;
    sel.addEventListener('change', () => { mat = sel.value; prefs.set('material', mat); update(); });
    update();
    return this.section('Volume e peso',
      el('div', { class: 'mass-row' }, line, sel),
      el('p', { class: 'muted small' }, 'Peso da peça 100% cheia. Com preenchimento de 15–20%, o fatiador mostra um peso menor.')
    );
  }

  paramRow(part, f) {
    const app = this.app;
    const def = SHAPES[part.kind];
    const full = { ...def?.defaults, ...part.params };
    const v = f.get ? f.get(full) : part.params[f.k] ?? def?.defaults?.[f.k];
    const label = el('span', {}, typeof f.label === 'function' ? f.label(full) : f.label);
    if (f.type === 'select') {
      const opts = typeof f.options === 'function' ? f.options(full) : f.options;
      const s = el('select', { dataset: { key: 'param.' + f.k } }, ...selectOptions(opts));
      s.value = v;
      s.addEventListener('change', () => app.updateParams(part, { [f.k]: s.value }));
      return el('label', { class: 'field wide' }, label, s);
    }
    if (f.type === 'font') {
      const s = el('select', { dataset: { key: 'param.' + f.k } },
        ...fontList().map((fo) => el('option', { value: fo.id }, fo.label)),
        el('option', { value: '__custom' }, '+ Usar minha fonte (.ttf / .otf)…')
      );
      s.value = v;
      s.addEventListener('change', async () => {
        if (s.value === '__custom') {
          s.value = v;
          await app.loadCustomFont(part);
        } else {
          app.updateParams(part, { font: s.value });
        }
      });
      return el('label', { class: 'field wide' }, label, s);
    }
    if (f.type === 'textarea') {
      const t = el('textarea', { rows: 2, dataset: { key: 'param.' + f.k }, spellcheck: 'false' });
      t.value = v;
      let timer = null;
      let started = false;
      t.addEventListener('focus', () => { started = false; });
      t.addEventListener('input', () => {
        if (!started) { app.doc.checkpoint(); started = true; }
        clearTimeout(timer);
        timer = setTimeout(() => app.updateParams(part, { text: t.value }, { live: true }), 220);
      });
      return el('label', { class: 'field wide' }, label, t);
    }
    return el('label', { class: 'field' }, label,
      this.addField('param.' + f.k, () => part.params[f.k],
        numField({
          key: 'param.' + f.k, value: v, min: f.min ?? -Infinity, max: f.max ?? Infinity, step: f.step || 1, int: f.int, unit: f.unit || '',
          onCommit: (val) => app.updateParams(part, { [f.k]: val }),
        })
      )
    );
  }

  actions(parts) {
    const app = this.app;
    const b = (ic, label, title, fn, cls = '') => el('button', { class: 'act ' + cls, title, onclick: fn }, icon(ic), el('span', {}, label));
    return this.section('Ações',
      el('div', { class: 'acts' },
        b('bed', 'Na mesa', 'Encostar a peça na mesa (Z = 0)', () => app.dropToBed(parts)),
        b('center', 'Centralizar', 'Levar para o centro da mesa', () => app.centerOnBed(parts)),
        b('rotate', 'Girar 90°', 'Girar 90° no eixo Z', () => app.rotate90(parts)),
        b('mirror', 'Espelhar', 'Espelhar na horizontal (X)', () => app.mirror(parts, 0)),
        b('copy', 'Duplicar', 'Duplicar (Ctrl+D)', () => app.duplicate(parts)),
        b('repeat', 'Repetir', 'Fazer várias cópias: em linhas e colunas ou em círculo', () => app.repeat(parts)),
        b('holeWizard', 'Furos', 'Assistente de furo: simples, escareado, rebaixado, roscado, inserto, porca, ímã… (H)', () => app.openHoles()),
        b('cut', 'Cortar', 'Cortar a peça com um plano (em duas partes, ou tirar um pedaço)', () => app.splitPart(parts[0])),
        b('outline', 'Base contorno', 'Criar uma base que contorna a peça (como chaveiro de nome)', () => app.outlineBase(parts)),
        b('trash', 'Excluir', 'Excluir (Delete)', () => app.remove(parts), 'danger')
      )
    );
  }

  renderMulti(parts) {
    const app = this.app;
    this.host.append(
      el('div', { class: 'prop-head' }, el('h2', {}, `${parts.length} peças selecionadas`)),
      el('div', { class: 'join-cta' },
        el('p', {}, 'Para colocar logo ou texto na base com relevo, use:'),
        el('button', { class: 'btn primary block', onclick: () => app.openJoin() }, icon('join'), 'Unir peças…')
      ),
      this.section('Cor de todas', this.colorRow(parts)),
      this.section('Organizar',
        el('div', { class: 'acts' },
          el('button', { class: 'act', title: 'Centralizar as peças umas sobre as outras (pela maior)', onclick: () => app.alignCenters(parts) }, icon('alignCenter'), el('span', {}, 'Alinhar centros')),
          el('button', { class: 'act', title: 'Colocar todas encostadas na mesa', onclick: () => app.dropToBed(parts) }, icon('bed'), el('span', {}, 'Na mesa')),
          el('button', { class: 'act', title: 'Levar o conjunto para o centro da mesa', onclick: () => app.centerOnBed(parts) }, icon('center'), el('span', {}, 'Centralizar')),
          el('button', { class: 'act', title: 'Criar uma base que contorna as peças', onclick: () => app.outlineBase(parts) }, icon('outline'), el('span', {}, 'Base contorno')),
          el('button', { class: 'act', title: 'Duplicar (Ctrl+D)', onclick: () => app.duplicate(parts) }, icon('copy'), el('span', {}, 'Duplicar')),
          el('button', { class: 'act', title: 'Fazer várias cópias do conjunto: em linhas e colunas ou em círculo', onclick: () => app.repeat(parts) }, icon('repeat'), el('span', {}, 'Repetir')),
          el('button', { class: 'act danger', title: 'Excluir (Delete)', onclick: () => app.remove(parts) }, icon('trash'), el('span', {}, 'Excluir'))
        )
      ),
      this.massSection(parts)
    );
  }
}

// ---------------------------------------------------------------------------
// Lista de peças
// ---------------------------------------------------------------------------
export class PartList {
  constructor(app, host) {
    this.app = app;
    this.host = host;
  }

  render() {
    const doc = this.app.doc;
    this.host.innerHTML = '';
    const sel = new Set(doc.selection);
    const list = el('ul', { class: 'parts', role: 'listbox', 'aria-label': 'Peças do projeto', 'aria-multiselectable': 'true' });
    for (const p of doc.parts) {
      const row = el('li', {
        class: 'part-row' + (sel.has(p.id) ? ' on' : '') + (p.visible ? '' : ' hidden-part'),
        role: 'option',
        'aria-selected': String(sel.has(p.id)),
        tabindex: '0',
        onclick: (e) => {
          if (e.target.closest('button')) return;
          const multi = e.shiftKey || e.ctrlKey || e.metaKey;
          let ids = [...doc.selection];
          if (multi) ids = ids.includes(p.id) ? ids.filter((x) => x !== p.id) : [...ids, p.id];
          else ids = [p.id];
          doc.setSelection(ids);
        },
        onkeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            doc.setSelection([p.id]);
          }
        },
      },
        el('span', { class: 'dot', style: { background: p.color } }),
        el('span', { class: 'pname' }, p.name),
        el('span', { class: 'pkind' }, kindLabel(p)),
        el('button', {
          class: 'icon-btn small',
          title: p.visible ? 'Esconder' : 'Mostrar',
          'aria-label': (p.visible ? 'Esconder ' : 'Mostrar ') + p.name,
          onclick: () => this.app.toggleVisible(p),
        }, icon(p.visible ? 'eye' : 'eyeOff'))
      );
      list.append(row);
    }
    this.host.append(
      el('div', { class: 'list-head' }, el('h3', {}, `Peças do projeto (${doc.parts.length})`)),
      doc.parts.length ? list : el('p', { class: 'muted small pad' }, 'Nenhuma peça ainda.')
    );
  }
}

export function statusText(doc) {
  const sel = doc.selected();
  if (!sel.length) return doc.parts.length ? `${doc.parts.length} peça(s) no projeto` : 'Projeto vazio';
  if (sel.length === 1) {
    const s = partSize(sel[0]);
    return `${sel[0].name}: ${fmt(s[0], 1)} × ${fmt(s[1], 1)} × ${fmt(s[2], 1)} mm`;
  }
  return `${sel.length} peças selecionadas`;
}
