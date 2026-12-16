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
//   store     (v1.2.3, item 24) no file of src/ but src/core/store.js has a `.set(` or `.remove(` call whose arguments name `KEYS.tasks`,
//   keys      `KEYS.seal`, `KEYS.sealBroken`, `KEYS.sealBrokenHandled`, `KEYS.themes`, `KEYS.settings`, `KEYS.tiles` or one of their literal key
//             names: the store is the one writer of the list, its seal, the marker, `mp.sealBrokenHandled` and the three group keys. Accepted
//             limit: a key held in another name (`const k = KEYS.tasks; local.set(k, x)`) passes; review catches that. `local.get(KEYS.tasks)` is a
//             read and passes. v1.2.4's migrate.js (`hw.schema`, not in the list) and v1.2.5's io.js (writes through `run`'s `tx`) pass.
//   dialogs   (v1.2.3, item 24; roadmap section 3: "there is no alert(), confirm() or prompt() in v2") no `alert(`, `confirm(` or `prompt(` call
//             in any file of src/, store.js included, by name or as `x.alert(` or `x['alert'](`.
//   locks     (v1.2.3, item 24, item 22b) every `withTasksLock(` call of src/ outside adapters.js passes `local` in its options (its second
//             argument names `local`, or is an identifier declared in the file as an object that names it, as refs.js builds its options, so the
//             fresh-read guard runs: a `local` inside the callback does not count).
//   lock gen  (v1.2.3, item 24, item 22a) no file of src/ but adapters.js has a `.set(` or `.remove(` call whose arguments name `LOCK_GEN_KEY`
//             or `'mp.lockGen'`: the counter is written only by the hold that wrote, last.
//   first-load (v1.2.4, item 24) no file of src/ but src/core/migrate.js has a `.set(` or `.remove(` call whose arguments name `KEYS.schema`,
//   keys      `KEYS.lastBackupBuild`, `KEYS.lastBackupVersion`, `KEYS.lastRollOff` or one of their literal key names: v1.2.4's migrate.js is the
//             writer of `hw.schema` and the build keys (and of the roll-off's record). `local.get(KEYS.schema)` is a read and passes. Accepted
//             limit: a key held in another name passes; review catches that.
//   lock callers (v1.2.4, item 24) only adapters.js, refs.js and store.js call `withTasksLock` (the identifier followed by `(` in comment-stripped
//             text): migrate.js, inline.js and undo.js work inside a hold that the store or refs.js took, and never take one. An import line and a
//             comment pass.
//
// Mutations this file must fail on (v1.2.3; shown once in a scratch copy, never committed; the Log names them): a `local.set(KEYS.tasks, raw)` in
// refs.js (store keys), a `confirm(` in store.js (dialogs), a `withTasksLock(fn, { mode, locks })` in refs.js (locks) and a
// `local.set(LOCK_GEN_KEY, x)` in store.js (lock gen). v1.2.4's: a `local.set(KEYS.schema, '2')` in store.js (first-load keys) and a
// `withTasksLock(` call in inline.js (lock callers).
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
const STORE = 'src/core/store.js';
const MIGRATE = 'src/core/migrate.js';
const INLINE = 'src/core/inline.js';
const UNDO = 'src/core/undo.js';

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

/** The key names of the store's own keys, as `KEYS.<name>` and as literal strings (item 24). */
const STORE_KEY_NAMES = ['tasks', 'seal', 'sealBroken', 'sealBrokenHandled', 'themes', 'settings', 'tiles'];
const STORE_KEY_LITERALS = ['hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken', 'mp.sealBrokenHandled', 'hw.mp_custom_themes_v1', 'mp.settings', 'mp.tiles'];
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const STORE_KEY_ARGS = new RegExp(
  `\\bKEYS\\s*\\.\\s*(?:${STORE_KEY_NAMES.join('|')})\\b|(['"\`])(?:${STORE_KEY_LITERALS.map(escapeRe).join('|')})\\1`,
);

/** The calls `.set(` / `.remove(` of `code` as [{ args }] (the argument text up to the closing parenthesis). */
function writeCalls(code) {
  const out = [];
  const re = /\.(?:set|remove)\s*\(/g;
  for (let m = re.exec(code); m !== null; m = re.exec(code)) out.push({ text: m[0], args: argumentText(code, m.index + m[0].length - 1) });
  return out;
}

/** [{ file, text }] for every `.set(` or `.remove(` call outside store.js whose arguments name one of the store's keys. */
function storeKeyWrites(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === STORE) continue;
    for (const call of writeCalls(stripComments(text))) if (STORE_KEY_ARGS.test(call.args)) found.push({ file, text: call.text + call.args });
  }
  return found;
}

/** [{ file, text }] for every `alert(`, `confirm(` or `prompt(` call in src/ (by name, as a property or by a string key). */
const DIALOG_CALL = /\b(?:alert|confirm|prompt)\s*\(|\[\s*(['"`])(?:alert|confirm|prompt)\1\s*\]\s*\(/;
function dialogCalls(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    const m = DIALOG_CALL.exec(stripComments(text));
    if (m) found.push({ file, text: m[0] });
  }
  return found;
}

/** The top-level arguments of a call, given its argument text (a comma inside a string, parentheses, brackets or braces does not split). */
function splitArguments(args) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < args.length && args[i] !== c; i++) if (args[i] === '\\') i++;
    } else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(args.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(args.slice(start));
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

/**
 * Whether the options argument `options` of a `withTasksLock(` call names `local`: in its own text (`{ mode, local: env.local }`,
 * `lockOptions(local, signal)`), or, when it is a bare identifier, in the object that `code` declares for it (`const lockOptions = { local: env.local }`).
 */
function namesLocal(options, code) {
  if (/\blocal\b/.test(options)) return true;
  if (!/^[A-Za-z_$][\w$]*$/.test(options)) return false;
  const declared = new RegExp(`\\b(?:const|let|var)\\s+${escapeRe(options)}\\s*=\\s*\\{[^}]*\\blocal\\b`);
  const assigned = new RegExp(`\\b${escapeRe(options)}\\s*\\.\\s*local\\s*=`);
  return declared.test(code) || assigned.test(code);
}

/** [{ file, text }] for every `withTasksLock(` call outside adapters.js whose options (its second argument) do not name `local`. */
function lockCallsWithoutLocal(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === ADAPTERS) continue;
    const code = stripComments(text);
    const re = /\bwithTasksLock\s*\(/g;
    for (let m = re.exec(code); m !== null; m = re.exec(code)) {
      const args = argumentText(code, m.index + m[0].length - 1);
      const options = splitArguments(args)[1];
      if (options === undefined || !namesLocal(options, code)) found.push({ file, text: m[0] + args });
    }
  }
  return found;
}

/** [{ file, text }] for every `.set(` or `.remove(` call outside adapters.js whose arguments name the lock counter. */
function lockGenWrites(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === ADAPTERS) continue;
    for (const call of writeCalls(stripComments(text))) if (/\bLOCK_GEN_KEY\b|(['"`])mp\.lockGen\1/.test(call.args)) found.push({ file, text: call.text + call.args });
  }
  return found;
}

/** The first-load keys (item 24), as `KEYS.<name>` and as literal strings. */
const FIRST_LOAD_KEY_NAMES = ['schema', 'lastBackupBuild', 'lastBackupVersion', 'lastRollOff'];
const FIRST_LOAD_KEY_LITERALS = ['hw.schema', 'mp.lastBackupBuild', 'mp.lastBackupVersion', 'mp.lastRollOff'];
const FIRST_LOAD_KEY_ARGS = new RegExp(
  `\\bKEYS\\s*\\.\\s*(?:${FIRST_LOAD_KEY_NAMES.join('|')})\\b|(['"\`])(?:${FIRST_LOAD_KEY_LITERALS.map(escapeRe).join('|')})\\1`,
);

/** [{ file, text }] for every `.set(` or `.remove(` call outside migrate.js whose arguments name a first-load key. */
function firstLoadKeyWrites(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === MIGRATE) continue;
    for (const call of writeCalls(stripComments(text))) if (FIRST_LOAD_KEY_ARGS.test(call.args)) found.push({ file, text: call.text + call.args });
  }
  return found;
}

/** The files that call `withTasksLock(` (the identifier followed by a parenthesis in comment-stripped text), as a sorted list. */
const LOCK_CALLERS = [ADAPTERS, REFS, STORE];
function lockCallers(sources) {
  return Object.entries(sources).filter(([, text]) => /\bwithTasksLock\s*\(/.test(stripComments(text))).map(([file]) => file).sort();
}

describe('the source tree is what the greps read', () => {
  const sources = readSources();

  test('src/ holds the modules of this version, adapters.js, ids.js and store.js among them', () => {
    const files = Object.keys(sources);
    const expected = [ADAPTERS, IDS, 'src/core/schema.js', 'src/core/bus.js', 'src/core/semver.js', DB, 'src/core/blobs.js', REFS, 'src/core/backups.js', STORE,
      MIGRATE, INLINE, UNDO, 'src/ui/raster.js'];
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

describe('store keys: only store.js writes the list, its seal, the marker, mp.sealBrokenHandled and the three group keys', () => {
  test('no other file of src/ writes or removes one', () => {
    assert.deepEqual(storeKeyWrites(readSources()), []);
  });

  test('store.js itself writes them (the rule is not vacuous)', () => {
    const code = stripComments(readSources()[STORE]);
    for (const name of ['tasks', 'seal', 'sealBroken', 'sealBrokenHandled']) assert.match(code, new RegExp(`\\.(?:set|remove)\\(KEYS\\.${name}\\b`), name);
    assert.ok(writeCalls(code).some((c) => /\bkey\b/.test(c.args)), 'the group keys are written through a variable key (mutateKey, resetGroup)');
  });

  test('planted sources: every key as KEYS.<name> and as a literal fails in refs.js, backups.js and src/ui/raster.js', () => {
    const plant = (text, file) => storeKeyWrites({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant('local.set(KEYS.tasks, raw);', REFS), [REFS]);
    assert.deepEqual(plant("env.local.remove('hw.tasksSealBroken');", 'src/core/backups.js'), ['src/core/backups.js']);
    assert.deepEqual(plant('local.set(KEYS.settings, x);', 'src/ui/raster.js'), ['src/ui/raster.js']);
    for (const name of STORE_KEY_NAMES) assert.deepEqual(plant(`local.set(KEYS.${name}, x);`, REFS), [REFS], name);
    for (const name of STORE_KEY_NAMES) assert.deepEqual(plant(`local.remove(KEYS . ${name});`, REFS), [REFS], name);
    for (const literal of STORE_KEY_LITERALS) {
      assert.deepEqual(plant(`local.set('${literal}', x);`, REFS), [REFS], literal);
      assert.deepEqual(plant(`local.remove("${literal}");`, REFS), [REFS], literal);
      assert.deepEqual(plant(`env.local.set(\`${literal}\`, x);`, REFS), [REFS], literal);
    }
    assert.deepEqual(plant('local.set(\n  KEYS.tasks,\n  raw);', REFS), [REFS]);
    assert.deepEqual(plant('local.set(wrap(KEYS.tiles), x);', REFS), [REFS]);
  });

  test('planted sources pass: a comment, a read, other keys, a longer name, and store.js itself (not scanned)', () => {
    const plant = (text, file = REFS) => storeKeyWrites({ [file]: text });
    assert.deepEqual(plant("// local.set(KEYS.tasks, raw)\n/* env.local.remove('hw.tasksSealBroken') */"), []);
    assert.deepEqual(plant('const raw = local.get(KEYS.tasks); const s = local.get(KEYS.seal);'), []);
    assert.deepEqual(plant('local.set(KEYS.protectedFiles, x); local.set(KEYS.pendingDeletes, y); local.set(KEYS.schema, z);'), []);
    assert.deepEqual(plant("local.set('hw.tasksSealing', x); local.set('mp.tilesX', y); local.set(KEYS.tilesOld, z);"), []);
    assert.deepEqual(plant('local.set(KEYS.tasks, raw);', STORE), []);
  });
});

describe('dialogs: no alert(), confirm() or prompt() in src/ (roadmap section 3)', () => {
  test('no file of src/ calls one, store.js included', () => {
    assert.deepEqual(dialogCalls(readSources()), []);
  });

  test("planted sources: confirm('x'), window.alert(1) and globalThis.prompt('a') fail, so does the string-key form; a comment and a longer name pass", () => {
    const plant = (text, file = STORE) => dialogCalls({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant("if (confirm('x')) go();"), [STORE]);
    assert.deepEqual(plant('window.alert(1);', 'src/ui/raster.js'), ['src/ui/raster.js']);
    assert.deepEqual(plant("globalThis.prompt('a');", REFS), [REFS]);
    assert.deepEqual(plant('alert ("x");'), [STORE]);
    assert.deepEqual(plant("globalThis['confirm']('x');"), [STORE]);
    assert.deepEqual(plant('// confirm(x)\n/* alert(1) */'), []);
    assert.deepEqual(plant('confirmedInline(x); const prompted = promptText(y); reconfirm(z);'), []);
    assert.deepEqual(plant("const msg = 'confirm please';"), []);
  });
});

describe('withTasksLock: every call of src/ outside adapters.js passes local (item 22b)', () => {
  test('the real tree does, and there are calls to check (the rule is not vacuous)', () => {
    const sources = readSources();
    assert.deepEqual(lockCallsWithoutLocal(sources), []);
    const calls = Object.entries(sources).filter(([f]) => f !== ADAPTERS).reduce((n, [, t]) => n + (stripComments(t).match(/\bwithTasksLock\s*\(/g) ?? []).length, 0);
    assert.ok(calls >= 4, `${calls} calls`); // refs.js's runFileMaintenance and the store's three requests
  });

  test('planted sources: no options, options without local and a local that is only inside the callback fail; local in the options passes', () => {
    const plant = (text, file = REFS) => lockCallsWithoutLocal({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant('withTasksLock(fn, { mode, locks });'), [REFS]);
    assert.deepEqual(plant('withTasksLock(fn);'), [REFS]);
    assert.deepEqual(plant('await withTasksLock((held) => work(held, env.local), { mode, locks });'), [REFS]);
    assert.deepEqual(plant('withTasksLock(async (held) => { local.get(k); }, opts);', STORE), [STORE]);
    assert.deepEqual(plant('withTasksLock(fn, { mode, locks, local: env.local });'), []);
    assert.deepEqual(plant('withTasksLock(fn, { local });'), []);
    assert.deepEqual(plant('const o = { local: env.local };\nif (mode) o.mode = mode;\nwithTasksLock(fn, o);'), []); // refs.js's form: an options object built first
    assert.deepEqual(plant('const o = {};\no.local = env.local;\nwithTasksLock(fn, o);'), []);
    assert.deepEqual(plant('const o = { mode };\nwithTasksLock(fn, o);'), [REFS]);
    assert.deepEqual(plant('withTasksLock(fn, o);'), [REFS]);
    assert.deepEqual(plant('withTasksLock(fn, lockOptions(mode, signal));'), [REFS]);
    assert.deepEqual(plant('withTasksLock(async (held) => { a(1, 2); }, lockOptions(local, signal));', STORE), []);
    assert.deepEqual(plant('// withTasksLock(fn, { mode })\n/* withTasksLock(fn) */'), []);
    assert.deepEqual(plant('withTasksLock(fn, { mode });', ADAPTERS), []);
    assert.deepEqual(plant("withTasksLock(fn, { note: 'a, b', mode });"), [REFS]);
  });
});

describe('lock gen: only adapters.js writes mp.lockGen (item 22a)', () => {
  test('no other file of src/ writes or removes it', () => {
    assert.deepEqual(lockGenWrites(readSources()), []);
  });

  test('adapters.js itself writes it (the rule is not vacuous)', () => {
    assert.match(stripComments(readSources()[ADAPTERS]), /\.set\(LOCK_GEN_KEY\b/);
  });

  test('planted sources: local.set(LOCK_GEN_KEY, x) in store.js fails, each spelling, a comment and a read pass, adapters.js is not scanned', () => {
    const plant = (text, file = STORE) => lockGenWrites({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant('local.set(LOCK_GEN_KEY, x);'), [STORE]);
    assert.deepEqual(plant("env.local.set('mp.lockGen', '0000000000000001');", REFS), [REFS]);
    assert.deepEqual(plant('local.remove(LOCK_GEN_KEY);', 'src/ui/raster.js'), ['src/ui/raster.js']);
    assert.deepEqual(plant('// local.set(LOCK_GEN_KEY, x)\n/* local.remove("mp.lockGen") */'), []);
    assert.deepEqual(plant('const n = local.get(LOCK_GEN_KEY);'), []);
    assert.deepEqual(plant('local.set(LOCK_GEN_KEY, x);', ADAPTERS), []);
  });
});

describe('first-load keys: only migrate.js writes hw.schema, mp.lastBackupBuild, mp.lastBackupVersion and mp.lastRollOff (item 24)', () => {
  test('no other file of src/ writes or removes one', () => {
    assert.deepEqual(firstLoadKeyWrites(readSources()), []);
  });

  test('migrate.js itself writes them (the rule is not vacuous)', () => {
    const code = stripComments(readSources()[MIGRATE]);
    for (const name of ['schema', 'lastRollOff']) assert.match(code, new RegExp(`\\.set\\(KEYS\\.${name}\\b`), name);
    assert.ok(writeCalls(code).some((c) => /\bkey\b/.test(c.args)), 'the build keys are written through a variable key (writeBuildKeys)');
  });

  test('planted sources: every key as KEYS.<name> and as a literal fails in store.js, backups.js and inline.js', () => {
    const plant = (text, file) => firstLoadKeyWrites({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant("local.set(KEYS.schema, '2');", STORE), [STORE]);
    assert.deepEqual(plant("env.local.set('mp.lastRollOff', x);", 'src/core/backups.js'), ['src/core/backups.js']);
    assert.deepEqual(plant('local.remove(KEYS.lastBackupBuild);', INLINE), [INLINE]);
    for (const name of FIRST_LOAD_KEY_NAMES) assert.deepEqual(plant(`local.set(KEYS.${name}, x);`, UNDO), [UNDO], name);
    for (const name of FIRST_LOAD_KEY_NAMES) assert.deepEqual(plant(`local.remove(KEYS . ${name});`, REFS), [REFS], name);
    for (const literal of FIRST_LOAD_KEY_LITERALS) {
      assert.deepEqual(plant(`local.set('${literal}', x);`, STORE), [STORE], literal);
      assert.deepEqual(plant(`local.remove("${literal}");`, STORE), [STORE], literal);
      assert.deepEqual(plant(`env.local.set(\`${literal}\`, x);`, STORE), [STORE], literal);
    }
    assert.deepEqual(plant('local.set(\n  KEYS.lastBackupVersion,\n  app);', 'src/ui/raster.js'), ['src/ui/raster.js']);
    assert.deepEqual(plant('local.set(wrap(KEYS.schema), x);', STORE), [STORE]);
  });

  test('planted sources pass: a comment, a read, other keys, a longer name, and migrate.js itself (not scanned)', () => {
    const plant = (text, file = STORE) => firstLoadKeyWrites({ [file]: text });
    assert.deepEqual(plant("// local.set(KEYS.schema, '2')\n/* env.local.remove('mp.lastRollOff') */"), []);
    assert.deepEqual(plant('const s = local.get(KEYS.schema); const b = local.get(KEYS.lastBackupBuild);'), []);
    assert.deepEqual(plant('local.set(KEYS.tasks, x); local.set(KEYS.protectedFiles, y);'), []);
    assert.deepEqual(plant("local.set('hw.schemaOld', x); local.set(KEYS.schemaX, y); local.set('mp.lastRollOffs', z);"), []);
    assert.deepEqual(plant("local.set(KEYS.schema, '2'); local.set('mp.lastRollOff', x);", MIGRATE), []);
  });
});

describe('lock callers: only adapters.js, refs.js and store.js call withTasksLock (item 24)', () => {
  test('the real tree: exactly those three, so the rule is not vacuous', () => {
    assert.deepEqual(lockCallers(readSources()), LOCK_CALLERS);
  });

  test('planted sources: a call in inline.js, undo.js and migrate.js is found; an import line and a comment are not', () => {
    for (const file of [INLINE, UNDO, MIGRATE]) {
      assert.deepEqual(lockCallers({ [file]: 'await withTasksLock(fn, { local, mode });' }), [file], file);
      assert.deepEqual(lockCallers({ [file]: 'await withTasksLock (fn, opts);' }), [file], file);
    }
    assert.deepEqual(lockCallers({ [INLINE]: "import { withTasksLock } from './adapters.js';" }), []);
    assert.deepEqual(lockCallers({ [UNDO]: '// withTasksLock(fn, o)\n/* withTasksLock(fn) */' }), []);
    assert.deepEqual(lockCallers({ [MIGRATE]: 'const withTasksLockNote = 1; assertHeld(held);' }), []);
  });
});

describe('the header comment names v1.2.4\'s writer of the first-load keys', () => {
  test('this file\'s own header says migrate.js is the writer of hw.schema and the build keys', () => {
    const head = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 60).join('\n').replace(/\n\/\/\s*/g, ' ');
    assert.match(head, /migrate\.js is the writer of `hw\.schema` and the build keys/);
  });
});
