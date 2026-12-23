import type { StorageLike } from './saveManager';

export const AUTOSAVE_IDB_PTR_KEY = 'projetogod:autosave:ptr';
export const AUTOSAVE_IDB_DB_NAME = 'projetogod-saves';
export const AUTOSAVE_IDB_STORE_NAME = 'autosaves';
export const AUTOSAVE_IDB_KEY = 'latest';
export const IDB_MIRROR_THRESHOLD_BYTES = 1_500_000;

export interface IndexedDbSaveRecord {
  key: string;
  savedAt: string;
  bytes: number;
  json: string;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export function hasIdbPointer(storage: StorageLike | null = getDefaultStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(AUTOSAVE_IDB_PTR_KEY) === 'idb';
  } catch {
    return false;
  }
}

export function setIdbPointer(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(AUTOSAVE_IDB_PTR_KEY, 'idb');
  } catch {
    // Falha silenciosa em cota rígida/modo privado
  }
}

export function clearIdbPointer(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(AUTOSAVE_IDB_PTR_KEY);
  } catch {
    // Falha silenciosa
  }
}

function openSaveDatabase(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(AUTOSAVE_IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(AUTOSAVE_IDB_STORE_NAME)) {
          db.createObjectStore(AUTOSAVE_IDB_STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export interface SaveEpochGuard {
  current: () => number;
  invalidate: () => number;
  isCurrent: (epoch: number) => boolean;
}

export function createSaveEpochGuard(initial = 0): SaveEpochGuard {
  let epoch = initial;
  return {
    current: () => epoch,
    invalidate: () => {
      epoch += 1;
      return epoch;
    },
    isCurrent: (candidate: number) => candidate === epoch,
  };
}

export async function writeAutoSaveToIndexedDB(
  json: string,
  savedAt: string,
  shouldCommit?: () => boolean
): Promise<boolean> {
  if (shouldCommit && !shouldCommit()) return false;
  const db = await openSaveDatabase();
  if (!db) return false;
  if (shouldCommit && !shouldCommit()) {
    try {
      db.close();
    } catch {
      // ignore
    }
    return false;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(AUTOSAVE_IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(AUTOSAVE_IDB_STORE_NAME);
      const record: IndexedDbSaveRecord = {
        key: AUTOSAVE_IDB_KEY,
        savedAt,
        bytes: json.length * 2,
        json,
      };
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(false);
    }
  });
}

export async function readAutoSaveFromIndexedDB(): Promise<IndexedDbSaveRecord | null> {
  const db = await openSaveDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(AUTOSAVE_IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(AUTOSAVE_IDB_STORE_NAME);
      const req = store.get(AUTOSAVE_IDB_KEY);
      req.onsuccess = () => {
        const res = req.result as IndexedDbSaveRecord | undefined;
        db.close();
        if (res && typeof res.json === 'string' && res.json.length > 0) {
          resolve(res);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(null);
    }
  });
}

export async function clearAutoSaveFromIndexedDB(): Promise<boolean> {
  const db = await openSaveDatabase();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(AUTOSAVE_IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(AUTOSAVE_IDB_STORE_NAME);
      store.delete(AUTOSAVE_IDB_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(false);
    }
  });
}
