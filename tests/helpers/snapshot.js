// The storage snapshot (v1.3.9, item 19; it was isolation.js' private `snapshotInPage` until then): everything a page of the app's origin can read
// back from its storage, as plain data, so a test can prove that a visit wrote nothing (S1, S2) or exactly what a table says (S9).
//
//   import { snapshot } from '../../helpers/snapshot.js';
//   const before = await snapshot(page);                       // `page` is on a page of the origin (a blank page of it is enough)
//   ...
//   assert.deepEqual(isolationDiff(before, await snapshot(page)), []);   // tests/helpers/isolation-diff.js
//
// The shape is the one isolation-diff.js documents: `local`, `databases` (but `mpPreview`), `db` (`masterProcrastinator`), and, new,
// `preview` (`mpPreview`: null when the origin has none, else { version, stores, records } as `db` does; a `kv` record's id is its `key`). It
// NEVER creates a database: it opens one only when `indexedDB.databases()` lists it, without a version (so no upgrade). `snapshot(page, {
// preview: false })` leaves the `preview` member out (isolation.js: a preview page writes `mpPreview` on purpose).

/** Runs in the page (serialized by `page.evaluate`: nothing here may use a name from outside). */
async function snapshotInPage(withPreview) {
  const local = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    local.push([key, localStorage.getItem(key)]);
  }
  local.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  const listed = await indexedDB.databases();

  async function dump(name) {
    if (!listed.some((d) => d.name === name)) return null;
    const handle = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name); // no version: no upgrade
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const stores = [...handle.objectStoreNames].sort();
      const records = [];
      for (const store of stores) {
        let all = null;
        let lastError = null;
        for (let attempt = 0; attempt < 3 && all === null; attempt++) {
          try {
            const rows = await new Promise((resolve, reject) => {
              const request = handle.transaction(store, 'readonly').objectStore(store).getAll();
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            const out = [];
            for (const row of rows) {
              const data = {};
              for (const [k, v] of Object.entries(row)) {
                if (v instanceof Blob) {
                  const digest = await crypto.subtle.digest('SHA-256', await v.arrayBuffer());
                  data[k] = { size: v.size, type: v.type, sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') };
                } else {
                  data[k] = v;
                }
              }
              out.push({ store, id: row.id !== undefined ? row.id : row.key, data });
            }
            all = out;
          } catch (err) {
            lastError = err;
          }
        }
        if (all === null) throw lastError;
        records.push(...all);
      }
      records.sort((x, y) => (`${x.store}/${x.id}` < `${y.store}/${y.id}` ? -1 : `${x.store}/${x.id}` > `${y.store}/${y.id}` ? 1 : 0));
      return { version: handle.version, stores, records };
    } finally {
      handle.close();
    }
  }

  const databases = listed.map((d) => d.name).filter((n) => n !== 'mpPreview').sort();
  const result = { local, databases, db: await dump('masterProcrastinator') };
  if (withPreview) result.preview = await dump('mpPreview');
  return result;
}

/**
 * The snapshot of the page's origin: `{ local, databases, db, preview }` (see the header). The page must run no app of its own that is still
 * writing (a blank page of the origin is the usual choice); it is not navigated here.
 */
export async function snapshot(page, { preview = true } = {}) {
  return page.evaluate(snapshotInPage, preview !== false);
}
