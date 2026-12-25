// Storage seeding and reading for specs: localStorage, and IndexedDB `masterProcrastinator` v1, store `files`
// (records { id, blob, name, type }, keyPath 'id', exactly as classic creates them).
//
//   await seed(page, {
//     local: { 'hw.tasks': [ ...tasks ], noFirstVisit: '1' },        // non-strings are JSON.stringify'd
//     files: [{ id: 'f_1', name: 'a.txt', type: 'text/plain', text: 'hello' }],   // or base64: '...' / bytes: [..]; `addedAt` is kept when given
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
const PROBE_MS = 10000; // readFiles: how long the probe in a new page may take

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
  const rec = { id: f.id, name: f.name ?? f.id, type, base64 };
  if (f.addedAt !== undefined) rec.addedAt = f.addedAt; // the new app's records carry it (v1.7.3: the cleanup reads it); classic's don't
  return rec;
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
      const record = { id: f.id, blob: new Blob([bytes], { type: f.type }), name: f.name, type: f.type };
      if (f.addedAt !== undefined) record.addedAt = f.addedAt;
      os.put(record);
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
 * READ_ATTEMPTS times, READ_RETRY_MS apart. Any other error is thrown at once. If every attempt fails it throws, and the
 * message says so ("failed with NotReadableError in all 3 attempts"), names the record whose read failed, and adds two probes
 * (v1.1.4, item 23), so that the evidence can tell a broken blob from a page that can no longer read any blob: whether a fresh
 * Blob reads in the same page right then (`blob.text()`: never `arrayBuffer`, which the failure may be on, and no `getAll`),
 * and whether the same record reads in a new page of the same context (the blank page of the app's origin that `seed` visits,
 * closed again). Each probe reports its own error by name and never throws past the message.
 */
export async function readFiles(page) {
  const outcome = await page.evaluate(async ({ name, version, store, attempts, delayMs }) => {
    let reading = null; // the id of the record whose blob is being read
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
        reading = null;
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
        reading = rec.id;
        const buf = rec.blob ? new Uint8Array(await rec.blob.arrayBuffer()) : new Uint8Array();
        let bin = '';
        for (const b of buf) bin += String.fromCharCode(b);
        out.push({ id: rec.id, name: rec.name, type: rec.type, size: buf.length, base64: btoa(bin) });
      }
      return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    };
    for (let attempt = 1; ; attempt++) {
      try {
        return { files: await readStore() };
      } catch (e) {
        if (!e || e.name !== 'NotReadableError') throw e;
        if (attempt >= attempts) {
          // the probe of a fresh Blob, now, in this page
          let fresh;
          try {
            const text = await new Blob(['probe']).text();
            fresh = text === 'probe' ? 'reads' : `read the wrong text (${JSON.stringify(text)})`;
          } catch (err) {
            fresh = `fails with ${err && err.name}: ${err && err.message}`;
          }
          return { gaveUp: { last: e.message, id: reading, fresh } };
        }
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }, { name: DB_NAME, version: DB_VERSION, store: STORE, attempts: READ_ATTEMPTS, delayMs: READ_RETRY_MS });
  if (outcome.files) return outcome.files;
  const { last, id, fresh } = outcome.gaveUp;
  const record = id === null ? 'none (the failure was not in a blob read)' : JSON.stringify(id);
  const elsewhere = id === null ? 'not tried' : await probeRecordInNewPage(page, id);
  throw new Error(
    `readFiles: reading the files store failed with NotReadableError in all ${READ_ATTEMPTS} attempts (last: ${last}). ` +
      `The record whose read failed: ${record}. ` +
      `Probes: a fresh Blob read with blob.text() in the same page ${fresh}; ` +
      `the same record read in a new page of the same context ${elsewhere}.`,
  );
}

/** Reads the record with this id in a new page of the page's context (closed afterwards): 'reads (N bytes)' or 'fails with Name: message'. Never throws. */
async function probeRecordInNewPage(page, id) {
  const deadline = (promise, ms) => {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(`no answer in ${ms} ms`), { name: 'TimeoutError' })), ms); });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  };
  let other = null;
  try {
    other = await page.context().newPage();
    const pattern = `**${SEED_URL}`;
    await other.route(pattern, (route) =>
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>probe</title>' }),
    );
    await other.goto(SEED_URL, { timeout: PROBE_MS });
    return await deadline(
      other.evaluate(async ({ name, version, store, id }) => {
        try {
          const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open(name, version);
            req.onupgradeneeded = () => {
              if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store, { keyPath: 'id' });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          let rec;
          try {
            rec = await new Promise((resolve, reject) => {
              const r = db.transaction(store).objectStore(store).get(id);
              r.onsuccess = () => resolve(r.result);
              r.onerror = () => reject(r.error);
            });
          } finally {
            db.close();
          }
          if (!rec) return 'finds no such record';
          if (!rec.blob) return 'finds a record with no blob';
          return `reads (${(await rec.blob.arrayBuffer()).byteLength} bytes)`;
        } catch (err) {
          return `fails with ${err && err.name}: ${err && err.message}`;
        }
      }, { name: DB_NAME, version: DB_VERSION, store: STORE, id }),
      PROBE_MS,
    );
  } catch (err) {
    return `fails with ${err && err.name}: ${String((err && err.message) || err).split('\n')[0]}`;
  } finally {
    if (other) await other.close().catch(() => {});
  }
}
