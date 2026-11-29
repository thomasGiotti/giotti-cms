/**
 * New images of a draft, kept in IndexedDB until they are published (localStorage is too small
 * for images). Every function fails silently: without IndexedDB, images just do not survive a
 * reload, and the publish API reports them as missing.
 */

const DB_NAME = "giotti-cms";
const STORE = "uploads";
const key = (pageId: string, src: string) => `${pageId}:${src}`;

let opening: Promise<IDBDatabase | null> | undefined;

function open() {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const request = action(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveUpload(pageId: string, src: string, blob: Blob) {
  await run("readwrite", (store) => store.put(blob, key(pageId, src)));
}

export async function loadUpload(pageId: string, src: string): Promise<Blob | null> {
  const value = await run("readonly", (store) => store.get(key(pageId, src)));
  return value instanceof Blob ? value : null;
}

export async function deleteUpload(pageId: string, src: string) {
  await run("readwrite", (store) => store.delete(key(pageId, src)));
}

export async function clearUploads(pageId: string) {
  const prefix = `${pageId}:`;
  await run("readwrite", (store) => store.delete(IDBKeyRange.bound(prefix, prefix + String.fromCharCode(0xffff))));
}
