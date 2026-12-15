// src/core/blobs.js (v1.2.2, roadmap §3, §4.8, §7; classic 1.1's js/untrusted.js and the file viewing of js/utils.js are the oracle): stored files
// are untrusted. This module says what a file is from its bytes, makes the URLs the UI may give an <img> or a download link, and keeps
// one read and one object URL per file for as long as something on screen shows it (B18).
//
// What it holds:
//   - SAFE_IMAGE_TYPES, sniffFileType(head), fileKind(blobType, head), isSafeImageKind(kind): classic's functions of js/untrusted.js, ported
//     word for word (a parity test runs both). A kind comes from the first 32 bytes and the Blob's own type, never from a record's `type`
//     or an item's attachment `type`.
//   - RASTER_SIZE, RASTER_DEADLINE_MS, DOWNLOAD_TYPE.
//   - createBlobCache({ readRecord, urls, raster }): { scope, size }. A scope is one draw of the list or one open dialog; it asks for
//     files with `file(id)` and closes when the draw is replaced or the dialog closes. An entry lives while at least one open scope holds it.
//     A file handle gives `display()` (an object URL of a copy typed with the sniffed type for a safe image kind; a PNG data URL from the
//     injected rasterizer for an SVG or another image/* when asked; null for everything else, which the UI shows as its placeholder),
//     `markBroken()` (the <img>'s own error handler) and `downloadURL()` (always a copy typed application/octet-stream).
//   - the raster queue: one raster at a time per cache, each with a deadline; a raster that passes its deadline keeps its rejection on the
//     entry until the raster itself has settled, so no second raster of the file starts meanwhile (B36).
//
// What it must never do: touch the DOM, a storage API or the page's decoder (the two steps that need them, an off-screen Image and a canvas,
// are src/ui/raster.js's and are injected as `raster`); read a record's `type`, `name` as a kind, or an attachment's label to decide a kind;
// give an <img> a URL for a kind that is not a sniffed safe image (an SVG is only ever shown as a rasterized PNG); make a download URL of any
// type but application/octet-stream; make a second object URL for one file and type while its entry lives; hold a Blob, a raster or a URL
// after the last scope that held its file has closed; hold a placeholder picture (null means "show the placeholder", the UI's own);
// log, or put a stored value or an id into an error message. Timers are the globals, looked up at call time.

export const SAFE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'];

export const RASTER_SIZE = 200; // the longer side of a rasterized icon: twice the dialog's 100 px preview
export const RASTER_DEADLINE_MS = 10000; // one raster that doesn't settle must not hold up the others
export const DOWNLOAD_TYPE = 'application/octet-stream';

const HEAD_BYTES = 32;

/**
 * The type that a file's first bytes say it has: one of the SAFE_IMAGE_TYPES, 'application/pdf', or null for anything else.
 * `head` is the first 32 bytes or fewer (a Uint8Array or an array of numbers); a short or empty head is just null.
 */
export function sniffFileType(head) {
  const b = head || [];
  const n = b.length;
  const ascii = (off, s) => {
    if (off + s.length > n) return false;
    for (let i = 0; i < s.length; i++) if (b[off + i] !== s.charCodeAt(i)) return false;
    return true;
  };
  if (n >= 8 && b[0] === 0x89 && ascii(1, 'PNG') && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (n >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'image/gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  if (ascii(0, '%PDF-')) return 'application/pdf';
  if (ascii(4, 'ftyp')) {
    // AVIF: the major brand (offset 8) or one of the compatible brands (from offset 16, four bytes each, inside the ftyp box)
    const isAvif = (off) => ascii(off, 'avif') || ascii(off, 'avis');
    if (isAvif(8)) return 'image/avif';
    const size = n >= 4 ? ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0 : 0;
    const limit = size === 0 ? n : Math.min(size, n);
    for (let off = 16; off + 4 <= limit; off += 4) if (isAvif(off)) return 'image/avif';
  }
  return null;
}

/**
 * What kind of file this is, for deciding how to show it. A sniffed type wins (the returned string is that type). Otherwise the
 * Blob's own type decides, lowercased and without parameters: 'text/plain', 'svg' for image/svg+xml, 'other-image' for any other
 * image/* (a label that the bytes don't back up), and 'unsafe' for the rest. The labels in the file (a record's `type`, an item's
 * `a.type`) are never read here.
 */
export function fileKind(blobType, head) {
  const sniffed = sniffFileType(head);
  if (sniffed) return sniffed;
  const t = String(blobType == null ? '' : blobType).split(';')[0].trim().toLowerCase();
  if (t === 'text/plain') return 'text/plain';
  if (t === 'image/svg+xml') return 'svg';
  if (t.startsWith('image/')) return 'other-image';
  return 'unsafe';
}

/** Is this kind an image that an <img> may be given the file's own bytes for (sniffed from the bytes; the browser's decode of them is the <img>'s own business)? */
export function isSafeImageKind(kind) {
  return SAFE_IMAGE_TYPES.includes(kind);
}

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

const FILE_ID = /^f_[a-z0-9]+$/;

function timeoutError() {
  return new DOMException('Rasterizing a file timed out', 'TimeoutError');
}

/**
 * `createBlobCache({ readRecord, urls, raster })`.
 *   readRecord(id): a promise of the record `{ id, blob, name, type }` or undefined (the file store's `get`).
 *   urls: { create(blob), revoke(url) }; the default is URL.createObjectURL and URL.revokeObjectURL, looked up at each call.
 *   raster: { svg(blob), bitmap(blob) }, each a promise of a PNG data URL or null; or null (an SVG and another image/* then display as null).
 * Returns the frozen { scope, size }; size() is the number of live entries.
 */
export function createBlobCache({ readRecord, urls, raster = null } = {}) {
  if (typeof readRecord !== 'function') throw fail('createBlobCache', 'readRecord must be a function');
  if (urls !== undefined && urls !== null) {
    if (typeof urls !== 'object' || typeof urls.create !== 'function' || typeof urls.revoke !== 'function') {
      throw fail('createBlobCache', 'urls must be { create, revoke }');
    }
  }
  if (raster !== null && (typeof raster !== 'object' || typeof raster.svg !== 'function' || typeof raster.bitmap !== 'function')) {
    throw fail('createBlobCache', 'raster must be { svg, bitmap } or null');
  }
  const createURL = urls ? (blob) => urls.create(blob) : (blob) => URL.createObjectURL(blob);
  const revokeURL = urls ? (url) => urls.revoke(url) : (url) => URL.revokeObjectURL(url);

  /** id -> the live entry. */
  const entries = new Map();

  // The raster queue: one at a time. `result` settles with the task or rejects with a TimeoutError at the deadline, and the queue goes on to
  // the next task then; `finished` resolves (never rejects) when the task itself has settled, which is later than `result` after a deadline.
  let chain = Promise.resolve();
  function rasterSerially(task) {
    let finish;
    const finished = new Promise((resolve) => { finish = resolve; });
    const result = chain.then(() => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(timeoutError()), RASTER_DEADLINE_MS);
      let running;
      try {
        running = Promise.resolve(task());
      } catch (err) {
        running = Promise.reject(err);
      }
      running.then(resolve, reject).finally(() => { clearTimeout(timer); finish(); });
    }));
    chain = result.catch(() => {});
    return { result, finished };
  }

  function dropEntry(entry) {
    if (entry.dead) return;
    entry.dead = true;
    if (entries.get(entry.id) === entry) entries.delete(entry.id);
    const made = [...entry.urls.values()];
    entry.urls.clear();
    entry.blob = null;
    entry.png = null;
    for (const url of made) {
      try {
        revokeURL(url);
      } catch (err) {
        // one URL that can't be revoked must not keep the others alive
      }
    }
  }

  /** The one object URL of a copy of the entry's Blob with this type, made once. */
  function urlFor(entry, type) {
    const have = entry.urls.get(type);
    if (have !== undefined) return have;
    const url = createURL(new Blob([entry.blob], { type }));
    entry.urls.set(type, url);
    return url;
  }

  /**
   * The icon-sized PNG (a data URL) of an entry of kind 'svg' or 'other-image', or null when it can't be drawn. After a deadline (a TimeoutError)
   * the entry keeps that rejection until the raster it started has settled, and drops it then, so a display in between gets the rejection and
   * starts no second raster of the same file (B36); any other rejection is kept and dropped the same way.
   */
  function entryRaster(entry) {
    if (entry.png) return entry.png;
    const kind = entry.kind;
    const { result, finished } = rasterSerially(() => {
      if (entry.dead || entry.blob === null) return null;
      return kind === 'svg' ? raster.svg(entry.blob) : raster.bitmap(entry.blob);
    });
    entry.png = result;
    result.catch(() => finished.then(() => { if (entry.png === result) entry.png = null; }));
    return result;
  }

  function makeHandle(entry, record) {
    const name = typeof record.name === 'string' && record.name !== '' ? record.name : 'file';
    return Object.freeze({
      id: entry.id,
      name,
      size: entry.blob.size,
      kind: entry.kind,
      async display({ rasterize = false } = {}) {
        if (entry.dead || entry.broken) return null;
        try {
          if (isSafeImageKind(entry.kind)) return urlFor(entry, entry.kind);
          if ((entry.kind === 'svg' || entry.kind === 'other-image') && rasterize === true && raster !== null) {
            const png = await entryRaster(entry);
            if (entry.dead || entry.broken) return null;
            return typeof png === 'string' ? png : null;
          }
          return null;
        } catch (err) {
          return null;
        }
      },
      markBroken() {
        entry.broken = true;
      },
      downloadURL() {
        if (entry.dead) return null;
        return urlFor(entry, DOWNLOAD_TYPE);
      },
    });
  }

  /** The read of an entry: the record once, then its first 32 bytes once. Resolves with the handle, or null for a missing record or a dangling blob. */
  async function loadEntry(entry) {
    const record = await readRecord(entry.id);
    if (entry.dead) return null;
    if (record === null || typeof record !== 'object' || !(record.blob instanceof Blob)) return null;
    const blob = record.blob;
    const head = new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer());
    if (entry.dead) return null;
    entry.blob = blob;
    entry.kind = fileKind(blob.type, head);
    return makeHandle(entry, record);
  }

  function scope() {
    const held = new Set();
    let closed = false;
    const self = Object.freeze({
      file(id) {
        if (closed) return Promise.resolve(null);
        if (typeof id !== 'string' || !FILE_ID.test(id)) return Promise.resolve(null);
        let entry = entries.get(id);
        if (entry === undefined) {
          entry = { id, scopes: new Set(), dead: false, blob: null, kind: null, urls: new Map(), png: null, broken: false, ready: null };
          entries.set(id, entry);
          const made = entry;
          made.ready = loadEntry(made);
          made.ready.catch(() => {
            // a rejected read drops the entry, so the next file(id) reads again
            if (entries.get(id) === made) entries.delete(id);
            made.dead = true;
          });
        }
        entry.scopes.add(self);
        held.add(entry);
        const asked = entry;
        return (async () => {
          let handle;
          try {
            handle = await asked.ready;
          } catch (err) {
            if (closed) return null;
            throw err;
          }
          if (closed || asked.dead) return null;
          return handle;
        })();
      },
      close() {
        if (closed) return;
        closed = true;
        for (const entry of held) {
          entry.scopes.delete(self);
          if (entry.scopes.size === 0) dropEntry(entry);
        }
        held.clear();
      },
      get closed() {
        return closed;
      },
    });
    return self;
  }

  return Object.freeze({
    scope: () => scope(),
    size: () => entries.size,
  });
}
