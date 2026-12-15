// tests/unit/core-blobs.test.js (v1.2.2, brief items 7 to 9): src/core/blobs.js, the file kinds, the display and download rules, the cache
// with its scopes (B18) and the raster queue (B36). The kinds are compared with classic's own js/untrusted.js, loaded into a vm.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): the record read in display() instead
// of once per entry; close() that revokes without counting the scopes; a download typed with the sniffed type; the B36 hold dropped (the
// entry's raster cleared at the deadline); a record's `type` trusted in fileKind; (fix loop 1, FX2-7) a closed scope's
// rejected read thrown instead of null (`if (closed) return null; throw err;` reduced to `throw err;` in `scope().file`).

import assert from 'node:assert/strict';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import {
  DOWNLOAD_TYPE,
  RASTER_DEADLINE_MS,
  RASTER_SIZE,
  SAFE_IMAGE_TYPES,
  createBlobCache,
  fileKind,
  isSafeImageKind,
  sniffFileType,
} from '../../src/core/blobs.js';
import { loadUntrusted } from '../helpers/untrusted-vm.js';

const u = loadUntrusted();

const flush = () => new Promise((r) => setImmediate(r));
async function settle(rounds = 4) {
  for (let i = 0; i < rounds; i++) await flush();
}

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => { d.resolve = resolve; d.reject = reject; });
  return d;
}

// ---------- parity with classic ----------

// The heads of tests/unit/untrusted.test.js's sniffFileType and fileKind describes, copied (they are inline asserts there, not exports).
const bytes = (...parts) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const pad = (b, n = 32) => (b.length >= n ? b : Uint8Array.from([...b, ...new Array(n - b.length).fill(0)]));
const ftyp = (size, major, ...compat) => pad(bytes([0, 0, 0, size], 'ftyp', major, [0, 0, 0, 0], ...compat), 32);
const PNG_MAGIC = bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a]);
const html = bytes('<!doctype html><script>alert(1)</script>');

const DESCRIBE_HEADS = [
  pad(PNG_MAGIC), pad(bytes([0xff, 0xd8, 0xff, 0xe0])), pad(bytes('GIF87a')), pad(bytes('GIF89a')), pad(bytes('RIFF', [0, 0, 0, 0], 'WEBP')),
  pad(bytes('%PDF-1.7\n')),
  PNG_MAGIC, bytes([0xff, 0xd8, 0xff]), bytes('GIF89a'), bytes('RIFF', [1, 2, 3, 4], 'WEBP'), bytes('%PDF-'),
  bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a]), bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0b]), bytes([0xff, 0xd8]), bytes('GIF88a'), bytes('GIF89'),
  bytes('RIFF', [0, 0, 0, 0], 'WAVE'), bytes('RIFF', [0, 0, 0, 0], 'WEB'), bytes(' %PDF-'), bytes('%PDF'),
  pad(bytes('<!doctype html><script>')), pad(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')),
  new Uint8Array(0), bytes([0x89]), bytes([0x89], 'P'),
  ftyp(24, 'avif', 'mif1', 'miaf'), ftyp(24, 'avis', 'mif1', 'miaf'), bytes([0, 0, 0, 12], 'ftyp', 'avif'),
  ftyp(20, 'mif1', 'avif'), ftyp(24, 'mif1', 'miaf', 'avis'), ftyp(28, 'mif1', 'miaf', 'heic', 'avif'), ftyp(32, 'mif1', 'miaf', 'heic', 'heix', 'avis'),
  ftyp(20, 'mif1', 'miaf', 'avif'), ftyp(24, 'heic', 'mif1', 'heix'), bytes([0, 0, 0, 12], 'ftyp', 'isom'), bytes([0, 0, 0, 12], 'ftxp', 'avif'),
  bytes([0, 0, 0, 12], 'avif', 'ftyp'), bytes([0, 0, 0, 32], 'ftyp', 'mif1', [0, 0, 0, 0], 'av'), bytes([0, 0, 0, 20], 'ftyp', 'mif1', [0, 0, 0, 0], 'avif'),
  html, bytes([0x89, 0x50]),
];

const BLOB_TYPES = ['', 'image/png', 'IMAGE/SVG+XML; charset=x', 'image/bmp', 'text/plain', 'text/html', 'application/pdf', ' image/x ', null,
  'text/plain;charset=utf-8', 'TEXT/PLAIN; charset=UTF-8', 'image/svg+xml', 'image/x-icon', 'application/octet-stream', undefined];

function sameAsClassic(head) {
  assert.equal(sniffFileType(head), u.sniffFileType(head), `sniffFileType of ${Array.from(head).join(',')}`);
  for (const t of BLOB_TYPES) {
    assert.equal(fileKind(t, head), u.fileKind(t, head), `fileKind of ${String(t)} and ${Array.from(head).join(',')}`);
  }
}

describe('parity with classic js/untrusted.js', () => {
  test('SAFE_IMAGE_TYPES is classic\'s list, and isSafeImageKind agrees on every kind', () => {
    assert.deepEqual([...SAFE_IMAGE_TYPES], [...vm.runInContext('SAFE_IMAGE_TYPES', u.ctx)]);
    for (const k of [...SAFE_IMAGE_TYPES, 'svg', 'other-image', 'unsafe', 'text/plain', 'application/pdf', 'image/svg+xml', 'image/bmp', '', undefined, null, 5]) {
      assert.equal(isSafeImageKind(k), u.isSafeImageKind(k), String(k));
    }
  });

  test('the heads of classic\'s own describes, with every Blob type', () => {
    for (const head of DESCRIBE_HEADS) sameAsClassic(head);
  });

  test('an array of numbers, undefined and null as the head', () => {
    for (const head of [[0xff, 0xd8, 0xff, 0xdb], [], undefined, null]) {
      assert.equal(sniffFileType(head), u.sniffFileType(head));
      for (const t of BLOB_TYPES) assert.equal(fileKind(t, head), u.fileKind(t, head));
    }
  });

  test('the magic numbers cut at every length from 0 to 32', () => {
    const magics = [pad(PNG_MAGIC), pad(bytes([0xff, 0xd8, 0xff, 0xe0])), pad(bytes('GIF87a')), pad(bytes('GIF89a')), pad(bytes('RIFF', [0, 0, 0, 0], 'WEBP')),
      pad(bytes('%PDF-1.7\n')), ftyp(24, 'avif', 'mif1'), ftyp(32, 'mif1', 'miaf', 'heic', 'heix', 'avis'), ftyp(20, 'mif1', 'avif')];
    for (const magic of magics) for (let n = 0; n <= 32; n++) sameAsClassic(magic.slice(0, n));
  });

  test('5,000 heads from a seeded generator (lengths 0 to 32, half of them starting with a magic prefix)', () => {
    let t = 0x9e3779b9;
    const next = () => {
      t = (t + 0x6d2b79f5) | 0;
      let x = Math.imul(t ^ (t >>> 15), 1 | t);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    const prefixes = [PNG_MAGIC, bytes([0xff, 0xd8, 0xff]), bytes('GIF89a'), bytes('GIF87a'), bytes('RIFF', [1, 2, 3, 4], 'WEBP'), bytes('%PDF-'),
      bytes([0, 0, 0, 24], 'ftyp', 'avif'), bytes([0, 0, 0, 28], 'ftyp', 'mif1', [0, 0, 0, 0], 'miaf', 'avis'), bytes([0, 0, 0, 0], 'ftyp', 'heic')];
    for (let n = 0; n < 5000; n++) {
      const length = Math.floor(next() * 33);
      const head = new Uint8Array(length);
      let from = 0;
      if (next() < 0.5) {
        const prefix = prefixes[Math.floor(next() * prefixes.length)];
        for (; from < Math.min(prefix.length, length); from++) head[from] = prefix[from];
        // sometimes break one byte of the prefix
        if (length > 0 && next() < 0.25) head[Math.floor(next() * Math.min(prefix.length, length))] ^= 1 << Math.floor(next() * 8);
      }
      for (; from < length; from++) head[from] = Math.floor(next() * 256);
      sameAsClassic(head);
    }
  });
});

// ---------- the cache ----------

const PNG_HEAD = pad(PNG_MAGIC);
const JPEG_HEAD = pad(bytes([0xff, 0xd8, 0xff, 0xe0]));
const GIF_HEAD = pad(bytes('GIF89a'));
const WEBP_HEAD = pad(bytes('RIFF', [0, 0, 0, 0], 'WEBP'));
const AVIF_HEAD = ftyp(24, 'avif', 'mif1', 'miaf');
const PDF_HEAD = pad(bytes('%PDF-1.7\n'));
const SAFE_HEADS = [[PNG_HEAD, 'image/png'], [JPEG_HEAD, 'image/jpeg'], [GIF_HEAD, 'image/gif'], [WEBP_HEAD, 'image/webp'], [AVIF_HEAD, 'image/avif']];

const blobOf = (data, type = '') => new Blob([data], { type });
const record = (id, blob, extra = {}) => ({ id, blob, name: `${id}.bin`, type: 'text/html', ...extra });

/** A cache over a table of records, a counting readRecord and a recording `urls` ({ made: [{ url, blob }], revoked: [url] }). */
function setup(records = {}, { raster = null, readRecord } = {}) {
  const reads = [];
  const urls = {
    made: [],
    revoked: [],
    create(blob) {
      const url = `blob:fake/${urls.made.length + 1}`;
      urls.made.push({ url, blob });
      return url;
    },
    revoke(url) { urls.revoked.push(url); },
  };
  const read = readRecord || (async (id) => records[id]);
  const cache = createBlobCache({
    readRecord: (id) => { reads.push(id); return read(id); },
    urls,
    raster,
  });
  return { cache, reads, urls };
}

/** A fake rasterizer that records starts and ends and answers each call from `answer(kind, blob)`, a promise or a value. */
function fakeRaster(answer = (kind) => `data:image/png;base64,${kind}`) {
  const r = {
    starts: [],
    ends: [],
    svg(blob) { return r.run('svg', blob); },
    bitmap(blob) { return r.run('bitmap', blob); },
    run(kind, blob) {
      r.starts.push({ kind, blob });
      return Promise.resolve(answer(kind, blob, r.starts.length)).then((v) => { r.ends.push({ kind, blob }); return v; }, (e) => { r.ends.push({ kind, blob }); throw e; });
    },
  };
  return r;
}

describe('createBlobCache: arguments', () => {
  test('a wrong argument is a TypeError that names the function', () => {
    for (const bad of [undefined, {}, { readRecord: 5 }]) {
      assert.throws(() => createBlobCache(bad), (e) => e instanceof TypeError && /createBlobCache/.test(e.message));
    }
    const readRecord = async () => undefined;
    assert.throws(() => createBlobCache({ readRecord, urls: { create() {} } }), TypeError);
    assert.throws(() => createBlobCache({ readRecord, raster: { svg() {} } }), TypeError);
    assert.throws(() => createBlobCache({ readRecord, raster: 5 }), TypeError);
    const cache = createBlobCache({ readRecord });
    assert.equal(Object.isFrozen(cache), true);
    assert.equal(cache.size(), 0);
    assert.equal(Object.isFrozen(cache.scope()), true);
  });

  test('without `urls` the cache uses URL.createObjectURL and URL.revokeObjectURL, looked up at each call', async () => {
    const made = [];
    const revoked = [];
    const realCreate = URL.createObjectURL;
    const realRevoke = URL.revokeObjectURL;
    URL.createObjectURL = (b) => { made.push(b); return 'blob:global/1'; };
    URL.revokeObjectURL = (url) => revoked.push(url);
    try {
      const cache = createBlobCache({ readRecord: async () => record('f_a', blobOf(PNG_HEAD)) });
      const scope = cache.scope();
      const h = await scope.file('f_a');
      assert.equal(await h.display(), 'blob:global/1');
      assert.equal(made[0].type, 'image/png');
      scope.close();
      assert.deepEqual(revoked, ['blob:global/1']);
    } finally {
      URL.createObjectURL = realCreate;
      URL.revokeObjectURL = realRevoke;
    }
  });
});

describe('the cache: one read and one URL per file (B18)', () => {
  test('two scopes and ten file(id) calls read the record once and make one URL per type', async () => {
    const { cache, reads, urls } = setup({ f_a: record('f_a', blobOf(PNG_HEAD)) });
    const s1 = cache.scope();
    const s2 = cache.scope();
    const handles = [];
    for (let i = 0; i < 5; i++) handles.push(await s1.file('f_a'), await s2.file('f_a'));
    assert.equal(reads.length, 1);
    assert.equal(new Set(handles).size, 1, 'one handle per entry');
    const first = await handles[0].display();
    for (const h of handles) assert.equal(await h.display(), first);
    assert.equal(urls.made.length, 1);
    const dl = handles[0].downloadURL();
    assert.equal(handles[3].downloadURL(), dl);
    assert.equal(urls.made.length, 2, 'one for the image type, one for the download type');
    assert.equal(cache.size(), 1);
  });

  test('concurrent file(id) calls (nothing has settled yet) read once', async () => {
    const { cache, reads } = setup({ f_a: record('f_a', blobOf(PNG_HEAD)) });
    const s1 = cache.scope();
    const s2 = cache.scope();
    const all = await Promise.all([s1.file('f_a'), s2.file('f_a'), s1.file('f_a'), s2.file('f_a')]);
    assert.equal(reads.length, 1);
    assert.equal(new Set(all).size, 1);
  });

  test('a draw that opens scope 2, asks for the same ids, then closes scope 1 revokes nothing and reads nothing again', async () => {
    const { cache, reads, urls } = setup({ f_a: record('f_a', blobOf(PNG_HEAD)), f_b: record('f_b', blobOf(JPEG_HEAD)) });
    const s1 = cache.scope();
    const a1 = await s1.file('f_a');
    const b1 = await s1.file('f_b');
    const urlA = await a1.display();
    const urlB = await b1.display();
    const s2 = cache.scope();
    const a2 = await s2.file('f_a');
    const b2 = await s2.file('f_b');
    s1.close();
    assert.deepEqual(urls.revoked, []);
    assert.equal(reads.length, 2);
    assert.equal(await a2.display(), urlA);
    assert.equal(await b2.display(), urlB);
    assert.equal(urls.made.length, 2);
    assert.equal(cache.size(), 2);
  });

  test('a file that only the closed scope showed is dropped: its URLs are revoked once and size() falls', async () => {
    const { cache, urls } = setup({ f_a: record('f_a', blobOf(PNG_HEAD)), f_b: record('f_b', blobOf(JPEG_HEAD)) });
    const s1 = cache.scope();
    const a1 = await s1.file('f_a');
    const b1 = await s1.file('f_b');
    const urlA = await a1.display();
    const dlA = a1.downloadURL();
    const urlB = await b1.display();
    const s2 = cache.scope();
    await s2.file('f_b'); // f_b stays on screen, f_a does not
    s1.close();
    assert.deepEqual(urls.revoked.sort(), [urlA, dlA].sort());
    assert.equal(cache.size(), 1);
    s2.close();
    assert.deepEqual(urls.revoked.sort(), [urlA, dlA, urlB].sort());
    assert.equal(new Set(urls.revoked).size, urls.revoked.length, 'every URL once');
    assert.equal(cache.size(), 0);
    s2.close(); // idempotent
    s1.close();
    assert.equal(urls.revoked.length, 3);
  });

  test('a dropped entry\'s handle is dead: display() and downloadURL() give null and make nothing', async () => {
    const { cache, urls } = setup({ f_a: record('f_a', blobOf(PNG_HEAD)) });
    const s = cache.scope();
    const h = await s.file('f_a');
    s.close();
    assert.equal(await h.display(), null);
    assert.equal(h.downloadURL(), null);
    assert.equal(urls.made.length, 0);
    // a later scope reads the file again, with its own entry
    const s2 = cache.scope();
    const again = await s2.file('f_a');
    assert.notEqual(again, h);
    assert.equal(typeof (await again.display()), 'string');
  });

  test('a scope closed while its read is pending gets null and makes no URL; the entry is gone', async () => {
    const gate = deferred();
    const { cache, urls } = setup({}, { readRecord: () => gate.promise });
    const s = cache.scope();
    const pending = s.file('f_a');
    s.close();
    gate.resolve(record('f_a', blobOf(PNG_HEAD)));
    assert.equal(await pending, null);
    assert.equal(urls.made.length, 0);
    assert.equal(cache.size(), 0);
  });

  // FX2-7: the rejection form: a read that fails after its scope closed is not the closed scope's error.
  test('a scope closed while its read is pending that then REJECTS gets null, not the error; a new scope reads again', async () => {
    const gate = deferred();
    let calls = 0;
    const { cache, reads } = setup({}, { readRecord: () => (calls++ === 0 ? gate.promise : Promise.resolve(record('f_a', blobOf(PNG_HEAD)))) });
    const s = cache.scope();
    const pending = s.file('f_a');
    s.close();
    gate.reject(new Error('the read failed'));
    assert.equal(await pending, null, 'resolves null, does not reject');
    assert.equal(cache.size(), 0);
    const s2 = cache.scope();
    const again = await s2.file('f_a');
    assert.notEqual(again, null, 'a new scope reads again');
    assert.deepEqual(reads, ['f_a', 'f_a']);
    assert.equal(typeof (await again.display()), 'string');
    // and an open scope still sees the rejection
    const gate2 = deferred();
    const { cache: cache2 } = setup({}, { readRecord: () => gate2.promise });
    const s3 = cache2.scope();
    const open = s3.file('f_b');
    gate2.reject(new Error('the read failed'));
    await assert.rejects(open, /the read failed/);
  });

  test('a scope that is already closed gets null with no read', async () => {
    const { cache, reads } = setup({ f_a: record('f_a', blobOf(PNG_HEAD)) });
    const s = cache.scope();
    s.close();
    assert.equal(s.closed, true);
    assert.equal(await s.file('f_a'), null);
    assert.equal(reads.length, 0);
    assert.equal(cache.size(), 0);
  });

  test('scope 1 closed while the read is pending but scope 2 asked too: scope 2 gets the handle, scope 1 null', async () => {
    const gate = deferred();
    const { cache, reads } = setup({}, { readRecord: () => gate.promise });
    const s1 = cache.scope();
    const s2 = cache.scope();
    const p1 = s1.file('f_a');
    const p2 = s2.file('f_a');
    s1.close();
    gate.resolve(record('f_a', blobOf(PNG_HEAD)));
    assert.equal(await p1, null);
    const h = await p2;
    assert.equal(h.id, 'f_a');
    assert.equal(reads.length, 1);
    assert.equal(cache.size(), 1);
  });

  test('a missing record and a record whose blob is not a Blob give null, kept for the entry\'s life (no second read)', async () => {
    const { cache, reads } = setup({ f_gone: undefined, f_str: { id: 'f_str', blob: 'data:image/png;base64,AAAA', name: 'x', type: 'image/png' }, f_nul: null, f_obj: { blob: { size: 3 } } });
    const s1 = cache.scope();
    const s2 = cache.scope();
    for (const id of ['f_gone', 'f_str', 'f_nul', 'f_obj']) {
      assert.equal(await s1.file(id), null, id);
      assert.equal(await s2.file(id), null, id);
    }
    assert.equal(reads.length, 4);
    assert.equal(cache.size(), 4);
    s1.close();
    s2.close();
    assert.equal(cache.size(), 0);
  });

  test('a rejected read rejects that call; the entry is dropped and the next file(id) reads again', async () => {
    let calls = 0;
    const { cache, reads } = setup({}, {
      readRecord: async (id) => {
        calls++;
        if (calls === 1) throw Object.assign(new Error('read failed'), { name: 'NotReadableError' });
        return record(id, blobOf(PNG_HEAD));
      },
    });
    const s = cache.scope();
    await assert.rejects(() => s.file('f_a'), (e) => e.name === 'NotReadableError');
    assert.equal(cache.size(), 0);
    const h = await s.file('f_a');
    assert.equal(h.id, 'f_a');
    assert.equal(reads.length, 2);
    assert.equal(cache.size(), 1);
  });

  test('a rejected read of the head (the Blob can no longer be read) drops the entry too', async () => {
    let first = true;
    const broken = blobOf(PNG_HEAD);
    broken.slice = () => ({ arrayBuffer: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotReadableError' })) });
    const { cache, reads } = setup({}, {
      readRecord: async (id) => {
        if (first) { first = false; return record(id, broken); }
        return record(id, blobOf(PNG_HEAD));
      },
    });
    const s = cache.scope();
    await assert.rejects(() => s.file('f_a'), (e) => e.name === 'NotReadableError');
    assert.equal((await s.file('f_a')).kind, 'image/png');
    assert.equal(reads.length, 2);
  });

  test('a non-file id gives null with no read', async () => {
    const { cache, reads } = setup({});
    const s = cache.scope();
    for (const id of ['', 'x', 'F_A', 'f_', 'f_A', 'b_daily_1', 'f_a\n', 5, null, undefined, {}]) assert.equal(await s.file(id), null, String(id));
    assert.equal(reads.length, 0);
    assert.equal(cache.size(), 0);
  });

  test('the handle: id, name (the record\'s when a non-empty string, else "file"), size, kind; frozen', async () => {
    const { cache } = setup({
      f_a: record('f_a', blobOf(PNG_HEAD), { name: 'a.png' }),
      f_b: record('f_b', blobOf('hello', 'text/plain'), { name: '' }),
      f_c: record('f_c', blobOf('x'), { name: 7 }),
      f_d: record('f_d', blobOf('x'), { name: undefined }),
    });
    const s = cache.scope();
    const a = await s.file('f_a');
    assert.deepEqual([a.id, a.name, a.size, a.kind], ['f_a', 'a.png', 32, 'image/png']);
    assert.equal(Object.isFrozen(a), true);
    const b = await s.file('f_b');
    assert.deepEqual([b.name, b.size, b.kind], ['file', 5, 'text/plain']);
    assert.equal((await s.file('f_c')).name, 'file');
    assert.equal((await s.file('f_d')).name, 'file');
  });
});

describe('display', () => {
  test('a safe image head gives an object URL of a copy typed with the sniffed type, whatever the record and the Blob say', async () => {
    for (const [head, kind] of SAFE_HEADS) {
      for (const labels of [['text/html', 'text/html'], ['', 'application/pdf'], ['image/svg+xml', 'image/bmp'], ['application/octet-stream', kind]]) {
        const { cache, urls } = setup({ f_a: record('f_a', blobOf(head, labels[0]), { type: labels[1] }) });
        const s = cache.scope();
        const h = await s.file('f_a');
        assert.equal(h.kind, kind);
        const url = await h.display();
        assert.equal(url, urls.made[0].url);
        assert.equal(urls.made.length, 1);
        assert.equal(urls.made[0].blob.type, kind, `${kind} over ${labels}`);
        assert.equal(urls.made[0].blob.size, head.length);
        // a rasterize request changes nothing for a safe image: no raster, the same URL
        assert.equal(await h.display({ rasterize: true }), url);
        assert.equal(urls.made.length, 1);
      }
    }
  });

  test('markBroken(): every later display() gives null, nothing is revoked, and another handle call still sees the URL made earlier', async () => {
    const { cache, urls } = setup({ f_a: record('f_a', blobOf(PNG_HEAD)) });
    const s = cache.scope();
    const h = await s.file('f_a');
    const url = await h.display();
    h.markBroken();
    assert.equal(await h.display(), null);
    assert.equal(await h.display({ rasterize: true }), null);
    assert.deepEqual(urls.revoked, []);
    assert.equal(h.downloadURL() !== null, true, 'a broken picture can still be downloaded');
    s.close();
    assert.ok(urls.revoked.includes(url));
  });

  test('an SVG and an image/bmp Blob give the raster\'s data URL with rasterize: true, null without it', async () => {
    const raster = fakeRaster();
    const { cache, urls } = setup({
      f_svg: record('f_svg', blobOf('<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml'), { type: 'image/png' }),
      f_bmp: record('f_bmp', blobOf(bytes('BM', [0, 0, 0, 0]), 'image/bmp'), { type: 'image/png' }),
    }, { raster });
    const s = cache.scope();
    const svg = await s.file('f_svg');
    const bmp = await s.file('f_bmp');
    assert.equal(svg.kind, 'svg');
    assert.equal(bmp.kind, 'other-image');
    assert.equal(await svg.display(), null);
    assert.equal(await bmp.display(), null);
    assert.equal(raster.starts.length, 0, 'no raster without rasterize: true');
    assert.equal(await svg.display({ rasterize: true }), 'data:image/png;base64,svg');
    assert.equal(await bmp.display({ rasterize: true }), 'data:image/png;base64,bitmap');
    assert.deepEqual(raster.starts.map((x) => x.kind), ['svg', 'bitmap']);
    assert.equal(urls.made.length, 0, 'a raster is a data URL: no object URL');
    // a raster is computed once per entry
    assert.equal(await svg.display({ rasterize: true }), 'data:image/png;base64,svg');
    assert.equal(raster.starts.length, 2);
  });

  test('with raster: null, an SVG and an image/bmp Blob display as null even with rasterize: true', async () => {
    const { cache, urls } = setup({
      f_svg: record('f_svg', blobOf('<svg/>', 'image/svg+xml')),
      f_bmp: record('f_bmp', blobOf(bytes('BM'), 'image/bmp')),
    }, { raster: null });
    const s = cache.scope();
    assert.equal(await (await s.file('f_svg')).display({ rasterize: true }), null);
    assert.equal(await (await s.file('f_bmp')).display({ rasterize: true }), null);
    assert.equal(urls.made.length, 0);
  });

  test('an SVG is never given as an object URL of itself: the only URL a file of kind svg can have is its download', async () => {
    const raster = fakeRaster();
    const { cache, urls } = setup({ f_svg: record('f_svg', blobOf('<svg onload="alert(1)"/>', 'image/svg+xml')) }, { raster });
    const s = cache.scope();
    const h = await s.file('f_svg');
    await h.display();
    await h.display({ rasterize: true });
    assert.equal(urls.made.length, 0);
    h.downloadURL();
    assert.deepEqual(urls.made.map((m) => m.blob.type), [DOWNLOAD_TYPE]);
  });

  test('text/html, application/pdf, text/plain and unknown bytes give null (the UI shows its placeholder)', async () => {
    const { cache, urls } = setup({
      f_html: record('f_html', blobOf(html, 'text/html'), { type: 'image/png' }),
      f_pdf: record('f_pdf', blobOf(PDF_HEAD, 'application/pdf')),
      f_txt: record('f_txt', blobOf('hello', 'text/plain')),
      f_bin: record('f_bin', blobOf(bytes([1, 2, 3, 4]), 'application/octet-stream')),
      f_none: record('f_none', blobOf('')),
    }, { raster: fakeRaster() });
    const s = cache.scope();
    const kinds = {};
    for (const id of ['f_html', 'f_pdf', 'f_txt', 'f_bin', 'f_none']) {
      const h = await s.file(id);
      kinds[id] = h.kind;
      assert.equal(await h.display(), null, id);
      assert.equal(await h.display({ rasterize: true }), null, id);
    }
    assert.deepEqual(kinds, { f_html: 'unsafe', f_pdf: 'application/pdf', f_txt: 'text/plain', f_bin: 'unsafe', f_none: 'unsafe' });
    assert.equal(urls.made.length, 0);
  });

  test('a record whose `type` says image/png over HTML bytes is not a safe image (the record\'s label is never read)', async () => {
    const { cache, urls } = setup({ f_a: record('f_a', blobOf(html, ''), { type: 'image/png' }) });
    const s = cache.scope();
    const h = await s.file('f_a');
    assert.equal(h.kind, 'unsafe');
    assert.equal(await h.display(), null);
    assert.equal(urls.made.length, 0);
  });

  test('a failing urls.create is a null display, not a throw; a failing raster is a null display', async () => {
    const raster = fakeRaster(() => { throw new Error('boom'); });
    const { cache, urls } = setup({ f_a: record('f_a', blobOf(PNG_HEAD)), f_svg: record('f_svg', blobOf('<svg/>', 'image/svg+xml')) }, { raster });
    urls.create = () => { throw new Error('no URL'); };
    const s = cache.scope();
    assert.equal(await (await s.file('f_a')).display(), null);
    assert.equal(await (await s.file('f_svg')).display({ rasterize: true }), null);
  });
});

describe('downloads', () => {
  test('for every kind, downloadURL() is an object URL of a Blob typed application/octet-stream, made once per id', async () => {
    const files = {
      f_png: blobOf(PNG_HEAD, 'image/png'), f_jpg: blobOf(JPEG_HEAD, 'image/jpeg'), f_gif: blobOf(GIF_HEAD, 'image/gif'), f_webp: blobOf(WEBP_HEAD, 'image/webp'),
      f_avif: blobOf(AVIF_HEAD, 'image/avif'), f_pdf: blobOf(PDF_HEAD, 'application/pdf'), f_txt: blobOf('hi', 'text/plain'),
      f_svg: blobOf('<svg/>', 'image/svg+xml'), f_bmp: blobOf(bytes('BM'), 'image/bmp'), f_html: blobOf(html, 'text/html'), f_bin: blobOf(bytes([9, 9]), ''),
    };
    const { cache, urls } = setup(Object.fromEntries(Object.entries(files).map(([id, b]) => [id, record(id, b)])), { raster: fakeRaster() });
    const s = cache.scope();
    for (const id of Object.keys(files)) {
      const h = await s.file(id);
      const before = urls.made.length;
      const url = h.downloadURL();
      assert.equal(typeof url, 'string', id);
      assert.equal(urls.made.length, before + 1, id);
      assert.equal(urls.made[before].url, url);
      assert.equal(urls.made[before].blob.type, DOWNLOAD_TYPE, id);
      assert.equal(urls.made[before].blob.size, files[id].size, id);
      assert.equal(h.downloadURL(), url, 'once per id');
      assert.equal(urls.made.length, before + 1, id);
    }
  });

  test('a safe image has two URLs, the picture\'s (its type) and the download\'s (octet-stream), and closing revokes both', async () => {
    const { cache, urls } = setup({ f_a: record('f_a', blobOf(PNG_HEAD, 'image/png')) });
    const s = cache.scope();
    const h = await s.file('f_a');
    const pic = await h.display();
    const dl = h.downloadURL();
    assert.notEqual(pic, dl);
    assert.deepEqual(urls.made.map((m) => m.blob.type), ['image/png', DOWNLOAD_TYPE]);
    s.close();
    assert.deepEqual(urls.revoked.sort(), [pic, dl].sort());
  });
});

describe('rasters: one at a time, a deadline, B36', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
  afterEach(() => mock.timers.reset());

  const blobIds = new Map(); // the Blob of each svgRecord -> its file id, so a fake raster can tell the files apart
  const svgRecord = (id) => {
    const blob = blobOf(`<svg id="${id}"/>`, 'image/svg+xml');
    blobIds.set(blob, id);
    return record(id, blob);
  };

  test('two SVG files rasterize one at a time (the second starts when the first has ended)', async () => {
    const gates = { f_a: deferred(), f_b: deferred() };
    const order = [];
    const raster = fakeRaster((kind, blob) => {
      const id = blobIds.get(blob);
      order.push(`start ${id}`);
      return gates[id].promise.then((v) => { order.push(`end ${id}`); return v; });
    });
    const { cache } = setup({ f_a: svgRecord('f_a'), f_b: svgRecord('f_b') }, { raster });
    const s = cache.scope();
    const a = await s.file('f_a');
    const b = await s.file('f_b');
    const da = a.display({ rasterize: true });
    const db = b.display({ rasterize: true });
    await settle();
    assert.equal(raster.starts.length, 1);
    gates.f_a.resolve('data:image/png;base64,A');
    assert.equal(await da, 'data:image/png;base64,A');
    await settle();
    assert.equal(raster.starts.length, 2);
    gates.f_b.resolve('data:image/png;base64,B');
    assert.equal(await db, 'data:image/png;base64,B');
    assert.deepEqual(order, ['start f_a', 'end f_a', 'start f_b', 'end f_b']);
  });

  test('a raster that never settles rejects at RASTER_DEADLINE_MS (display gives null) and the queue moves on to the next file', async () => {
    let n = 0;
    const never = new Promise(() => {});
    const raster = fakeRaster(() => (++n === 1 ? never : 'data:image/png;base64,second'));
    const { cache } = setup({ f_a: svgRecord('f_a'), f_b: svgRecord('f_b') }, { raster });
    const s = cache.scope();
    const a = await s.file('f_a');
    const b = await s.file('f_b');
    const da = a.display({ rasterize: true });
    const db = b.display({ rasterize: true });
    await settle();
    assert.equal(raster.starts.length, 1);
    mock.timers.tick(RASTER_DEADLINE_MS - 1);
    await settle();
    assert.equal(raster.starts.length, 1, 'not before the deadline');
    mock.timers.tick(1);
    assert.equal(await da, null);
    assert.equal(await db, 'data:image/png;base64,second');
    assert.equal(raster.starts.length, 2);
  });

  test('B36: a display() of the timed-out file before its raster settles starts no second raster; one after it settles does', async () => {
    const first = deferred();
    let n = 0;
    const raster = fakeRaster(() => (++n === 1 ? first.promise : 'data:image/png;base64,again'));
    const { cache } = setup({ f_a: svgRecord('f_a') }, { raster });
    const s = cache.scope();
    const a = await s.file('f_a');
    const d1 = a.display({ rasterize: true });
    await settle();
    mock.timers.tick(RASTER_DEADLINE_MS);
    assert.equal(await d1, null);
    // the first raster is still running: asking again keeps the rejection and starts nothing
    assert.equal(await a.display({ rasterize: true }), null);
    assert.equal(await a.display({ rasterize: true }), null);
    await settle();
    assert.equal(raster.starts.length, 1);
    // the raster settles: the entry drops its rejection, the next display starts a new raster
    first.resolve('data:image/png;base64,late');
    await settle();
    assert.equal(await a.display({ rasterize: true }), 'data:image/png;base64,again');
    assert.equal(raster.starts.length, 2);
  });

  test('a raster that rejects (not a timeout) is a null display, and the next display tries again once it has settled', async () => {
    let n = 0;
    const raster = fakeRaster(() => { if (++n === 1) throw new Error('boom'); return 'data:image/png;base64,ok'; });
    const { cache } = setup({ f_a: svgRecord('f_a') }, { raster });
    const s = cache.scope();
    const a = await s.file('f_a');
    assert.equal(await a.display({ rasterize: true }), null);
    await settle();
    assert.equal(await a.display({ rasterize: true }), 'data:image/png;base64,ok');
    assert.equal(raster.starts.length, 2);
  });

  test('a null raster (can\'t be drawn) is kept for the entry\'s life: no second call', async () => {
    const raster = fakeRaster(() => null);
    const { cache } = setup({ f_a: svgRecord('f_a') }, { raster });
    const s = cache.scope();
    const a = await s.file('f_a');
    assert.equal(await a.display({ rasterize: true }), null);
    assert.equal(await a.display({ rasterize: true }), null);
    await settle();
    assert.equal(await a.display({ rasterize: true }), null);
    assert.equal(raster.starts.length, 1);
  });

  test('a display whose entry was dropped while its raster ran gives null, and a queued raster of a dropped entry never starts', async () => {
    const gate = deferred();
    let n = 0;
    const raster = fakeRaster(() => (++n === 1 ? gate.promise : 'data:image/png;base64,never-asked'));
    const { cache, urls } = setup({ f_a: svgRecord('f_a'), f_b: svgRecord('f_b') }, { raster });
    const s = cache.scope();
    const keep = cache.scope();
    const a = await s.file('f_a');
    const b = await s.file('f_b');
    await keep.file('f_a');
    const da = a.display({ rasterize: true });
    const db = b.display({ rasterize: true });
    await settle();
    assert.equal(raster.starts.length, 1);
    s.close(); // f_b has no scope any more: its queued raster must not start; f_a stays through `keep`
    gate.resolve('data:image/png;base64,A');
    assert.equal(await da, 'data:image/png;base64,A');
    assert.equal(await db, null);
    await settle();
    assert.equal(raster.starts.length, 1, 'the dropped entry\'s raster never started');
    assert.equal(urls.made.length, 0);
    keep.close();
    // a display on a dropped handle starts nothing
    assert.equal(await a.display({ rasterize: true }), null);
    assert.equal(raster.starts.length, 1);
  });

  test('a display whose only scope closed while the raster ran gives null', async () => {
    const gate = deferred();
    const raster = fakeRaster(() => gate.promise);
    const { cache } = setup({ f_a: svgRecord('f_a') }, { raster });
    const s = cache.scope();
    const a = await s.file('f_a');
    const d = a.display({ rasterize: true });
    await settle();
    s.close();
    gate.resolve('data:image/png;base64,A');
    assert.equal(await d, null);
    assert.equal(cache.size(), 0);
  });

  test('the deadline timer is cleared when the raster settles (nothing is left on the clock)', async () => {
    const raster = fakeRaster(() => 'data:image/png;base64,x');
    const { cache } = setup({ f_a: svgRecord('f_a') }, { raster });
    const s = cache.scope();
    assert.equal(await (await s.file('f_a')).display({ rasterize: true }), 'data:image/png;base64,x');
    await settle();
    mock.timers.tick(RASTER_DEADLINE_MS * 3);
    await settle();
    assert.equal(raster.starts.length, 1);
  });

  test('constants', () => {
    assert.equal(RASTER_SIZE, 200);
    assert.equal(RASTER_DEADLINE_MS, 10000);
    assert.equal(DOWNLOAD_TYPE, 'application/octet-stream');
  });
});
