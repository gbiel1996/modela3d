// Documento: a lista de peças, a seleção e o histórico (desfazer/refazer).
//
// Cada peça:
// {
//   id, name, kind ('box', 'text', 'tag', ..., ou 'mesh' para malhas livres),
//   params (parâmetros da forma, ou null), color ('#rrggbb'),
//   mesh: { positions: Float32Array, indices: Uint32Array }  -> centrada na origem, nunca alterada
//   position [x,y,z] (mm), rotation [x,y,z] (graus), scale [x,y,z], visible
// }
// As malhas são imutáveis: toda mudança de forma gera uma malha nova. Assim o
// histórico só precisa guardar referências, e fica leve.

let counter = 0;
export function newId() {
  counter += 1;
  return 'p' + Date.now().toString(36) + counter.toString(36);
}

export const PALETTE = [
  '#2f80ed', '#f2994a', '#27ae60', '#eb5757', '#9b51e0', '#f2c94c', '#56ccf2', '#ff7eb6',
];

export const FILAMENT_COLORS = [
  ['#f4f4f4', 'Branco'], ['#222222', 'Preto'], ['#9aa3ad', 'Cinza'], ['#e53935', 'Vermelho'],
  ['#fb8c00', 'Laranja'], ['#fdd835', 'Amarelo'], ['#43a047', 'Verde'], ['#1e88e5', 'Azul'],
  ['#8e24aa', 'Roxo'], ['#ec407a', 'Rosa'], ['#8d6e63', 'Marrom'], ['#c9a227', 'Dourado'],
];

export function makePart(o) {
  return {
    id: o.id || newId(),
    name: o.name || 'Peça',
    kind: o.kind || 'mesh',
    params: o.params ? structuredClone(o.params) : null,
    color: o.color || PALETTE[0],
    mesh: o.mesh,
    position: o.position ? [...o.position] : [0, 0, 0],
    rotation: o.rotation ? [...o.rotation] : [0, 0, 0],
    scale: o.scale ? [...o.scale] : [1, 1, 1],
    visible: o.visible !== false,
  };
}

export function clonePart(p) {
  return {
    ...p,
    params: p.params ? structuredClone(p.params) : null,
    position: [...p.position],
    rotation: [...p.rotation],
    scale: [...p.scale],
  };
}

export class Doc extends EventTarget {
  constructor() {
    super();
    this.parts = [];
    this.selection = [];
    this.undoStack = [];
    this.redoStack = [];
    this.bed = { w: 256, d: 256 };
    this.colorIndex = 0;
  }

  /** Avisa a interface. type: 'structure' | 'selection' | 'transform' | 'params' | 'props' */
  emit(type) {
    this.dispatchEvent(new CustomEvent('change', { detail: { type } }));
  }

  get(id) {
    return this.parts.find((p) => p.id === id) || null;
  }

  selected() {
    return this.selection.map((id) => this.get(id)).filter(Boolean);
  }

  nextColor() {
    const c = PALETTE[this.colorIndex % PALETTE.length];
    this.colorIndex += 1;
    return c;
  }

  // --- histórico -----------------------------------------------------------
  snapshot() {
    return { parts: this.parts.map(clonePart), selection: [...this.selection] };
  }

  /** Chame ANTES de alterar algo que o usuário possa querer desfazer. */
  checkpoint() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this.snapshot());
    this.restore(this.undoStack.pop());
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this.snapshot());
    this.restore(this.redoStack.pop());
    return true;
  }

  restore(s) {
    this.parts = s.parts.map(clonePart);
    this.selection = s.selection.filter((id) => this.parts.some((p) => p.id === id));
    this.emit('structure');
  }

  /** Todas as malhas ainda em uso (peças + histórico), para liberar memória do resto. */
  liveMeshes() {
    const set = new Set();
    for (const p of this.parts) set.add(p.mesh);
    for (const s of this.undoStack) for (const p of s.parts) set.add(p.mesh);
    for (const s of this.redoStack) for (const p of s.parts) set.add(p.mesh);
    return set;
  }

  // --- edição --------------------------------------------------------------
  add(parts, { select = true } = {}) {
    const list = [].concat(parts);
    this.parts.push(...list);
    if (select) this.selection = list.map((p) => p.id);
    this.emit('structure');
  }

  remove(ids) {
    const set = new Set(ids);
    this.parts = this.parts.filter((p) => !set.has(p.id));
    this.selection = this.selection.filter((id) => !set.has(id));
    this.emit('structure');
  }

  /** Troca peças antigas por novas (usado ao unir). Mantém a ordem da primeira removida. */
  replace(removeIds, newParts, { select = true } = {}) {
    const set = new Set(removeIds);
    let at = this.parts.findIndex((p) => set.has(p.id));
    if (at < 0) at = this.parts.length;
    const kept = this.parts.filter((p) => !set.has(p.id));
    const before = this.parts.slice(0, at).filter((p) => !set.has(p.id)).length;
    kept.splice(before, 0, ...newParts);
    this.parts = kept;
    this.selection = select ? newParts.map((p) => p.id) : this.selection.filter((id) => !set.has(id));
    this.emit('structure');
  }

  setSelection(ids) {
    this.selection = [...new Set(ids)].filter((id) => this.get(id));
    this.emit('selection');
  }

  reset() {
    this.parts = [];
    this.selection = [];
    this.undoStack = [];
    this.redoStack = [];
    this.colorIndex = 0;
    this.emit('structure');
  }
}
