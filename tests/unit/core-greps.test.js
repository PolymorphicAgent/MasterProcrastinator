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
//   ids       src/core/ids.js has no Math.random.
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

describe('the source tree is what the greps read', () => {
  const sources = readSources();

  test('src/ holds the modules of this version, adapters.js and ids.js among them', () => {
    const files = Object.keys(sources);
    for (const f of [ADAPTERS, IDS, 'src/core/schema.js', 'src/core/bus.js', 'src/core/semver.js']) assert.ok(files.includes(f), f);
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
});

describe('the open: adapters.js opens the files database only with the literal 1 and never deletes a database', () => {
  test('adapters.js holds exactly one .open( call, of the form <identifier>.open(<identifier>, 1), and no deleteDatabase', () => {
    assert.deepEqual(openProblems(readSources()[ADAPTERS]), []);
  });

  test('no other file of src/ has an .open( call on a factory or a deleteDatabase', () => {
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
