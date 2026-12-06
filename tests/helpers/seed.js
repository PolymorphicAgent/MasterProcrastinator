// Storage seeding and reading for specs: localStorage, and IndexedDB `masterProcrastinator` v1, store `files`
// (records { id, blob, name, type }, keyPath 'id', exactly as classic creates them).
//
//   await seed(page, {
//     local: { 'hw.tasks': [ ...tasks ], noFirstVisit: '1' },        // non-strings are JSON.stringify'd
//     files: [{ id: 'f_1', name: 'a.txt', type: 'text/plain', text: 'hello' }],   // or base64: '...' / bytes: [..]
//   });
//   await page.goto(CLASSIC_URL);                                      // the app boots on the seeded storage
//
//   const raw = await readLocal(page);                  // every localStorage entry, as raw strings
//   const tasks = JSON.parse((await readLocal(page, ['hw.tasks']))['hw.tasks']);
//   const files = await readFiles(page);                // [{ id, name, type, size, base64 }]
//
// `seed` visits a blank same-origin page (SEED_URL, answered by page.route), so the app never runs against half-seeded
// storage and nothing is written by the app first. A browser context starts empty, so `clear` (default true) only
// matters when you seed twice in one context. `readLocal` and `readFiles` need the page to be on the app's origin.

import { SEED_URL } from './urls.js';

const DB_NAME = 'masterProcrastinator';
const DB_VERSION = 1;
const STORE = 'files';
const READ_ATTEMPTS = 3; // readFiles: attempts on a NotReadableError
const READ_RETRY_MS = 100; // readFiles: pause between attempts

/** Turn a file spec into { id, name, type, base64 }. */
function encodeFile(f) {
  if (!f || typeof f.id !== 'string') throw new Error('seed: every file needs a string `id`');
  let base64;
  if (typeof f.base64 === 'string') base64 = f.base64;
  else if (typeof f.text === 'string') base64 = Buffer.from(f.text, 'utf8').toString('base64');
  else if (Array.isArray(f.bytes) || f.bytes instanceof Uint8Array) base64 = Buffer.from(f.bytes).toString('base64');
  else if (typeof f.dataURL === 'string') base64 = f.dataURL.slice(f.dataURL.indexOf(',') + 1);
  else base64 = '';
  const type = f.type ?? (typeof f.dataURL === 'string' ? /^data:([^;,]*)/.exec(f.dataURL)?.[1] : undefined) ?? 'application/octet-stream';
  return { id: f.id, name: f.name ?? f.id, type, base64 };
}

/** Runs in the page. */
async function seedInPage({ local, files, clear, db: { name, version, store } }) {
  if (clear) localStorage.clear();
  for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v);
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    if (clear) os.clear();
    for (const f of files) {
      const bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
      os.put({ id: f.id, blob: new Blob([bytes], { type: f.type }), name: f.name, type: f.type });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

/** Seed localStorage and the `files` store. Navigates `page` to the blank seed page; goto the app afterwards. */
export async function seed(page, { local = {}, files = [], clear = true } = {}) {
  const entries = {};
  for (const [k, v] of Object.entries(local)) {
    if (v === undefined || v === null) continue;
    entries[k] = typeof v === 'string' ? v : JSON.stringify(v);
  }
  const pattern = `**${SEED_URL}`;
  await page.route(pattern, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>seed</title>' }),
  );
  try {
    await page.goto(SEED_URL);
    await page.evaluate(seedInPage, {
      local: entries,
      files: files.map(encodeFile),
      clear,
      db: { name: DB_NAME, version: DB_VERSION, store: STORE },
    });
  } finally {
    await page.unroute(pattern);
  }
}

/** localStorage as { key: rawString }, all keys or only `keys`. */
export async function readLocal(page, keys) {
  return page.evaluate((wanted) => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!wanted || wanted.includes(k)) out[k] = localStorage.getItem(k);
    }
    return out;
  }, keys ?? null);
}

/**
 * Every record of the `files` store as [{ id, name, type, size, base64 }], sorted by id.
 *
 * Reading a blob can fail once with a `NotReadableError` (seen when two suites ran at once: most likely a short lock on
 * the fresh blob file; classic is not involved). On that error the whole store is read again in a new transaction, at most
 * READ_ATTEMPTS times, READ_RETRY_MS apart. If every attempt fails it throws, and the message says so. Any other error is
 * thrown at once.
 */
export async function readFiles(page) {
  return page.evaluate(async ({ name, version, store, attempts, delayMs }) => {
    const readStore = async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(name, version);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store, { keyPath: 'id' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      let records;
      try {
        records = await new Promise((resolve, reject) => {
          const r = db.transaction(store).objectStore(store).getAll();
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => reject(r.error);
        });
      } finally {
        db.close();
      }
      const out = [];
      for (const rec of records) {
        const buf = rec.blob ? new Uint8Array(await rec.blob.arrayBuffer()) : new Uint8Array();
        let bin = '';
        for (const b of buf) bin += String.fromCharCode(b);
        out.push({ id: rec.id, name: rec.name, type: rec.type, size: buf.length, base64: btoa(bin) });
      }
      return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    };
    for (let attempt = 1; ; attempt++) {
      try {
        return await readStore();
      } catch (e) {
        if (!e || e.name !== 'NotReadableError') throw e;
        if (attempt >= attempts) {
          throw new Error(`readFiles: reading the files store failed with NotReadableError in all ${attempts} attempts (last: ${e.message})`);
        }
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }, { name: DB_NAME, version: DB_VERSION, store: STORE, attempts: READ_ATTEMPTS, delayMs: READ_RETRY_MS });
}
