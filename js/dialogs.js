// Janelas: importar SVG, importar imagem, base contornada e ajuda.
import { el, icon, fmt, numField, modal } from './dom.js';
import { svgColors, imageMask } from './importers.js';
import { prefs } from './store.js';

function numRow(label, value, onCommit, opts = {}) {
  return el('label', { class: 'field' }, el('span', {}, label), numField({ value, onCommit, unit: 'mm', min: 0.1, step: 1, ...opts }));
}

// ---------------------------------------------------------------------------
export function svgImportDialog(svgText, parsed, defaults) {
  const colors = svgColors(parsed);
  const anyColored = colors.some((c) => !c.white);
  const include = new Set(colors.filter((c) => !(anyColored && c.white)).map((c) => c.color));
  const o = { width: defaults.width, thickness: defaults.thickness, separate: include.size > 1 };
  return modal({
    title: 'Importar logo (SVG)',
    wide: true,
    build: (body, close) => {
      const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
      const sepBox = el('input', { type: 'checkbox' });
      sepBox.checked = o.separate;
      sepBox.addEventListener('change', () => { o.separate = sepBox.checked; });
      const colorList = el('div', { class: 'color-list' },
        ...colors.map((c) => {
          const cb = el('input', { type: 'checkbox' });
          cb.checked = include.has(c.color);
          cb.addEventListener('change', () => {
            if (cb.checked) include.add(c.color); else include.delete(c.color);
          });
          return el('label', { class: 'color-item' }, cb, el('span', { class: 'dot big', style: { background: c.color } }), c.white ? 'Branco (fundo?)' : c.color.toUpperCase());
        })
      );
      body.append(
        el('div', { class: 'import-grid' },
          el('div', { class: 'import-preview checker' }, el('img', { src: url, alt: 'Prévia do SVG' })),
          el('div', { class: 'import-form' },
            el('p', { class: 'muted small' }, 'Cores encontradas — desmarque as que não devem virar peça (ex.: fundo branco):'),
            colorList,
            el('div', { class: 'grid2' },
              numRow('Largura', o.width, (v) => { o.width = v; }),
              numRow('Espessura', o.thickness, (v) => { o.thickness = v; }, { step: 0.2 })
            ),
            colors.length > 1 ? el('label', { class: 'check' }, sepBox, el('span', {}, 'Uma peça para cada cor (para multicor)')) : null,
            parsed.strokesOnly ? el('p', { class: 'warn small' }, `${parsed.strokesOnly} linha(s) só de contorno foram ignoradas. No programa de desenho, converta contornos em preenchimento.`) : null,
            defaults.fitted ? el('p', { class: 'muted small' }, 'A largura foi ajustada para caber na peça selecionada.') : null
          )
        ),
        el('div', { class: 'modal-actions' },
          el('button', { class: 'btn', onclick: () => close(null) }, 'Cancelar'),
          el('button', {
            class: 'btn primary',
            onclick: () => {
              if (!include.size) return;
              URL.revokeObjectURL(url);
              close({ ...o, include: new Set(include) });
            },
          }, 'Importar')
        )
      );
    },
  });
}

// ---------------------------------------------------------------------------
export function imageImportDialog(img, defaults) {
  const o = {
    mode: img.hasAlpha ? 'alpha' : 'dark',
    threshold: img.otsu,
    width: defaults.width,
    thickness: defaults.thickness,
  };
  return modal({
    title: 'Importar logo (imagem)',
    wide: true,
    build: (body, close) => {
      const canvas = el('canvas', { width: img.w, height: img.h, class: 'mask-canvas' });
      const ctx = canvas.getContext('2d');
      let mask = null;
      const draw = () => {
        mask = imageMask(img, o);
        const out = ctx.createImageData(img.w, img.h);
        for (let p = 0; p < mask.length; p++) {
          const i = p * 4;
          if (mask[p]) { out.data[i] = 31; out.data[i + 1] = 41; out.data[i + 2] = 55; out.data[i + 3] = 255; }
          else { out.data[i] = 0; out.data[i + 1] = 0; out.data[i + 2] = 0; out.data[i + 3] = 0; }
        }
        ctx.putImageData(out, 0, 0);
        slider.disabled = o.mode === 'alpha';
      };
      const modeSel = el('select', {},
        el('option', { value: 'dark' }, 'As partes escuras'),
        el('option', { value: 'light' }, 'As partes claras'),
        el('option', { value: 'alpha' }, 'Tudo que não é transparente')
      );
      modeSel.value = o.mode;
      modeSel.addEventListener('change', () => { o.mode = modeSel.value; draw(); });
      const slider = el('input', { type: 'range', min: 1, max: 254, value: o.threshold, 'aria-label': 'Sensibilidade' });
      slider.addEventListener('input', () => { o.threshold = +slider.value; draw(); });
      body.append(
        el('div', { class: 'import-grid' },
          el('div', { class: 'import-preview checker' }, canvas),
          el('div', { class: 'import-form' },
            el('p', { class: 'muted small' }, 'A parte em cinza-escuro na prévia é o que vira peça.'),
            el('label', { class: 'field wide' }, el('span', {}, 'O que vira relevo?'), modeSel),
            el('label', { class: 'field wide' }, el('span', {}, 'Sensibilidade'), slider),
            el('div', { class: 'grid2' },
              numRow('Largura', o.width, (v) => { o.width = v; }),
              numRow('Espessura', o.thickness, (v) => { o.thickness = v; }, { step: 0.2 })
            ),
            el('p', { class: 'muted small' }, 'Dica: imagens com fundo branco ou transparente e bom contraste dão o melhor resultado. Se tiver o logo em SVG, prefira ele.')
          )
        ),
        el('div', { class: 'modal-actions' },
          el('button', { class: 'btn', onclick: () => close(null) }, 'Cancelar'),
          el('button', { class: 'btn primary', onclick: () => close({ ...o, mask }) }, 'Importar')
        )
      );
      draw();
    },
  });
}

// ---------------------------------------------------------------------------
export function outlineDialog() {
  const o = {
    margin: 3,
    thickness: 3,
    hole: 'left',
    holeD: 4.5,
    fillHoles: true,
    ...prefs.get('outlineOpts', {}),
  };
  return modal({
    title: 'Base contornando as peças',
    build: (body, close) => {
      const holeSel = el('select', {},
        el('option', { value: 'left' }, 'Orelha à esquerda'),
        el('option', { value: 'top' }, 'Orelha em cima'),
        el('option', { value: 'none' }, 'Sem furo')
      );
      holeSel.value = o.hole;
      holeSel.addEventListener('change', () => { o.hole = holeSel.value; });
      const fill = el('input', { type: 'checkbox' });
      fill.checked = o.fillHoles;
      fill.addEventListener('change', () => { o.fillHoles = fill.checked; });
      body.append(
        el('p', { class: 'modal-text' }, 'Cria uma placa no formato das peças selecionadas (com uma borda em volta), como nos chaveiros de nome. Depois é só usar "Unir peças".'),
        el('div', { class: 'grid2' },
          numRow('Borda em volta', o.margin, (v) => { o.margin = v; }, { min: 0, step: 0.5 }),
          numRow('Espessura da base', o.thickness, (v) => { o.thickness = v; }, { step: 0.5 })
        ),
        el('div', { class: 'grid2' },
          el('label', { class: 'field' }, el('span', {}, 'Furo para argola'), holeSel),
          numRow('Diâmetro do furo', o.holeD, (v) => { o.holeD = v; }, { min: 1, step: 0.5 })
        ),
        el('label', { class: 'check' }, fill, el('span', {}, 'Preencher os buracos de dentro (ex.: miolo do "o")')),
        el('div', { class: 'modal-actions' },
          el('button', { class: 'btn', onclick: () => close(null) }, 'Cancelar'),
          el('button', { class: 'btn primary', onclick: () => { prefs.set('outlineOpts', o); close({ ...o }); } }, 'Criar base')
        )
      );
    },
  });
}

// ---------------------------------------------------------------------------
export function nameDialog(fonts) {
  const o = { text: prefs.get('lastName', ''), font: prefs.get('lastNameFont', 'pacifico') };
  return modal({
    title: 'Chaveiro com nome',
    build: (body, close) => {
      const input = el('input', { type: 'text', value: o.text, placeholder: 'Ex.: Maria', 'aria-label': 'Nome' });
      const fontSel = el('select', { 'aria-label': 'Fonte' }, ...fonts.map((f) => el('option', { value: f.id }, f.label)));
      fontSel.value = o.font;
      const ok = () => {
        const text = input.value.trim();
        if (!text) { input.focus(); return; }
        prefs.set('lastName', text);
        prefs.set('lastNameFont', fontSel.value);
        close({ text, font: fontSel.value });
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
      body.append(
        el('p', { class: 'modal-text' }, 'Digite o nome. A base é criada contornando as letras, com orelha e furo para a argola.'),
        el('label', { class: 'field wide' }, el('span', {}, 'Nome'), input),
        el('label', { class: 'field wide' }, el('span', {}, 'Fonte'), fontSel),
        el('div', { class: 'modal-actions' },
          el('button', { class: 'btn', onclick: () => close(null) }, 'Cancelar'),
          el('button', { class: 'btn primary', onclick: ok }, 'Criar')
        )
      );
      setTimeout(() => input.focus(), 50);
    },
  });
}

// ---------------------------------------------------------------------------
/** Repetir peças em grade (linhas × colunas), por exemplo para encher a mesa de chaveiros. */
export function repeatDialog({ w, d, bed }) {
  const o = { cols: 3, rows: 2, gap: 5, ...prefs.get('repeatOpts', {}) };
  return modal({
    title: 'Repetir na mesa',
    build: (body, close) => {
      const info = el('p', { class: 'muted small' });
      const update = () => {
        const tw = o.cols * w + (o.cols - 1) * o.gap;
        const td = o.rows * d + (o.rows - 1) * o.gap;
        const fits = tw <= bed.w && td <= bed.d;
        info.className = fits ? 'muted small' : 'warn';
        info.textContent = `${o.cols * o.rows} peças no total, ocupando ${fmt(tw, 1)} × ${fmt(td, 1)} mm` +
          (fits ? ' — cabe na mesa.' : ` — passa do tamanho da mesa (${bed.w} × ${bed.d} mm).`);
      };
      const cols = numField({ value: o.cols, min: 1, max: 60, int: true, onCommit: (v) => { o.cols = v; update(); } });
      const rows = numField({ value: o.rows, min: 1, max: 60, int: true, onCommit: (v) => { o.rows = v; update(); } });
      const gap = numField({ value: o.gap, min: 0, step: 1, unit: 'mm', onCommit: (v) => { o.gap = v; update(); } });
      const fill = () => {
        const margin = 10;
        o.cols = Math.max(1, Math.floor((bed.w - margin + o.gap) / (w + o.gap)));
        o.rows = Math.max(1, Math.floor((bed.d - margin + o.gap) / (d + o.gap)));
        cols.input.setValue(o.cols);
        rows.input.setValue(o.rows);
        update();
      };
      body.append(
        el('p', { class: 'modal-text' }, `Faz cópias lado a lado da seleção (${fmt(w, 1)} × ${fmt(d, 1)} mm) e centraliza tudo na mesa.`),
        el('div', { class: 'grid3' },
          el('label', { class: 'field' }, el('span', {}, 'Colunas'), cols),
          el('label', { class: 'field' }, el('span', {}, 'Linhas'), rows),
          el('label', { class: 'field' }, el('span', {}, 'Espaço entre'), gap)
        ),
        el('div', { class: 'chips mt' }, el('button', { class: 'chip-btn', onclick: fill }, 'Encher a mesa')),
        info,
        el('div', { class: 'modal-actions' },
          el('button', { class: 'btn', onclick: () => close(null) }, 'Cancelar'),
          el('button', {
            class: 'btn primary',
            onclick: () => {
              prefs.set('repeatOpts', { cols: o.cols, rows: o.rows, gap: o.gap });
              close({ ...o });
            },
          }, 'Criar cópias')
        )
      );
      update();
    },
  });
}

// ---------------------------------------------------------------------------
export function helpDialog() {
  return modal({
    title: 'Como usar o Modela3D',
    wide: true,
    build: (body, close) => {
      const k = (t) => el('kbd', {}, t);
      body.append(
        el('div', { class: 'help' },
          el('section', {},
            el('h3', {}, '1. Monte as peças'),
            el('p', {}, 'Use os chaveiros prontos ou as formas do painel da esquerda. Para logos, importe um SVG (melhor) ou uma imagem PNG/JPG.'),
            el('p', {}, 'Clique numa peça para selecionar. Arraste as setas coloridas para mover, ou digite as medidas em milímetros no painel da direita.')
          ),
          el('section', {},
            el('h3', {}, 'Desenhar sua própria peça'),
            el('p', {}, 'Clique em ', el('b', {}, 'Desenhar peça'), ' (ou ', k('D'), '). Desenhe com Linha, Curva, Retângulo, Círculo e Polígono, digite as medidas exatas e marque formas como ', el('b', {}, 'Furo'), '.'),
            el('p', {}, 'No fim escolha ', el('b', {}, 'Dar altura'), ' (placas, chaveiros, suportes) ou ', el('b', {}, 'Girar'), ' (copos, vasos, pinos). Para mudar depois, dê dois cliques na peça.')
          ),
          el('section', {},
            el('h3', {}, '2. Una o logo ou texto à base'),
            el('p', {}, 'Selecione a base e o logo/texto (Shift + clique) e clique em ', el('b', {}, 'Unir peças'), '. Escolha:'),
            el('ul', {},
              el('li', {}, el('b', {}, 'Alto relevo'), ': o desenho fica saltado. Pode ser uma peça só ou separada para outra cor.'),
              el('li', {}, el('b', {}, 'Faceado'), ': o desenho fica no mesmo nível da superfície, em outra cor (multicor).'),
              el('li', {}, el('b', {}, 'Relevo negativo'), ': o desenho fica gravado para dentro.'),
              el('li', {}, el('b', {}, 'Vazado'), ': o desenho atravessa a peça.')
            ),
            el('p', {}, 'A espessura do logo/texto não importa: o programa ajusta para a altura escolhida. A prévia aparece na hora.')
          ),
          el('section', {},
            el('h3', {}, '3. Exporte para imprimir'),
            el('p', {}, el('b', {}, '3MF (multicor)'), ': cada cor vira uma parte do mesmo objeto — no fatiador, é só escolher o filamento de cada parte. ', el('b', {}, 'STL'), ': para impressão de uma cor ou fatiadores antigos.')
          ),
          el('section', {},
            el('h3', {}, 'Mouse e atalhos'),
            el('ul', { class: 'keys' },
              el('li', {}, 'Botão esquerdo arrastando: girar a vista'),
              el('li', {}, 'Botão direito arrastando: arrastar a vista'),
              el('li', {}, 'Rodinha: zoom · Duplo clique numa peça: enquadrar'),
              el('li', {}, k('M'), ' mover · ', k('G'), ' girar · ', k('E'), ' escala · ', k('U'), ' unir peças · ', k('D'), ' desenhar'),
              el('li', {}, k('Setas'), ' mover 1 mm (', k('Shift'), ' = 10 mm) · ', k('PgUp'), '/', k('PgDn'), ' subir/descer'),
              el('li', {}, k('Ctrl+Z'), ' desfazer · ', k('Ctrl+Y'), ' refazer · ', k('Ctrl+D'), ' duplicar · ', k('Del'), ' excluir'),
              el('li', {}, k('Ctrl+S'), ' salvar projeto · ', k('F'), ' enquadrar · ', k('Esc'), ' cancelar/desmarcar')
            ),
            el('p', { class: 'muted small' }, 'Nos campos de medida dá para usar vírgula, contas (ex.: 30/2) e as setas ↑ ↓ do teclado.')
          )
        ),
        el('div', { class: 'modal-actions' }, el('button', { class: 'btn primary', onclick: () => close(true) }, 'Entendi'))
      );
    },
  });
}

export function exportMenu(anchor, onPick) {
  const old = document.getElementById('export-menu');
  if (old) { old.remove(); return; }
  const item = (id, title, desc, ic) =>
    el('button', { class: 'menu-item', role: 'menuitem', onclick: () => { menu.remove(); onPick(id); } },
      icon(ic), el('span', {}, el('b', {}, title), el('small', {}, desc)));
  const menu = el('div', { id: 'export-menu', class: 'menu', role: 'menu' },
    item('3mf', '3MF multicor (recomendado)', 'Uma parte por cor — Bambu Studio, Orca, Prusa', 'download'),
    item('stl', 'STL — tudo junto', 'Um arquivo só, para imprimir em uma cor', 'download'),
    item('stl-zip', 'STL — um por cor (.zip)', 'Para fatiadores que não abrem 3MF', 'download'),
    el('p', { class: 'menu-note' }, 'Só as peças visíveis são exportadas.')
  );
  const r = anchor.getBoundingClientRect();
  menu.style.top = r.bottom + 6 + 'px';
  menu.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  document.body.append(menu);
  setTimeout(() => {
    const off = (e) => {
      if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('pointerdown', off, true); }
    };
    document.addEventListener('pointerdown', off, true);
  }, 0);
}
