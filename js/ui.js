// Liga a interface (barra de cima, painéis, atalhos, arrastar arquivos) às ações do App.
import { icon, toast } from './dom.js';
import { buildPalette, PropsPanel, PartList, statusText, BEDS } from './panels.js';
import { JoinPanel } from './join-panel.js';
import { HolePanel } from './hole-panel.js';
import { helpDialog, exportMenu } from './dialogs.js';
import { prefs } from './store.js';

const $ = (s) => document.querySelector(s);

export class UI {
  constructor(app) {
    this.app = app;
    app.ui = this;
    const doc = app.doc;

    for (const e of document.querySelectorAll('[data-icon]')) e.prepend(icon(e.dataset.icon));

    // Barra de cima
    const actions = {
      new: () => app.newProject(),
      open: () => app.importDialog('project'),
      save: () => app.saveProject(),
      import: () => app.importDialog('any'),
      undo: () => app.undo(),
      redo: () => app.redo(),
      join: () => app.openJoin(),
      holes: () => app.openHoles(),
      help: () => helpDialog(),
      frame: () => this.frame(),
      section: (e) => {
        const on = app.viewport.setSection(!app.viewport.section);
        e.currentTarget.classList.toggle('on', on);
        e.currentTarget.setAttribute('aria-pressed', String(on));
        if (on) toast('Vista em corte: a metade da frente some e o corte aparece em laranja. Clique numa peça para cortar no meio dela.', 'info', 5000);
      },
      export: (e) => exportMenu(e.currentTarget, (kind) => app.export(kind)),
    };
    for (const b of document.querySelectorAll('[data-act]')) {
      b.addEventListener('click', (e) => actions[b.dataset.act]?.(e));
    }
    this.nameInput = $('#project-name');
    this.nameInput.value = app.name;
    this.nameInput.addEventListener('change', () => app.setName(this.nameInput.value));
    this.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.nameInput.blur(); });

    // Painéis
    this.palette = buildPalette(app, $('#palette'));
    this.props = new PropsPanel(app, $('#props'));
    this.parts = new PartList(app, $('#partlist'));
    this.join = new JoinPanel(app, $('#joinpanel'));
    this.holes = new HolePanel(app, $('#holepanel'));

    // Ferramentas da área 3D
    this.modeButtons = [...document.querySelectorAll('[data-mode]')];
    for (const b of this.modeButtons) b.addEventListener('click', () => this.setMode(b.dataset.mode));
    this.setMode('translate');
    const snapBtn = $('#snap-btn');
    const applySnap = (on) => {
      app.viewport.setSnap(on);
      snapBtn.classList.toggle('on', on);
      snapBtn.setAttribute('aria-pressed', String(on));
      prefs.set('snap', on);
    };
    applySnap(prefs.get('snap', true));
    snapBtn.addEventListener('click', () => applySnap(!app.viewport.snap));
    for (const b of document.querySelectorAll('[data-view]')) {
      b.addEventListener('click', () => app.viewport.view(b.dataset.view));
    }

    this.setupKeyboard();
    this.setupDrop();
    this.onDocChange('structure');
  }

  setMode(mode) {
    this.app.viewport.setMode(mode);
    for (const b of this.modeButtons) {
      const on = b.dataset.mode === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }

  frame() {
    const sel = this.app.doc.selected();
    this.app.viewport.frame(sel.length ? sel : null);
  }

  syncBed() {
    const b = BEDS.find((x) => x.w === this.app.doc.bed.w && x.d === this.app.doc.bed.d);
    if (b) this.palette.bedSel.value = b.id;
  }

  /** Painel que está tomando conta do lado direito (unir peças ou furos), se houver. */
  get panel() {
    return this.join.active ? this.join : this.holes.active ? this.holes : null;
  }

  onDocChange(type) {
    if (this.panel) {
      // Se algo mudou durante a união ou os furos (ex.: desfazer), fecha o painel.
      if (type === 'structure') this.panel.close();
      else return;
    }
    if (type === 'transform') {
      this.props.refreshValues();
    } else {
      this.props.render();
      this.parts.render();
    }
    this.updateChrome();
  }

  updateChrome() {
    const doc = this.app.doc;
    $('#status-text').textContent = statusText(doc);
    $('[data-act="undo"]').disabled = !doc.canUndo();
    $('[data-act="redo"]').disabled = !doc.canRedo();
    $('[data-act="join"]').classList.toggle('ready', doc.selection.length >= 2);
    $('#empty-hint').hidden = doc.parts.length > 0;
  }

  openJoin(parts) {
    $('#props').hidden = true;
    $('#partlist').hidden = true;
    this.join.open(parts);
  }

  openHoles(part) {
    $('#props').hidden = true;
    $('#partlist').hidden = true;
    this.holes.open(part);
  }

  showMainPanels() {
    $('#props').hidden = false;
    $('#partlist').hidden = false;
    this.props.render();
    this.parts.render();
    this.updateChrome();
  }

  setupKeyboard() {
    const app = this.app;
    window.addEventListener('keydown', (e) => {
      if (document.querySelector('dialog[open]')) return;
      const t = e.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      if (this.panel) {
        const panel = this.panel;
        if (e.key === 'Escape') { e.preventDefault(); panel.close(); }
        else if (e.key === 'Enter' && !typing) { e.preventDefault(); panel.apply(); }
        return;
      }
      if (ctrl && k === 's') { e.preventDefault(); app.saveProject(); return; }
      if (ctrl && k === 'o') { e.preventDefault(); app.importDialog('project'); return; }
      if (typing) return;

      if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); app.undo(); return; }
      if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); app.redo(); return; }
      if (ctrl && k === 'd') { e.preventDefault(); app.duplicate(app.selected()); return; }
      if (ctrl && k === 'a') { e.preventDefault(); app.selectAll(); return; }
      if (ctrl) return;

      const step = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
      switch (e.key) {
        case 'Delete':
        case 'Backspace':
          e.preventDefault();
          app.remove(app.selected());
          break;
        case 'Escape':
          app.doc.setSelection([]);
          break;
        case 'ArrowLeft': e.preventDefault(); app.nudge(-step, 0, 0); break;
        case 'ArrowRight': e.preventDefault(); app.nudge(step, 0, 0); break;
        case 'ArrowUp': e.preventDefault(); app.nudge(0, step, 0); break;
        case 'ArrowDown': e.preventDefault(); app.nudge(0, -step, 0); break;
        case 'PageUp': e.preventDefault(); app.nudge(0, 0, step); break;
        case 'PageDown': e.preventDefault(); app.nudge(0, 0, -step); break;
        default:
          if (k === 'm') this.setMode('translate');
          else if (k === 'g') this.setMode('rotate');
          else if (k === 'e') this.setMode('scale');
          else if (k === 'u') app.openJoin();
          else if (k === 'h') app.openHoles();
          else if (k === 'd') { e.preventDefault(); app.drawNew(); }
          else if (k === 'f') this.frame();
      }
    });
  }

  setupDrop() {
    const overlay = $('#drop-overlay');
    let depth = 0;
    window.addEventListener('dragenter', (e) => {
      if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
      depth++;
      overlay.hidden = false;
    });
    window.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) overlay.hidden = true;
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      depth = 0;
      overlay.hidden = true;
      for (const f of e.dataTransfer?.files || []) await this.app.importFile(f);
    });
  }
}
