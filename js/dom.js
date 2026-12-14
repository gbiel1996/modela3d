// Pequenos utilitários de interface.
import { ICONS } from './icons.js';

/** el('div', { class: 'x', onclick: fn }, 'texto', filho...) */
export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

export function icon(name) {
  const s = el('span', { class: 'ico', html: ICONS[name] || '' });
  return s;
}

/** Formata número no padrão brasileiro: 12,5 */
export function fmt(v, d = 2) {
  if (v === null || v === undefined || !isFinite(v)) return '';
  let s = Number(v).toFixed(d);
  if (s.includes('.')) s = s.replace(/\.?0+$/, '');
  if (s === '-0') s = '0';
  return s.replace('.', ',');
}

export function parseNum(s) {
  if (typeof s === 'number') return s;
  const t = String(s).trim().replace(/\s/g, '').replace(/,/g, '.');
  if (!t) return null;
  // aceita contas simples: 10+2,5 ou 30/2
  if (/^[-+*/().\d]+$/.test(t)) {
    try {
      const v = Function('"use strict";return (' + t + ')')();
      return isFinite(v) ? v : null;
    } catch (_) {
      return null;
    }
  }
  return null;
}

/**
 * Campo numérico: aceita vírgula, setas ↑↓ (Shift = 10x, Alt = 0,1x) e Enter.
 * onCommit(valor) é chamado quando o usuário termina de editar.
 */
export function numField({ key, value, onCommit, step = 1, min = -Infinity, max = Infinity, int = false, unit = '', title }) {
  const input = el('input', {
    type: 'text', inputmode: 'decimal', class: 'num', value: fmt(value), spellcheck: 'false', autocomplete: 'off', title,
  });
  if (key) input.dataset.key = key;
  let last = value;
  const clamp = (v) => {
    v = Math.min(max, Math.max(min, v));
    return int ? Math.round(v) : v;
  };
  const commit = () => {
    const v = parseNum(input.value);
    if (v === null) {
      input.value = fmt(last);
      return;
    }
    const c = clamp(v);
    input.value = fmt(c);
    if (Math.abs(c - last) < 1e-9) return;
    last = c;
    onCommit(c);
  };
  input.addEventListener('change', commit);
  input.addEventListener('focus', () => {
    last = parseNum(input.value) ?? last;
    setTimeout(() => input.select(), 0);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      commit();
      input.select();
    } else if (e.key === 'Escape') {
      input.value = fmt(last);
      input.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const s = (e.shiftKey ? 10 : e.altKey ? 0.1 : 1) * step * (e.key === 'ArrowUp' ? 1 : -1);
      const v = parseNum(input.value) ?? last;
      input.value = fmt(clamp(Math.round((v + s) * 1000) / 1000));
      commit();
      input.select();
    }
  });
  input.setValue = (v) => {
    last = v;
    if (document.activeElement !== input) input.value = fmt(v);
  };
  const wrap = el('span', { class: 'num-wrap' }, input, unit ? el('span', { class: 'unit' }, unit) : null);
  wrap.input = input;
  return wrap;
}

// --- avisos rápidos ------------------------------------------------------------
export function toast(msg, kind = 'info', ms = 4200) {
  const host = document.getElementById('toasts');
  const t = el('div', { class: 'toast ' + kind, role: kind === 'error' ? 'alert' : 'status' }, msg);
  host.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  const close = () => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 250);
  };
  t.addEventListener('click', close);
  setTimeout(close, ms);
}

// --- janelas (diálogos) ----------------------------------------------------------
/**
 * Abre uma janela modal. build(body, close) monta o conteúdo.
 * Retorna uma Promise com o valor passado para close(valor).
 */
export function modal({ title, build, wide = false, cls = '' }) {
  // Evita abrir uma segunda janela por cima (ex.: Enter apertado duas vezes)
  if (document.querySelector('dialog.modal[open]')) return Promise.resolve(null);
  return new Promise((resolve) => {
    const dlg = el('dialog', { class: 'modal' + (wide ? ' wide' : '') + (cls ? ' ' + cls : '') });
    const body = el('div', { class: 'modal-body' });
    let done = false;
    const close = (v) => {
      if (done) return;
      done = true;
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.append(
      el('div', { class: 'modal-head' },
        el('h2', {}, title),
        el('button', { class: 'icon-btn', title: 'Fechar', 'aria-label': 'Fechar', onclick: () => close(null) }, icon('x'))
      ),
      body
    );
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      close(null);
    });
    document.body.append(dlg);
    build(body, close);
    dlg.showModal();
  });
}

export function confirmDialog(title, message, okLabel = 'Confirmar', danger = false) {
  return modal({
    title,
    build: (body, close) => {
      body.append(
        el('p', { class: 'modal-text' }, message),
        el('div', { class: 'modal-actions' },
          el('button', { class: 'btn', onclick: () => close(false) }, 'Cancelar'),
          el('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => close(true) }, okLabel)
        )
      );
    },
  });
}

/** Abre a janela de escolher arquivo. parent: onde pôr o campo (dentro de uma janela aberta, se houver). */
export function pickFile(accept, parent = document.body) {
  return new Promise((resolve) => {
    const input = el('input', { type: 'file', accept, style: { display: 'none' } });
    input.addEventListener('change', () => {
      resolve(input.files[0] || null);
      input.remove();
    });
    input.addEventListener('cancel', () => {
      resolve(null);
      input.remove();
    });
    parent.append(input);
    input.click();
  });
}
