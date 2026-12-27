// tests/unit/core-greps.test.js (v1.2.1, item 17; roadmap §3): the source greps over every .js and .mjs file under src/, read with
// stripComments (tests/helpers/js-code.js: comments blanked, strings kept, so a string 'localStorage' counts and a comment does not).
//
//   storage   outside src/core/adapters.js no localStorage, sessionStorage, indexedDB, IDB... identifier, navigator.locks,
//             LockManager, StorageEvent, onstorage or addEventListener('storage'. The lock and the `storage` event are in the
//             adapters, so no module can bypass the lock helper or the adapter's event filter;
//             v1.3.9 (item 13a) names the one exception: src/boot/classic.js, the plain boot script, may hold `localStorage.getItem('mp.classic')` and nothing
//             else of `localStorage` (a setItem, a removeItem, another key or indexedDB there fails), and (v1.7.2) `sessionStorage`'s getItem, setItem of '1'
//             and removeItem of the literal 'mp.bootReload', the guard of its one reload, and nothing else of it; no other file may exist under
//             src/boot/, and no ES module imports from it (nor does it import);
//   choice    (v1.3.9, item 13b) no file of src/ but src/ui/settings/about.js has a `.set(` or `.remove(` call naming `KEYS.classic` or 'mp.classic', and
//             about.js' one `.set(` of it writes the literal '1';
//   leaving   (v1.3.9, item 13c, the navigation rule) in comment-stripped src/, `location.replace(`, `location.assign(`, an assignment to a bare `location`,
//             `window.location`, `location.href` or `.location.href`, and `window.open(` appear only in src/boot/classic.js, which holds exactly one
//             `location.replace('v1/')`; `location.reload(` stays allowed, and the task field `location` of schema.js is not a match;
//   no DOM    no `document` or `window` identifier in src/core/ outside adapters.js (§3: pure logic has no DOM access); `navigator`
//             stays allowed (v1.2.5's core/storage.js needs navigator.storage);
//   the open  adapters.js holds exactly one `.open(` call of the form `<identifier>.open(<identifier>, 1)` (every other `.open(` there passes an
//             options object), exactly one `deleteDatabase(` whose argument is `PREVIEW_DB`, and the only `databases(` call (§4.1: v2 opens the
//             files database only with the literal 1; v1.2.2 keeps this grep; v1.3.8 changes it on purpose for the preview copy's lifecycle, §4.10);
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
//   lock callers (v1.2.4, item 24) only adapters.js, refs.js, store.js and (v1.8.2) reminders.js call `withTasksLock` (the identifier followed by `(` in comment-stripped
//             text): migrate.js, inline.js and undo.js work inside a hold that the store or refs.js took, and never take one. An import line and a
//             comment pass.
//   active    (v1.2.5, item 23) the store-keys rule above also names `KEYS.activeTheme` and `'hw.mp_active_theme_v1'`: only store.js writes the active
//   theme     theme (`tx.setActiveTheme`, v1.2.5 item 6); io.js's restore and its Undo go through it.
//   nav.      (v1.2.5, item 23) `navigator.storage` appears only in src/core/storage.js (comment-stripped text, the dot, optional-chain and
//   storage   bracket spellings): the one module that reads the storage estimate and the persistence promise.
//   io.js     (v1.2.5, item 23) io.js writes no storage key itself: no `.set(` or `.remove(` call in it whose receiver (the identifier chain
//   writes    before the dot) ends in `local` (`local`, `env.local`, `tx.env.local`) or whose arguments name a `KEYS.` member or a `'hw.'` /
//             `'mp.'` string literal, and no `localStorage` (the storage rule above). It writes only through `tx`, `createBackup`, `protectFiles`
//             and `putPlan`/`cleanUp`. A `Map` cache's `cache.set(id, d)` and `new Map().set(k, v)` pass: the rule targets storage writes.
//             Accepted limit: a key or an adapter held under another name (`const k = KEYS.tasks; m.set(k, x)`) passes; review catches that.
//   theme     (v1.2.5, item 23) src/core/themeschema.js imports nothing (no `import` line, no dynamic `import(`, no `export ... from`), so the
//   schema    validators stay pure for the theme engine.
//   Existing rules cover the three new files unchanged (io.js calls `files.putFile` only through `putPlan` and `files.delete` only through
//   `cleanUp`, both in inline.js, so the records rule has nothing to add).
//   html sinks (v1.3.1, item 12; roadmap section 3, Trusted Types) `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `document.writeln`,
//             `createContextualFragment`, `setHTMLUnsafe`, `parseHTMLUnsafe` (also `Document.parseHTMLUnsafe`), `parseFromString` and `srcdoc`,
//             each a whole word in comment-stripped text (so the string spelling `el['innerHTML']` counts too), appear only in a file that creates
//             the policy `'mp-md'` (v1.3.3: only src/ui/project-md.js); `eval(` and `new Function` appear nowhere (`retrieval(` passes, `window.eval(` fails).
//   policies  every `createPolicy(` call's first argument is the string literal `'mp-md'` or `'mp-sw'`, each name is created in at most one file, and
//             at most two files call `createPolicy(` at all. The rule is by content, not by file name: v1.3.3 and v1.7.1 create the two policies.
//   fetch     a `fetch(` call (`/\bfetch\s*\(/`: `window.fetch(` counts, `prefetch(` does not) takes a string or template literal whose source text (for a
//             template, its static text before the first `${`, which must be non-empty) has no backslash, no ASCII whitespace and no control
//             character (the URL parser strips a tab or a line feed anywhere and trims leading spaces and C0 controls, and reads `\` as `/`),
//             is not a scheme (`/^[a-z][a-z0-9+.-]*:/i`) and does not start with `//`: so it is a same-origin path. A template literal with an
//             interpolation also needs a static prefix that holds a `/`, `?` or `#` and is not a lone `/` (what an interpolation adds can finish a
//             scheme, `https` + `://x.test/`, or an authority, `/` + `/x.test/`): `version-readmes/${v}.md`, `/api/${kind}/${id}`, `./${name}.json` and
//             `?q=${q}` pass, `/${p}`, `https${rest}` and `version${v}.json` fail. Any other first argument (an identifier, a call, a template that
//             starts with `${`) fails. No `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `EventSource` or `importScripts` anywhere in src/. Accepted
//             limit: a literal that is later rewritten through a variable passes; review catches that.
//   worker    (v1.7.1, item 4) `serviceWorker`, `caches` and `BroadcastChannel` appear, in comment-stripped src/, only in src/net/worker.js: one module knows
//             the service worker and its caches, and it asks nothing of storage. v1.7.2: `serviceWorker` in src/boot/classic.js too (the ways out of a page
//             that didn't boot); `caches` and `BroadcastChannel` stay the one file's.
//   static    no dynamic import in src/ (`/\bimport\s*\(/` on comment-stripped text, so `import ('./x.js')` fails; `import.meta` passes). Where a static import
//   imports   may point is v1.3.1's tests/unit/newapp-imports.test.js.
//   batch     no file of src/ but db.js and adapters.js has a `.batch(` call: every multi-record write of the preview database is db.js's.
//   preview   (v1.3.1, brief acceptance) src/main.js, src/ui/preview-banner.js and src/core/preview.js, read raw (comments included), hold none of
//   files     `localStorage`, `indexedDB` or `navigator.locks`.
//             v1.3.2 adds the new modules to the list: src/theme/forcedark.js and
//             src/ui/{shell,header,progress,toolbar,dialogs,toasts,menus,select}.js (a file that does not exist yet is skipped).
//   colors    (v1.3.2, item 18; CLAUDE.md: "Never hard-code colors in new UI") no string or template literal in `src/ui/**`, `src/theme/**` or
//             `src/main.js` (comment-stripped) whose whole text is a CSS color: a hex color (3, 4, 6 or 8 digits) or a text that starts with
//             `rgb(`, `rgba(`, `hsl(`, `hsla(`, `hwb(`, `lab(`, `lch(`, `oklab(`, `oklch(` or `color(`. An id selector such as '#today' is not a hex
//             color. Accepted limit: a color built from pieces (`'#' + hex`) passes; review catches that.
//             v1.3.4 adds src/fx/ to the scope.
//   three     (v1.3.4, brief item 3) three.js is imported only by src/fx/particles.js: a static import or re-export whose specifier is `three` or has a
//             `three` path segment (`../../vendor/three/0.149.0/build/three.module.js`) in any other file of src/ fails; and a string or template
//             literal whose text contains the lowercase `webgl` (case-sensitive: a context name such as 'webgl2', or a reason) appears only in that
//             file. `'WebGL isn\'t available'` (capital letters: a user-facing sentence) passes anywhere.
//   pointer   (v1.3.5, brief item 15) one pointer engine: in every file of src/ but src/ui/pointer-drag.js, no string or template literal whose whole text
//             is `pointermove`, `touchstart`, `touchmove`, `touchend`, `touchcancel`, `dragstart`, `dragenter`, `dragover`, `dragleave`, `dragend` or
//             `draggable`, no `.scrollBy(` call and no `.draggable` property (comment-stripped code). `pointerdown`, `pointerup`, `pointercancel` and
//             `drop` stay allowed. The engine file exists and holds `'pointermove'`, so the rule is not vacuous (checked below). v1.3.5 also lists the engine in PREVIEW_FILES.
//             v1.6.0 names one exception: `'pointermove'`, and nothing else of the list, in src/ui/settings/shadow-picker.js (it follows the pointer over its own dot).
//   list      (v1.3.6, brief "Changed, unit") every list write is a store operation with an Undo: no `mutateTasks(` call (by name or `x['mutateTasks'](`)
//             in src/ui/. Over the eight files of the list (src/ui/{list,list-model,card,actions,searchbar,sort,md-dom}.js and src/theme/usercolor.js, which
//             are also in PREVIEW_FILES): no `setAttribute('style'`, no `.cssText`, no `setAttribute('href'` or `setAttribute('src'`, a `.href =` assignment
//             only in md-dom.js and card.js, a `.src =` assignment only in card.js. md-dom.js holds no HTML sink (the sink rule, with a planted case).
//   data      (v1.3.8, item 6) in the fixed list DATA_FILES (data-model, download, exporter, notices, foreign, import, settings/data; missing files
//             skipped): `createObjectURL`, `new Blob(` and `.href =` only in download.js, except `.href = 'v1/'` (that exact literal) in notices.js;
//             `.download =` only in download.js; no FileReader, readAsDataURL, `blob:` or `data:` literal, window.open, `.target =`, location writes,
//             `setAttribute('href'|'src'|'style'`, `.cssText` or `.innerHTML`. Also v1.3.8: createPreviewCopyAdapter( only in adapters.js' definition
//             and src/main.js, the copy adapter's `.remove(` only in previewcopy.js inside the `locks.request(LOCK_PREVIEW, { ifAvailable: true }, ...)`
//             callback, and the new files in PREVIEW_FILES.
//             v1.3.7 adds src/ui/{dialog-task,task-model,keyboard}.js to those files and to PREVIEW_FILES (src/core/tasksave.js joins PREVIEW_FILES).
//             v1.4.4 adds src/ui/{tile-model,tiles}.js to both (and src/core/tiles.js to PREVIEW_FILES).
//             v1.6.0 adds the theme editor's src/theme/{draft,library}.js and src/ui/settings/{theme-model,theme-editor,shadow-picker}.js to
//             PREVIEW_FILES, and none of the five names `createObjectURL` (comment-stripped; a theme file is downloaded through download.js).
//   cleanup   (v1.7.3) no file of src/ but src/core/cleanup.js has a `.set(` or `.remove(` call whose arguments name `cleanupCandidates`, or calls
//             `.listFileIds(`; and cleanup.js (comment-stripped) names no `.delete(` (so not on a Set either), no `putFile` or `putBackup` and no lock
//             call (`withTasksLock`, `locks.request`): it queues, and only refs.js' processor deletes. cleanup.js joins PREVIEW_FILES.
//   task      (v1.3.7, brief "Changed, unit") the task dialog and its sequence make no URL and open no page: in src/ui/dialog-task.js, src/ui/task-model.js,
//             src/ui/keyboard.js and src/core/tasksave.js (comment-stripped) no `createObjectURL`, `FileReader`, `readAsDataURL`, `new Blob(`, `window.open`,
//             `.target =`, `location.assign`, `location.replace` or `location.href`, and no string or template literal that starts `blob:` or `data:`:
//             a file is shown and downloaded only through the file handles of src/core/blobs.js and card.js' `showFile` and `filePill`.
//   reminder  (v1.8.2) no file of src/ but src/core/reminders.js has a `.set(` or `.remove(` call whose arguments name `KEYS.reminders`,
//   keys      `KEYS.remindersDevice` or their literals; `remindersDevice` is named only there and in schema.js, the literal 'mp.reminders.device' also in
//             backups.js. core/reminders.js joins the lock callers (it takes its own hold) and PREVIEW_FILES.
//   reminder  (v1.8.2) `Authorization` and `api/reminders` appear in src/ (comments included) only in src/net/reminders.js, which makes one `fetch` per
//   requests  route; the word `keepalive` appears nowhere in src/: a request that outlives its page could land after another tab's Pause.
//   feedback  (v1.9.0) src/net/feedback.js imports nothing and src/ui/dialog-feedback.js only dialogs.js, toasts.js, download.js, net/feedback.js and
//             (v1.9.1) net/feedback-send.js;
//             neither names `fetch` (but for the report's two fixed sentences in net/feedback.js), `KEYS`, `hw.`, `mp.`, `createObjectURL` or
//             `new Blob(`; `clipboard` appears in src/ only in dialog-feedback.js, and only as `clipboard.writeText`; that file has no `execCommand`,
//             `location`, `ownerDocument` or `document.` member, and uses `doc` only for `createElement`, `activeElement`, `defaultView` and
//             `getElementById('feedback-button')` (so no `querySelector` on the document), and never under another name. Both files join PREVIEW_FILES.
//   send      (v1.9.1) `api/feedback` appears in src/ (comments included) only in src/net/feedback-send.js, which makes the one `fetch` of it (the fetch
//             rule's count), imports nothing, and holds no `keepalive` or `Authorization` (comments included) and no storage name or `console`; only
//             src/ui/dialog-feedback.js names that module. It joins PREVIEW_FILES.
//
// Mutations this file must fail on (v1.2.3; shown once in a scratch copy, never committed; the Log names them): a `local.set(KEYS.tasks, raw)` in
// refs.js (store keys), a `confirm(` in store.js (dialogs), a `withTasksLock(fn, { mode, locks })` in refs.js (locks) and a
// `local.set(LOCK_GEN_KEY, x)` in store.js (lock gen). v1.2.4's: a `local.set(KEYS.schema, '2')` in store.js (first-load keys) and a
// `withTasksLock(` call in inline.js (lock callers). v1.2.5's: the store-keys rule without the two active-theme names (the planted io.js
// write passes), the `navigator.storage` rule scanning only io.js, the io.js write rule matching every `.set(` (the planted `cache.set(id, d)`
// fails), and the rule ignoring the receiver (the planted `tx.env.local.set('x', y)` passes). v1.3.1's: the sink rule ignoring `outerHTML` (its
// planted case passes), the fetch rule accepting an identifier, and the fetch rule accepting a backslash after the first slash (the planted
// `'/\\x.test/'` passes). v1.3.2's: the colors rule scanning only src/ui/ (the planted src/theme/ case passes).
// v1.3.3's skeleton: the colors rule exempting src/theme/ whole (the planted engine.js case passes), and the store-keys rule without `welcomed` (a planted
// `local.set(KEYS.welcomed, '1')` in src/ui/firstload.js passes). The colors rule exempts exactly src/theme/presets.js (item 7: the ten presets are data);
// the store-keys rule holds `mp.welcomed` and `mp.lastSeenVersion`, written only by store.js; the preview-files rule lists the new files of this version.
// v1.3.4's skeleton: the colors rule scanning src/ui/, src/theme/ and src/main.js but not src/fx/ (the planted src/fx/x.js hex passes), the three rule
// that lets any file import three.js (the planted src/ui/x.js import passes), the webgl-literal rule that reads only strings ('webgl' in a template
// literal passes) and the one that reads comments too.
// v1.3.4's Part 4 (shown in a scratch copy): src/fx/control.js importing three.js, src/fx/particles.js not importing it, src/main.js importing it, a `'webgl2'` literal in
// src/main.js, and src/fx/control.js missing (the real-tree list of this version's files).
//
// Each rule is a function of in-memory sources ({ 'src/core/x.js': text }), run on the real tree and on planted sources, so the scanner
// can't pass everything.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stripComments } from '../helpers/js-code.js';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const ADAPTERS = 'src/core/adapters.js';
const IDS = 'src/core/ids.js';
const REFS = 'src/core/refs.js';
const DB = 'src/core/db.js';
const CLEANUP = 'src/core/cleanup.js';
const STORE = 'src/core/store.js';
const MIGRATE = 'src/core/migrate.js';
const INLINE = 'src/core/inline.js';
const UNDO = 'src/core/undo.js';
const IO = 'src/core/io.js';
const THEMESCHEMA = 'src/core/themeschema.js';
const STORAGE_INFO = 'src/core/storage.js';
const BOOT = 'src/boot/classic.js';
const ABOUT = 'src/ui/settings/about.js';
const REMINDERS = 'src/core/reminders.js';
const REMINDER_NET = 'src/net/reminders.js';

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
/** The one thing the boot script may do with `localStorage` (v1.3.9, item 13a): read the choice. */
const BOOT_READ = /\blocalStorage\s*\.\s*getItem\s*\(\s*'mp\.classic'\s*\)/g;
/** And with `sessionStorage` (v1.7.2, item 1): the guard of its one reload, its key written out in each call. */
const BOOT_GUARD = /\bsessionStorage\s*\.\s*(?:(?:getItem|removeItem)\s*\(\s*'mp\.bootReload'\s*\)|setItem\s*\(\s*'mp\.bootReload'\s*,\s*'1'\s*\))/g;
function storageUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === ADAPTERS) continue;
    let code = stripComments(text);
    if (file === BOOT) for (const allowed of [BOOT_READ, BOOT_GUARD]) code = code.replace(allowed, (m) => ' '.repeat(m.length)); // exactly this file, exactly these calls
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

/**
 * The problems of the open rule in `adapters` (the text of adapters.js). Changes on purpose in v1.3.8 (the preview copy's lifecycle, §4.10):
 * it holds exactly one `<id>.open(<id>, 1)` (the one versioned open; every other `.open(` there passes an options object, as the preview
 * copy adapter's calls through `createIdbAdapter` do), exactly one `deleteDatabase(` whose argument is `PREVIEW_DB` (and no other use of
 * the word), and exactly one `databases(` call.
 */
function openProblems(adapters) {
  const code = stripComments(adapters);
  const problems = [];
  const literal = code.match(/\b[A-Za-z_$][\w$]*\.open\(\s*[A-Za-z_$][\w$]*\s*,\s*1\s*\)/g) ?? [];
  if (literal.length !== 1) problems.push(`${literal.length} calls of the form <identifier>.open(<identifier>, 1), expected exactly 1`);
  const others = (code.match(/\.open\s*\(/g) ?? []).length - literal.length;
  const withOptions = (code.match(/\.open\s*\([^,()]+,\s*\{/g) ?? []).length;
  if (others !== withOptions) problems.push(`${others - withOptions} .open( calls that are neither the versioned open nor given an options object`);
  const deletes = code.match(/\bdeleteDatabase\b/g) ?? [];
  const goodDeletes = code.match(/\.deleteDatabase\(\s*PREVIEW_DB\s*\)/g) ?? [];
  if (deletes.length !== 1 || goodDeletes.length !== 1) problems.push('deleteDatabase: expected exactly one call, with the argument PREVIEW_DB');
  const lists = code.match(/\bdatabases\s*\(/g) ?? [];
  if (lists.length !== 1) problems.push(`${lists.length} databases( calls, expected exactly 1`);
  return problems;
}

/** [{ file, rule }] for every `deleteDatabase` word and every `databases(` call outside adapters.js (v1.3.8). */
function databaseCalls(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === ADAPTERS) continue;
    const code = stripComments(text);
    if (/\bdeleteDatabase\b/.test(code)) found.push({ file, rule: 'deleteDatabase' });
    if (/\bdatabases\s*\(/.test(code)) found.push({ file, rule: 'databases(' });
  }
  return found;
}

const MAIN = 'src/main.js';
const PREVIEWCOPY = 'src/core/previewcopy.js';

/** The number of `createPreviewCopyAdapter(` calls in `code`, minus the definition (`function createPreviewCopyAdapter(`). */
const adapterConstructions = (code) => (code.match(/\bcreatePreviewCopyAdapter\s*\(/g) ?? []).length - (code.match(/\bfunction\s+createPreviewCopyAdapter\s*\(/g) ?? []).length;

/**
 * [{ file, rule }] for the preview copy adapter's construction and removal (v1.3.8, item 6): `createPreviewCopyAdapter(` is called only in
 * src/main.js, at most once there (exactly once as soon as main.js builds the copy with `createPreviewCopy(`); a `.remove(` on the copy adapter
 * (the name `copyAdapter`, or a name assigned from `createPreviewCopyAdapter(`, also by a bracket or a destructuring) only in
 * src/core/previewcopy.js, once, inside the callback of `locks.request(LOCK_PREVIEW, { ifAvailable: true }, ...)`.
 */
function copyAdapterUses(sources) {
  const found = [];
  const names = new Set(['copyAdapter']);
  for (const text of Object.values(sources)) {
    for (const m of stripComments(text).matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*createPreviewCopyAdapter\s*\(/g)) names.add(m[1]);
  }
  const alt = [...names].map((n) => n.replace(/\$/g, '\\$')).join('|');
  const removeCall = new RegExp(`\\b(?:${alt})\\s*(?:\\.\\s*remove\\s*\\(|\\[\\s*['"\`]remove['"\`]\\s*\\]|\\.\\s*remove\\b(?!\\s*\\())`, 'g');
  const destructure = new RegExp(`\\}\\s*=\\s*(?:${alt})\\b`);
  for (const [file, text] of Object.entries(sources)) {
    const code = stripComments(text);
    if (file !== ADAPTERS) {
      const n = adapterConstructions(code);
      if (n > 0 && file !== MAIN) found.push({ file, rule: 'createPreviewCopyAdapter( outside src/main.js' });
      if (file === MAIN && n > 1) found.push({ file, rule: 'createPreviewCopyAdapter( more than once in src/main.js' });
      if (file === MAIN && /\bcreatePreviewCopy\s*\(/.test(code) && n !== 1) found.push({ file, rule: 'src/main.js builds the copy without exactly one createPreviewCopyAdapter(' });
    }
    if (file === ADAPTERS) continue;
    const removes = [...code.matchAll(removeCall)];
    if (removes.length > 0 && file !== PREVIEWCOPY) found.push({ file, rule: 'copy adapter remove outside src/core/previewcopy.js' });
    if (file !== PREVIEWCOPY && destructure.test(code)) found.push({ file, rule: 'copy adapter destructured' });
    if (file === PREVIEWCOPY) {
      if (removes.length !== 1) {
        found.push({ file, rule: `${removes.length} copy adapter remove calls, expected exactly 1` });
        continue;
      }
      let inside = false;
      for (const m of code.matchAll(/\.request\s*\(/g)) {
        const open = m.index + m[0].length - 1;
        const args = argumentText(code, open);
        if (!/^\s*LOCK_PREVIEW\s*,\s*\{\s*ifAvailable\s*:\s*true\s*\}\s*,/.test(args)) continue;
        const start = open + 1;
        if (removes[0].index >= start && removes[0].index < start + args.length) inside = true;
      }
      if (!inside) found.push({ file, rule: 'copy adapter remove outside the locks.request(LOCK_PREVIEW, { ifAvailable: true }, ...) callback' });
    }
  }
  return found;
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

/** The reminder keys (v1.8.2), as `KEYS.<name>` and as literal strings. */
const REMINDER_KEY_ARGS = /\bKEYS\s*\.\s*(?:reminders|remindersDevice)\b|(['"`])mp\.reminders(?:\.device)?\1/;

/** [{ file, text }] for every `.set(` or `.remove(` call outside core/reminders.js whose arguments name one of the two reminder keys. */
function reminderKeyWrites(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === REMINDERS) continue;
    for (const call of writeCalls(stripComments(text))) if (REMINDER_KEY_ARGS.test(call.args)) found.push({ file, text: call.text + call.args });
  }
  return found;
}

/**
 * [{ file, text }] for the device's key named outside its files (v1.8.2): the identifier `remindersDevice` only in schema.js and
 * core/reminders.js; the literal 'mp.reminders.device' also in backups.js, which leaves it out of every backup.
 */
function deviceKeyNames(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === REMINDERS || file === 'src/core/schema.js') continue;
    const code = stripComments(text);
    if (/\bremindersDevice\b/.test(code)) found.push({ file, text: 'remindersDevice' });
    if (file !== 'src/core/backups.js' && /(['"`])mp\.reminders\.device\1/.test(code)) found.push({ file, text: 'mp.reminders.device' });
  }
  return found;
}

/** [{ file, text }] for what only net/reminders.js may name (a request with a token, the routes), and for a request that outlives its page (v1.8.2). */
function reminderRequests(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    for (const word of ['Authorization', 'api/reminders']) if (file !== REMINDER_NET && text.toLowerCase().includes(word.toLowerCase())) found.push({ file, text: word });
    if (/keepalive/i.test(text)) found.push({ file, text: 'keepalive' });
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
const STORE_KEY_NAMES = ['tasks', 'seal', 'sealBroken', 'sealBrokenHandled', 'themes', 'settings', 'tiles', 'activeTheme', 'welcomed', 'lastSeenVersion'];
const STORE_KEY_LITERALS = ['hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken', 'mp.sealBrokenHandled', 'hw.mp_custom_themes_v1', 'mp.settings', 'mp.tiles', 'hw.mp_active_theme_v1', 'mp.welcomed', 'mp.lastSeenVersion'];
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

/** [{ file, text }] for every `navigator.storage` outside src/core/storage.js (the dot, optional-chain and bracket spellings; strings count, comments do not). */
const NAVIGATOR_STORAGE = /\bnavigator\s*(?:\?\.|\.)\s*storage\b|\bnavigator\s*(?:\?\.)?\s*\[\s*(['"`])storage\1\s*\]/;
function navigatorStorageUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === STORAGE_INFO) continue;
    const m = NAVIGATOR_STORAGE.exec(stripComments(text));
    if (m) found.push({ file, text: m[0] });
  }
  return found;
}

/**
 * The identifier chain before the dot of the `.set(` / `.remove(` call that starts at `index` in `code` (`tx.env.local` of `tx.env.local.set(`), or ''
 * when the receiver is not a plain chain (a call, a bracket or a parenthesis: `new Map().set(`, `a[0].set(`).
 */
function receiverOf(code, index) {
  let end = index;
  while (end > 0 && /\s/.test(code[end - 1])) end--;
  const m = /((?:[A-Za-z_$][\w$]*\s*(?:\?\.|\.)\s*)*[A-Za-z_$][\w$]*)$/.exec(code.slice(Math.max(0, end - 200), end));
  return m === null ? '' : m[1];
}

/** [{ file, text }] for every storage write of io.js: a `.set(` / `.remove(` whose receiver ends in `local` or whose arguments name a key, and any `localStorage`. */
function ioStorageWrites(sources) {
  const found = [];
  const text = sources[IO];
  if (text === undefined) return found;
  const code = stripComments(text);
  const re = /\.\s*(?:set|remove)\s*\(/g;
  for (let m = re.exec(code); m !== null; m = re.exec(code)) {
    const args = argumentText(code, m.index + m[0].length - 1);
    const chain = receiverOf(code, m.index);
    const last = chain.split(/\s*(?:\?\.|\.)\s*/).pop();
    if (/local$/.test(last) || /\bKEYS\s*\.\s*[A-Za-z_$]|(['"`])(?:hw|mp)\./.test(args)) found.push({ file: IO, text: `${chain}${m[0]}${args}` });
  }
  if (/\blocalStorage\b/.test(code)) found.push({ file: IO, text: 'localStorage' });
  return found;
}

/** [{ file, text }] for every import in themeschema.js: a static `import` line, a dynamic `import(` and an `export ... from`. */
function themeschemaImports(sources) {
  const found = [];
  const text = sources[THEMESCHEMA];
  if (text === undefined) return found;
  const code = stripComments(text);
  for (const m of code.matchAll(/^\s*import\b[^\n]*|\bimport\s*\(|^\s*export\b[^;]*?\bfrom\s*(['"`])[^'"`]*\1/gm)) found.push({ file: THEMESCHEMA, text: m[0].trim() });
  return found;
}

/** The files that call `withTasksLock(` (the identifier followed by a parenthesis in comment-stripped text), as a sorted list. */
const LOCK_CALLERS = [ADAPTERS, REFS, REMINDERS, STORE]; // v1.8.2: core/reminders.js takes its own hold for its two keys and the send's fresh read
function lockCallers(sources) {
  return Object.entries(sources).filter(([, text]) => /\bwithTasksLock\s*\(/.test(stripComments(text))).map(([file]) => file).sort();
}

// ---------------------------------------------------------------------------------------------------------------------------------
// v1.3.1 (item 12): the Trusted Types, fetch, import and batch rules (roadmap section 3).

const SINK_NAMES = ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'createContextualFragment', 'setHTMLUnsafe', 'parseHTMLUnsafe', 'parseFromString', 'srcdoc'];
const SINK_PATTERNS = [
  ...SINK_NAMES.map((name) => [name, new RegExp(`\\b${name}\\b`)]),
  ['document.write', /\bdocument\s*(?:\.\s*write\b|\[\s*(['"`])write\1\s*\])/],
  ['document.writeln', /\bdocument\s*(?:\.\s*writeln\b|\[\s*(['"`])writeln\1\s*\])/],
];
const POLICY_CALL = /\bcreatePolicy\s*\(/g;
const POLICY_NAMES = ['mp-md', 'mp-sw'];

/** The names of the policies a file creates, from the first argument of each `createPolicy(` call (null for an argument that is no allowed literal). */
function policyCalls(text) {
  const code = stripComments(text);
  const out = [];
  for (let m = POLICY_CALL.exec(code); m !== null; m = POLICY_CALL.exec(code)) {
    const first = splitArguments(argumentText(code, m.index + m[0].length - 1))[0] ?? '';
    const lit = /^(['"])([^'"\\]*)\1$/.exec(first);
    out.push(lit !== null && POLICY_NAMES.includes(lit[2]) ? lit[2] : null);
  }
  return out;
}

/** [{ file, rule }] for every html sink outside a file that creates the policy 'mp-md', and every eval or new Function anywhere. */
function sinkUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    const code = stripComments(text);
    if (!policyCalls(text).includes('mp-md')) {
      for (const [rule, re] of SINK_PATTERNS) if (re.test(code)) found.push({ file, rule });
    }
    if (/\beval\s*\(/.test(code)) found.push({ file, rule: 'eval' });
    if (/\bnew\s+Function\b/.test(code)) found.push({ file, rule: 'new Function' });
  }
  return found;
}

/** The problems of the policy rule over `sources`: [] when every createPolicy call names mp-md or mp-sw, each in one file, and at most two files call it. */
function policyProblems(sources) {
  const problems = [];
  const created = new Map(); // name -> files
  const callers = [];
  for (const [file, text] of Object.entries(sources)) {
    const names = policyCalls(text);
    if (names.length === 0) continue;
    callers.push(file);
    for (const name of names) {
      if (name === null) problems.push(`${file}: a createPolicy( call whose first argument is not the literal 'mp-md' or 'mp-sw'`);
      else created.set(name, [...new Set([...(created.get(name) ?? []), file])]);
    }
  }
  for (const [name, files] of created) if (files.length > 1) problems.push(`'${name}' is created in ${files.length} files`);
  if (callers.length > 2) problems.push(`${callers.length} files call createPolicy(, at most 2 may`);
  return problems;
}

/** Why a URL literal's source text is not a plain same-origin path (null when it is one). `text` is the source text between the quotes. */
function urlLiteralProblem(text) {
  if (text === '') return 'an empty static text';
  if (/\\/.test(text)) return 'a backslash';
  if (/[\u0000-\u0020\u007f]/.test(text)) return 'ASCII whitespace or a control character';
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return 'a scheme';
  if (text.startsWith('//')) return 'a protocol-relative start';
  return null;
}

/**
 * Why the static text before an interpolation does not pin a same-origin path (null when it does). What an interpolation adds can finish a
 * scheme (`https` + `://x.test/`) or an authority (`/` + `/x.test/`), so the prefix must hold a `/`, `?` or `#` (after which the rest can only
 * be a path, a query or a fragment) and must not be a lone `/`.
 */
function interpolationProblem(prefix) {
  if (prefix === '/') return 'a lone "/" before an interpolation (it can become //host)';
  if (!/[/?#]/.test(prefix)) return 'a static prefix with no "/", "?" or "#" before an interpolation (it can become a scheme or a host)';
  return null;
}

/** [{ file, text, why }] for every `fetch(` call whose first argument is not a string or template literal holding a same-origin path. */
function fetchProblems(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    const code = stripComments(text);
    const re = /\bfetch\s*\(/g;
    for (let m = re.exec(code); m !== null; m = re.exec(code)) {
      const first = splitArguments(argumentText(code, m.index + m[0].length - 1))[0] ?? '';
      let why;
      const str = /^(['"])((?:[^'"\\\n]|\\[\s\S])*)\1$/.exec(first);
      if (str !== null && str[1] === first[0]) {
        // a quote of the other kind inside is fine; the same kind unescaped would have ended the literal
        why = urlLiteralProblem(str[2]);
      } else if (first.startsWith('`') && first.endsWith('`') && first.length >= 2) {
        const body = first.slice(1, -1);
        const cut = body.indexOf('${');
        const prefix = cut === -1 ? body : body.slice(0, cut);
        why = urlLiteralProblem(prefix) ?? (cut === -1 ? null : interpolationProblem(prefix));
      } else {
        why = 'a first argument that is not a string or template literal';
      }
      if (why !== null) found.push({ file, text: first, why });
    }
  }
  return found;
}

const NETWORK_NAMES = /\b(?:XMLHttpRequest|sendBeacon|WebSocket|EventSource|importScripts)\b/;
function networkUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    const m = NETWORK_NAMES.exec(stripComments(text));
    if (m) found.push({ file, text: m[0] });
  }
  return found;
}

/** [{ file }] for every dynamic `import(` in src/ (the spelling `import ('./x.js')` included; `import.meta` is not one). */
function dynamicImports(sources) {
  return Object.entries(sources).filter(([, text]) => /\bimport\s*\(/.test(stripComments(text))).map(([file]) => ({ file }));
}

/** [{ file, text }] for every write of the cleanup's look and every listing of the file ids outside cleanup.js (v1.7.3). */
function cleanupUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === CLEANUP) continue;
    const code = stripComments(text);
    for (const call of writeCalls(code)) if (/\bcleanupCandidates\b/.test(call.args)) found.push({ file, text: call.text + call.args });
    for (const m of code.match(/\.\s*listFileIds\s*\(/g) ?? []) found.push({ file, text: m });
  }
  return found;
}

/** What cleanup.js may never name: a delete, a put of a record, a lock call. */
const cleanupForbidden = (code) => stripComments(code).match(/\.\s*delete\s*\(|\bput(?:File|Backup)\b|\bwithTasksLock\b|\blocks\s*\.\s*request\b/g) ?? [];

/** [{ file }] for every file but db.js and adapters.js with a `.batch(` call. */
function batchCalls(sources) {
  return Object.entries(sources)
    .filter(([file, text]) => file !== DB && file !== ADAPTERS && /\.\s*batch\s*\(/.test(stripComments(text)))
    .map(([file]) => ({ file }));
}

/** The three files of the preview page, read raw: [{ file, text }] for each one that names a storage API (comments included). */
const PREVIEW_FILES = [
  'src/main.js', 'src/ui/preview-banner.js', 'src/core/preview.js',
  'src/theme/forcedark.js', 'src/ui/shell.js', 'src/ui/header.js', 'src/ui/progress.js', 'src/ui/toolbar.js',
  'src/ui/dialogs.js', 'src/ui/toasts.js', 'src/ui/menus.js', 'src/ui/select.js',
  // v1.3.3 (item 17 of the tests; a file that does not exist yet is skipped by the scan below)
  'src/core/whatsnew.js', 'src/theme/presets.js', 'src/theme/engine.js', 'src/ui/tabs.js', 'src/ui/project-md.js', 'src/ui/firstload.js',
  'src/ui/settings/dialog.js', 'src/ui/settings/appearance.js', 'src/ui/settings/about.js',
  // v1.3.4 (skipped while missing)
  'src/fx/particles.js', 'src/fx/control.js', 'src/ui/settings/particles.js',
  // v1.3.5 (skipped while missing)
  'src/ui/pointer-drag.js',
  // v1.3.6: the list and its pieces
  'src/ui/list.js', 'src/ui/list-model.js', 'src/ui/card.js', 'src/ui/actions.js', 'src/ui/searchbar.js', 'src/ui/sort.js', 'src/ui/md-dom.js',
  'src/theme/usercolor.js',
  // v1.3.7: the task dialog, its pieces and its save sequence
  'src/ui/dialog-task.js', 'src/ui/task-model.js', 'src/ui/keyboard.js', 'src/core/tasksave.js',
  // v1.3.8: the Data tab and every surface over stored data (skipped while missing; Part 1 writes the whole list, the later parts only create the files)
  'src/core/previewcopy.js', 'src/ui/data-model.js', 'src/ui/download.js', 'src/ui/exporter.js', 'src/ui/notices.js', 'src/ui/foreign.js',
  'src/ui/import.js', 'src/ui/settings/data.js',
  // v1.4.3: select mode and the bulk bar
  'src/ui/select-mode.js',
  // v1.4.4: the one writer of the saved tiles and the defaults
  'src/core/tiles.js',
  // v1.4.4: the tiles' words and the tile row
  'src/ui/tile-model.js', 'src/ui/tiles.js',
  // v1.5.0: the calendar's model and month, and the List | Calendar switch
  'src/ui/calendar/model.js', 'src/ui/calendar/month.js', 'src/ui/view.js',
  // v1.5.1: the calendar's week
  'src/ui/calendar/week.js',
  // v1.5.2: Move to date…'s dialog
  'src/ui/dialog-date.js',
  // v1.5.3: the rail's model and the rail
  'src/ui/rail-model.js', 'src/ui/rail.js',
  // v1.6.0: the theme editor's draft, its writer, its words, the editor and the shadow picker (skipped while missing)
  'src/theme/draft.js', 'src/theme/library.js', 'src/ui/settings/theme-model.js', 'src/ui/settings/theme-editor.js', 'src/ui/settings/shadow-picker.js',
  // v1.6.1: the theme's color functions, moved out of engine.js
  'src/theme/color.js',
  // v1.7.0: the update check and its prompt
  'src/net/updates.js', 'src/ui/update-prompt.js',
  // v1.7.1: the page's side of the service worker
  'src/net/worker.js',
  // v1.7.3: the cleanup of unused files
  CLEANUP,
  // v1.8.2: the reminder keys and the schedule, the requests and the engine
  REMINDERS, REMINDER_NET,
  // v1.8.2: the task dialog's lead box, the Notifications tab and its words
  'src/ui/lead-picker.js', 'src/ui/reminders-model.js', 'src/ui/settings/notifications.js',
  // v1.9.0: the feedback report and its form (skipped while missing)
  'src/net/feedback.js', 'src/ui/dialog-feedback.js',
  // v1.9.1: the form's one request
  'src/net/feedback-send.js',
];
function previewFileStorageWords(root = fileURLToPath(new URL('../../', import.meta.url))) {
  const found = [];
  for (const file of PREVIEW_FILES) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) continue;
    const m = /localStorage|indexedDB|navigator\.locks/.exec(fs.readFileSync(full, 'utf8'));
    if (m) found.push({ file, text: m[0] });
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// v1.9.0: the feedback rules. The report and its form read no stored data, send nothing and reach the clipboard one way.

const FEEDBACK = 'src/net/feedback.js';
const FEEDBACK_DIALOG = 'src/ui/dialog-feedback.js';
// Changes on purpose in v1.9.1 (item 5): the form sends, through the fifth.
const FEEDBACK_IMPORTS = ['./dialogs.js', './toasts.js', './download.js', '../net/feedback.js', '../net/feedback-send.js'];
/** The two sentences of a browser that net/feedback.js keeps, which hold the word `fetch`; written exactly so, and nothing else of the word. */
const FETCH_SENTENCES = /'Failed to fetch'|'NetworkError when attempting to fetch resource\.'/g;
const FEEDBACK_BANNED = [
  ['fetch', /\bfetch\b/], ['KEYS', /\bKEYS\b/], ['hw.', /\bhw\./], ['mp.', /\bmp\./], ['createObjectURL', /\bcreateObjectURL\b/],
  ['new Blob(', /\bnew\s+(?:[\w$]+\s*\.\s*)*Blob\s*\(/],
];
const DIALOG_BANNED = [
  ['execCommand', /\bexecCommand\b/], ['location', /\blocation\b/], ['ownerDocument', /\bownerDocument\b/],
  ['document member', /(?<![\w$])document\s*(?:\?\.\s*|\.\s*(?=[A-Za-z_$])|\[)/],
  ['getRootNode', /\bgetRootNode\b/],
  ['doc under another name', /\b(?:const|let|var)\s+[^=;]+=\s*doc\s*(?:[;,\n]|$)/],
];
const DOC_USES = ['createElement', 'activeElement', 'defaultView'];
/** The four things the form reads of its window, which it holds only as `win`. */
const WIN_USES = /^\s*\??\.\s*(?:navigator|innerWidth|innerHeight|devicePixelRatio)(?![\w$])/;

/** The window is a way to the document, so `doc.defaultView` and `win` are allowed only as written, never aliased, destructured or indexed. */
function windowUses(code) {
  const out = [];
  for (const m of code.matchAll(/(?<![\w$])defaultView(?![\w$])/g)) {
    const before = code.slice(0, m.index);
    const after = code.slice(m.index + m[0].length);
    const declared = /(?<![\w$])const\s+win\s*=\s*doc\s*\.\s*$/.test(before) && /^\s*;/.test(after);
    const copied = /(?<![\w$.])doc\s*\??\.\s*$/.test(before) && /^\s*\??\.\s*navigator\s*\??\.\s*clipboard\s*\??\.\s*writeText\b/.test(after);
    if (!declared && !copied) out.push('defaultView');
  }
  for (const m of code.matchAll(/(?<![\w$])win(?![\w$])/g)) {
    const before = code.slice(0, m.index);
    const after = code.slice(m.index + m[0].length);
    const declared = /(?<![\w$])const\s+$/.test(before) && /^\s*=\s*doc\s*\.\s*defaultView\s*;/.test(after);
    if (!declared && !WIN_USES.test(after)) out.push('win');
  }
  return out;
}

/** The static import and re-export specifiers, and `import(`, of comment-stripped code. */
function importsOf(code) {
  const out = [];
  for (const m of code.matchAll(/(?:^|[;{}])[ \t]*(?:import|export)\s+[^'"`;]*?\s*from\s*(['"`])([^'"`]*)\1/gm)) out.push(m[2]);
  for (const m of code.matchAll(/(?:^|[;{}])[ \t]*import\s*(['"`])([^'"`]*)\1/gm)) out.push(m[2]);
  if (/\bimport\s*\(/.test(code)) out.push('import(');
  return out;
}

/** [{ file, rule }] for what the two feedback files may not name or import, and for the clipboard anywhere in src/ (a missing file is skipped). */
function feedbackUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    const code = stripComments(text);
    for (const m of code.matchAll(/clipboard/gi)) {
      const allowed = file === FEEDBACK_DIALOG && m[0] === 'clipboard' && /^\s*\??\.\s*writeText\b/.test(code.slice(m.index + m[0].length));
      if (!allowed) found.push({ file, rule: 'clipboard' });
    }
    if (file !== FEEDBACK && file !== FEEDBACK_DIALOG) continue;
    const allowedImports = file === FEEDBACK ? [] : FEEDBACK_IMPORTS;
    for (const spec of importsOf(code)) if (!allowedImports.includes(spec)) found.push({ file, rule: `import ${spec}` });
    const named = file === FEEDBACK ? code.replace(FETCH_SENTENCES, "''") : code;
    for (const [rule, re] of FEEDBACK_BANNED) if (re.test(named)) found.push({ file, rule });
    if (file !== FEEDBACK_DIALOG) continue;
    for (const [rule, re] of DIALOG_BANNED) if (re.test(code)) found.push({ file, rule });
    for (const rule of windowUses(code)) found.push({ file, rule });
    for (const m of code.matchAll(/(?<![\w$])doc\s*(?:\?\.\s*(?=\[)|(?=\[))|(?<![\w$])doc\s*\??\.\s*([A-Za-z_$][\w$]*)/g)) {
      const name = m[1];
      const allowed = DOC_USES.includes(name)
        || (name === 'getElementById' && /^\s*\(\s*'feedback-button'\s*\)/.test(code.slice(m.index + m[0].length)));
      if (!allowed) found.push({ file, rule: `doc.${name ?? '[]'}` });
    }
  }
  return found;
}

/** The one module that makes the feedback request (v1.9.1, item 5). */
const FEEDBACK_SEND = 'src/net/feedback-send.js';
const STORAGE_NAMES = /\b(?:localStorage|sessionStorage|indexedDB|caches|KEYS)\b|\bnavigator\s*\.\s*(?:locks|storage)\b|\bdocument\s*\.\s*cookie\b|['"`](?:hw|mp)\./;

/** [{ file, rule }] for the route or its module named elsewhere, and for what the module itself may not hold. */
function sendUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    const code = stripComments(text);
    if (file !== FEEDBACK_SEND) {
      if (/api\/feedback/.test(text)) found.push({ file, rule: 'api/feedback' });
      if (file !== FEEDBACK_DIALOG && /feedback-send/.test(code)) found.push({ file, rule: 'feedback-send' });
      continue;
    }
    for (const spec of importsOf(code)) found.push({ file, rule: `import ${spec}` });
    for (const [rule, re, judged] of [['keepalive', /keepalive/i, text], ['Authorization', /authorization/i, text], ['storage', STORAGE_NAMES, code], ['console', /\bconsole\b/, code]]) {
      if (re.test(judged)) found.push({ file, rule });
    }
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// v1.3.2 (item 18): the colors rule.

const COLOR_HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const COLOR_FUNCTION = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/;
/** The one file the colors rule exempts (v1.3.3, item 7): the ten presets are data, their values are colors. An exact path, not a prefix. */
const COLOR_EXEMPT = 'src/theme/presets.js';
const colorFile = (file) => file !== COLOR_EXEMPT && (file === 'src/main.js' || file.startsWith('src/ui/') || file.startsWith('src/theme/') || file.startsWith('src/fx/'));

/** The texts of the string and template literals of comment-stripped code (a template's text keeps its `${ }` parts). */
function literalTexts(code) {
  const out = [];
  const re = /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\[\s\S]|[^`\\])*)`/g;
  for (let m = re.exec(code); m !== null; m = re.exec(code)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** [{ file, text }] for every literal in the new UI's files whose whole text is a CSS color. */
function colorLiterals(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (!colorFile(file)) continue;
    for (const lit of literalTexts(stripComments(text))) {
      if (COLOR_HEX.test(lit) || COLOR_FUNCTION.test(lit)) found.push({ file, text: lit });
    }
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// v1.3.4 (brief item 3): the three rule.

/** The one file that may import three.js and name a WebGL context (v1.3.4, item 3). */
const THREE_FILE = 'src/fx/particles.js';
/** An import or re-export specifier that is three.js: `three`, or a path with a `three` segment or a `three.` file name. */
const THREE_SPECIFIER = /(?:^|\/)three(?:[/.]|$)/;
const MODULE_SPECIFIER = /\b(?:import|export)\b(?:[^;'"`]*?\bfrom)?\s*(['"`])([^'"`\n]+)\1/g;

/** [{ file, rule, text }] for every import of three.js, and every string or template literal with the lowercase `webgl`, outside src/fx/particles.js. */
function threeUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === THREE_FILE) continue;
    const code = stripComments(text);
    for (const m of code.matchAll(MODULE_SPECIFIER)) {
      if (THREE_SPECIFIER.test(m[2])) found.push({ file, rule: 'three import', text: m[2] });
    }
    for (const lit of literalTexts(code)) {
      if (lit.includes('webgl')) found.push({ file, rule: 'webgl literal', text: lit });
    }
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// v1.3.5 (brief item 15): the pointer rule, one pointer engine.

/** The one file that may name the move, touch and HTML5 drag events, or call `scrollBy` (v1.3.5). */
const POINTER_FILE = 'src/ui/pointer-drag.js';
/** v1.6.0 (item 7): the one other file that may name `pointermove`, and only that: the theme editor's shadow picker, on its own svg. */
const SHADOW_FILE = 'src/ui/settings/shadow-picker.js';
/** A literal whose whole text is one of these names an event or an attribute that only the engine may use. */
const POINTER_TEXTS = new Set(['pointermove', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'dragstart', 'dragenter', 'dragover', 'dragleave', 'dragend', 'draggable']);

/** [{ file, rule, text }] for every literal, `.scrollBy(` call or `.draggable` property of src/ outside the engine. */
function dragUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === POINTER_FILE) continue;
    const code = stripComments(text);
    for (const lit of literalTexts(code)) {
      if (POINTER_TEXTS.has(lit) && !(lit === 'pointermove' && file === SHADOW_FILE)) found.push({ file, rule: 'literal', text: lit });
    }
    for (const m of code.matchAll(/\.\s*scrollBy\s*\(|\[\s*(['"`])scrollBy\1\s*\]\s*\(/g)) found.push({ file, rule: 'scrollBy', text: m[0] });
    for (const m of code.matchAll(/\.\s*draggable\b/g)) found.push({ file, rule: 'draggable property', text: m[0] });
  }
  return found;
}

describe('pointer: only src/ui/pointer-drag.js names the move, touch and HTML5 drag events or calls scrollBy (v1.3.5, brief item 15; one exception, v1.6.0)', () => {
  test('the real tree: no other file does', () => {
    assert.deepEqual(dragUses(readSources()), []);
  });

  test("the real tree: the engine file exists and holds 'pointermove' (the rule is not vacuous)", () => {
    const sources = readSources();
    assert.ok(Object.hasOwn(sources, POINTER_FILE), POINTER_FILE);
    const texts = literalTexts(stripComments(sources[POINTER_FILE]));
    for (const name of ['pointermove', 'dragstart']) assert.ok(texts.includes(name), `${POINTER_FILE} holds '${name}'`);
    assert.ok(/\.scrollBy\s*\(/.test(stripComments(sources[POINTER_FILE])), `${POINTER_FILE} calls scrollBy`);
    // and the rule sees it: the same text anywhere else is found
    assert.equal(dragUses({ 'src/ui/elsewhere.js': sources[POINTER_FILE] }).length > 0, true);
  });

  test("planted: the engine file's own names pass, every other file's fail", () => {
    const code = "el.addEventListener('pointermove', f); window.scrollBy(0, 5); el.draggable = true;";
    assert.deepEqual(dragUses({ [POINTER_FILE]: code }), []);
    assert.deepEqual(dragUses({ 'src/ui/x.js': "el.addEventListener('pointermove', f);" }), [{ file: 'src/ui/x.js', rule: 'literal', text: 'pointermove' }]);
    assert.equal(dragUses({ 'src/main.js': "el.addEventListener('pointermove', f);" }).length, 1);
    assert.equal(dragUses({ 'src/ui/settings/x.js': 'el.addEventListener("pointermove", f);' }).length, 1);
  });

  test('planted: each forbidden event name fails as a string and as a template literal', () => {
    for (const name of [...POINTER_TEXTS]) {
      assert.deepEqual(dragUses({ 'src/ui/x.js': `a.addEventListener('${name}', f);` }).map((u) => u.text), [name], name);
      assert.deepEqual(dragUses({ 'src/ui/x.js': `a.addEventListener(\`${name}\`, f);` }).map((u) => u.text), [name], `${name} (template)`);
      assert.deepEqual(dragUses({ 'src/core/x.js': `a.addEventListener("${name}", f);` }).map((u) => u.text), [name], `${name} (double quotes)`);
    }
  });

  test('planted: the draggable attribute and property, and a scrollBy call, fail', () => {
    assert.deepEqual(dragUses({ 'src/ui/x.js': 'el.draggable = true;' }).map((u) => u.rule), ['draggable property']);
    assert.deepEqual(dragUses({ 'src/ui/x.js': "el.setAttribute('draggable', 'true');" }).map((u) => u.rule), ['literal']);
    assert.deepEqual(dragUses({ 'src/ui/x.js': 'window.scrollBy(0, 5);' }).map((u) => u.rule), ['scrollBy']);
    assert.deepEqual(dragUses({ 'src/ui/x.js': 'box\n  .scrollBy({ top: 5 });' }).map((u) => u.rule), ['scrollBy']);
    assert.deepEqual(dragUses({ 'src/ui/x.js': "win['scrollBy'](0, 5);" }).map((u) => u.rule), ['scrollBy']);
    assert.deepEqual(dragUses({ 'src/ui/x.js': 'win?.scrollBy(0, 5);' }).map((u) => u.rule), ['scrollBy']);
  });

  test("the real tree: the shadow picker exists and holds 'pointermove' (the v1.6.0 exception is not vacuous)", () => {
    const sources = readSources();
    assert.ok(Object.hasOwn(sources, SHADOW_FILE), SHADOW_FILE);
    assert.ok(literalTexts(stripComments(sources[SHADOW_FILE])).includes('pointermove'), `${SHADOW_FILE} holds 'pointermove'`);
    // and the rule sees it: the same file under another name is found
    assert.deepEqual(dragUses({ 'src/ui/elsewhere.js': sources[SHADOW_FILE] }).map((u) => u.text), ['pointermove']);
  });

  test("planted: the shadow picker's exception is 'pointermove' in that one file and nothing else (v1.6.0)", () => {
    const move = "svg.addEventListener('pointermove', f);";
    assert.deepEqual(dragUses({ [SHADOW_FILE]: move }), []);
    for (const file of ['src/ui/settings/theme-editor.js', 'src/ui/settings/appearance.js', 'src/ui/shadow-picker.js']) {
      assert.deepEqual(dragUses({ [file]: move }), [{ file, rule: 'literal', text: 'pointermove' }], file);
    }
    assert.deepEqual(dragUses({ [SHADOW_FILE]: "svg.addEventListener('touchmove', f);" }), [{ file: SHADOW_FILE, rule: 'literal', text: 'touchmove' }]);
    for (const name of [...POINTER_TEXTS].filter((n) => n !== 'pointermove')) {
      assert.deepEqual(dragUses({ [SHADOW_FILE]: `a.addEventListener('${name}', f);` }).map((u) => u.text), [name], name);
    }
    assert.deepEqual(dragUses({ [SHADOW_FILE]: 'window.scrollBy(0, 5); el.draggable = true;' }).map((u) => u.rule), ['scrollBy', 'draggable property']);
  });

  test('planted: the pointer events the menus and the range use, a comment, an identifier, other texts and `drop` pass', () => {
    assert.deepEqual(dragUses({ 'src/ui/x.js': "a.addEventListener('pointerdown', f); a.addEventListener('pointerup', f); a.addEventListener('pointercancel', f);" }), []);
    assert.deepEqual(dragUses({ 'src/ui/x.js': "// pointermove, touchstart and dragstart are the engine's\n/* el.draggable = true; window.scrollBy(0, 5) */ const a = 1;" }), []);
    assert.deepEqual(dragUses({ 'src/ui/x.js': 'const onPointerMove = 1; const dragStart = 2; const scrollByStep = 3; const draggableCount = 4; window.scrollTo(0, 5);' }), []);
    assert.deepEqual(dragUses({ 'src/ui/x.js': "const t = 'Drag to reorder'; const u = 'dropped'; const v = 'drop'; if (reason === 'drop') {}" }), []);
    assert.deepEqual(dragUses({ 'src/ui/x.js': "const t = 'pointermove events'; const u = 'a dragstart';" }), [], 'only a whole text counts');
  });
});

describe('the source tree is what the greps read', () => {
  const sources = readSources();

  test('src/ holds the modules of this version, adapters.js, ids.js, store.js, io.js, themeschema.js and storage.js among them (v1.3.3 adds nine files and whatsnew.js; v1.3.4 adds src/fx/particles.js, src/fx/control.js and src/ui/settings/particles.js; v1.3.5 adds src/ui/pointer-drag.js)', () => {
    const files = Object.keys(sources);
    const expected = [ADAPTERS, IDS, 'src/core/schema.js', 'src/core/bus.js', 'src/core/semver.js', DB, 'src/core/blobs.js', REFS, 'src/core/backups.js', STORE,
      MIGRATE, INLINE, UNDO, IO, THEMESCHEMA, STORAGE_INFO, 'src/ui/raster.js',
      'src/core/whatsnew.js', 'src/theme/presets.js', 'src/theme/engine.js', 'src/ui/tabs.js', 'src/ui/project-md.js', 'src/ui/firstload.js',
      'src/ui/settings/dialog.js', 'src/ui/settings/appearance.js', 'src/ui/settings/about.js',
      'src/fx/particles.js', 'src/fx/control.js', 'src/ui/settings/particles.js', 'src/ui/pointer-drag.js', BOOT];
    for (const f of expected) assert.ok(files.includes(f), f);
  });

  test('stripComments reads every file of src/ (a string or template it could not close would throw)', () => {
    for (const [file, text] of Object.entries(sources)) assert.doesNotThrow(() => stripComments(text), file);
  });
});

// ---------- The boot script, the choice and the navigation rules (v1.3.9, item 13) ----------

/** The problems of the names found under src/boot/ (any extension): exactly `src/boot/classic.js`. */
function bootFileProblems(names) {
  const sorted = [...names].sort();
  return sorted.length === 1 && sorted[0] === BOOT ? [] : [`src/boot/ holds ${JSON.stringify(sorted)}, expected only ${BOOT}`];
}

/** Every file path under `dir`, relative to the repository's src/ as `src/<path>`, of any extension (a missing folder is empty). */
function filesUnder(dir, prefix) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) out.push(...filesUnder(path.join(dir, entry.name), `${prefix}/${entry.name}`));
    else out.push(`${prefix}/${entry.name}`);
  }
  return out;
}

/** [{ file, rule }]: an import or export in the boot script (it is a plain script), and any other file importing a path through a `boot/` folder. */
function bootModuleUses(sources) {
  const found = [];
  const specifier = /\bfrom\s*(['"`])([^'"`]*)\1|\bimport\s*\(?\s*(['"`])([^'"`]*)\3/g;
  for (const [file, text] of Object.entries(sources)) {
    const code = stripComments(text);
    if (file === BOOT) {
      if (/\b(?:import|export)\b/.test(code)) found.push({ file, rule: 'the boot script is not a module' });
      continue;
    }
    for (let m = specifier.exec(code); m !== null; m = specifier.exec(code)) {
      if (/(?:^|\/)boot\//.test(m[2] ?? m[4])) found.push({ file, rule: 'imports from src/boot/' });
    }
  }
  return found;
}

const CHOICE_KEY = /\bKEYS\s*(?:\.\s*classic\b|\[\s*(['"`])classic\1\s*\])|(['"`])mp\.classic\2/;
/** [{ file, text }] for every `.set(` or `.remove(` call outside about.js whose arguments name the version choice. */
function choiceWrites(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === ABOUT) continue;
    const code = stripComments(text);
    const re = /\.(?:set|remove)\s*\(/g;
    for (let m = re.exec(code); m !== null; m = re.exec(code)) {
      const args = argumentText(code, m.index + m[0].length - 1);
      if (CHOICE_KEY.test(args)) found.push({ file, text: m[0] + args });
    }
  }
  return found;
}

/** The problems of about.js' own writes of the choice: exactly one `.set(` of it, with the literal '1', and one `.remove(` (a missing text is a problem). */
function aboutChoiceProblems(about) {
  if (typeof about !== 'string') return ['about.js is missing'];
  const code = stripComments(about);
  const calls = { set: [], remove: [] };
  const re = /\.(set|remove)\s*\(/g;
  for (let m = re.exec(code); m !== null; m = re.exec(code)) {
    const args = argumentText(code, m.index + m[0].length - 1);
    if (CHOICE_KEY.test(args)) calls[m[1]].push(args.trim());
  }
  const problems = [];
  if (calls.set.length !== 1) problems.push(`${calls.set.length} .set( calls of the choice, expected exactly 1`);
  else if (!/^(?:KEYS\s*\.\s*classic|'mp\.classic')\s*,\s*'1'$/.test(calls.set[0])) problems.push(`the .set( of the choice does not write the literal '1': ${calls.set[0]}`);
  if (calls.remove.length !== 1) problems.push(`${calls.remove.length} .remove( calls of the choice, expected exactly 1`);
  return problems;
}

const NAVIGATION = [
  ['location.replace', /\blocation\s*(?:\.\s*replace\s*\(|\[\s*(['"`])replace\1\s*\]\s*\()/],
  ['location.assign', /\blocation\s*(?:\.\s*assign\s*\(|\[\s*(['"`])assign\1\s*\]\s*\()/],
  ['location.href assignment', /\blocation\s*(?:\.\s*href|\[\s*(['"`])href\1\s*\])\s*(?:[-+*/%&|^]|&&|\|\||\?\?|\*\*|<<|>>>?)?=(?![=>])/],
  ['window.location assignment', /\b(?:window|self|top|parent|globalThis|document)\s*\.\s*location\s*(?:[-+*/%&|^]|&&|\|\||\?\?|\*\*|<<|>>>?)?=(?![=>])/],
  ['bare location assignment', /(?<![\w$.])location\s*(?:[-+*/%&|^]|&&|\|\||\?\?|\*\*|<<|>>>?)?=(?![=>])/],
  ['window.open', /\b(?:window|self|top|parent|globalThis)\s*(?:\.\s*open\s*\(|\[\s*(['"`])open\1\s*\]\s*\()/],
];
/** The boot script's one navigation. */
const BOOT_NAVIGATION = /\blocation\s*\.\s*replace\s*\(\s*'v1\/'\s*\)/g;

/** [{ file, rule }] for every navigation outside src/boot/classic.js, and in it every one but its single `location.replace('v1/')` (exactly one is a problem otherwise). */
function navigationUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    let code = stripComments(text);
    if (file === BOOT) {
      const n = (code.match(BOOT_NAVIGATION) ?? []).length;
      if (n !== 1) found.push({ file, rule: `${n} calls of the one navigation (replace to v1/), expected exactly 1` });
      code = code.replace(BOOT_NAVIGATION, (m) => ' '.repeat(m.length));
    }
    for (const [rule, re] of NAVIGATION) if (re.test(code)) found.push({ file, rule });
  }
  return found;
}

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

describe('the boot script is the storage rule\'s one named exception (v1.3.9, item 13a)', () => {
  const real = readSources();

  test('the real tree: src/boot/ holds exactly classic.js, and the boot script is not a module and nothing imports it', () => {
    assert.deepEqual(bootFileProblems(filesUnder(path.join(SRC, 'boot'), 'src/boot')), []);
    assert.deepEqual(bootModuleUses(real), []);
  });

  test('the boot script reads localStorage (the rule is not vacuous) and passes the storage rule only through its one getItem', () => {
    assert.match(stripComments(real[BOOT]), /\blocalStorage\s*\.\s*getItem\s*\(\s*'mp\.classic'\s*\)/);
    assert.deepEqual(storageUses({ [BOOT]: real[BOOT] }), []);
  });

  test('planted: in the boot script a setItem, a removeItem, another key, a bracket spelling, sessionStorage and indexedDB each fail', () => {
    const plant = (text) => storageUses({ [BOOT]: text }).map((u) => u.rule);
    assert.deepEqual(plant("localStorage.getItem('mp.classic');"), []);
    assert.deepEqual(plant("localStorage . getItem( 'mp.classic' ) === '1';"), []);
    assert.deepEqual(plant("// localStorage.setItem('x', 'y')\n/* sessionStorage */"), []);
    assert.deepEqual(plant("localStorage.getItem('mp.classic'); localStorage.setItem('mp.classic', '1');"), ['localStorage']);
    assert.deepEqual(plant("localStorage.removeItem('mp.classic');"), ['localStorage']);
    assert.deepEqual(plant("localStorage.getItem('hw.tasks');"), ['localStorage']);
    assert.deepEqual(plant("localStorage.getItem('mp.classic'); localStorage.getItem('mp.settings');"), ['localStorage']);
    assert.deepEqual(plant("localStorage['getItem']('mp.classic');"), ['localStorage']);
    assert.deepEqual(plant("const k = 'mp.classic'; localStorage.getItem(k);"), ['localStorage']);
    assert.deepEqual(plant("localStorage.getItem('mp.classic'); sessionStorage.getItem('x');"), ['sessionStorage']);
    assert.deepEqual(plant("localStorage.getItem('mp.classic'); indexedDB.open('a');"), ['indexedDB']);
  });

  // v1.7.2, item 1.
  test("the boot script's guard: its three calls with the literal key pass; another key, a constant, another method, another value and another file fail", () => {
    const code = stripComments(real[BOOT]);
    for (const method of ['getItem', 'setItem', 'removeItem']) assert.match(code, new RegExp(`\\bsessionStorage\\.${method}\\('mp\\.bootReload'`), 'the exception is in use');
    const plant = (text, file = BOOT) => storageUses({ [file]: text }).map((u) => u.rule);
    const allowed = "if (sessionStorage.getItem('mp.bootReload') === null) sessionStorage.setItem('mp.bootReload', '1'); else sessionStorage.removeItem('mp.bootReload');";
    assert.deepEqual(plant(allowed), []);
    for (const text of [
      "sessionStorage.getItem('mp.other');", "sessionStorage.setItem('mp.bootReload2', '1');", "const GUARD = 'mp.bootReload'; sessionStorage.getItem(GUARD);",
      "sessionStorage.setItem('mp.bootReload', String(Date.now()));", 'sessionStorage.clear();', "sessionStorage['getItem']('mp.bootReload');", 'const s = sessionStorage;',
      "localStorage.getItem('mp.bootReload');",
    ]) assert.equal(plant(`${allowed} ${text}`).length, 1, text);
    for (const file of ['src/main.js', 'src/net/worker.js', 'src/boot/other.js']) assert.deepEqual(plant(allowed, file), ['sessionStorage'], file);
  });

  test('planted: the exception is that one file only: the same getItem in any other file, another file of src/boot/ included, fails', () => {
    const rules = (file) => storageUses({ [file]: "localStorage.getItem('mp.classic');" }).map((u) => u.file);
    assert.deepEqual(rules('src/boot/other.js'), ['src/boot/other.js']);
    assert.deepEqual(rules('src/boot/classic.mjs'), ['src/boot/classic.mjs']);
    assert.deepEqual(rules('src/main.js'), ['src/main.js']);
    assert.deepEqual(rules('src/ui/settings/about.js'), ['src/ui/settings/about.js']);
  });

  test('planted: a second file under src/boot/ fails, and so does an import in the boot script or an import of it', () => {
    assert.deepEqual(bootFileProblems([BOOT]), []);
    assert.equal(bootFileProblems([BOOT, 'src/boot/other.js']).length, 1);
    assert.equal(bootFileProblems([BOOT, 'src/boot/notes.md']).length, 1);
    assert.equal(bootFileProblems([]).length, 1);
    assert.equal(bootFileProblems(['src/boot/other.js']).length, 1);
    assert.deepEqual(bootModuleUses({ [BOOT]: "import { x } from '../core/schema.js';" }).map((u) => u.file), [BOOT]);
    assert.deepEqual(bootModuleUses({ [BOOT]: "export const x = 1;" }).map((u) => u.file), [BOOT]);
    assert.deepEqual(bootModuleUses({ [BOOT]: "const m = import('./x.js');" }).map((u) => u.file), [BOOT]);
    assert.deepEqual(bootModuleUses({ 'src/main.js': "import { x } from './boot/classic.js';" }).map((u) => u.file), ['src/main.js']);
    assert.deepEqual(bootModuleUses({ 'src/ui/x.js': "import './../boot/classic.js';" }).map((u) => u.file), ['src/ui/x.js']);
    assert.deepEqual(bootModuleUses({ 'src/ui/x.js': "const m = await import(`../boot/classic.js`);" }).map((u) => u.file), ['src/ui/x.js']);
    assert.deepEqual(bootModuleUses({ BOOT_: '' }), []);
    assert.deepEqual(bootModuleUses({ 'src/main.js': "import { x } from './core/boot.js'; import { y } from './ui/reboot/x.js'; // from './boot/x.js'" }), []);
    assert.deepEqual(bootModuleUses({ [BOOT]: '// import and export are words here\n(function () {})();' }), []);
  });
});

describe('the choice rule: only about.js writes mp.classic, and writes the literal \'1\' (v1.3.9, item 13b)', () => {
  const real = readSources();

  test('no other file of src/ has a .set( or .remove( call naming the choice', () => {
    assert.deepEqual(choiceWrites(real), []);
  });

  test('about.js is checked when it holds the writes: one .set( with the literal \'1\' and one .remove(', () => {
    assert.deepEqual(aboutChoiceProblems(real[ABOUT]), []);
    assert.match(stripComments(real[ABOUT]), /\.set\(\s*KEYS\.classic\s*,\s*'1'\s*\)/);
    assert.match(stripComments(real[ABOUT]), /\.remove\(\s*KEYS\.classic\s*\)/);
  });

  test('planted: every spelling in every directory of src/ fails, comments, reads and about.js itself pass', () => {
    const plant = (text, file = 'src/core/store.js') => choiceWrites({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant("local.set(KEYS.classic, '1');"), ['src/core/store.js']);
    assert.deepEqual(plant('local.remove(KEYS.classic);', 'src/ui/settings/data.js'), ['src/ui/settings/data.js']);
    assert.deepEqual(plant("env.local.set('mp.classic', '1');", 'src/ui/x.js'), ['src/ui/x.js']);
    assert.deepEqual(plant('adapters.local.remove("mp.classic");', 'src/main.js'), ['src/main.js']);
    assert.deepEqual(plant("local.set(KEYS['classic'], '1');", 'src/fx/control.js'), ['src/fx/control.js']);
    assert.deepEqual(plant('local.set(\n  KEYS.classic,\n  value);', 'src/theme/engine.js'), ['src/theme/engine.js']);
    assert.deepEqual(plant("local.set(wrap(KEYS.classic), '1');", 'src/ui/settings/particles.js'), ['src/ui/settings/particles.js']);
    assert.deepEqual(plant("local.set(KEYS.classic, '1');", 'src/boot/classic.js'), ['src/boot/classic.js']);
    assert.deepEqual(plant("// local.set(KEYS.classic, '1')\n/* local.remove(KEYS.classic) */"), []);
    assert.deepEqual(plant('const raw = local.get(KEYS.classic); local.set(KEYS.tasks, raw);'), []);
    assert.deepEqual(plant("local.set(KEYS.classic, '1');", ABOUT), []);
    assert.deepEqual(plant("const a = KEYS.classic; map.set('classic', 1);"), []);
  });

  test('planted: about.js with a second .set(, a non-literal value, a value other than \'1\' or no .remove( fails', () => {
    const ok = "local.set(KEYS.classic, '1'); local.remove(KEYS.classic);";
    assert.deepEqual(aboutChoiceProblems(ok), []);
    assert.deepEqual(aboutChoiceProblems("local.set('mp.classic', '1'); local.remove('mp.classic');"), []);
    assert.equal(aboutChoiceProblems(`${ok} local.set(KEYS.classic, '1');`).length, 1);
    assert.equal(aboutChoiceProblems("local.set(KEYS.classic, value); local.remove(KEYS.classic);").length, 1);
    assert.equal(aboutChoiceProblems("local.set(KEYS.classic, 'true'); local.remove(KEYS.classic);").length, 1);
    assert.equal(aboutChoiceProblems("local.set(KEYS.classic, '0'); local.remove(KEYS.classic);").length, 1);
    assert.equal(aboutChoiceProblems("local.set(KEYS.classic, '1');").length, 1);
    assert.equal(aboutChoiceProblems('local.remove(KEYS.classic);').length, 1);
    assert.equal(aboutChoiceProblems(undefined).length, 1);
    assert.deepEqual(aboutChoiceProblems(`// local.set(KEYS.classic, 'x')\n${ok}`), []);
  });
});

describe('the navigation rule: only the boot script navigates, once, to v1/ (v1.3.9, item 13c)', () => {
  const real = readSources();
  const at = (...parts) => parts.join('.'); // planted calls are built, so specs-grep.test.js does not read them as navigation of this file

  test('the real tree: nothing in src/ navigates but the boot script\'s one replace to v1/', () => {
    assert.deepEqual(navigationUses(real), []);
    assert.match(stripComments(real[BOOT]), /\blocation\.replace\('v1\/'\)/);
  });

  test('location.reload( stays allowed (main.js and preview-banner.js call it) and the task field `location` of schema.js is not a match', () => {
    assert.match(stripComments(real['src/main.js']), /\blocation\.reload\(\)/);
    assert.match(stripComments(real['src/core/schema.js']), /\blocation: field\(/);
    assert.deepEqual(navigationUses({ 'src/main.js': 'location.reload();', 'src/ui/preview-banner.js': 'doc.defaultView.location.reload();' }), []);
    assert.deepEqual(navigationUses({ 'src/core/schema.js': "location: field(isString, ''), const REMOVABLE = ['location'];" }), []);
    assert.deepEqual(navigationUses({ 'src/core/schema.js': "item.location = 'x'; if (a.location === b.location) {} const { location } = item;" }), []);
  });

  test('planted: each navigation fails outside the boot script, in a ui file as in a core file', () => {
    const plant = (text, file = 'src/ui/x.js') => navigationUses({ [file]: text }).map((u) => u.rule);
    assert.deepEqual(plant(`${at('location', 'replace')}('v1/');`), ['location.replace']);
    assert.deepEqual(plant(`${at('window', 'location', 'replace')}(x);`, 'src/core/x.js'), ['location.replace']);
    assert.deepEqual(plant(`${at('location', 'assign')}(x);`), ['location.assign']);
    assert.deepEqual(plant(`${at('location', 'href')} = '/v1/';`, 'src/ui/settings/about.js'), ['location.href assignment']);
    assert.deepEqual(plant(`${at('window', 'location', 'href')} = x;`), ['location.href assignment']);
    assert.deepEqual(plant(`${at('doc', 'defaultView', 'location', 'href')} += x;`), ['location.href assignment']);
    assert.deepEqual(plant(`${at('window', 'location')} = '/v1/';`), ['window.location assignment']);
    assert.deepEqual(plant(`${at('globalThis', 'location')} = x;`), ['window.location assignment']);
    const bare = 'location'; // built, as the other planted calls are
    assert.deepEqual(plant(`${bare} = '/v1/';`), ['bare location assignment']);
    assert.deepEqual(plant(`${bare}\n  = '/v1/';`), ['bare location assignment']);
    assert.deepEqual(plant(`${at('window', 'open')}('/v1/', '_blank');`), ['window.open']);
    assert.deepEqual(plant("self['open']('/v1/');"), ['window.open']);
    assert.deepEqual(plant(`location['replace'](x);`), ['location.replace']);
    assert.deepEqual(plant(`location['href'] = x;`), ['location.href assignment']);
  });

  test('planted: comments, comparisons, method calls named open, a variable named location and strings pass', () => {
    const plant = (text, file = 'src/ui/x.js') => navigationUses({ [file]: text }).map((u) => u.rule);
    assert.deepEqual(plant(`// ${at('location', 'replace')}('x'); ${at('window', 'open')}(1)\n/* ${at('location', 'href')} = 2 */`), []);
    assert.deepEqual(plant(`if (${at('location', 'href')} === x) {} if (${at('location', 'href')} !== y) {}`), []);
    assert.deepEqual(plant('const db = factory.open(name, 1); dialog.open(); this.open(); el.open = true; if (location === x) {}'), []);
    assert.deepEqual(plant('const reopen = 1; reopen(); const isopen = 2;'), []);
    assert.deepEqual(plant('const href = location.reload;'), []);
  });

  test('planted: the boot script holds exactly one replace to v1/, and nothing else navigates there', () => {
    const plant = (text) => navigationUses({ [BOOT]: text }).map((u) => u.rule);
    const one = `${at('location', 'replace')}('v1/');`;
    assert.deepEqual(plant(one), []);
    assert.deepEqual(plant(`if (a) { ${one} }`), []);
    assert.deepEqual(plant(`${at('location', 'replace')}(x);`).length, 2, 'a replace of a variable is not the one call and is a navigation');
    assert.deepEqual(plant(`const target = 'v1/'; ${at('location', 'replace')}(target);`).length, 2);
    assert.deepEqual(plant(`${at('location', 'replace')}('/v1/');`).length, 2);
    assert.deepEqual(plant(`${at('location', 'replace')}('v1/?x=1');`).length, 2);
    assert.deepEqual(plant(`${one} ${one}`).length, 1, 'two calls are a problem');
    assert.deepEqual(plant(`${one} ${at('location', 'href')} = '/v1/';`), ['location.href assignment']);
    assert.deepEqual(plant(`${one} ${at('location', 'assign')}('v1/');`), ['location.assign']);
    assert.deepEqual(plant(`${one} ${at('window', 'open')}('v1/');`), ['window.open']);
    assert.equal(plant('').length, 1, 'no navigation at all is a problem too');
    assert.deepEqual(plant(`// ${one}`).length, 1, 'a comment is not the call');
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

describe('the open: adapters.js opens the files database only with the literal 1, and deletes only mpPreview (v1.3.8 changes this on purpose)', () => {
  test('adapters.js holds exactly one <identifier>.open(<identifier>, 1), exactly one deleteDatabase( of PREVIEW_DB and the only databases( call', () => {
    assert.deepEqual(openProblems(readSources()[ADAPTERS]), []);
  });

  test('no other file of src/ has a deleteDatabase or a databases( call', () => {
    assert.deepEqual(databaseCalls(readSources()), []);
  });

  test('planted sources: a variable version, a second versioned open, a second or another deleteDatabase, a second databases( and a missing open fail; a comment about them does not', () => {
    const base = 'const r = factory.open(name, 1); f.deleteDatabase(PREVIEW_DB); const l = f.databases();';
    assert.deepEqual(openProblems(base), []);
    assert.deepEqual(openProblems(`${base} // factory.open(name, version) and f.deleteDatabase(FILES_DB) and x.databases()\n/* x.open(a, 2) */`), []);
    assert.deepEqual(openProblems(`${base} const o = idb.open(PREVIEW_DB, { timeoutMs, create: false });`), [], 'the preview copy adapter opens through createIdbAdapter with an options object');
    assert.equal(openProblems(base.replace('open(name, 1)', 'open(name, version)')).length, 2, 'a variable version is not the versioned open and has no options object');
    assert.equal(openProblems(base.replace('open(name, 1)', 'open(name, 2)')).length, 2);
    assert.equal(openProblems(base.replace('factory.open(name, 1);', 'factory.open(name);')).length, 2);
    assert.equal(openProblems(`${base} const q = factory.open(other, 1);`).length, 1, 'a second versioned open');
    assert.equal(openProblems(`${base} const q = f.open(a, v);`).length, 1, 'an open with a variable second argument');
    assert.equal(openProblems(`${base} f.deleteDatabase(PREVIEW_DB);`).length, 1, 'a second deleteDatabase');
    assert.equal(openProblems(base.replace('deleteDatabase(PREVIEW_DB)', 'deleteDatabase(FILES_DB)')).length, 1, 'a deleteDatabase of another database');
    assert.equal(openProblems(base.replace('deleteDatabase(PREVIEW_DB)', "deleteDatabase('mpPreview')")).length, 1, 'the argument is the constant, not a literal');
    assert.equal(openProblems(base.replace('f.deleteDatabase(PREVIEW_DB);', '')).length, 1, 'no deleteDatabase at all');
    assert.equal(openProblems(`${base} const m = f.databases();`).length, 1, 'a second databases(');
    assert.equal(openProblems(base.replace('const l = f.databases();', '')).length, 1, 'no databases( at all');
    assert.equal(openProblems('const nothing = 1;').length, 3);
  });

  test('planted sources: a deleteDatabase or a databases( in db.js or a ui file fails; a comment passes', () => {
    assert.deepEqual(databaseCalls({ [DB]: 'f.deleteDatabase(PREVIEW_DB);' }), [{ file: DB, rule: 'deleteDatabase' }]);
    assert.deepEqual(databaseCalls({ [DB]: 'f.deleteDatabase(name);' }), [{ file: DB, rule: 'deleteDatabase' }]);
    assert.deepEqual(databaseCalls({ [DB]: 'const l = await indexedDB.databases();' }), [{ file: DB, rule: 'databases(' }]);
    assert.deepEqual(databaseCalls({ 'src/ui/x.js': 'x.databases ();' }), [{ file: 'src/ui/x.js', rule: 'databases(' }]);
    assert.deepEqual(databaseCalls({ [DB]: '// f.deleteDatabase(x) and x.databases()\n/* deleteDatabase */ const databases = 1;' }), []);
    assert.deepEqual(databaseCalls({ [ADAPTERS]: 'f.deleteDatabase(PREVIEW_DB); f.databases();' }), [], 'adapters.js is judged by openProblems');
  });
});

describe('the preview copy adapter: built once in src/main.js, removed only inside mp.preview in previewcopy.js (v1.3.8, item 6)', () => {
  const LOCKED = "await adapters.locks.request(LOCK_PREVIEW, { ifAvailable: true }, async (lock) => { if (lock === null) return 1; await copyAdapter.remove(); });";

  test('the real tree passes, and adapters.js defines createPreviewCopyAdapter and previewcopy.js removes (the rules are not vacuous)', () => {
    const sources = readSources();
    assert.deepEqual(copyAdapterUses(sources), []);
    assert.match(stripComments(sources[ADAPTERS]), /\bfunction\s+createPreviewCopyAdapter\s*\(/);
    assert.match(stripComments(sources[PREVIEWCOPY]), /\bcopyAdapter\s*\.\s*remove\s*\(/);
    assert.match(stripComments(sources[PREVIEWCOPY]), /\.request\s*\(\s*LOCK_PREVIEW\s*,\s*\{\s*ifAvailable\s*:\s*true\s*\}/);
  });

  test('planted: a second construction in src/ui/ or in main.js fails; the one in main.js passes (the definition in adapters.js never counts)', () => {
    assert.deepEqual(copyAdapterUses({ [MAIN]: 'const copyAdapter = createPreviewCopyAdapter();' }), []);
    assert.deepEqual(copyAdapterUses({ [ADAPTERS]: 'export function createPreviewCopyAdapter({ factory } = {}) { return 1; }' }), []);
    assert.deepEqual(copyAdapterUses({ 'src/ui/settings/data.js': 'const c = createPreviewCopyAdapter();' }).map((u) => u.rule), ['createPreviewCopyAdapter( outside src/main.js']);
    assert.deepEqual(copyAdapterUses({ [MAIN]: 'const a = createPreviewCopyAdapter(); const b = createPreviewCopyAdapter();' }).map((u) => u.rule), ['createPreviewCopyAdapter( more than once in src/main.js']);
    assert.equal(copyAdapterUses({ [MAIN]: 'const copy = createPreviewCopy({ adapters });' }).length, 1, 'main.js builds the copy but not its adapter');
    assert.deepEqual(copyAdapterUses({ [MAIN]: 'const copyAdapter = createPreviewCopyAdapter(); const copy = createPreviewCopy({ copyAdapter });' }), []);
  });

  test('planted: a remove outside previewcopy.js, before the request, a second one, or by bracket, rename or destructuring, fails; the real shape passes', () => {
    assert.deepEqual(copyAdapterUses({ [PREVIEWCOPY]: LOCKED }), []);
    assert.deepEqual(copyAdapterUses({ [PREVIEWCOPY]: `await copyAdapter.remove(); ${LOCKED.replace('await copyAdapter.remove();', '')}` }).map((u) => u.rule),
      ['copy adapter remove outside the locks.request(LOCK_PREVIEW, { ifAvailable: true }, ...) callback']);
    assert.equal(copyAdapterUses({ [PREVIEWCOPY]: `${LOCKED} await copyAdapter.remove();` }).length, 1, 'a second remove');
    assert.equal(copyAdapterUses({ [PREVIEWCOPY]: LOCKED.replace('{ ifAvailable: true }', '{}') }).length, 1, 'a request without ifAvailable is not the one');
    assert.equal(copyAdapterUses({ [PREVIEWCOPY]: LOCKED.replace('LOCK_PREVIEW', 'LOCK_TASKS') }).length, 1, 'another lock is not the one');
    assert.deepEqual(copyAdapterUses({ 'src/ui/settings/data.js': 'await copyAdapter.remove();' }).map((u) => u.rule), ['copy adapter remove outside src/core/previewcopy.js']);
    assert.equal(copyAdapterUses({ 'src/ui/x.js': "await copyAdapter['remove']();" }).length, 1);
    assert.equal(copyAdapterUses({ 'src/ui/x.js': 'const go = copyAdapter.remove; go();' }).length, 1);
    assert.equal(copyAdapterUses({ 'src/ui/x.js': 'const { remove } = copyAdapter; remove();' }).length, 1);
    const renamed = { [MAIN]: 'const gone = createPreviewCopyAdapter();', 'src/ui/x.js': 'await gone.remove();' };
    assert.deepEqual(copyAdapterUses(renamed).map((u) => u.file), ['src/ui/x.js'], 'a name assigned from createPreviewCopyAdapter( is the copy adapter too');
    assert.deepEqual(copyAdapterUses({ 'src/ui/x.js': 'local.remove(key); store.remove(id); copyAdapterX.remove(1);\n// copyAdapter.remove()' }), [], 'other removes and comments pass');
    assert.deepEqual(copyAdapterUses({ [PREVIEWCOPY]: '// copyAdapter.remove() inside the lock only\nconst x = 1;' }).map((u) => u.rule), ['0 copy adapter remove calls, expected exactly 1']);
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

describe('reminder keys: only core/reminders.js writes mp.reminders and mp.reminders.device, and names the device key (v1.8.2)', () => {
  test('no other file of src/ writes or removes one, or names the device key', () => {
    const sources = readSources();
    assert.deepEqual(reminderKeyWrites(sources), []);
    assert.deepEqual(deviceKeyNames(sources), []);
  });

  test('core/reminders.js itself writes both and removes the device (the rule is not vacuous)', () => {
    const calls = writeCalls(stripComments(readSources()[REMINDERS])).filter((c) => REMINDER_KEY_ARGS.test(c.args)).map((c) => c.text + c.args);
    assert.ok(calls.some((c) => c.startsWith('.set(KEYS.reminders,')), JSON.stringify(calls));
    assert.ok(calls.some((c) => c.startsWith('.set(KEYS.remindersDevice,')), JSON.stringify(calls));
    assert.ok(calls.some((c) => c.startsWith('.remove(KEYS.remindersDevice')), JSON.stringify(calls));
  });

  test('planted sources: every spelling of a write fails, a read, a comment, the lock name and core/reminders.js pass', () => {
    for (const code of [
      "local.set(KEYS.reminders, x);", "local.set('mp.reminders', x);", 'local.remove(KEYS.remindersDevice);', 'local.remove("mp.reminders.device");',
      'env.local.set( KEYS . remindersDevice , x);', 'local.set(`mp.reminders`, x);',
    ]) {
      assert.equal(reminderKeyWrites({ 'src/net/reminders.js': code }).length, 1, code);
      assert.equal(reminderKeyWrites({ 'src/ui/settings/about.js': code }).length, 1, code);
    }
    const clean = [
      "locks.request('mp.reminders', {}, send);", 'const raw = local.get(KEYS.reminders);', "// local.set('mp.reminders', x)", "local.set('mp.reminders.keys', x);",
    ].join('\n');
    assert.deepEqual(reminderKeyWrites({ 'src/net/reminders.js': clean }), []);
    assert.deepEqual(reminderKeyWrites({ [REMINDERS]: 'local.set(KEYS.reminders, x);' }), []);
  });

  test('planted sources: the device key named in net, ui or backups fails; backups.js may hold its literal only', () => {
    assert.equal(deviceKeyNames({ 'src/net/reminders.js': 'local.get(KEYS.remindersDevice);' }).length, 1);
    assert.equal(deviceKeyNames({ 'src/ui/settings/notifications.js': "local.get('mp.reminders.device');" }).length, 1);
    assert.equal(deviceKeyNames({ 'src/core/backups.js': 'x(KEYS.remindersDevice);' }).length, 1);
    assert.deepEqual(deviceKeyNames({ 'src/core/backups.js': "const E = ['mp.reminders.device'];", 'src/core/schema.js': "const K = { remindersDevice: 'mp.reminders.device' };" }), []);
  });
});

describe('reminder requests: only net/reminders.js names the routes and the token\'s header, and no request outlives its page (v1.8.2)', () => {
  test('the real tree; net/reminders.js names both (the rule is not vacuous)', () => {
    const sources = readSources();
    assert.deepEqual(reminderRequests(sources), []);
    for (const word of ['Authorization', '/api/reminders/']) assert.ok(stripComments(sources[REMINDER_NET]).includes(word), word);
  });

  test('planted sources', () => {
    assert.equal(reminderRequests({ 'src/main.js': "fetch('/api/reminders/status');" }).length, 1);
    assert.equal(reminderRequests({ 'src/net/updates.js': 'const h = { authorization: t };' }).length, 1);
    assert.equal(reminderRequests({ [REMINDER_NET]: "fetch('/api/reminders/schedule', { keepalive: true });" }).length, 1);
    assert.equal(reminderRequests({ 'src/net/worker.js': 'const o = { keepalive };' }).length, 1);
    assert.deepEqual(reminderRequests({ [REMINDER_NET]: "fetch('/api/reminders/status', { headers: { Authorization: t } });" }), []);
  });
});

describe('cleanup: only cleanup.js writes mp.cleanupCandidates and lists the file ids, and it deletes nothing (v1.7.3)', () => {
  test('no other file of src/ does either', () => {
    assert.deepEqual(cleanupUses(readSources()), []);
  });

  test('cleanup.js itself writes, removes and lists (the rule is not vacuous), and names no delete, put or lock call', () => {
    const code = stripComments(readSources()[CLEANUP]);
    assert.match(code, /\.set\(KEYS\.cleanupCandidates\b/);
    assert.match(code, /\.remove\(KEYS\.cleanupCandidates\)/);
    assert.match(code, /\.listFileIds\(/);
    assert.deepEqual(cleanupForbidden(code), []);
    assert.ok(PREVIEW_FILES.includes(CLEANUP));
  });

  test('planted sources: each spelling of a write and a listing fails in store.js and in src/ui/; a comment, a read and cleanup.js pass', () => {
    const plant = (text, file = STORE) => cleanupUses({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant('local.set(KEYS.cleanupCandidates, x);'), [STORE]);
    assert.deepEqual(plant("env.local.remove('mp.cleanupCandidates');"), [STORE]);
    assert.deepEqual(plant('const ids = await files.listFileIds();', 'src/ui/settings/data.js'), ['src/ui/settings/data.js']);
    assert.deepEqual(plant('// local.set(KEYS.cleanupCandidates, x); files.listFileIds()'), []);
    assert.deepEqual(plant('local.get(KEYS.cleanupCandidates); local.set(KEYS.tasks, raw);'), []);
    assert.deepEqual(plant('local.set(KEYS.cleanupCandidates, x); files.listFileIds();', CLEANUP), []);
  });

  test('planted sources: a delete, a put or a lock call in cleanup.js is found; a comment and the word delete are not', () => {
    for (const text of ['await env.files.delete(id);', 'seen.delete(id);', 'files.putFile(r);', 'files.putBackup(r);', 'withTasksLock(fn, { local });', 'locks.request(NAME, fn);']) {
      assert.equal(cleanupForbidden(text).length, 1, text);
    }
    assert.deepEqual(cleanupForbidden('// files.delete(id)\nconst deleted = queueFileDeletes(held, env, ids);'), []);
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

describe('store keys: only store.js writes the list, its seal, the marker, mp.sealBrokenHandled, the three group keys and the active theme', () => {
  test('no other file of src/ writes or removes one', () => {
    assert.deepEqual(storeKeyWrites(readSources()), []);
  });

  test('store.js itself writes them (the rule is not vacuous)', () => {
    const code = stripComments(readSources()[STORE]);
    for (const name of ['tasks', 'seal', 'sealBroken', 'sealBrokenHandled', 'activeTheme']) assert.match(code, new RegExp(`\\.(?:set|remove)\\(KEYS\\.${name}\\b`), name);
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

  test('planted sources (v1.2.5): the active theme is the store\'s too; io.js and backups.js writing it fail, a read and a longer name pass', () => {
    const plant = (text, file) => storeKeyWrites({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant('local.set(KEYS.activeTheme, id);', IO), [IO]);
    assert.deepEqual(plant("env.local.remove('hw.mp_active_theme_v1');", 'src/core/backups.js'), ['src/core/backups.js']);
    assert.deepEqual(plant('tx.env.local.remove(KEYS.activeTheme);', IO), [IO]);
    assert.deepEqual(plant("local.set(\"hw.mp_active_theme_v1\", id);", 'src/ui/raster.js'), ['src/ui/raster.js']);
    assert.deepEqual(plant('const t = tx.env.local.get(KEYS.activeTheme); tx.setActiveTheme(X);', IO), []); // io.js reads it and writes through the store
    assert.deepEqual(plant("local.set('hw.mp_active_theme_v10', x); local.set(KEYS.activeThemeId, y);", IO), []);
    assert.deepEqual(plant('local.set(KEYS.activeTheme, id);', STORE), []);
    // the real io.js reads the key (the rule has something to be wrong about) and writes only through the store
    assert.match(stripComments(readSources()[IO]), /\.get\(KEYS\.activeTheme\)/);
    assert.match(stripComments(readSources()[IO]), /\.setActiveTheme\(/);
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

describe('lock callers: only adapters.js, refs.js, store.js and core/reminders.js call withTasksLock (item 24; v1.8.2)', () => {
  test('the real tree: exactly those four, so the rule is not vacuous', () => {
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

describe('navigator.storage: only src/core/storage.js reads it (item 23)', () => {
  test('no other file of src/ does, io.js and store.js included', () => {
    assert.deepEqual(navigatorStorageUses(readSources()), []);
  });

  test('storage.js itself does (the rule is not vacuous), and it names no other storage API', () => {
    const code = stripComments(readSources()[STORAGE_INFO]);
    assert.match(code, NAVIGATOR_STORAGE);
    assert.deepEqual(storageUses({ [STORAGE_INFO]: readSources()[STORAGE_INFO] }), []);
  });

  test('planted sources: every spelling fails in io.js and in other files; a comment, a longer name and storage.js pass', () => {
    const plant = (text, file) => navigatorStorageUses({ [file]: text }).map((u) => u.file);
    assert.deepEqual(plant('const e = await navigator.storage.estimate();', IO), [IO]);
    assert.deepEqual(plant('navigator?.storage?.persist();', 'src/core/backups.js'), ['src/core/backups.js']);
    assert.deepEqual(plant("globalThis.navigator['storage'].persisted();", STORE), [STORE]);
    assert.deepEqual(plant('const s = navigator\n  .storage;', 'src/ui/raster.js'), ['src/ui/raster.js']);
    assert.deepEqual(plant("const where = 'navigator.storage';", THEMESCHEMA), [THEMESCHEMA]);
    assert.deepEqual(plant('// navigator.storage.estimate()\n/* navigator?.storage */', IO), []);
    assert.deepEqual(plant('const x = mynavigator.storageArea; navigator.storageBuckets; navigator.locks;', IO), []);
    assert.deepEqual(plant('const s = globalThis.navigator?.storage;', STORAGE_INFO), []);
  });
});

describe('io.js writes no storage key itself (item 23): only through tx, createBackup, protectFiles and putPlan/cleanUp', () => {
  test('the real io.js has none', () => {
    assert.deepEqual(ioStorageWrites(readSources()), []);
  });

  test('io.js does use Map caches and reads of local keys (the rule is not vacuous: it must let those through and still look at every call)', () => {
    const code = stripComments(readSources()[IO]);
    assert.match(code, /\bcache\.set\(/);
    assert.match(code, /\.local\.get\(KEYS\./);
    assert.ok(writeCalls(code).length >= 5, 'io.js has several .set( calls to judge');
  });

  test('planted sources fail: a write on a local receiver, a KEYS. member or a key literal, and localStorage', () => {
    const plant = (text) => ioStorageWrites({ [IO]: text }).length;
    assert.equal(plant("tx.env.local.set('x', y);"), 1);
    assert.equal(plant('local.remove(k);'), 1);
    assert.equal(plant('env.local.set(k, v);'), 1);
    assert.equal(plant('ctx.local.set(key, v);'), 1);
    assert.equal(plant('this.local\n  .remove(key);'), 1);
    assert.equal(plant('m.set(KEYS.tiles, v);'), 1);
    assert.equal(plant('anything.remove(KEYS . activeTheme);'), 1);
    assert.equal(plant("m.set('hw.tasks', v);"), 1);
    assert.equal(plant('m.set("mp.settings", v);'), 1);
    assert.equal(plant('m.set(`mp.tiles`, v);'), 1);
    assert.equal(plant('m.set(wrap(KEYS.tasks), v);'), 1);
    assert.equal(plant("const s = localStorage.getItem('x');"), 1);
    assert.equal(plant("globalThis['localStorage'].clear();"), 1);
    assert.equal(plant("local.set('a', 1); local.remove('b');"), 2);
  });

  test('planted sources pass: a Map cache, a new Map, a Set, a read, a comment and a name that only resembles local', () => {
    const plant = (text) => ioStorageWrites({ [IO]: text });
    assert.deepEqual(plant('cache.set(id, d);'), []);
    assert.deepEqual(plant('new Map().set(k, v);'), []);
    assert.deepEqual(plant('const byId = new Map(); byId.set(item.id, item); seen.add(id);'), []);
    assert.deepEqual(plant('items.set(json, await describeLocalFiles(X, readRecord, cache));'), []);
    assert.deepEqual(plant('const raw = tx.env.local.get(KEYS.activeTheme); const v = local.get(KEYS.tasks);'), []);
    assert.deepEqual(plant("// tx.env.local.set('x', y)\n/* local.remove(k); m.set(KEYS.tiles, v) */"), []);
    assert.deepEqual(plant('localCache.set(id, d); localised.remove(id); locals.set(a, b);'), []);
    assert.deepEqual(plant("const note = 'the key hw.tasks'; map.set(note, 1);"), []);
  });

  test('only io.js is judged by this rule (another file may write through its own rules)', () => {
    assert.deepEqual(ioStorageWrites({ [REFS]: "env.local.set('mp.protectedFiles', x);" }), []);
  });
});

describe('themeschema.js imports nothing (item 23)', () => {
  test('the real file has no import line, no dynamic import and no re-export', () => {
    assert.deepEqual(themeschemaImports(readSources()), []);
  });

  test('the file does export validators (the rule is not vacuous)', () => {
    assert.match(stripComments(readSources()[THEMESCHEMA]), /\bexport function isThemeColor\b/);
  });

  test('planted sources: a static, side-effect, namespace, dynamic and re-export fail; a comment and a word in a string pass', () => {
    const plant = (text) => themeschemaImports({ [THEMESCHEMA]: text }).length;
    assert.equal(plant("import { KEYS } from './schema.js';\nexport const x = 1;"), 1);
    assert.equal(plant("import './schema.js';"), 1);
    assert.equal(plant("import * as s from './schema.js';"), 1);
    assert.equal(plant('const m = await import("./schema.js");'), 1);
    assert.equal(plant("export { KEYS } from './schema.js';"), 1);
    assert.equal(plant("export * from './schema.js';"), 1);
    assert.equal(plant("// import { KEYS } from './schema.js';\n/* import x from 'y' */\nexport const x = 1;"), 0);
    assert.equal(plant("export const note = 'we import files'; const important = 1; const reimport = 2;"), 0);
    assert.equal(themeschemaImports({ [IO]: "import { KEYS } from './schema.js';" }).length, 0); // only themeschema.js is judged
  });
});

describe('the header comment names v1.2.4\'s writer of the first-load keys', () => {
  test('this file\'s own header says migrate.js is the writer of hw.schema and the build keys', () => {
    const head = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 60).join('\n').replace(/\n\/\/\s*/g, ' ');
    assert.match(head, /migrate\.js is the writer of `hw\.schema` and the build keys/);
  });
});

describe('the header comment names v1.2.5\'s rules', () => {
  test('this file\'s own header names the active theme, navigator.storage, the io.js write rule and themeschema.js', () => {
    const head = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 80).join('\n').replace(/\n\/\/\s*/g, ' ');
    assert.match(head, /only store\.js writes the active theme/);
    assert.match(head, /`navigator\.storage` appears only in src\/core\/storage\.js/);
    assert.match(head, /io\.js writes no storage key itself/);
    assert.match(head, /themeschema\.js imports nothing/);
  });
});

describe('html sinks, eval and new Function (v1.3.1, item 12)', () => {
  test('the real tree: exactly one file creates the policy mp-md (src/ui/project-md.js) and the sinks appear only there', () => {
    const sources = readSources();
    assert.deepEqual(sinkUses(sources), []);
    assert.deepEqual(Object.entries(sources).filter(([, t]) => policyCalls(t).includes('mp-md')).map(([f]) => f), ['src/ui/project-md.js']);
    const holders = Object.entries(sources).filter(([, t]) => SINK_PATTERNS.some(([, re]) => re.test(stripComments(t)))).map(([f]) => f);
    assert.deepEqual(holders, ['src/ui/project-md.js'], 'the sink rule is not vacuous: the one policy file holds one');
  });

  test('planted sources: each sink, in code or as a string key, fails in a file that creates no policy', () => {
    const plant = (text, file = 'src/ui/a.js') => sinkUses({ [file]: text }).map((u) => u.rule);
    assert.deepEqual(plant('el.innerHTML = x;'), ['innerHTML']);
    assert.deepEqual(plant('el.outerHTML = x;'), ['outerHTML']);
    assert.deepEqual(plant("el.insertAdjacentHTML('beforeend', x);"), ['insertAdjacentHTML']);
    assert.deepEqual(plant('document.write(x);'), ['document.write']);
    assert.deepEqual(plant('document.writeln(x);'), ['document.writeln']);
    assert.deepEqual(plant("document['write'](x);"), ['document.write']);
    assert.deepEqual(plant('frame.srcdoc = x;'), ['srcdoc']);
    assert.deepEqual(plant('Document.parseHTMLUnsafe(x);'), ['parseHTMLUnsafe']);
    assert.deepEqual(plant('el.setHTMLUnsafe(x);'), ['setHTMLUnsafe']);
    assert.deepEqual(plant('range.createContextualFragment(x);'), ['createContextualFragment']);
    assert.deepEqual(plant('new DOMParser().parseFromString(x, "text/html");'), ['parseFromString']);
    assert.deepEqual(plant("el['innerHTML'] = x;"), ['innerHTML']);
    assert.deepEqual(plant("el['outerHTML'] = x;"), ['outerHTML']);
    assert.deepEqual(plant('el.innerHTML = a; el.outerHTML = b;'), ['innerHTML', 'outerHTML']);
  });

  test('planted sources pass: the same sinks in a file that creates the policy mp-md; a policy of another name does not excuse them', () => {
    const policy = "const policy = trustedTypes.createPolicy('mp-md', { createHTML: (s) => s });\n";
    for (const sink of ['el.innerHTML = x;', 'el.outerHTML = x;', "el.insertAdjacentHTML('beforeend', x);", 'document.write(x);', 'frame.srcdoc = x;', 'Document.parseHTMLUnsafe(x);']) {
      assert.deepEqual(sinkUses({ 'src/ui/md.js': policy + sink }), [], sink);
    }
    assert.equal(sinkUses({ 'src/ui/sw.js': "trustedTypes.createPolicy('mp-sw', {});\nel.innerHTML = x;" }).length, 1);
    assert.equal(sinkUses({ 'src/ui/o.js': "trustedTypes.createPolicy('other', {});\nel.innerHTML = x;" }).length, 1);
  });

  test('planted sources pass: a comment, a longer name and an unrelated word', () => {
    const plant = (text) => sinkUses({ 'src/ui/b.js': text });
    assert.deepEqual(plant('// el.innerHTML = x\n/* document.write(x) */'), []);
    assert.deepEqual(plant('const innerHTMLLength = 1; const myouterHTML = 2; const srcdocs = []; el.textContent = x;'), []);
    assert.deepEqual(plant('document.writer(x); document.writes = 1;'), []);
    assert.deepEqual(plant('reparseFromStrings(x);'), []);
  });

  test('eval( and new Function fail anywhere, window.eval( too; retrieval( and a longer name pass', () => {
    const plant = (text, file = 'src/ui/b.js') => sinkUses({ [file]: text }).map((u) => u.rule);
    assert.deepEqual(plant('eval(x);'), ['eval']);
    assert.deepEqual(plant('window.eval(x);'), ['eval']);
    assert.deepEqual(plant('globalThis.eval (x);'), ['eval']);
    assert.deepEqual(plant('const f = new Function("return 1");'), ['new Function']);
    assert.deepEqual(plant('const f = new   Function(a, b);'), ['new Function']);
    assert.deepEqual(plant("trustedTypes.createPolicy('mp-md', {});\neval(x);", 'src/ui/md.js'), ['eval'], 'the policy file is no excuse for eval');
    assert.deepEqual(plant('retrieval(x); const evaluate = 1; evaluate(x); const newFunction = 1; // eval(x)'), []);
  });
});

describe('policies: createPolicy(\'mp-md\' | \'mp-sw\'), each in one file, at most two files (v1.3.1, item 12)', () => {
  // Changes on purpose in v1.7.1 (item 4): src/net/worker.js creates the second policy.
  test('the real tree: mp-md in src/ui/project-md.js and mp-sw in src/net/worker.js, no other', () => {
    assert.deepEqual(policyProblems(readSources()), []);
    assert.deepEqual(Object.entries(readSources()).filter(([, t]) => policyCalls(t).length > 0).map(([f, t]) => [f, policyCalls(t)]), [['src/net/worker.js', ['mp-sw']], ['src/ui/project-md.js', ['mp-md']]]);
  });

  test('planted sources pass: mp-md in one file and mp-sw in another, a comment, and a longer name', () => {
    assert.deepEqual(policyProblems({ 'src/ui/md.js': "trustedTypes.createPolicy('mp-md', {});", 'src/ui/sw.js': 'window.trustedTypes.createPolicy("mp-sw", {});' }), []);
    assert.deepEqual(policyProblems({ 'src/ui/md.js': "trustedTypes.createPolicy('mp-md', {});" }), []);
    assert.deepEqual(policyProblems({ 'src/ui/a.js': "// trustedTypes.createPolicy('other', {});\n/* createPolicy(x) */ const createPolicyNote = 1; recreatePolicy('x');" }), []);
  });

  test("planted sources fail: another name, a variable name, a template name and no argument", () => {
    assert.equal(policyProblems({ 'src/ui/a.js': "trustedTypes.createPolicy('other', {});" }).length, 1);
    assert.equal(policyProblems({ 'src/ui/a.js': 'trustedTypes.createPolicy(name, {});' }).length, 1);
    assert.equal(policyProblems({ 'src/ui/a.js': 'trustedTypes.createPolicy(`mp-md`, {});' }).length, 1);
    assert.equal(policyProblems({ 'src/ui/a.js': "trustedTypes.createPolicy('mp-md' + x, {});" }).length, 1);
    assert.equal(policyProblems({ 'src/ui/a.js': 'trustedTypes.createPolicy();' }).length, 1);
  });

  test("planted sources fail: 'mp-md' created in two files, and three files calling createPolicy( at all", () => {
    const problems = policyProblems({ 'src/ui/a.js': "trustedTypes.createPolicy('mp-md', {});", 'src/ui/b.js': "trustedTypes.createPolicy('mp-md', {});" });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /'mp-md' is created in 2 files/);
    assert.equal(policyProblems({ 'src/ui/a.js': "createPolicy('mp-md', {});", 'src/ui/b.js': "createPolicy('mp-sw', {});", 'src/ui/c.js': "createPolicy('mp-sw', {});" }).length, 2, 'mp-sw twice, and three callers');
    const three = policyProblems({ 'src/ui/a.js': "createPolicy('mp-md', {});", 'src/ui/b.js': "createPolicy('mp-sw', {});", 'src/ui/c.js': "createPolicy('other', {});" });
    assert.ok(three.some((p) => /3 files call createPolicy/.test(p)));
  });
});

describe('worker: the service worker, its caches and its channel in one file (v1.7.1, item 4)', () => {
  const workerUses = (sources) => Object.entries(sources)
    .flatMap(([file, text]) => [...new Set(stripComments(text).match(/\b(?:serviceWorker|caches|BroadcastChannel)\b/g) ?? [])].map((word) => [file, word]))
    .filter(([file, word]) => file !== 'src/net/worker.js' && !(file === BOOT && word === 'serviceWorker'));

  // Changes on purpose in v1.7.2 (item 1): the boot script names `serviceWorker` too.
  test('the real tree: only src/net/worker.js names them, and it names all three; the boot script names `serviceWorker`', () => {
    const sources = readSources();
    assert.deepEqual(workerUses(sources), []);
    assert.match(stripComments(sources[BOOT]), /\bserviceWorker\b/);
    for (const word of ['serviceWorker', 'caches', 'BroadcastChannel']) assert.match(stripComments(sources['src/net/worker.js']), new RegExp(`\\b${word}\\b`));
  });

  test('planted: each word in another file is found; a comment and a longer name are not', () => {
    for (const text of ['navigator.serviceWorker.ready;', "caches.delete('x');", "new BroadcastChannel('x');"]) assert.equal(workerUses({ 'src/ui/a.js': text }).length, 1, text);
    assert.deepEqual(workerUses({ [BOOT]: "navigator.serviceWorker; caches.keys(); new BroadcastChannel('x');" }), [[BOOT, 'caches'], [BOOT, 'BroadcastChannel']]);
    assert.equal(workerUses({ 'src/main.js': 'navigator.serviceWorker.ready;', 'src/boot/other.js': 'navigator.serviceWorker.ready;' }).length, 2);
    assert.deepEqual(workerUses({ 'src/ui/a.js': '// caches\nconst blobcaches = 1; /* serviceWorker */', 'src/net/worker.js': 'caches.keys();' }), []);
  });
});

describe('fetch: a string or template literal with a same-origin path; no other network API (v1.3.1, item 12)', () => {
  // Changes on purpose in v1.7.0 (item 3): the update check is the second caller, with one request.
  // Changes on purpose in v1.7.1 (item 4): the worker's side is the third: `/sw.js` (before an update, and with a `version.json` that is gone) and `/`.
  // Changes on purpose in v1.8.2 (item 2): the reminders, one request per route: unlock, schedule, topic, device, status, test and devices.
  // Changes on purpose in v1.9.1 (item 5): Send's one request.
  test('the real tree: fetch is called only in src/net/feedback-send.js once, src/net/reminders.js seven times, src/net/updates.js once, src/net/worker.js three times and src/ui/project-md.js twice, with a same-origin literal each; no other network API', () => {
    const sources = readSources();
    assert.deepEqual(fetchProblems(sources), []);
    assert.deepEqual(networkUses(sources), []);
    const callers = Object.entries(sources)
      .map(([f, t]) => [f, (stripComments(t).match(/\bfetch\s*\(/g) || []).length])
      .filter(([, n]) => n > 0)
      .sort();
    assert.deepEqual(callers, [['src/net/feedback-send.js', 1], ['src/net/reminders.js', 7], ['src/net/updates.js', 1], ['src/net/worker.js', 3], ['src/ui/project-md.js', 2]]);
  });

  test('planted sources fail: a scheme, a protocol-relative start, an identifier, a call and a template that starts with ${', () => {
    const plant = (text) => fetchProblems({ 'src/ui/a.js': text }).length;
    assert.equal(plant("fetch('https://x.test/');"), 1);
    assert.equal(plant("fetch('http://x.test/');"), 1);
    assert.equal(plant("fetch('HTTPS://x.test/');"), 1);
    assert.equal(plant("fetch('data:text/plain,x');"), 1);
    assert.equal(plant("fetch('//x');"), 1);
    assert.equal(plant('fetch(url);'), 1);
    assert.equal(plant('fetch(makeUrl());'), 1);
    assert.equal(plant("fetch('a' + b);"), 1);
    assert.equal(plant('fetch(`${u}/x`);'), 1);
    assert.equal(plant('fetch();'), 1);
    assert.equal(plant("window.fetch('//x');"), 1);
    assert.equal(plant("globalThis.fetch ('https://x.test');"), 1);
    assert.equal(plant('fetch(`https://${host}/x`);'), 1);
    assert.equal(plant("fetch('');"), 1);
  });

  test('planted sources fail: a backslash, a leading space and a tab or a line feed between the slashes (the URL parser reads each as protocol-relative)', () => {
    const plant = (text) => fetchProblems({ 'src/ui/a.js': text }).length;
    assert.equal(plant("fetch('/\\\\x.test/');"), 1, 'the source text is /\\x.test/');
    assert.equal(plant("fetch('\\\\\\\\x.test/');"), 1);
    assert.equal(plant("fetch(' //x.test/');"), 1);
    assert.equal(plant("fetch('/" + String.fromCharCode(9) + "/x.test/');"), 1, 'a literal tab between the slashes');
    assert.equal(plant("fetch('/\\n/x.test/');"), 1, 'an escaped line feed has a backslash');
    assert.equal(plant('fetch(`/' + String.fromCharCode(9) + '/x.test/`);'), 1);
    assert.equal(plant('fetch(`/\\\\x.test/${a}`);'), 1);
    assert.equal(plant("fetch('/" + String.fromCharCode(0) + "x');"), 1, 'a control character');
    assert.equal(plant("fetch('/" + String.fromCharCode(127) + "x');"), 1);
  });

  test('planted sources fail: a template whose static prefix an interpolation can turn into another origin (a lone /, the start of a scheme)', () => {
    const plant = (text) => fetchProblems({ 'src/ui/a.js': text }).length;
    assert.equal(plant('fetch(`/${p}`);'), 1, 'p = "/evil.test/" makes //evil.test/');
    assert.equal(plant('fetch(`https${rest}`);'), 1, 'rest = "://evil.test/" makes https://evil.test/');
    assert.equal(plant('fetch(`h${x}`);'), 1);
    assert.equal(plant('fetch(`a${x}/b`);'), 1, 'the first interpolation ends the static prefix');
    assert.equal(plant('fetch(`version${v}.json`);'), 1, 'no / before the interpolation');
    assert.equal(plant('fetch(`/${p}/${q}`);'), 1);
    assert.equal(plant('fetch(`//${p}`);'), 1);
  });

  test('planted sources pass: a relative file, a template with a static prefix, an absolute path and the other quote kinds', () => {
    const plant = (text) => fetchProblems({ 'src/ui/a.js': text });
    assert.deepEqual(plant("fetch('version.json');"), []);
    assert.deepEqual(plant('fetch(`version-readmes/${v}.md`);'), []);
    assert.deepEqual(plant("fetch('/api/health');"), []);
    assert.deepEqual(plant('fetch("./about.md", { cache: "no-store" });'), []);
    assert.deepEqual(plant("fetch('a/b.json', { method: 'GET' }).then((r) => r.json());"), []);
    assert.deepEqual(plant('prefetch(x); const fetcher = 1; refetch(y); fetchAll(z); myfetch(w);'), []);
    assert.deepEqual(plant("// fetch(url)\n/* fetch('https://x.test') */"), []);
    assert.deepEqual(plant('fetch(`/api/${kind}/${id}`);'), []);
    assert.deepEqual(plant('fetch(`./${name}.json`);'), [], 'a "./" prefix pins a relative path');
    assert.deepEqual(plant('fetch(`/v/${name}`);'), [], '"/" and a fixed segment');
    assert.deepEqual(plant('fetch(`?q=${q}`);'), [], 'a query only');
    assert.deepEqual(plant('fetch(`/`);'), [], 'a template with no interpolation is a plain string');
  });

  test('the other network APIs fail anywhere in src/: new WebSocket(, XMLHttpRequest, sendBeacon, EventSource, importScripts; a comment passes', () => {
    const plant = (text) => networkUses({ 'src/ui/a.js': text }).length;
    assert.equal(plant("const s = new WebSocket('wss://x.test');"), 1);
    assert.equal(plant('new XMLHttpRequest();'), 1);
    assert.equal(plant('navigator.sendBeacon(url, data);'), 1);
    assert.equal(plant("new EventSource('/events');"), 1);
    assert.equal(plant("importScripts('x.js');"), 1);
    assert.equal(plant('// new WebSocket(x)\n/* sendBeacon */ const WebSockets = 1; const MyEventSourceLike = 2;'), 0);
  });
});

describe('static imports only: no dynamic import( in src/ (v1.3.1, item 12)', () => {
  test('the real tree has none', () => {
    assert.deepEqual(dynamicImports(readSources()), []);
  });

  test("planted sources fail: import('./x.js'), import ('./x.js') and an await import; import.meta.url, an import line, a comment and a longer name pass", () => {
    const plant = (text) => dynamicImports({ 'src/ui/a.js': text }).length;
    assert.equal(plant("import('./x.js');"), 1);
    assert.equal(plant("import ('./x.js');"), 1);
    assert.equal(plant("const m = await import(`./${name}.js`);"), 1);
    assert.equal(plant("const m = import\n('./x.js');"), 1);
    assert.equal(plant('const here = import.meta.url;'), 0);
    assert.equal(plant("import { a } from './x.js';\nexport { b } from './y.js';"), 0);
    assert.equal(plant("// import('./x.js')\n/* import ('./y.js') */"), 0);
    assert.equal(plant('const reimport = 1; myimport(x); important(y);'), 0);
  });
});

describe('batch: only db.js and adapters.js call .batch( (v1.3.1, item 12)', () => {
  test('no other file of src/ does', () => {
    assert.deepEqual(batchCalls(readSources()), []);
  });

  test('db.js itself calls it (the rule is not vacuous)', () => {
    assert.match(stripComments(readSources()[DB]), /\.batch\(/);
  });

  test('planted sources: x.batch( in src/main.js and src/core/store.js fails, db.js and adapters.js and a comment pass', () => {
    assert.deepEqual(batchCalls({ 'src/main.js': "files.batch(['kv'], ops);" }), [{ file: 'src/main.js' }]);
    assert.deepEqual(batchCalls({ [STORE]: 'own\n  .batch(x, y);' }), [{ file: STORE }]);
    assert.deepEqual(batchCalls({ [DB]: 'own.batch(x, y);', [ADAPTERS]: 'handle.batch(x, y);' }), []);
    assert.deepEqual(batchCalls({ 'src/main.js': '// files.batch(x)\n/* a.batch(y) */ const batchSize = 1; runBatch(x);' }), []);
  });
});

describe('the preview page\'s own files name no storage API, comments included (v1.3.1, acceptance)', () => {
  test('main.js, ui/preview-banner.js and core/preview.js hold none of localStorage, indexedDB or navigator.locks', () => {
    assert.deepEqual(previewFileStorageWords(), []);
  });

  test('core/preview.js exists (the rule is not vacuous), and a planted file that names one is found', () => {
    assert.ok(fs.existsSync(fileURLToPath(new URL('../../src/core/preview.js', import.meta.url))));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-greps-'));
    try {
      fs.mkdirSync(path.join(root, 'src/ui'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src/ui/preview-banner.js'), '// the banner never touches localStorage\n');
      fs.mkdirSync(path.join(root, 'src/core'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src/core/preview.js'), 'export const a = 1;\n');
      assert.deepEqual(previewFileStorageWords(root), [{ file: 'src/ui/preview-banner.js', text: 'localStorage' }]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('colors: no CSS color literal in the new UI (v1.3.2, item 18)', () => {
  test('the real tree has none, and the rule reads real files (src/ui/dialogs.js, src/main.js)', () => {
    const sources = readSources();
    assert.ok(Object.keys(sources).filter(colorFile).length >= 5);
    assert.ok(sources['src/main.js'] !== undefined && sources['src/ui/dialogs.js'] !== undefined);
    assert.deepEqual(colorLiterals(sources), []);
  });

  test('planted sources fail: a hex in a string, rgb( and the others, in src/ui/, src/theme/ and src/main.js', () => {
    const plant = (text, file = 'src/ui/a.js') => colorLiterals({ [file]: text }).map((u) => u.text);
    assert.deepEqual(plant("el.style.color = '#fff';"), ['#fff']);
    assert.deepEqual(plant('el.style.color = "rgb(0, 0, 0)";'), ['rgb(0, 0, 0)']);
    assert.deepEqual(plant("const bg = '#0b1220';", 'src/theme/b.js'), ['#0b1220']);
    assert.deepEqual(plant("x = '#0b122080';", 'src/main.js'), ['#0b122080']);
    assert.deepEqual(plant("x = '#abcd';"), ['#abcd']);
    assert.deepEqual(plant("x = '#ABCDEF';"), ['#ABCDEF']);
    for (const fn of ['rgba(1, 2, 3, .5)', 'hsl(10 20% 30%)', 'hsla(1, 2%, 3%, 1)', 'hwb(1 2% 3%)', 'lab(1 2 3)', 'lch(1 2 3)', 'oklab(1 2 3)', 'oklch(1 2 3)', 'color(srgb 1 1 1)']) {
      assert.deepEqual(plant(`x = "${fn}";`), [fn], fn);
    }
    assert.deepEqual(plant('x = `#fff`;'), ['#fff']);
    assert.deepEqual(plant('x = `rgb(${r}, ${g}, ${b})`;'), ['rgb(${r}, ${g}, ${b})']);
  });

  test('planted sources pass: id selectors that are not hex, longer texts, comments, other files and a color word', () => {
    const plant = (text, file = 'src/ui/a.js') => colorLiterals({ [file]: text });
    assert.deepEqual(plant("q('#app-status'); q('#toasts'); q('#today'); q('#more-button'); q('#progress-text');"), []);
    assert.deepEqual(plant("x = '#fffff'; y = '#ff'; z = '#fff fff'; w = 'a #fff';"), []);
    assert.deepEqual(plant("// el.style.color = '#fff'\n/* 'rgb(0, 0, 0)' */ x = 1;"), []);
    assert.deepEqual(plant("x = '#fff';", 'src/core/a.js'), []);
    assert.deepEqual(plant("x = 'var(--text)'; y = 'color-mix(in oklab, red, blue)'; z = 'red';"), []);
  });

  test('v1.3.3: exactly src/theme/presets.js is exempt: a color literal passes there and fails in engine.js, presets2.js and a nested file', () => {
    const plant = (text, file) => colorLiterals({ [file]: text }).map((u) => u.text);
    const src = "const bg = '#0b1220'; const f = 'rgb(1, 2, 3)';";
    assert.deepEqual(plant(src, 'src/theme/presets.js'), []);
    assert.deepEqual(plant(src, 'src/theme/engine.js'), ['#0b1220', 'rgb(1, 2, 3)']);
    assert.deepEqual(plant(src, 'src/theme/presets2.js'), ['#0b1220', 'rgb(1, 2, 3)']);
    assert.deepEqual(plant(src, 'src/theme/sub/presets.js'), ['#0b1220', 'rgb(1, 2, 3)']);
    assert.deepEqual(plant(src, 'src/ui/presets.js'), ['#0b1220', 'rgb(1, 2, 3)']);
  });
});

describe('the preview page\'s file list holds v1.3.2\'s modules (item 18)', () => {
  test('every module of this version is in it, and the four components exist on disk (the rule is not vacuous for them)', () => {
    for (const f of ['src/theme/forcedark.js', 'src/ui/shell.js', 'src/ui/header.js', 'src/ui/progress.js', 'src/ui/toolbar.js',
      'src/ui/dialogs.js', 'src/ui/toasts.js', 'src/ui/menus.js', 'src/ui/select.js']) assert.ok(PREVIEW_FILES.includes(f), f);
    for (const f of ['dialogs', 'toasts', 'menus', 'select']) assert.ok(fs.existsSync(fileURLToPath(new URL(`../../src/ui/${f}.js`, import.meta.url))), f);
  });

  test('a planted component that names a storage API (a comment included) is found', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-greps-'));
    try {
      fs.mkdirSync(path.join(root, 'src/ui'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src/ui/toasts.js'), 'const x = navigator.locks;\n');
      fs.writeFileSync(path.join(root, 'src/ui/menus.js'), '// no indexedDB here\n');
      fs.writeFileSync(path.join(root, 'src/ui/select.js'), 'export const a = 1;\n');
      assert.deepEqual(previewFileStorageWords(root), [{ file: 'src/ui/menus.js', text: 'indexedDB' }, { file: 'src/ui/toasts.js', text: 'navigator.locks' }].sort((a, b) => PREVIEW_FILES.indexOf(a.file) - PREVIEW_FILES.indexOf(b.file)));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the header comment names v1.3.1\'s rules', () => {
  test('this file\'s own header names the html sinks, the policies, fetch, static imports, batch and the preview files', () => {
    const head = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 120).join('\n').replace(/\n\/\/\s*/g, ' ');
    assert.match(head, /html sinks \(v1\.3\.1, item 12/);
    assert.match(head, /policies {2}every `createPolicy\(` call's first argument/);
    assert.match(head, /fetch {5}a `fetch\(` call/);
    assert.match(head, /no dynamic import in src\//);
    assert.match(head, /no file of src\/ but db\.js and adapters\.js has a `\.batch\(` call/);
    assert.match(head, /src\/main\.js, src\/ui\/preview-banner\.js and src\/core\/preview\.js, read raw/);
  });
});

describe('the seen keys and the v1.3.3 files are in the rules (skeleton)', () => {
  test('the store-keys rule holds mp.welcomed and mp.lastSeenVersion: a write anywhere but store.js fails, a read and a longer name pass', () => {
    const plant = (text, file) => storeKeyWrites({ [file]: text }).map((u) => u.file);
    const FIRSTLOAD = 'src/ui/firstload.js';
    assert.deepEqual(plant("local.set(KEYS.welcomed, '1');", FIRSTLOAD), [FIRSTLOAD]);
    assert.deepEqual(plant('local.set(KEYS.lastSeenVersion, v);', FIRSTLOAD), [FIRSTLOAD]);
    assert.deepEqual(plant("env.local.remove('mp.welcomed');", FIRSTLOAD), [FIRSTLOAD]);
    assert.deepEqual(plant('local.set("mp.lastSeenVersion", v);', FIRSTLOAD), [FIRSTLOAD]);
    assert.deepEqual(plant("const a = local.get(KEYS.welcomed); const b = local.get('mp.lastSeenVersion');", FIRSTLOAD), []);
    assert.deepEqual(plant("local.set('mp.welcomedX', x); local.set(KEYS.lastSeenVersions, y);", FIRSTLOAD), []);
  });

  test('PREVIEW_FILES holds src/theme/color.js (v1.6.1), which exists; a planted one that names a storage API is found', () => {
    assert.ok(PREVIEW_FILES.includes('src/theme/color.js'));
    assert.ok(fs.existsSync(fileURLToPath(new URL('../../src/theme/color.js', import.meta.url))));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-greps-'));
    try {
      fs.mkdirSync(path.join(root, 'src/theme'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src/theme/color.js'), '// reads localStorage\n');
      assert.deepEqual(previewFileStorageWords(root), [{ file: 'src/theme/color.js', text: 'localStorage' }]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('PREVIEW_FILES holds every new src/ file of v1.3.3 (skipped while missing); a planted one that names a storage API is found', () => {
    for (const f of ['src/core/whatsnew.js', 'src/theme/presets.js', 'src/theme/engine.js', 'src/ui/tabs.js', 'src/ui/project-md.js', 'src/ui/firstload.js',
      'src/ui/settings/dialog.js', 'src/ui/settings/appearance.js', 'src/ui/settings/about.js']) assert.ok(PREVIEW_FILES.includes(f), f);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-greps-'));
    try {
      fs.mkdirSync(path.join(root, 'src/ui/settings'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src/ui/settings/about.js'), '// reads localStorage\n');
      fs.writeFileSync(path.join(root, 'src/ui/tabs.js'), 'export const a = 1;\n');
      assert.deepEqual(previewFileStorageWords(root), [{ file: 'src/ui/settings/about.js', text: 'localStorage' }]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the header comment names v1.3.2\'s rules', () => {
  test('this file\'s own header names the colors rule and the new preview files', () => {
    const head = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 120).join('\n').replace(/\n\/\/\s*/g, ' ');
    assert.match(head, /colors {4}\(v1\.3\.2, item 18/);
    assert.match(head, /src\/ui\/\{shell,header,progress,toolbar,dialogs,toasts,menus,select\}\.js/);
  });
});

describe('three: only src/fx/particles.js imports three.js or names a WebGL context (v1.3.4, brief item 3)', () => {
  test('the real tree: no file but src/fx/particles.js does', () => {
    assert.deepEqual(threeUses(readSources()), []);
  });

  test('the real tree: exactly one file imports three.js, src/fx/particles.js (the rule is not vacuous), and it is the one that names the context', () => {
    const sources = readSources();
    const importers = Object.entries(sources)
      .filter(([, text]) => [...stripComments(text).matchAll(MODULE_SPECIFIER)].some((m) => THREE_SPECIFIER.test(m[2])))
      .map(([file]) => file);
    assert.deepEqual(importers, [THREE_FILE]);
    assert.ok([...stripComments(sources[THREE_FILE]).matchAll(MODULE_SPECIFIER)].some((m) => m[2] === '../../vendor/three/0.149.0/build/three.module.js'), 'the module build');
    assert.ok(literalTexts(stripComments(sources[THREE_FILE])).some((lit) => lit.includes('webgl')), 'the WebGL context names are in it');
  });

  test('planted: an import of the module build fails anywhere but src/fx/particles.js, and passes there', () => {
    const imp = "import { Scene } from '../../vendor/three/0.149.0/build/three.module.js';";
    assert.deepEqual(threeUses({ 'src/ui/x.js': imp }), [{ file: 'src/ui/x.js', rule: 'three import', text: '../../vendor/three/0.149.0/build/three.module.js' }]);
    assert.deepEqual(threeUses({ 'src/fx/particles.js': imp }), []);
    assert.equal(threeUses({ 'src/fx/control.js': imp }).length, 1, 'the control may not import it either');
    assert.equal(threeUses({ 'src/main.js': imp }).length, 1);
    assert.equal(threeUses({ 'src/core/x.js': "export * from '../../vendor/three/0.149.0/build/three.module.js';" }).length, 1, 're-export');
    assert.equal(threeUses({ 'src/ui/x.js': "import '../../vendor/three/0.149.0/build/three.module.js';" }).length, 1, 'bare import');
    assert.equal(threeUses({ 'src/ui/x.js': "import * as T from 'three';" }).length, 1, 'bare specifier');
    assert.equal(threeUses({ 'src/ui/x.js': 'import {\n  Scene,\n  Color,\n} from "../../vendor/three/0.149.0/build/three.module.js";' }).length, 1, 'multi-line');
  });

  test('planted: a WebGL context name or reason in a string or template literal fails anywhere but src/fx/particles.js', () => {
    assert.deepEqual(threeUses({ 'src/ui/raster.js': "canvas.getContext('webgl');" }).map((u) => u.rule), ['webgl literal']);
    assert.deepEqual(threeUses({ 'src/ui/x.js': 'const n = `webgl2`;' }).map((u) => u.text), ['webgl2']);
    assert.deepEqual(threeUses({ 'src/fx/control.js': "const reason = 'webgl';" }).map((u) => u.text), ['webgl']);
    assert.deepEqual(threeUses({ 'src/ui/x.js': 'const n = "experimental-webgl";' }).map((u) => u.text), ['experimental-webgl']);
    assert.deepEqual(threeUses({ 'src/fx/particles.js': "canvas.getContext('webgl2'); const reason = 'webgl';" }), []);
  });

  test('planted: a user-facing sentence with capital letters, a comment, other names and a longer path pass', () => {
    assert.deepEqual(threeUses({ 'src/ui/x.js': "const t = 'WebGL isn\\'t available';" }), []);
    assert.deepEqual(threeUses({ 'src/ui/x.js': "// getContext('webgl') and import 'three'\n/* `webgl2` */ const a = 1;" }), []);
    assert.deepEqual(threeUses({ 'src/ui/x.js': "import { a } from './three-way.js'; import { b } from './threeish/x.js'; const w = 'weblog';" }), []);
    assert.deepEqual(threeUses({ 'src/ui/x.js': 'const state = { webgl: true }; x.webgl = 1;' }), [], 'an identifier is not a literal');
  });
});

describe('v1.3.4 skeleton: the preview files and the colors rule hold the new fx files', () => {
  test('PREVIEW_FILES holds the three new src/ files (skipped while missing); a planted one that names a storage API is found', () => {
    for (const f of ['src/fx/particles.js', 'src/fx/control.js', 'src/ui/settings/particles.js']) assert.ok(PREVIEW_FILES.includes(f), f);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-greps-'));
    try {
      fs.mkdirSync(path.join(root, 'src/fx'), { recursive: true });
      fs.mkdirSync(path.join(root, 'src/ui/settings'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src/fx/control.js'), '// the control never reads localStorage\n');
      fs.writeFileSync(path.join(root, 'src/fx/particles.js'), 'export const a = 1;\n');
      fs.writeFileSync(path.join(root, 'src/ui/settings/particles.js'), 'const db = indexedDB;\n');
      assert.deepEqual(previewFileStorageWords(root), [
        { file: 'src/fx/control.js', text: 'localStorage' },
        { file: 'src/ui/settings/particles.js', text: 'indexedDB' },
      ].sort((a, b) => PREVIEW_FILES.indexOf(a.file) - PREVIEW_FILES.indexOf(b.file)));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('the colors rule scans src/fx/: a hex or rgb() literal in src/fx/x.js fails, a token passes', () => {
    assert.deepEqual(colorLiterals({ 'src/fx/x.js': "const c = '#fff'; const d = 'rgb(0, 0, 0)';" }).map((u) => u.text), ['#fff', 'rgb(0, 0, 0)']);
    assert.deepEqual(colorLiterals({ 'src/fx/particles.js': "const c = '#0b1220';" }).map((u) => u.file), ['src/fx/particles.js']);
    assert.deepEqual(colorLiterals({ 'src/fx/x.js': "const c = 'var(--text)'; // '#fff'" }), []);
  });

  test('this file\'s header names the three rule and the fx scope of the colors rule', () => {
    const head = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 130).join('\n').replace(/\n\/\/\s*/g, ' ');
    assert.match(head, /three {5}\(v1\.3\.4, brief item 3\) three\.js is imported only by src\/fx\/particles\.js/);
    assert.match(head, /v1\.3\.4 adds src\/fx\/ to the scope/);
  });
});

describe('v1.3.8 skeleton: the preview files hold the Data tab\'s modules (item 6)', () => {
  test('PREVIEW_FILES holds every new src/ file of items 4 and 7 to 22 (skipped while missing); a planted one that names a storage API is found', () => {
    const files = ['src/core/previewcopy.js', 'src/ui/data-model.js', 'src/ui/download.js', 'src/ui/exporter.js', 'src/ui/notices.js', 'src/ui/foreign.js',
      'src/ui/import.js', 'src/ui/settings/data.js'];
    for (const f of files) assert.ok(PREVIEW_FILES.includes(f), f);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-greps-'));
    try {
      assert.deepEqual(previewFileStorageWords(root), [], 'missing files are skipped');
      fs.mkdirSync(path.join(root, 'src/core'), { recursive: true });
      fs.mkdirSync(path.join(root, 'src/ui/settings'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src/core/previewcopy.js'), '// it never reads indexedDB itself\n');
      fs.writeFileSync(path.join(root, 'src/ui/settings/data.js'), 'const lock = navigator.locks;\n');
      fs.writeFileSync(path.join(root, 'src/ui/notices.js'), 'export const ok = 1;\n');
      assert.deepEqual(previewFileStorageWords(root), [
        { file: 'src/core/previewcopy.js', text: 'indexedDB' }, { file: 'src/ui/settings/data.js', text: 'navigator.locks' },
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('v1.3.5 skeleton: the preview files hold the pointer engine', () => {
  test('PREVIEW_FILES holds src/ui/pointer-drag.js (skipped while missing); a planted one that names a storage API is found', () => {
    assert.ok(PREVIEW_FILES.includes('src/ui/pointer-drag.js'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-greps-'));
    try {
      assert.deepEqual(previewFileStorageWords(root), [], 'a missing file is skipped');
      fs.mkdirSync(path.join(root, 'src/ui'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src/ui/pointer-drag.js'), 'export const ok = 1;\n');
      assert.deepEqual(previewFileStorageWords(root), []);
      fs.writeFileSync(path.join(root, 'src/ui/pointer-drag.js'), '// it never reads localStorage\n');
      assert.deepEqual(previewFileStorageWords(root), [{ file: 'src/ui/pointer-drag.js', text: 'localStorage' }]);
      fs.writeFileSync(path.join(root, 'src/ui/pointer-drag.js'), 'const lock = navigator.locks;\n');
      assert.deepEqual(previewFileStorageWords(root), [{ file: 'src/ui/pointer-drag.js', text: 'navigator.locks' }]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("this file's header names the pointer rule", () => {
    const head = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 140).join('\n').replace(/\n\/\/\s*/g, ' ');
    assert.match(head, /pointer {3}\(v1\.3\.5, brief item 15\) one pointer engine/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// v1.3.6 (Part 3): the list rules.

/** The eight files of the list and its pieces, (v1.3.7) the three of the task dialog's UI, (v1.4.3) select mode, (v1.4.4) the tiles' words and row, (v1.5.0, v1.5.1) the calendar, (v1.5.2) the date dialog and (v1.5.3) the rail. */
const LIST_FILES = ['src/ui/list.js', 'src/ui/list-model.js', 'src/ui/card.js', 'src/ui/actions.js', 'src/ui/searchbar.js', 'src/ui/sort.js', 'src/ui/md-dom.js',
  'src/theme/usercolor.js', 'src/ui/dialog-task.js', 'src/ui/task-model.js', 'src/ui/keyboard.js',
  'src/ui/select-mode.js', // v1.4.3: select mode (item 11)
  'src/ui/tile-model.js', 'src/ui/tiles.js', // v1.4.4: the saved tiles (items 6 and 7)
  'src/ui/calendar/model.js', 'src/ui/calendar/month.js', 'src/ui/view.js', // v1.5.0: the calendar (items 3, 5 and 9)
  'src/ui/calendar/week.js', // v1.5.1: the week (item 4)
  'src/ui/dialog-date.js', // v1.5.2: Move to date… (item 4)
  'src/ui/rail-model.js', 'src/ui/rail.js']; // v1.5.3: the rail's model (item 1) and the rail (item 2)
/** The files that may assign an element's `href` and `src` (by property): md-dom.js for a description's link, card.js for a pill and the pictures. */
const HREF_FILES = ['src/ui/md-dom.js', 'src/ui/card.js'];
const SRC_FILES = ['src/ui/card.js'];

/** [{ file, rule }] for every `mutateTasks(` call in src/ui/. */
function mutateTasksCalls(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (!file.startsWith('src/ui/')) continue;
    const code = stripComments(text);
    if (/\bmutateTasks\s*\(|\[\s*(['"`])mutateTasks\1\s*\]\s*\(/.test(code)) found.push({ file, rule: 'mutateTasks' });
  }
  return found;
}

/** [{ file, rule }] for the list files' forbidden ways to put markup, styles, links and pictures on the page. */
function listUses(sources) {
  const found = [];
  for (const [file, text] of Object.entries(sources)) {
    if (!LIST_FILES.includes(file)) continue;
    const code = stripComments(text);
    if (/setAttribute\s*\(\s*(['"`])style\1/i.test(code)) found.push({ file, rule: "setAttribute('style')" });
    if (/\.\s*cssText\b/.test(code)) found.push({ file, rule: 'cssText' });
    if (/setAttribute\s*\(\s*(['"`])href\1/i.test(code)) found.push({ file, rule: "setAttribute('href')" });
    if (/setAttribute\s*\(\s*(['"`])src\1/i.test(code)) found.push({ file, rule: "setAttribute('src')" });
    if (!HREF_FILES.includes(file) && /\.\s*href\s*=(?!=)/.test(code)) found.push({ file, rule: '.href =' });
    if (!SRC_FILES.includes(file) && /\.\s*src\s*=(?!=)/.test(code)) found.push({ file, rule: '.src =' });
  }
  return found;
}

/** The four files of the task dialog and its save sequence (v1.3.7). */
const TASK_FILES = ['src/ui/dialog-task.js', 'src/ui/task-model.js', 'src/ui/keyboard.js', 'src/core/tasksave.js'];

/** [{ file, rule }] for the task files' forbidden ways to make a URL, read a file's bytes or open a page. */
function taskUses(sources) {
  const found = [];
  const names = [
    ['createObjectURL', /\bcreateObjectURL\b/], ['FileReader', /\bFileReader\b/], ['readAsDataURL', /\breadAsDataURL\b/], ['new Blob(', /\bnew\s+Blob\s*\(/],
    ['window.open', /\bwindow\s*\.\s*open\s*\(/], ['.target =', /\.\s*target\s*=(?!=)/], ['location.assign', /\blocation\s*\.\s*assign\b/],
    ['location.replace', /\blocation\s*\.\s*replace\b/], ['location.href', /\blocation\s*\.\s*href\b/],
  ];
  for (const [file, text] of Object.entries(sources)) {
    if (!TASK_FILES.includes(file)) continue;
    const code = stripComments(text);
    for (const [rule, re] of names) if (re.test(code)) found.push({ file, rule });
    if (literalTexts(code).some((lit) => /^(?:blob|data):/.test(lit))) found.push({ file, rule: 'blob: or data: literal' });
  }
  return found;
}

/**
 * The Data files (v1.3.8, item 6): the fixed list the data rule judges; a file that does not exist yet is skipped (Parts 1 and 2 run in
 * parallel, the later parts create the rest). `keyboard.js` stays in TASK_FILES.
 */
const DATA_FILES = [
  'src/ui/data-model.js', 'src/ui/download.js', 'src/ui/exporter.js', 'src/ui/notices.js', 'src/ui/foreign.js', 'src/ui/import.js', 'src/ui/settings/data.js',
];
const DOWNLOAD = 'src/ui/download.js';
const NOTICES = 'src/ui/notices.js';

/**
 * [{ file, rule }] for the Data files' forbidden ways to make a URL, read a file's bytes or open a page. `createObjectURL`, `new Blob(` and `.href =`
 * only in src/ui/download.js (the one object URL of an export), except `.href = 'v1/'` (that exact string literal as the whole right-hand side) in
 * src/ui/notices.js (the classic link); `.download =` only in download.js; nowhere `FileReader`, `readAsDataURL`, a literal starting `blob:` or
 * `data:`, `window.open`, `.target =`, `location.assign|replace|href` (a reload is `location.reload()`, main.js only), `setAttribute('href'|'src'|
 * 'style'`, `.cssText`, `.innerHTML` (a bracket write of `href`, `download`, `target`, `innerHTML` or `cssText` too).
 */
function dataUses(sources) {
  const found = [];
  const names = [
    ['FileReader', /\bFileReader\b/], ['readAsDataURL', /\breadAsDataURL\b/],
    ['window.open', /\bwindow\s*\.\s*open\s*\(/], ['.target =', /\.\s*target\s*=(?!=)/], ['location.assign', /\blocation\s*\.\s*assign\b/],
    ['location.replace', /\blocation\s*\.\s*replace\b/], ['location.href', /\blocation\s*\.\s*href\b/],
    ["setAttribute('href')", /\.setAttribute\s*\(\s*(['"`])href\1/i], ["setAttribute('src')", /\.setAttribute\s*\(\s*(['"`])src\1/i],
    ["setAttribute('style')", /\.setAttribute\s*\(\s*(['"`])style\1/i], ['cssText', /\bcssText\b/], ['innerHTML', /\binnerHTML\b/],
    ['bracket write', /\[\s*(['"`])(?:href|download|target|innerHTML|cssText)\1\s*\]\s*=(?!=)/],
  ];
  for (const [file, text] of Object.entries(sources)) {
    if (!DATA_FILES.includes(file)) continue;
    const code = stripComments(text);
    for (const [rule, re] of names) if (re.test(code)) found.push({ file, rule });
    if (literalTexts(code).some((lit) => /^(?:blob|data):/.test(lit))) found.push({ file, rule: 'blob: or data: literal' });
    if (file !== DOWNLOAD) {
      if (/\bcreateObjectURL\b/.test(code)) found.push({ file, rule: 'createObjectURL' });
      if (/\bnew\s+Blob\s*\(/.test(code)) found.push({ file, rule: 'new Blob(' });
      if (/\.\s*download\s*\+?=(?!=)/.test(code)) found.push({ file, rule: '.download =' });
      for (const m of code.matchAll(/\.\s*href\s*\+?=(?!=)([^;\n]*)/g)) {
        if (file === NOTICES && /^\s*'v1\/'\s*$/.test(m[1])) continue;
        found.push({ file, rule: '.href =' });
      }
    }
  }
  return found;
}

describe('data: one object URL and one download link, in src/ui/download.js; no other way to make a URL, read a file or open a page (v1.3.8, item 6)', () => {
  test('the real tree: no forbidden use in the Data files that exist', () => {
    assert.deepEqual(dataUses(readSources()), []);
  });

  test('every Data file is in PREVIEW_FILES; download.js holds the one object URL (skipped while download.js is missing: Integrate checks it runs)', (t) => {
    for (const f of DATA_FILES) assert.ok(PREVIEW_FILES.includes(f), `${f} is in PREVIEW_FILES`);
    for (const f of ['src/core/previewcopy.js']) assert.ok(PREVIEW_FILES.includes(f), `${f} is in PREVIEW_FILES`);
    const sources = readSources();
    if (!Object.hasOwn(sources, DOWNLOAD)) {
      t.skip('src/ui/download.js does not exist yet');
      return;
    }
    assert.match(stripComments(sources[DOWNLOAD]), /\bcreateObjectURL\b/);
    assert.match(stripComments(sources[DOWNLOAD]), /\.\s*download\s*=/);
  });

  test('planted: createObjectURL, new Blob( and .href = outside download.js fail; the same in download.js pass', () => {
    const plant = (text, file) => dataUses({ [file]: text }).map((u) => u.rule);
    for (const file of DATA_FILES.filter((f) => f !== DOWNLOAD)) {
      assert.deepEqual(plant('const u = URL.createObjectURL(b);', file), ['createObjectURL'], file);
      assert.deepEqual(plant('const b = new Blob([x]);', file), ['new Blob('], file);
      assert.deepEqual(plant('a.download = name;', file), ['.download ='], file);
    }
    assert.deepEqual(plant('a.href = url;', 'src/ui/exporter.js'), ['.href =']);
    assert.deepEqual(plant('a.href=url;', 'src/ui/settings/data.js'), ['.href =']);
    assert.deepEqual(plant('a.href += x;', 'src/ui/import.js'), ['.href =']);
    assert.deepEqual(plant('const u = URL.createObjectURL(b); const b = new Blob([x]); a.href = u; a.download = n;', DOWNLOAD), []);
  });

  test("planted: link.href = url in notices.js fails, link.href = 'v1/' there passes; the exception is that exact literal and that file only", () => {
    const plant = (text, file = NOTICES) => dataUses({ [file]: text }).map((u) => u.rule);
    assert.deepEqual(plant('link.href = url;'), ['.href =']);
    assert.deepEqual(plant("link.href = 'v1/';"), []);
    assert.deepEqual(plant("link.href = 'v1/'\nlink.className = 'x';"), []);
    assert.deepEqual(plant("link.href = 'v1/' + x;"), ['.href =']);
    assert.deepEqual(plant("link.href = 'v1/x';"), ['.href =']);
    assert.deepEqual(plant('link.href = "v1/";'), ['.href =']);
    assert.deepEqual(plant("link.href = 'v1/' || url;"), ['.href =']);
    assert.deepEqual(plant("link.href = 'v1/';", 'src/ui/exporter.js'), ['.href ='], 'only notices.js has the exception');
    assert.deepEqual(plant("link.href = 'v1/';", 'src/ui/settings/data.js'), ['.href =']);
    assert.deepEqual(plant("if (a.href === b.href) {} if (a.href !== 'v1/') {}"), [], 'a comparison is no assignment');
  });

  test("planted: 'blob:' + x and a data: template fail anywhere in the Data files, a mention in the middle of a string passes", () => {
    const plant = (text, file) => dataUses({ [file]: text }).map((u) => u.rule);
    assert.deepEqual(plant("const u = 'blob:' + x;", 'src/ui/settings/data.js'), ['blob: or data: literal']);
    assert.deepEqual(plant('const u = `data:text/plain,${x}`;', 'src/ui/import.js'), ['blob: or data: literal']);
    assert.deepEqual(plant("const u = 'blob:' + x;", DOWNLOAD), ['blob: or data: literal'], 'not even download.js builds one by hand');
    assert.deepEqual(plant('const s = "no blob: or data: here";', 'src/ui/data-model.js'), []);
  });

  test('planted: each other banned name fails in every Data file, comments and other files pass', () => {
    const at = (...parts) => parts.join('.'); // built, so specs-grep.test.js does not read them as navigation of this file
    const cases = [
      ['const r = new FileReader(); r.readAsDataURL(f);', ['FileReader', 'readAsDataURL']],
      [`${at('window', 'open')}(u, '_blank');`, ['window.open']],
      ["a.target = '_blank';", ['.target =']],
      [`${at('location', 'assign')}(u);`, ['location.assign']],
      [`${at('location', 'replace')}(u);`, ['location.replace']],
      [`${at('location', 'href')} = u;`, ['location.href', '.href =']],
      ["a.setAttribute('href', u);", ["setAttribute('href')"]],
      ['img.setAttribute("src", u);', ["setAttribute('src')"]],
      ["el.setAttribute('style', 'color: red');", ["setAttribute('style')"]],
      ['el.style.cssText = x;', ['cssText']],
      ['el.innerHTML = x;', ['innerHTML']],
      ["a['href'] = u;", ['bracket write']],
      ["a['download'] = n;", ['bracket write']],
    ];
    for (const file of DATA_FILES) {
      for (const [text, rules] of cases) {
        const expected = file === DOWNLOAD ? rules.filter((r) => r !== '.href =') : rules; // download.js may assign .href (its one link), not through location
        assert.deepEqual(dataUses({ [file]: text }).map((u) => u.rule), expected, `${file}: ${text}`);
      }
    }
    assert.deepEqual(dataUses({ 'src/ui/settings/data.js': '// no createObjectURL, no FileReader, el.innerHTML or an open call here\nif (e.target === x) {} const t = e.target;' }), []);
    assert.deepEqual(dataUses({ 'src/ui/card.js': 'a.href = u; el.innerHTML = x; const b = new Blob([1]);' }), [], 'only the Data files are judged');
    assert.deepEqual(dataUses({ 'src/ui/keyboard.js': 'a.href = u;' }), [], 'keyboard.js stays in TASK_FILES');
  });
});

describe('list: every write is a store operation, and the list files put no markup, style string or link by attribute (v1.3.6)', () => {
  test('the real tree: no mutateTasks call in src/ui/, and no forbidden use in the list files', () => {
    const sources = readSources();
    assert.deepEqual(mutateTasksCalls(sources), []);
    assert.deepEqual(listUses(sources), []);
  });

  test('the list files exist and are in PREVIEW_FILES (the rules are not vacuous)', () => {
    const sources = readSources();
    // Changes on purpose in v1.4.4: the tiles' words and row join the list.
    // Changes on purpose in v1.5.0: the calendar joins the list. Changes on purpose in v1.5.1: the week joins it. Changes on purpose in v1.5.2: the date dialog.
    // Changes on purpose in v1.5.3: the rail.
    assert.equal(LIST_FILES.length, 21, 'v1.4.4 adds src/ui/tile-model.js and src/ui/tiles.js to the twelve, v1.5.0 src/ui/calendar/model.js, month.js and src/ui/view.js, v1.5.1 calendar/week.js, v1.5.2 dialog-date.js, v1.5.3 rail-model.js and rail.js');
    assert.ok(LIST_FILES.includes('src/ui/rail-model.js') && LIST_FILES.includes('src/ui/rail.js'));
    assert.ok(LIST_FILES.includes('src/ui/dialog-date.js'));
    assert.ok(LIST_FILES.includes('src/ui/calendar/model.js') && LIST_FILES.includes('src/ui/calendar/month.js') && LIST_FILES.includes('src/ui/view.js'));
    assert.ok(LIST_FILES.includes('src/ui/calendar/week.js'));
    assert.ok(LIST_FILES.includes('src/ui/tile-model.js') && LIST_FILES.includes('src/ui/tiles.js'));
    assert.ok(LIST_FILES.includes('src/ui/select-mode.js'));
    for (const f of LIST_FILES) {
      assert.ok(Object.hasOwn(sources, f), f);
      assert.ok(PREVIEW_FILES.includes(f), `${f} is in PREVIEW_FILES`);
    }
    assert.ok(/\.href\s*=/.test(stripComments(sources['src/ui/md-dom.js'])) && /\.href\s*=/.test(stripComments(sources['src/ui/card.js'])));
    assert.ok(/\.src\s*=/.test(stripComments(sources['src/ui/card.js'])));
  });

  test('planted: a mutateTasks call in src/ui/ fails (by name, by bracket), a comment, a store method of another name and src/core pass', () => {
    assert.deepEqual(mutateTasksCalls({ 'src/ui/list.js': 'store.mutateTasks((list) => list);' }), [{ file: 'src/ui/list.js', rule: 'mutateTasks' }]);
    assert.equal(mutateTasksCalls({ 'src/ui/settings/x.js': "store['mutateTasks'](fn);" }).length, 1);
    assert.equal(mutateTasksCalls({ 'src/ui/a.js': 'await mutateTasks (fn);' }).length, 1);
    assert.deepEqual(mutateTasksCalls({ 'src/ui/a.js': '// store.mutateTasks(fn) is not for the UI\nstore.updateItem(id, patch);' }), []);
    assert.deepEqual(mutateTasksCalls({ 'src/core/undo.js': 'await store.mutateTasks(fn, { name });' }), []);
  });

  test('planted: a style string, cssText, a link or a picture set by attribute, and a .href or .src assignment out of place, fail', () => {
    const plant = (text, file = 'src/ui/list.js') => listUses({ [file]: text }).map((u) => u.rule);
    assert.deepEqual(plant("el.setAttribute('style', 'color: red');"), ["setAttribute('style')"]);
    assert.deepEqual(plant('el.setAttribute("Style", x);'), ["setAttribute('style')"]);
    assert.deepEqual(plant('el.style.cssText = x;'), ['cssText']);
    assert.deepEqual(plant("a.setAttribute('href', u);", 'src/ui/card.js'), ["setAttribute('href')"]);
    assert.deepEqual(plant("img.setAttribute('src', u);", 'src/ui/card.js'), ["setAttribute('src')"]);
    assert.deepEqual(plant('a.href = url;'), ['.href =']);
    assert.deepEqual(plant('img.src = url;', 'src/ui/md-dom.js'), ['.src =']);
    assert.deepEqual(plant('img.src = url;', 'src/ui/actions.js'), ['.src =']);
    assert.deepEqual(plant('a.href = url;', 'src/theme/usercolor.js'), ['.href =']);
  });

  test('planted: the allowed places, comparisons, comments and other files pass', () => {
    assert.deepEqual(listUses({ 'src/ui/md-dom.js': 'a.href = token.href;' }), []);
    assert.deepEqual(listUses({ 'src/ui/card.js': 'a.href = url; img.src = url;' }), []);
    assert.deepEqual(listUses({ 'src/ui/list.js': 'if (a.href === b.href) {} if (img.src !== x) {} // a.href = 1\nconst src = 1;' }), []);
    assert.deepEqual(listUses({ 'src/ui/pointer-drag.js': "el.setAttribute('style', x); a.href = u;" }), [], 'only the eleven files are judged');
    assert.deepEqual(listUses({ 'src/ui/dialog-task.js': 'img.src = url;' }).map((u) => u.rule), ['.src ='], 'the dialog never assigns a picture itself');
    assert.deepEqual(listUses({ 'src/ui/keyboard.js': 'a.href = u;' }).map((u) => u.rule), ['.href =']);
    assert.deepEqual(listUses({ 'src/ui/menus.js': 'b.src = u;' }), []);
  });

  test('md-dom.js holds no HTML sink: the sink rule fails a planted one there and passes the real file', () => {
    const sources = readSources();
    assert.deepEqual(sinkUses({ 'src/ui/md-dom.js': sources['src/ui/md-dom.js'] }), []);
    assert.deepEqual(sinkUses({ 'src/ui/md-dom.js': `${sources['src/ui/md-dom.js']}\nel.innerHTML = text;` }), [{ file: 'src/ui/md-dom.js', rule: 'innerHTML' }]);
    assert.equal(sinkUses({ 'src/ui/md-dom.js': 'el.insertAdjacentHTML("beforeend", x);' }).length, 1);
  });

  test('planted: a draggable property or attribute in a list file fails the pointer rule; the colors rule fails a literal color there', () => {
    assert.deepEqual(dragUses({ 'src/ui/list.js': 'li.draggable = true;' }).map((u) => u.rule), ['draggable property']);
    assert.deepEqual(dragUses({ 'src/ui/card.js': "li.setAttribute('draggable', 'true');" }).map((u) => u.rule), ['literal']);
    assert.equal(dragUses({ 'src/ui/list.js': "li.addEventListener('dragstart', f);" }).length, 1);
    assert.equal(colorLiterals({ 'src/ui/card.js': "el.style.setProperty('--c', '#7c3aed');" }).length, 1);
    assert.equal(colorLiterals({ 'src/theme/usercolor.js': "const c = 'rgb(1, 2, 3)';" }).length, 1);
    assert.deepEqual(colorLiterals({ 'src/theme/presets.js': "const c = '#7c3aed';" }), [], 'presets.js stays the one exemption');
  });

  test('the task rule: the dialog, its model, the keyboard and the save sequence make no URL and open no page (v1.3.7)', () => {
    const sources = readSources();
    assert.deepEqual(taskUses(sources), []);
    for (const f of TASK_FILES) {
      assert.ok(Object.hasOwn(sources, f), f);
      assert.ok(PREVIEW_FILES.includes(f), `${f} is in PREVIEW_FILES`);
    }
  });

  test('planted: each banned name, a blob: or data: literal and a location write fail the task rule, in every file of it', () => {
    const plant = (text, file = 'src/ui/dialog-task.js') => taskUses({ [file]: text }).map((u) => u.rule);
    const at = (...parts) => parts.join('.'); // the planted calls are built, so specs-grep.test.js does not read them as navigation of this file
    assert.deepEqual(plant('const u = URL.createObjectURL(file);'), ['createObjectURL']);
    assert.deepEqual(plant('const r = new FileReader(); r.readAsDataURL(f);', 'src/core/tasksave.js'), ['FileReader', 'readAsDataURL']);
    assert.deepEqual(plant('const b = new Blob([x]);', 'src/ui/task-model.js'), ['new Blob(']);
    assert.deepEqual(plant(`${at('window', 'open')}(x, '_blank');`, 'src/ui/keyboard.js'), ['window.open']);
    assert.deepEqual(plant("a.target = '_blank';"), ['.target =']);
    assert.deepEqual(plant(`${at('location', 'assign')}(x);`), ['location.assign']);
    assert.deepEqual(plant(`${at('location', 'replace')}(x);`), ['location.replace']);
    assert.deepEqual(plant(`${at('location', 'href')} = x;`), ['location.href']);
    assert.deepEqual(plant("const u = 'blob:abc';"), ['blob: or data: literal']);
    assert.deepEqual(plant('const u = `data:text/plain,${x}`;'), ['blob: or data: literal']);
  });

  test('planted: comments, a comparison of .target, an event target and other files pass the task rule', () => {
    assert.deepEqual(taskUses({ 'src/ui/dialog-task.js': '// no createObjectURL, no new Blob( and no open call here\nif (e.target === x) {} const t = e.target; const s = "a blob: in the middle";' }), []);
    assert.deepEqual(taskUses({ 'src/ui/card.js': 'a.target = "_blank"; const u = URL.createObjectURL(b);' }), [], 'only the four files are judged');
  });

  test("this file's header names the list rule", () => {
    const head = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 150).join('\n').replace(/\n\/\/\s*/g, ' ');
    assert.match(head, /list {6}\(v1\.3\.6, brief "Changed, unit"\) every list write is a store operation with an Undo/);
  });
});

describe('v1.6.0: the preview files and the URL rule hold the theme editor\'s modules', () => {
  const FILES = ['src/theme/draft.js', 'src/theme/library.js', 'src/ui/settings/theme-model.js', 'src/ui/settings/theme-editor.js',
    'src/ui/settings/shadow-picker.js'];
  /** The theme editor's files that name `createObjectURL` in their code. */
  const objectUrlUses = (sources) => FILES.filter((f) => Object.hasOwn(sources, f) && /\bcreateObjectURL\b/.test(stripComments(sources[f])));

  test('PREVIEW_FILES holds the five new src/ files (skipped while missing); a planted one that names a storage API is found', () => {
    for (const f of FILES) assert.ok(PREVIEW_FILES.includes(f), f);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-greps-'));
    try {
      assert.deepEqual(previewFileStorageWords(root), [], 'missing files are skipped');
      fs.mkdirSync(path.join(root, 'src/theme'), { recursive: true });
      fs.mkdirSync(path.join(root, 'src/ui/settings'), { recursive: true });
      for (const f of FILES) fs.writeFileSync(path.join(root, f), '// it never reads localStorage\n');
      assert.deepEqual(previewFileStorageWords(root), FILES.map((file) => ({ file, text: 'localStorage' })));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('none of them makes an object URL; a planted one is found, a comment and another file are not', () => {
    assert.deepEqual(objectUrlUses(readSources()), []);
    for (const file of FILES) assert.deepEqual(objectUrlUses({ [file]: 'const u = URL.createObjectURL(blob);' }), [file], file);
    assert.deepEqual(objectUrlUses({ 'src/theme/library.js': '// no createObjectURL here', 'src/ui/download.js': 'URL.createObjectURL(b);' }), []);
  });
});

describe('feedback: the report and its form read nothing stored, send nothing and reach the clipboard one way (v1.9.0)', () => {
  const rules = (sources) => feedbackUses(sources).map((u) => u.rule);
  const inReport = (line) => rules({ [FEEDBACK]: line });
  const inForm = (line) => rules({ [FEEDBACK_DIALOG]: line });

  test('the real tree has none of it, and both files are in PREVIEW_FILES', () => {
    const sources = readSources();
    assert.deepEqual(feedbackUses(sources), []);
    assert.ok(Object.hasOwn(sources, FEEDBACK), 'the rule reads the report');
    for (const f of [FEEDBACK, FEEDBACK_DIALOG]) assert.ok(PREVIEW_FILES.includes(f), `${f} is in PREVIEW_FILES`);
  });

  // Changes on purpose in v1.9.1 (item 5): net/feedback-send.js is the form's fifth import.
  test('planted: the report imports nothing, the form only its five', () => {
    assert.deepEqual(inReport("import { x } from '../core/bus.js';"), ['import ../core/bus.js']);
    assert.deepEqual(inReport("import './x.js';"), ['import ./x.js']);
    assert.deepEqual(inReport("export { x } from './x.js';"), ['import ./x.js']);
    assert.deepEqual(inReport("const m = import('./x.js');"), ['import import(']);
    const five = FEEDBACK_IMPORTS.map((spec, i) => `import { a${i} } from '${spec}';`).join('\n');
    assert.equal(FEEDBACK_IMPORTS.length, 5);
    assert.deepEqual(inForm(five), []);
    assert.deepEqual(inForm("import {\n  a,\n  b,\n} from './dialogs.js';"), []);
    assert.deepEqual(inForm(`${five}\nimport { readText } from '../core/storage.js';`), ['import ../core/storage.js']);
    assert.deepEqual(inForm("import { x } from './list-model.js';"), ['import ./list-model.js']);
  });

  test('planted: neither names fetch, KEYS, hw., mp., createObjectURL or new Blob(', () => {
    const cases = [
      ["fetch('/api/feedback');", 'fetch'], ['const send = fetch;', 'fetch'], ["window['fetch'](url);", 'fetch'], ["const s = 'Failed to fetch it';", 'fetch'],
      ['const k = KEYS.tasks;', 'KEYS'], ["const k = 'hw.tasks';", 'hw.'], ["const k = 'mp.reminders';", 'mp.'], ['URL.createObjectURL(b);', 'createObjectURL'],
      ['const b = new Blob([t]);', 'new Blob('], ['const b = new window.Blob([t]);', 'new Blob('],
    ];
    for (const [line, rule] of cases) {
      assert.deepEqual(inReport(line), [rule], line);
      assert.deepEqual(inForm(line), [rule], line);
    }
    assert.deepEqual(inReport("const F = ['Failed to fetch', 'NetworkError when attempting to fetch resource.'];"), [], 'the two sentences of the known forms');
    assert.deepEqual(inForm("const F = 'Failed to fetch';"), ['fetch'], 'the form has no such sentence');
    assert.deepEqual(inReport("// no fetch, KEYS, hw.tasks or mp. here\nconst box = 'mp-feedback'; const tmp = a.tmp.b;"), []);
  });

  test('planted: the clipboard only in the form, and only as clipboard.writeText', () => {
    assert.deepEqual(inForm('navigator.clipboard.writeText(text); doc.defaultView.navigator.clipboard?.writeText(text);'), []);
    for (const line of ['navigator.clipboard.readText();', 'const c = navigator.clipboard;', 'const { clipboard } = navigator;', 'new ClipboardItem({});', "e.clipboardData.getData('text');", 'clipboard.write([item]);']) {
      assert.deepEqual(inForm(line), ['clipboard'], line);
    }
    for (const file of [FEEDBACK, 'src/ui/card.js', 'src/main.js']) assert.deepEqual(rules({ [file]: 'navigator.clipboard.writeText(t);' }), ['clipboard'], file);
  });

  test('planted: the form has no execCommand, location or document, and uses doc and its window for a few things only', () => {
    const fine = "const a = doc.createElement('p'); const b = doc.activeElement; const win = doc.defaultView; const c = doc.getElementById('feedback-button');\n"
      + "win.navigator.userAgent; win.innerWidth; win?.innerHeight; win.devicePixelRatio; doc.defaultView.navigator.clipboard.writeText(t);\n"
      + "openDialog(doc, {}); const d = a.querySelector('pre'); const t = 'Read the document.'; const n = doc?.activeElement;";
    assert.deepEqual(inForm(fine), []);
    const cases = [
      ["doc.execCommand('copy');", ['execCommand', 'doc.execCommand']], ["a.execCommand('copy');", ['execCommand']], ['const u = win.location.href;', ['location', 'win']],
      ["doc.querySelector('pre');", ['doc.querySelector']], ["doc.querySelectorAll('p');", ['doc.querySelectorAll']], ["doc?.querySelector('p');", ['doc.querySelector']],
      ['doc.body.append(el);', ['doc.body']], ["doc.getElementById('new-button');", ['doc.getElementById']], ['doc.getElementById(id);', ['doc.getElementById']],
      ["doc['body'];", ['doc.[]']], ["doc?.['body'];", ['doc.[]']], ["document.querySelector('p');", ['document member']], ["el.ownerDocument.body;", ['ownerDocument']],
      ['const d = doc; d.body.append(el);', ['doc under another name']], ['const { body } = doc;', ['doc under another name']],
      ["win.document.querySelector('p');", ['document member', 'win']], ['window.document.body;', ['document member']],
      ['globalThis.document?.title;', ['document member']], ['doc.defaultView.document.body;', ['document member', 'defaultView']],
      ['const { document: d } = win;', ['win']], ['const w = win;', ['win']], ["win['document'];", ['win']], ['win.parent;', ['win']],
      ['const w = doc.defaultView;', ['defaultView']], ["doc.defaultView['document'];", ['defaultView']], ['const { defaultView } = doc;', ['doc under another name', 'defaultView']],
      ['doc.activeElement.getRootNode().body;', ['getRootNode']],
    ];
    for (const [line, expected] of cases) assert.deepEqual(inForm(line), expected, line);
    assert.deepEqual(rules({ 'src/ui/toasts.js': 'doc.body.append(el); const u = location.href;' }), [], 'only the two files are judged');
  });
});

describe('send: one request of the feedback route, in one module that stores and logs nothing (v1.9.1)', () => {
  const rules = (sources) => sendUses(sources).map((u) => u.rule);
  const inSend = (line) => rules({ [FEEDBACK_SEND]: line });

  test('the real tree has none of it; the module names the route and is in PREVIEW_FILES', () => {
    const sources = readSources();
    assert.deepEqual(sendUses(sources), []);
    assert.ok(/fetch\('\/api\/feedback'/.test(sources[FEEDBACK_SEND] ?? ''), 'the rule is not vacuous');
    assert.ok(PREVIEW_FILES.includes(FEEDBACK_SEND));
  });

  test('planted: the route and the module are named nowhere else, the form\'s import apart', () => {
    assert.deepEqual(rules({ 'src/main.js': "fetch('/api/feedback');" }), ['api/feedback']);
    assert.deepEqual(rules({ 'src/ui/dialog-feedback.js': '// posts to api/feedback' }), ['api/feedback']);
    assert.deepEqual(rules({ 'src/main.js': "import { sendReport } from './net/feedback-send.js';" }), ['feedback-send']);
    assert.deepEqual(rules({ 'src/ui/dialog-feedback.js': "import { sendReport } from '../net/feedback-send.js';" }), []);
  });

  test('planted: the module imports nothing and holds no keepalive, Authorization, storage name or log', () => {
    const cases = [
      ["import { x } from './feedback.js';", ['import ./feedback.js']], ['const o = { keepalive: true };', ['keepalive']], ['// with keepalive', ['keepalive']],
      ["const h = { Authorization: t };", ['Authorization']], ['// no authorization header', ['Authorization']], ['localStorage.getItem(k);', ['storage']],
      ['sessionStorage.setItem(k, v);', ['storage']], ['indexedDB.open(n);', ['storage']], ['caches.open(n);', ['storage']], ['navigator.locks.request(n, f);', ['storage']],
      ['navigator.storage.estimate();', ['storage']], ['const c = document.cookie;', ['storage']], ["const k = 'mp.reminders';", ['storage']],
      ['const k = KEYS.tasks;', ['storage']], ["console.warn('x');", ['console']],
    ];
    for (const [line, expected] of cases) assert.deepEqual(inSend(line), expected, line);
    assert.deepEqual(inSend("const headers = { 'Content-Type': 'application/json' }; // no storage, no log"), []);
  });
});
