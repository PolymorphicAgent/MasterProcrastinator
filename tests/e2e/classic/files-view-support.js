// Shared by the specs of how classic shows stored files (v1.1.3, item 10): bugs-b21, bugs-b30, files-odd-shapes. Not a spec itself.
// The fakes live here and not in tests/helpers/ (v1.1.5 owns those files).
//
//   await watchFiles(page)   ONE init script (call it after seed(), before the first navigation) that records
//     window.__urls   { created: [{ url, type }], revoked: [url] }: every URL.createObjectURL and URL.revokeObjectURL of the page
//     window.__gets   { requested, delivered, held }: the `get` requests on the `files` store, and the number of success events that
//                     the page's own handler has been given. `holdGets(page)` keeps back the delivery of the ones made from then on
//                     until `releaseGets(page)`; the request itself completes at once, only the handler is called late. It wraps
//                     IDBObjectStore.prototype.get and catches the handler that getFileRecord sets on the returned request, since
//                     getFileRecord sets `onsuccess` after get() returns.
//   liveURLs(page)   the object URLs created and not yet revoked. Since v1.1.4 the list keeps one URL per stored file and type across draws (render() revokes
//                    at its end only the URLs of files that no drawn card reads), so after a draw that completed the live URLs are the shown ones, and a
//                    second draw of the same cards creates and revokes nothing
//   shownURLs(page)  every blob: URL that the document shows (an <img> src or an <a> href), without repeats
//   putRawFile(page, record)  writes a record exactly as given (no blob, or a string blob: what no version of classic writes), after seed()
//   rawFiles(page)   every record as { id, name, type, blob } with blob 'none', typeof, or 'Blob:<size>:<type>', to compare the store before and after
//                    (readFiles can't read a string blob)
//   canStoreBlob(page)  can this engine store a Blob in IndexedDB? (Playwright's WebKit on Windows cannot)
//   hostileSeed()   (v1.3.7: moved here from bugs-b21.spec.js) the hostile fixture as stored data: { local, files } for seed(); a new-app spec takes the list
//                   of `local['hw.tasks']` and the `files` into seedList()

import fs from 'node:fs';
import { KNOWN } from './files-support.js';

const hostile = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-hostile-files.json', import.meta.url), 'utf8'));

export async function watchFiles(page) {
  await page.addInitScript(() => {
    const urls = (window.__urls = { created: [], revoked: [] });
    const create = URL.createObjectURL;
    URL.createObjectURL = function (blob) {
      const url = create.call(this, blob);
      urls.created.push({ url, type: blob && blob.type });
      return url;
    };
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = function (url) {
      urls.revoked.push(url);
      return revoke.call(this, url);
    };

    const gets = (window.__gets = { requested: 0, delivered: 0, holding: false, held: [] });
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (...args) {
      const req = get.apply(this, args);
      if (this.name !== 'files') return req;
      gets.requested += 1;
      let handler = null;
      let installed = false;
      Object.defineProperty(req, 'onsuccess', {
        configurable: true,
        get: () => handler,
        set(fn) {
          handler = fn;
          if (installed) return;
          installed = true;
          req.addEventListener('success', (ev) => {
            const run = () => { gets.delivered += 1; if (handler) handler.call(req, ev); };
            if (gets.holding) gets.held.push(run);
            else run();
          });
        },
      });
      return req;
    };
    window.__releaseGets = () => { gets.holding = false; for (const run of gets.held.splice(0)) run(); };
  });
}

export const holdGets = (page) => page.evaluate(() => { window.__gets.holding = true; });
export const releaseGets = (page) => page.evaluate(() => window.__releaseGets());
export const getCounts = (page) => page.evaluate(() => ({ requested: window.__gets.requested, delivered: window.__gets.delivered, held: window.__gets.held.length }));
export const createdURLs = (page) => page.evaluate(() => window.__urls.created.map((c) => ({ ...c })));

/** The object URLs created and not revoked yet, in creation order (the list's, kept across draws, and the item dialog's previews). */
export const liveURLs = (page) => page.evaluate(() => window.__urls.created.map((c) => c.url).filter((u) => !window.__urls.revoked.includes(u)));

/** Every blob: URL the document shows, as an <img> src or an <a> href (the dialog's included), without repeats. */
export const shownURLs = (page) =>
  page.evaluate(() => {
    const out = new Set();
    for (const img of document.querySelectorAll('img')) if ((img.getAttribute('src') || '').startsWith('blob:')) out.add(img.getAttribute('src'));
    for (const a of document.querySelectorAll('a')) if ((a.getAttribute('href') || '').startsWith('blob:')) out.add(a.getAttribute('href'));
    return [...out];
  });

/** Put one record into the `files` store exactly as given ({ id, name, type } plus a `blob` only if the record has one). */
export function putRawFile(page, record) {
  return page.evaluate(
    (rec) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('masterProcrastinator', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('files', 'readwrite');
          tx.objectStore('files').put(rec);
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onabort = () => reject(tx.error);
        };
      }),
    record,
  );
}

/** Can this engine put a Blob into IndexedDB? WebKit on Windows can't ("Error preparing Blob/File data"); that is the engine, not classic. */
export async function canStoreBlob(page) {
  return page.evaluate(async () => {
    try {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('mp-smoke-probe', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const ok = await new Promise((resolve) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put({ id: 'p', blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }) });
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => resolve(false);
      });
      db.close();
      indexedDB.deleteDatabase('mp-smoke-probe');
      return ok;
    } catch {
      return false;
    }
  });
}

/** Every record of the `files` store, summed up so that odd records can be compared before and after: { id, name, type, blob }. */
export function rawFiles(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('masterProcrastinator', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction('files').objectStore('files').getAll();
          all.onsuccess = () => {
            db.close();
            const sum = (r) => (!('blob' in r) ? 'none' : r.blob instanceof Blob ? `Blob:${r.blob.size}:${r.blob.type}` : typeof r.blob);
            resolve(all.result.map((r) => ({ id: r.id, name: r.name, type: r.type, blob: sum(r) })).sort((a, b) => (a.id < b.id ? -1 : 1)));
          };
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

/** The hostile fixture's tasks as classic stores them after an import: references, and one record per data URL. */
export function hostileSeed() {
  const files = [];
  const tasks = hostile.tasks.map((t, ti) => {
    const out = { ...t, attachments: [] };
    delete out.iconDataURL;
    delete out.iconName;
    delete out.iconType;
    if (t.iconDataURL) {
      const id = `f_hi${ti}`;
      files.push({ id, name: t.iconName || 'icon', type: t.iconType, dataURL: t.iconDataURL });
      out.iconId = id;
    }
    (t.attachments ?? []).forEach((a, ai) => {
      const id = `f_ha${ti}x${ai}`;
      files.push({ id, name: a.name, type: a.type, dataURL: a.dataURL });
      out.attachments.push({ id, name: a.name, type: a.type });
    });
    return out;
  });
  return { local: { ...KNOWN, 'hw.tasks': tasks }, files };
}
