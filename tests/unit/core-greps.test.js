// tests/unit/core-greps.test.js (v1.2.1, item 17; roadmap §3): the source greps over every .js and .mjs file under src/, read with
// stripComments (tests/helpers/js-code.js: comments blanked, strings kept, so a string 'localStorage' counts and a comment does not).
//
//   storage   outside src/core/adapters.js no localStorage, sessionStorage, indexedDB, IDB... identifier, navigator.locks,
//             LockManager, StorageEvent, onstorage or addEventListener('storage'. The lock and the `storage` event are in the
//             adapters, so no module can bypass the lock helper or the adapter's event filter;
//   no DOM    no `document` or `window` identifier in src/core/ outside adapters.js (§3: pure logic has no DOM access); `navigator`
//             stays allowed (v1.2.5's core/storage.js needs navigator.storage);
//   the open  adapters.js holds exactly one `.open(` call, of the form `<identifier>.open(<identifier>, 1)`, and no deleteDatabase
//             (§4.1: v2 opens the files database only with the literal 1; v1.2.2 keeps this grep);
//   ids       src/core/ids.js has no Math.random;
//   versioned no file of src/ but adapters.js has an `.open(` call whose second argument is a number literal (v1.2.2: db.js opens through the
//   open      adapters, which always pass the literal 1);
//   lifetime  no file of src/ but src/core/refs.js has a `.set(` or `.remove(` call whose arguments name `pendingDeletes` or
//   keys      `protectedFiles` (v1.2.2, §4.8: refs.js is the one writer of the file-lifetime keys);
//   records   no file of src/ but db.js and adapters.js has a `.put(` or `.delete(` call whose first argument is a literal store (`'files'`,
//             `'kv'`, `FILES_STORE`, `KV_STORE`), so every write of a record is db.js's `putFile` / `putBackup` / `delete` (fresh, with
//             `addedAt`). Accepted limit: a store held in a variable (`handle.put(store, rec)`) passes; review catches that.
//
// Each rule is a function of in-memory sources ({ 'src/core/x.js': text }), run on the real tree and on planted sources, so the scanner
// can't pass everything.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stripComments } from '../helpers/js-code.js';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const ADAPTERS = 'src/core/adapters.js';
const IDS = 'src/core/ids.js';
const REFS = 'src/core/refs.js';
const DB = 'src/core/db.js';

/** Every .js and .mjs file under src/ as { 'src/<relative path>': text } (the files as they are, comments included). */
function readSources(dir = SRC) {
  const out = {};
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.m?js$/.test(entry.name)) out[`src/${path.relative(dir, full).split(path.sep).join('/')}`] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(dir);
  return out;
}

/** [{ file, rule, text }] for every use of a storage API outside adapters.js. */
const STORAGE_PATTERNS = [
  ['localStorage', /\blocalStorage\b/],
  ['sessionStorage', /\bsessionStorage\b/],
  ['indexedDB', /\bindexedDB\b/],
  ['IDB identifier', /\bIDB[A-Z]\w*/],
  ['navigator.locks', /\bnavigator\s*(?:\?\.|\.)\s*locks\b/],
  ["navigator['locks']", /\bnavigator\s*(?:\?\.)?\s*\[\s*(['"`])locks\1\s*\]/],
  ['LockManager', /\bLockManager\b/],
  ['StorageEvent', /\bStorageEvent\b/],
  ['onstorage', /\bonstorage\b/],
  ["addEventListener('storage'", /\baddEventListener\s*\(\s*(['"`])storage\1/],
];
function storageUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === ADAPTERS) continue;
    const code = stripComments(text);
    for (const [rule, re] of STORAGE_PATTERNS) {
      const m = re.exec(code);
      if (m) found.push({ file, rule, text: m[0] });
    }
  }
  return found;
}

/** [{ file, text }] for every `document` or `window` identifier in src/core/ outside adapters.js. */
function domUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (!file.startsWith('src/core/') || file === ADAPTERS) continue;
    const m = /\b(?:document|window)\b/.exec(stripComments(text));
    if (m) found.push({ file, text: m[0] });
  }
  return found;
}

/** The problems of the open rule in `adapters` (the text of adapters.js): [] when it holds exactly one `<id>.open(<id>, 1)` and no deleteDatabase. */
function openProblems(adapters) {
  const code = stripComments(adapters);
  const problems = [];
  const calls = code.match(/\.open\s*\(/g) ?? [];
  if (calls.length !== 1) problems.push(`${calls.length} .open( calls, expected exactly 1`);
  const literal = code.match(/\b[A-Za-z_$][\w$]*\.open\(\s*[A-Za-z_$][\w$]*\s*,\s*1\s*\)/g) ?? [];
  if (literal.length !== 1) problems.push(`${literal.length} calls of the form <identifier>.open(<identifier>, 1), expected exactly 1`);
  if (/deleteDatabase/.test(code)) problems.push('deleteDatabase');
  return problems;
}

/** Uses of Math.random in the text of ids.js. */
const randomUses = (idsText) => stripComments(idsText).match(/\bMath\s*(?:\.\s*random|\[\s*(['"`])random\1\s*\])/g) ?? [];

/** [{ file, text }] for every `.open(` call outside adapters.js whose second argument is a number literal (a versioned open). */
function versionedOpens(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === ADAPTERS) continue;
    const m = /\.open\(\s*[^,()]+,\s*\d/.exec(stripComments(text));
    if (m) found.push({ file, text: m[0] });
  }
  return found;
}

/** The text between the parentheses of the call whose `(` is at `open` in `code` (strings are skipped, so a parenthesis in one does not count). */
function argumentText(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < code.length && code[i] !== c; i++) if (code[i] === '\\') i++;
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return code.slice(open + 1, i);
  }
  return code.slice(open + 1);
}

/** [{ file, text }] for every `.set(` or `.remove(` call outside refs.js whose arguments name a file-lifetime key. */
function lifetimeKeyWrites(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === REFS) continue;
    const code = stripComments(text);
    const re = /\.(?:set|remove)\s*\(/g;
    for (let m = re.exec(code); m !== null; m = re.exec(code)) {
      const args = argumentText(code, m.index + m[0].length - 1);
      if (/\b(?:pendingDeletes|protectedFiles)\b/.test(args)) found.push({ file, text: m[0] + args });
    }
  }
  return found;
}

/** [{ file, text }] for every `.put(` or `.delete(` call outside db.js and adapters.js whose first argument is a literal store. */
function recordWrites(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === DB || file === ADAPTERS) continue;
    const re = /\.(?:put|delete)\s*\(\s*(?:(['"])(?:files|kv)\1|(?:FILES_STORE|KV_STORE)\b)/g;
    for (const m of stripComments(text).matchAll(re)) found.push({ file, text: m[0] });
  }
  return found;
}

describe('the source tree is what the greps read', () => {
  const sources = readSources();

  test('src/ holds the modules of this version, adapters.js and ids.js among them', () => {
    const files = Object.keys(sources);
    const expected = [ADAPTERS, IDS, 'src/core/schema.js', 'src/core/bus.js', 'src/core/semver.js', DB, 'src/core/blobs.js', REFS, 'src/core/backups.js', 'src/ui/raster.js'];
    for (const f of expected) assert.ok(files.includes(f), f);
  });

  test('stripComments reads every file of src/ (a string or template it could not close would throw)', () => {
    for (const [file, text] of Object.entries(sources)) assert.doesNotThrow(() => stripComments(text), file);
  });
});

describe('storage: only adapters.js touches the browser\'s storage, locks and storage events', () => {
  test('no other file of src/ uses one', () => {
    assert.deepEqual(storageUses(readSources()), []);
  });

  test('adapters.js itself does use them (the rule is not vacuous)', () => {
    const code = stripComments(readSources()[ADAPTERS]);
    for (const re of [/\blocalStorage\b|\bstorage\b/, /\bindexedDB\b|\bfactory\b/, /\bnavigator\b/, /['"]storage['"]/]) assert.match(code, re);
  });

  test('planted sources fail: each identifier and spelling, in a string or in code', () => {
    const plant = (text) => storageUses({ 'src/core/schema.js': text }).map((u) => u.rule);
    assert.deepEqual(plant("localStorage.getItem('x');"), ['localStorage']);
    assert.deepEqual(plant("const s = globalThis['localStorage'];"), ['localStorage']);
    assert.deepEqual(plant("globalThis['indexedDB'].open('a', 1);"), ['indexedDB']);
    assert.deepEqual(plant('sessionStorage.setItem("a", "b");'), ['sessionStorage']);
    assert.deepEqual(plant('const f = new IDBKeyRange();'), ['IDB identifier']);
    assert.deepEqual(plant('x = IDBFactory;'), ['IDB identifier']);
    assert.deepEqual(plant('navigator.locks.request("a", fn);'), ['navigator.locks']);
    assert.deepEqual(plant('navigator?.locks;'), ['navigator.locks']);
    assert.deepEqual(plant("navigator['locks'];"), ["navigator['locks']"]);
    assert.deepEqual(plant('let m: LockManager;'), ['LockManager']);
    assert.deepEqual(plant('new StorageEvent("storage");'), ['StorageEvent']);
    assert.deepEqual(plant('window.onstorage = f;'), ['onstorage']);
    assert.deepEqual(plant("target.addEventListener('storage', f);"), ["addEventListener('storage'"]);
    assert.deepEqual(plant('target.addEventListener("storage", f);'), ["addEventListener('storage'"]);
    assert.deepEqual(plant('target.addEventListener(`storage`, f);'), ["addEventListener('storage'"]);
  });

  test('planted sources pass: the same text in a comment, other names that merely resemble them, and adapters.js itself', () => {
    const plant = (text, file = 'src/core/schema.js') => storageUses({ [file]: text });
    assert.deepEqual(plant("// localStorage.getItem('x')\n/* indexedDB, navigator.locks */"), []);
    assert.deepEqual(plant('const mylocalStorage = 1; const IDBx = 2; const storageArea = 3; navigator.storage.persist();'), []);
    assert.deepEqual(plant("target.addEventListener('message', f);"), []);
    assert.deepEqual(plant("localStorage.getItem('x'); navigator.locks.request();", ADAPTERS), []);
  });
});

describe('no DOM in src/core/ outside adapters.js', () => {
  test('no file of src/core/ uses document or window', () => {
    assert.deepEqual(domUses(readSources()), []);
  });

  test('planted sources: document and window fail in a core file, a comment does not, adapters.js and a file outside core/ are not scanned, navigator is allowed', () => {
    assert.deepEqual(domUses({ 'src/core/ids.js': 'document.title = 1;' }).map((u) => u.text), ['document']);
    assert.deepEqual(domUses({ 'src/core/schema.js': 'const w = window;' }).map((u) => u.text), ['window']);
    assert.deepEqual(domUses({ 'src/core/schema.js': "const w = globalThis['document'];" }).map((u) => u.text), ['document']);
    assert.deepEqual(domUses({ 'src/core/schema.js': '// the document and the window\n/* document */' }), []);
    assert.deepEqual(domUses({ [ADAPTERS]: 'window.addEventListener("x", f); document.title;' }), []);
    assert.deepEqual(domUses({ 'src/boot/classic.js': 'document.title = 1;' }), []);
    assert.deepEqual(domUses({ 'src/core/storage.js': 'navigator.storage.persist();' }), []);
  });

  test('src/ui/raster.js may use document (it is not scanned) and src/core/blobs.js may not (it is)', () => {
    assert.deepEqual(domUses({ 'src/ui/raster.js': 'const c = document.createElement("canvas");' }), []);
    assert.deepEqual(domUses({ 'src/core/blobs.js': 'document.title = 1;' }).map((u) => u.file), ['src/core/blobs.js']);
    assert.match(stripComments(readSources()['src/ui/raster.js']), /\bdocument\b/); // the rasterizer really does use it
  });
});

describe('the open: adapters.js opens the files database only with the literal 1 and never deletes a database', () => {
  test('adapters.js holds exactly one .open( call, of the form <identifier>.open(<identifier>, 1), and no deleteDatabase', () => {
    assert.deepEqual(openProblems(readSources()[ADAPTERS]), []);
  });

  test('no other file of src/ has a deleteDatabase', () => {
    for (const [file, text] of Object.entries(readSources())) {
      if (file === ADAPTERS) continue;
      assert.doesNotMatch(stripComments(text), /\bdeleteDatabase\b/, file);
    }
  });

  test('planted sources: a variable version, a second open, a deleteDatabase and a missing open fail; a comment about them does not', () => {
    assert.deepEqual(openProblems('const r = factory.open(name, 1);'), []);
    assert.deepEqual(openProblems('const r = factory.open(name, 1); // factory.open(name, version) and deleteDatabase\n/* x.open(a, 2) */'), []);
    assert.equal(openProblems('const r = factory.open(name, version);').length, 1);
    assert.equal(openProblems('const r = factory.open(name, 2);').length, 1);
    assert.equal(openProblems('const r = factory.open(name);').length, 1);
    assert.equal(openProblems('const r = factory.open(name, 1); const q = factory.open(other, 1);').length, 2);
    assert.equal(openProblems('const r = factory.open(name, 1); const q = f.open(a, v);').length, 1);
    assert.deepEqual(openProblems('const r = factory.open(name, 1); factory.deleteDatabase(name);'), ['deleteDatabase']);
    assert.equal(openProblems('const nothing = 1;').length, 2);
  });
});

describe('versioned open: no file of src/ but adapters.js opens a database with a number literal', () => {
  test('no other file of src/ has one', () => {
    assert.deepEqual(versionedOpens(readSources()), []);
  });

  test('the files it reads do open databases (the rule is not vacuous): db.js opens through the adapters', () => {
    assert.match(stripComments(readSources()[DB]), /\.open\(\s*FILES_DB\s*,\s*\{/);
  });

  test('planted sources: factory.open(name, 2) in db.js fails; the real db.js form and a comment pass; adapters.js is not scanned', () => {
    assert.deepEqual(versionedOpens({ [DB]: 'const r = factory.open(name, 2);' }).map((u) => u.file), [DB]);
    assert.deepEqual(versionedOpens({ 'src/ui/raster.js': 'indexedDB.open("x", 1);' }).map((u) => u.file), ['src/ui/raster.js']);
    assert.deepEqual(versionedOpens({ [DB]: 'own = await adapters.idb.open(FILES_DB, { timeoutMs });' }), []);
    assert.deepEqual(versionedOpens({ [DB]: 'const [a, b] = [idb.open(FILES_DB, { timeoutMs }), preview.open(PREVIEW_DB, { timeoutMs })];' }), []);
    assert.deepEqual(versionedOpens({ [DB]: '// about x.open(a, 1)\n/* y.open(b, 2) */' }), []);
    assert.deepEqual(versionedOpens({ [ADAPTERS]: 'const request = f.open(name, 1);' }), []);
  });
});

describe('lifetime keys: only refs.js writes mp.pendingDeletes and mp.protectedFiles', () => {
  test('no other file of src/ writes or removes one', () => {
    assert.deepEqual(lifetimeKeyWrites(readSources()), []);
  });

  test('refs.js itself does write them (the rule is not vacuous)', () => {
    const code = stripComments(readSources()[REFS]);
    assert.match(code, /\.set\(KEYS\.protectedFiles\b/);
    assert.match(code, /\.set\(KEYS\.pendingDeletes\b/);
  });

  test('planted sources: local.set(KEYS.protectedFiles, ...) in backups.js fails, each spelling, a comment passes, refs.js is not scanned', () => {
    const plant = (text, file = 'src/core/backups.js') => lifetimeKeyWrites({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant("local.set(KEYS.protectedFiles, '[]');"), ['src/core/backups.js']);
    assert.deepEqual(plant('env.local.remove(KEYS.pendingDeletes);'), ['src/core/backups.js']);
    assert.deepEqual(plant("env.local.set('mp.pendingDeletes', '[]');"), ['src/core/backups.js']);
    assert.deepEqual(plant('local.set(\n  KEYS.protectedFiles,\n  JSON.stringify(next));', 'src/ui/raster.js'), ['src/ui/raster.js']);
    assert.deepEqual(plant("local.set(wrap(KEYS.protectedFiles), '[]');"), ['src/core/backups.js']);
    assert.deepEqual(plant("// local.set(KEYS.protectedFiles, '[]')\n/* local.remove(KEYS.pendingDeletes) */"), []);
    assert.deepEqual(plant('const raw = local.get(KEYS.protectedFiles); local.set(KEYS.tasks, raw);'), []);
    assert.deepEqual(plant('local.set(KEYS.protectedFiles, x);', REFS), []);
  });
});

describe('records: only db.js (and adapters.js) puts or deletes a record of a store', () => {
  test('no other file of src/ does, src/ui/ included', () => {
    assert.deepEqual(recordWrites(readSources()), []);
  });

  test('db.js itself writes through the adapters (the rule is not vacuous)', () => {
    const code = stripComments(readSources()[DB]);
    assert.match(code, /\.put\(FILES_STORE\b/);
    assert.match(code, /\.delete\(FILES_STORE\b/);
    assert.match(code, /\.put\(KV_STORE\b/);
  });

  test('planted sources: every literal spelling fails in refs.js and in src/ui/, a comment, a variable store and db.js pass', () => {
    const plant = (text, file = REFS) => recordWrites({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant('handle.put(FILES_STORE, rec);'), [REFS]);
    assert.deepEqual(plant("h.put('files', r);", 'src/ui/raster.js'), ['src/ui/raster.js']);
    assert.deepEqual(plant('h.put("files", r);'), [REFS]);
    assert.deepEqual(plant("h.put('kv', r);"), [REFS]);
    assert.deepEqual(plant('h.put("kv", r);'), [REFS]);
    assert.deepEqual(plant('h.put(KV_STORE, r);'), [REFS]);
    assert.deepEqual(plant("h.delete('files', id);"), [REFS]);
    assert.deepEqual(plant('h.delete("files", id);'), [REFS]);
    assert.deepEqual(plant("h.delete('kv', id);"), [REFS]);
    assert.deepEqual(plant('h.delete("kv", id);'), [REFS]);
    assert.deepEqual(plant('h.delete(FILES_STORE, id);'), [REFS]);
    assert.deepEqual(plant('h.delete( KV_STORE , id);'), [REFS]);
    assert.deepEqual(plant("// h.put('files', r)\n/* h.delete(FILES_STORE, id) */"), []);
    assert.deepEqual(plant('files.delete(id); files.putFile(record); kv.put(key, value);'), []);
    assert.deepEqual(plant('handle.put(store, rec);'), []); // the accepted limit: a variable store passes, review catches it
    assert.deepEqual(plant("own.put(FILES_STORE, stored, { fresh: true });", DB), []);
    assert.deepEqual(plant("own.put(FILES_STORE, stored, { fresh: true });", ADAPTERS), []);
  });
});

describe('ids: src/core/ids.js has no Math.random', () => {
  test('the real file has none', () => {
    assert.deepEqual(randomUses(readSources()[IDS]), []);
  });

  test('planted sources: Math.random and Math["random"] fail, a comment does not', () => {
    assert.equal(randomUses('const x = Math.random();').length, 1);
    assert.equal(randomUses("const x = Math['random']();").length, 1);
    assert.equal(randomUses('const x = Math . random();').length, 1);
    assert.equal(randomUses('// Math.random is never used\n/* Math.random() */ const x = 1;').length, 0);
  });
});
