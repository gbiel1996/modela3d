// Salvamento automático no próprio navegador (IndexedDB), para não perder o trabalho.
const DB = 'modela3d';
const STORE = 'kv';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function put(key, value) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

export async function get(key) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => { db.close(); resolve(req.result); };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

/** Preferências pequenas (último modo de união, mesa etc.). */
export const prefs = {
  get(key, def) {
    try {
      const v = localStorage.getItem('modela3d:' + key);
      return v == null ? def : JSON.parse(v);
    } catch (_) {
      return def;
    }
  },
  set(key, value) {
    try { localStorage.setItem('modela3d:' + key, JSON.stringify(value)); } catch (_) { /* sem espaço */ }
  },
};
