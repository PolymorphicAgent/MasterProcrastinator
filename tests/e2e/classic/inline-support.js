// Shared by the specs of v1.1.3's inline move, read-only items, imports and Export (inline-*.spec.js, import-*.spec.js). Not a spec itself.
//
// The IndexedDB and localStorage fakes live here (and not in tests/helpers/, which v1.1.5 owns). `fakes(page, config)` adds ONE init
// script that installs every fake, each switched by its own member of `window.__fake`; a test changes a member in the running page with
// `setFake(page, {...})`. Call it AFTER seed() (the seed page needs a working IndexedDB), and before the first navigation. The counters
// of the put and delete calls restart in every document.
//
//   putFail      'all' or a list of 1-based put numbers: IDBObjectStore.prototype.put throws a QuotaExceededError synchronously
//                (the numbering counts every put of the document, in call order)
//   (v1.3.6) putFail: 'files'  every put whose record id starts with `f_` throws the same error (a `b_` backup succeeds, so the new app's `pre2` passes and the
//                inline move's file puts fail: the cards of legacy inline data stay inline)
//   (v1.3.8) putFail: 'backups'  every put whose record id starts with `b_` (a backup of the new app) throws the same error; a file put and every other
//                write succeed (the safety backups fail, so a restore, an import or a first load meets "Couldn't save a safety backup"). Switch it on with
//                `setFake` after the load to let the first load's own backups pass.
//   putAbortQuota  the real put succeeds, then its transaction is aborted and its `error` is a QuotaExceededError DOMException
//                (what a browser reports when the disk is full): the classifier must say "full"
//   neverPut     every readwrite transaction is a stub that never settles (wrapping `put` alone would let the empty transaction commit)
//   neverRead    every readonly transaction is such a stub (a record read that never settles)
//   holdOpen     the next N readwrite transactions are held open by a chain of requests until `releaseOpen(page)`, and their abort()
//                throws InvalidStateError (a transaction that may already be committing). The put's record is written at the late commit.
//   holdComplete the `complete` event of every transaction that put something is delivered only when `releaseHeld(page)` runs; the
//                transaction itself commits at once, so nothing blocks other pages. `heldCount(page)` says how many are held.
//                (v1.3.6) `'files'` holds only the transactions of a put whose record id starts with `f_` (the `pre2` backup is not held)
//   lsFail       'all' or a list of keys: localStorage.setItem of those keys throws QuotaExceededError (the seal is written first and put
//                back when the hw.tasks write fails)
//   openMode     'fail' or 'hang': indexedDB.open fails at once, or never settles
//   deletes      (read only) the keys passed to IDBObjectStore.prototype.delete, in order; `puts` (read only) the keys of every put
//                (a test can also `page.exposeFunction('__onPut', ...)` before the first navigation: it is called for every put, so a
//                dialog handler, which can't read a page that the dialog blocks, still knows how many puts had started)
//
// `switchOff(page)` turns every fake of that tab off for the rest of the session: it survives a reload (it is a sessionStorage key), so a test can
// "free the disk" and reload. A fake that is switched on again by `fakes()` on the next document stays off until the tab is closed.

import { seedSealed, storedRaw, task } from './store-support.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { waitForLoaded } from './ready.js';

export const TXT = (text) => `data:text/plain;base64,${Buffer.from(text, 'utf8').toString('base64')}`;
export const PNG_DATA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** An item as classic wrote it before it kept files in IndexedDB: no iconId, an inline icon and inline attachments. */
export function legacy(id, title, { icon = null, atts = [], ...extra } = {}) {
  const { iconId, ...base } = task(id, title, extra);
  const item = { ...base };
  if (icon) Object.assign(item, { iconDataURL: icon.dataURL, iconName: icon.name, iconType: icon.type });
  item.attachments = atts.map((a) => ({ name: a.name, type: a.type || 'text/plain', dataURL: a.dataURL || TXT(a.text ?? a.name) }));
  return item;
}

/** One legacy item with exactly one inline attachment (the move's puts run one after another, so one put per item). */
export const legacyOne = (id, title, text = title) => legacy(id, title, { atts: [{ name: `${id}.txt`, text }] });

export async function fakes(page, config = {}) {
  await page.addInitScript((cfg) => {
    const F = window.__fake = { putFail: null, putAbortQuota: false, neverPut: false, neverRead: false, holdOpen: 0, holdComplete: false, lsFail: null, openMode: null, ...cfg };
    F.putCalls = 0; F.puts = []; F.deletes = []; F.held = []; F.openLive = false; F.abortCalls = 0; F.neverTx = 0;
    const off = () => { try { return sessionStorage.getItem('__fakeOff') === '1'; } catch (e) { return false; } };
    const quota = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');

    // indexedDB.open: fail at once, or never settle
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      if (off() || !F.openMode) return open.apply(this, args);
      const request = {};
      if (F.openMode === 'fail') {
        request.error = new DOMException('Simulated IndexedDB failure', 'UnknownError');
        setTimeout(() => request.onerror && request.onerror({ target: request }), 0);
      }
      return request;
    };

    // puts: a synchronous quota error, or a real put that is aborted with a quota error once it has succeeded
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (off()) return put.apply(this, args);
      F.putCalls += 1;
      const key = args[0] && args[0].id;
      if (F.putFail === 'all' || (F.putFail === 'files' && String(key).startsWith('f_')) || (F.putFail === 'backups' && String(key).startsWith('b_')) || (Array.isArray(F.putFail) && F.putFail.includes(F.putCalls))) throw quota();
      F.puts.push(key);
      if (window.__onPut) window.__onPut(String(key)); // a test that must know from outside the page (while a dialog blocks it) exposes this
      try { if (F.holdComplete !== 'files' || String(key).startsWith('f_')) this.transaction.__isPut = true; } catch (e) { /* not a real transaction */ }
      const req = put.apply(this, args);
      if (F.putAbortQuota) {
        const tx = this.transaction;
        Object.defineProperty(tx, 'error', { get: quota, configurable: true });
        req.addEventListener('success', () => { try { tx.abort(); } catch (e) { /* already finished */ } });
      }
      return req;
    };
    const del = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (...args) {
      F.deletes.push(args[0]);
      return del.apply(this, args);
    };

    // transactions: stubs that never settle, and the held-open one
    const stub = () => {
      F.neverTx += 1;
      const tx = { oncomplete: null, onabort: null, onerror: null, error: null, objectStore: () => ({ put: () => ({}), get: () => ({}), delete: () => ({}) }), abort() { tx.aborted = true; } };
      return tx;
    };
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
      if (!off() && mode === 'readwrite' && F.neverPut) return stub();
      if (!off() && mode === 'readonly' && F.neverRead) return stub();
      const tx = transaction.call(this, stores, mode, ...rest);
      if (!off() && mode === 'readwrite' && F.holdOpen > 0) {
        F.holdOpen -= 1;
        F.openLive = true;
        const store = tx.objectStore('files');
        const step = () => {
          if (!F.openLive) return;
          const r = store.get('__hold__');
          r.onsuccess = step;
          r.onerror = step;
        };
        step();
        Object.defineProperty(tx, 'abort', { value() { F.abortCalls += 1; throw new DOMException('The transaction is committing', 'InvalidStateError'); } });
      }
      return tx;
    };
    window.__releaseOpen = () => { F.openLive = false; };

    // the delivery of `complete` of the transactions that put something
    const desc = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      configurable: true,
      enumerable: true,
      get() { return desc.get.call(this); },
      set(fn) {
        if (typeof fn !== 'function') { desc.set.call(this, fn); return; }
        desc.set.call(this, function (ev) {
          if (!off() && F.holdComplete && this.__isPut) { F.held.push(() => fn.call(this, ev)); return; }
          return fn.call(this, ev);
        });
      },
    });
    window.__releaseHeld = () => { F.holdComplete = false; for (const run of F.held.splice(0)) run(); };

    // localStorage writes that fail
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && !off() && F.lsFail && (F.lsFail === 'all' || F.lsFail.includes(String(key)))) throw quota();
      return setItem.call(this, key, value);
    };
  }, config);
}

export const setFake = (page, patch) => page.evaluate((p) => Object.assign(window.__fake, p), patch);
export const switchOff = (page) => page.evaluate(() => sessionStorage.setItem('__fakeOff', '1'));
export const releaseHeld = (page) => page.evaluate(() => window.__releaseHeld());
export const releaseOpen = (page) => page.evaluate(() => window.__releaseOpen());
export const heldCount = (page) => page.evaluate(() => window.__fake.held.length);
export const fakeLog = (page, key) => page.evaluate((k) => window.__fake[k], key);

/**
 * Seed a known user with this (sealed) list and these file records, add the fakes, optionally put the page on a fake clock (time still
 * flows; the move's 5 s deadlines and the open's timeout run on it), and open classic. With `wait` (the default) it returns once the
 * load has finished; a test whose load takes a clock jump (a put that never settles) passes `wait: false`.
 */
export async function bootWith(page, list, { files = [], local = {}, config = null, clock = false, wait = true } = {}) {
  await seedSealed(page, list, { local, files });
  if (config) await fakes(page, config);
  if (clock) await page.clock.install();
  await page.goto(CLASSIC_URL);
  if (wait) await waitForLoaded(page);
}

/** Record every browser dialog of the page and answer it (`answerWith`: true, false, or a function of (message, type)). */
export function dialogsOf(page, answerWith = true) {
  const seen = [];
  page.on('dialog', async (dialog) => {
    seen.push({ type: dialog.type(), message: dialog.message() });
    const ok = typeof answerWith === 'function' ? answerWith(dialog.message(), dialog.type()) : answerWith;
    if (ok) await dialog.accept();
    else await dialog.dismiss();
  });
  return seen;
}

/** The raw hw.tasks. */
export const rawTasks = (page) => storedRaw(page, 'hw.tasks');

/** The words classic uses, so that a spec fails when they change. */
export const WORDS = {
  readOnly: (cause) => `This task still holds files that couldn't be moved into storage (${cause}), so it can't be changed until a reload moves them. You can still export it, or delete it.`,
  notice: (cause) => `Some tasks still hold files that couldn't be moved into storage, because ${cause}. They can't be changed until a reload moves them. Export your tasks to keep a copy.`,
  deleteInline: "This task still holds files that couldn't be moved into storage. Deleting it deletes them too, for good. Export first to keep a copy. Delete anyway?",
  deletePlain: 'Delete this task?',
  overwrite: 'Importing will OVERWRITE your current tasks. This is not reversible. Continue?',
  importInline: "Some of your tasks still hold files that couldn't be moved into storage. Importing replaces them and deletes those files for good. Export first to keep a copy. Import anyway?",
  importMarker: "This file was exported without some icons and attachments. Importing it replaces your tasks, and the icons and attachments it left out won't come back. Import anyway?",
  leftOut: (names) => `These files couldn't be read, so the export leaves them out: ${names}.`,
  exportWithout: "File storage isn't available, so the icons and attachments kept there can't be included. Export your tasks without them?",
  storageFull: "Couldn't save: browser storage is full. Export your tasks now.",
  clearKept: (n) => (n === 1
    ? "1 completed task still holds files that couldn't be moved into storage, so it was kept. Export first to keep a copy, then delete it on its own."
    : `${n} completed tasks still hold files that couldn't be moved into storage, so they were kept. Export first to keep a copy, then delete them one by one.`),
  FULL: 'browser storage is full',
  UNAVAILABLE: "file storage isn't available",
  UNREADABLE: "their data couldn't be read",
};

