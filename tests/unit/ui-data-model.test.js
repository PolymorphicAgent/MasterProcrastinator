// Unit tests of src/ui/data-model.js (v1.3.8, item 7): every sentence of the Data tab, the notices, the dialogs and the old-tab question, and the
// functions that turn a result of src/core/ into one. Pure, in Node.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): `prerelease` labelled by the running
// version (a constant) instead of the record's `app`; `causes[0]` assumed (the inline notice names the first cause only, or crashes on an empty list); the
// "A copy from ..." sentence shown when `backupId` is null; an unknown reason rendered as a success (`written`); an `app` shown without `isVersion`; a
// settings field outside the map shown by its name; a file name uncut; `exportedAt` shown without the ISO check; positions uncapped.
// v1.7.3 (Stored files): the date left in when `after` is null; `It goes` for several; a past `after` shown as a date; a stop without its own sentence; `tiles`
// or `settings` in one form only; the wait not replaced by a stop; a `noop` sentence that ignores `kept` or `gone`; the singular forms dropped.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { CLEANUP_REFUSALS, CLEANUP_STOPS } from '../../src/core/cleanup.js';
import { KEYS } from '../../src/core/schema.js';
import { readOnlyText } from '../../src/ui/list-model.js';
import {
  DATA_WORDS, FILES_QUESTION, backupAria, backupCountText, backupLabel, backupMadeBy, backupWhen, causeText, cleanupDeleteOutcome, cleanupFindOutcome, cleanupQuestion,
  cleanupStopText, completedRow, copyDeleteOutcome, copyExportOutcome, copyRow,
  countOf, cutName, deleteBackupOutcome, eventsRow, exportFailed, exportGaps, exported, foreignAnswerOutcome, foreignQuestion, groupName, groupNoticeView, importGates, importGroups,
  importOutcome, importSummary, importTitle, indexList, inlineCauseText, nameList, noticeView, persistRequestText, persistedText, reasonText, refusalText, resetOutcome,
  resetQuestion, restoreGates, restoreGroups, restoreLabel, restoreOutcome, restoreSummary, settingsChange, shownApp, storageUsage, undoOutcome, unusedRow,
  waitingRow, welcomeCopyText,
} from '../../src/ui/data-model.js';

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).getTime();
const WHEN = at(2026, 12, 20, 14, 3);
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const SUCCESS = /^(?:Imported|Replaced your|Restored|Undone|Exported|Backup deleted|Put back|Cleared|Reset|Deleted|The preview copy is deleted)/;

describe('importing the module in Node', () => {
  test('it loads with no document, is frozen, and holds no DOM, storage or HTML sink', () => {
    assert.equal(typeof globalThis.document, 'undefined');
    assert.equal(Object.isFrozen(DATA_WORDS), true);
    assert.equal(Object.isFrozen(DATA_WORDS.actions), true);
    assert.equal(Object.isFrozen(FILES_QUESTION), true);
    const code = read('src/ui/data-model.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const banned of [/\bdocument\b/, /\bwindow\b/, /innerHTML/, /localStorage/, /indexedDB/, /\bfetch\(/, /\bconsole\./, /createObjectURL/, /\bnew Blob\(/, /\bDate\.now\(/, /\bnew Date\(\)/]) {
      assert.doesNotMatch(code, banned, String(banned));
    }
  });
});

describe('shown values', () => {
  test('backupWhen: local, 24-hour, month names; invalid instants give an empty string', () => {
    assert.equal(backupWhen(WHEN), 'Dec 20, 2026, 14:03');
    assert.equal(backupWhen(at(2026, 1, 5, 0, 7)), 'Jan 5, 2026, 00:07');
    for (const bad of [9e15, -9e15, Number.NaN, Infinity, '1', null, undefined, {}, 1e300]) assert.equal(backupWhen(bad), '', String(bad));
  });

  test('countOf: one is singular, a count that is not a safe non-negative integer is 0, thousands are separated', () => {
    assert.equal(countOf(1, 'task'), '1 task');
    assert.equal(countOf(2, 'task'), '2 tasks');
    assert.equal(countOf(0, 'file'), '0 files');
    assert.equal(countOf(20000, 'task'), '20,000 tasks');
    for (const bad of [-1, 1.5, Number.NaN, '3', null, Infinity, 2 ** 60]) assert.equal(countOf(bad, 'task'), '0 tasks', String(bad));
    assert.throws(() => countOf(1, ''), /^TypeError: countOf: /);
  });

  test('cutName: 80 code points with an ellipsis, control and override characters out, never a throw', () => {
    assert.equal(cutName('todo-list.json'), 'todo-list.json');
    assert.equal(cutName('x'.repeat(80)), 'x'.repeat(80));
    assert.equal(cutName('x'.repeat(81)), `${'x'.repeat(80)}…`);
    assert.equal(cutName('😀'.repeat(81)), `${'😀'.repeat(80)}…`, 'code points, not UTF-16 units');
    assert.equal(cutName('a\u202Eb\u202Ac\u2066d\u0000e\nf\u007fg'), 'abcdefg');
    assert.equal(cutName('x'.repeat(1_000_000)).length, 81);
    for (const bad of [null, undefined, 5, {}, []]) assert.equal(cutName(bad), '');
  });

  test('shownApp: a version only; anything else is "an unknown version"', () => {
    assert.equal(shownApp('1.3.7'), '1.3.7');
    assert.equal(shownApp('1.4.0-rc.1'), '1.4.0-rc.1');
    for (const bad of ['x', '', '1.3', '<img src=x onerror=alert(1)>', 'x'.repeat(1_000_000), `1.0.0-${'a'.repeat(100)}`, null, 5, undefined]) {
      assert.equal(shownApp(bad), 'an unknown version', String(bad).slice(0, 20));
    }
  });

  test('indexList: 1-based positions, at most 10, then "and n more"; non-indices are dropped', () => {
    assert.equal(indexList([0, 4]), '1, 5');
    assert.equal(indexList(Array.from({ length: 10 }, (_, i) => i)), '1, 2, 3, 4, 5, 6, 7, 8, 9, 10');
    assert.equal(indexList(Array.from({ length: 12 }, (_, i) => i)), '1, 2, 3, 4, 5, 6, 7, 8, 9, 10 and 2 more');
    const huge = indexList(Array.from({ length: 100000 }, (_, i) => i));
    assert.match(huge, /^1, 2, 3, 4, 5, 6, 7, 8, 9, 10 and 99,990 more$/);
    assert.equal(indexList([-1, 1.5, 'x', null]), '');
    assert.equal(indexList('x'), '');
  });

  test('nameList: names cut, at most 10, a missing name is "file"', () => {
    assert.equal(nameList(['a.png', 'b.png']), 'a.png, b.png');
    assert.equal(nameList(['a', '', 5]), 'a, file, file');
    const names = Array.from({ length: 14 }, (_, i) => `n${i}`);
    assert.equal(nameList(names), 'n0, n1, n2, n3, n4, n5, n6, n7, n8, n9 and 4 more');
    assert.equal(nameList(['x'.repeat(500)]).length, 81);
  });

  test('groupName: a group key or name, and null for anything else', () => {
    assert.equal(groupName(KEYS.themes), 'themes');
    assert.equal(groupName(KEYS.settings), 'settings');
    assert.equal(groupName(KEYS.tiles), 'tiles');
    assert.equal(groupName('tiles'), 'tiles');
    for (const bad of [KEYS.tasks, 'hw.tasks', 'constructor', '__proto__', 'toString', '', null, 5]) assert.equal(groupName(bad), null, String(bad));
  });
});

describe('causes', () => {
  test('causeText: the three clauses of v1.2.4, and the generic one for every other cause', () => {
    assert.equal(causeText('full'), 'storage is full');
    assert.equal(causeText('lock-wait'), 'another tab of the app is busy');
    for (const c of ['timeout', 'unavailable', 'stale', 'closed', 'protect', 'stringify', 'unstable', 'lock', 'zzz', undefined, null, 5]) assert.equal(causeText(c), "storage didn't respond", String(c));
    assert.equal(inlineCauseText('full'), 'storage is full');
    assert.equal(inlineCauseText('unavailable'), "file storage isn't available");
    assert.equal(inlineCauseText('unreadable'), "a file can't be read");
    assert.equal(inlineCauseText('zzz'), "storage didn't respond");
  });
});

describe('backups', () => {
  test('backupLabel: every kind; prerelease names the record\'s own app, not the running one', () => {
    assert.equal(backupLabel({ kind: 'pre2' }), 'Before the new version');
    assert.equal(backupLabel({ kind: 'prerelease', app: '1.3.6' }), 'Before 1.3.6');
    assert.equal(backupLabel({ kind: 'prerelease', app: '1.2.0' }), 'Before 1.2.0');
    assert.equal(backupLabel({ kind: 'daily' }), 'Daily');
    assert.equal(backupLabel({ kind: 'preimport' }), 'Before an import');
    assert.equal(backupLabel({ kind: 'prerestore' }), 'Before a restore');
    assert.equal(backupLabel({ kind: 'foreign' }), 'Replaced by an older tab');
    assert.equal(backupLabel({ kind: 'shadow' }), 'Latest automatic copy');
    for (const kind of ['zzz', '', undefined, null, 'constructor']) assert.equal(backupLabel({ kind }), 'Backup', String(kind));
    assert.throws(() => backupLabel(null), /^TypeError: backupLabel: /);
  });

  test('a record app that is not a version: "Before an update" and "made by an unknown version"', () => {
    assert.equal(backupLabel({ kind: 'prerelease', app: 'x' }), 'Before an update');
    assert.equal(backupLabel({ kind: 'prerelease', app: '<script>alert(1)</script>' }), 'Before an update');
    assert.equal(backupLabel({ kind: 'prerelease', app: null }), 'Before an update');
    assert.equal(backupMadeBy('1.3.7'), 'made by 1.3.7');
    assert.equal(backupMadeBy('x'), 'made by an unknown version');
    assert.equal(backupMadeBy('x'.repeat(10 ** 6)), 'made by an unknown version');
  });

  test('backupAria names the label and the date; a date that is not shown is left out', () => {
    assert.equal(backupAria('Restore', { kind: 'prerelease', app: '1.3.7', createdAt: WHEN }), 'Restore Before 1.3.7, Dec 20, 2026, 14:03');
    assert.equal(backupAria('Delete', { kind: 'daily', createdAt: WHEN }), 'Delete Daily, Dec 20, 2026, 14:03');
    assert.equal(backupAria('Export', { kind: 'daily', createdAt: 9e15 }), 'Export Daily');
    assert.equal(backupAria('Export', { kind: 'daily' }), 'Export Daily');
    assert.throws(() => backupAria('Remove', { kind: 'daily' }), /^TypeError: backupAria: /);
  });

  test('backupCountText: pending, a count, unreadable and a failed count', () => {
    assert.equal(backupCountText(undefined), '…');
    assert.equal(backupCountText(null), '…');
    assert.equal(backupCountText({ status: 'ok', count: 1, tasks: 'ok' }), '1 task');
    assert.equal(backupCountText({ status: 'ok', count: 12, tasks: 'ok' }), '12 tasks');
    assert.equal(backupCountText({ status: 'ok', count: null, tasks: 'unreadable' }), "tasks can't be read");
    assert.equal(backupCountText({ status: 'refused', reason: 'missing' }), 'tasks not counted');
    assert.equal(backupCountText({ status: 'failed', cause: 'unavailable' }), 'tasks not counted');
  });
});

/** The sentences a hostile value must never reach. */
const HOSTILE = '<img src=x onerror=alert(1)>';

describe('every result has a sentence, read from the sources of io.js and store.js', () => {
  const sources = `${read('src/core/io.js')}\n${read('src/core/store.js')}`;
  const grab = (re) => [...new Set([...sources.matchAll(re)].map((m) => m[1]))].sort();
  const reasons = [...new Set([...grab(/refusedFor\('([a-z-]+)'/g), ...grab(/reason: '([a-z-]+)'/g)])].sort();
  const causes = grab(/cause: '([a-z-]+)'/g);
  const statuses = grab(/status: '([a-z-]+)'/g);

  test('the sources still hold the strings this table is about (the table is not vacuous)', () => {
    for (const r of ['changed', 'closed', 'done', 'files', 'malformed', 'missing', 'mp-backup', 'mp-theme', 'newer-version', 'not-json', 'not-loaded', 'raw-export', 'read-only', 'size',
      'stale-plan', 'unknown-format', 'unreadable', 'unreadable-backup', 'unreadable-file', 'first-load', 'foreign-pending', 'inline', 'no-memory', 'not-malformed', 'not-pending', 'repeated']) {
      assert.ok(reasons.includes(r), `reason ${r} is in the sources`);
    }
    for (const c of ['closed', 'lock', 'protect', 'unavailable', 'lock-wait', 'stale', 'stringify', 'unstable']) assert.ok(causes.includes(c), `cause ${c} is in the sources`);
    for (const s of ['failed', 'noop', 'ok', 'refused', 'skipped', 'written']) assert.ok(statuses.includes(s), `status ${s} is in the sources`);
  });

  test('every reason: a sentence that is neither a success nor the raw string, for every action', () => {
    for (const reason of reasons) {
      for (const action of ['generic', 'import', 'restore', 'export', 'delete', 'reset', 'answer', 'clear']) {
        const text = reasonText(reason, { at: [0, 2], why: 'unreadable', key: KEYS.themes, cause: 'full' }, action);
        assert.equal(typeof text, 'string');
        assert.notEqual(text, '', `${reason}/${action}`);
        assert.notEqual(text, reason);
        if (reason.includes('-')) assert.ok(!text.includes(reason), `the raw reason ${reason} is not in "${text}"`);
        assert.doesNotMatch(text, SUCCESS, `${reason}/${action} is no success sentence`);
        assert.doesNotMatch(text, /hw\.|mp\./, 'no storage key');
        const plain = reasonText(reason, { at: [0, 2], why: 'unreadable', key: KEYS.themes }, action);
        assert.doesNotMatch(plain, /^Nothing was changed\. /, `${reason}/${action} has a sentence of its own, not the fallback for an unknown reason`);
      }
    }
  });

  test('every reason through each apply\'s outcome: an error, nothing opened as a success', () => {
    for (const reason of reasons) {
      for (const fn of [importOutcome, (r) => restoreOutcome(r, 'Daily'), undoOutcome, foreignAnswerOutcome, (r) => resetOutcome(r, KEYS.themes), deleteBackupOutcome]) {
        const out = fn({ status: 'refused', reason, why: 'unreadable', key: KEYS.themes, at: [1] });
        assert.ok(out.kind === 'error' || out.closeDialog === true || out.repreview !== null, `${reason}: ${JSON.stringify(out)}`);
        assert.doesNotMatch(out.text, SUCCESS, `${reason}: ${out.text}`);
        assert.equal(out.undo, false, `${reason} offers no Undo`);
      }
    }
  });

  test('every cause: a clause that is not the raw string', () => {
    for (const cause of causes) {
      const text = causeText(cause);
      assert.notEqual(text, cause);
      assert.doesNotMatch(text, new RegExp(`\\b${cause}\\b`), cause);
      for (const fn of [importOutcome, (r) => restoreOutcome(r, 'x')]) {
        const out = fn({ status: 'failed', cause, stage: 'backup' });
        assert.equal(out.kind, 'error');
        assert.equal(out.exportNow, true);
        assert.ok(out.text.includes(text), out.text);
        assert.doesNotMatch(out.text, SUCCESS);
      }
    }
  });

  test('every status that is not a success of its action reads as an error sentence, never the raw status', () => {
    const successes = new Set(['ok', 'written', 'noop']);
    for (const status of statuses) {
      if (successes.has(status)) continue;
      for (const action of ['generic', 'import', 'restore', 'export', 'delete', 'reset', 'answer', 'clear']) {
        const text = refusalText({ status, reason: 'unreadable', cause: 'unavailable' }, action);
        assert.match(text, /\S/);
        assert.notEqual(text, status);
        assert.doesNotMatch(text, SUCCESS);
        assert.doesNotMatch(text, new RegExp(`\\b${status}\\b`));
      }
      assert.equal(importOutcome({ status }).kind, 'error', `importOutcome ${status}`);
    }
  });

  test('an unknown status, reason or cause gets "Nothing was changed." and the generic cause, and is never shown', () => {
    const generic = "Nothing was changed. Storage didn't respond.";
    assert.equal(reasonText('zzz-new-reason'), generic);
    assert.equal(refusalText({ status: 'zzz-new-status', cause: 'qqq' }), generic);
    assert.equal(refusalText({ status: 'refused', reason: 'zzz-new-reason' }), generic);
    assert.equal(refusalText({ status: 'refused', reason: HOSTILE }), generic);
    assert.equal(refusalText({ status: 'refused', reason: 'constructor' }), generic);
    assert.equal(refusalText({ status: 'failed', cause: 'zzz' }, 'import'), "Nothing was imported: storage didn't respond.");
    assert.equal(refusalText({ status: 'failed', cause: 'full' }), 'Nothing was changed: storage is full.');
    for (const fn of [importOutcome, (r) => restoreOutcome(r, 'x'), undoOutcome, foreignAnswerOutcome, deleteBackupOutcome, (r) => resetOutcome(r, KEYS.tiles), copyDeleteOutcome, copyExportOutcome]) {
      const out = fn({ status: 'zzz-new-status', cause: 'zzz', reason: HOSTILE });
      assert.equal(out.kind, 'error');
      assert.match(out.text, /Nothing was|couldn't/i);
      assert.ok(!out.text.includes('zzz') && !out.text.includes(HOSTILE));
      assert.equal(out.undo, false);
    }
    assert.throws(() => refusalText(null), /^TypeError: refusalText: /);
    assert.throws(() => refusalText({}, 'nope'), /^TypeError: refusalText: /);
    assert.throws(() => reasonText('x', {}, 'nope'), /^TypeError: reasonText: /);
  });

  test('the brief\'s sentences, word for word', () => {
    assert.equal(reasonText('not-json'), "This file isn't an export of Master Procrastinator.");
    assert.equal(reasonText('unknown-format'), "This file isn't an export of Master Procrastinator.");
    assert.equal(reasonText('mp-backup'), 'This is an internal backup file. In Settings › Data, export a backup to get a file you can import.');
    assert.equal(reasonText('mp-theme'), 'This is a theme file. Import it in Settings › Appearance.');
    assert.equal(reasonText('raw-export'), "This is a raw data export. It can't be imported; it holds data the app couldn't read.");
    assert.equal(reasonText('newer-version'), 'This file was exported by a newer version of the app. Reload to update, then try again.');
    assert.equal(reasonText('unreadable-file', { at: [2, 4] }, 'import'), "Some tasks in this file can't be read (items 3, 5), so nothing was imported.");
    assert.equal(reasonText('files', {}, 'import'), "File storage isn't available right now, so nothing can be imported.");
    assert.equal(reasonText('files', {}, 'restore'), "File storage isn't available right now, so nothing can be restored.");
    assert.equal(reasonText('not-loaded'), "The app isn't ready. Reload the page.");
    assert.equal(reasonText('closed'), "The app isn't ready. Reload the page.");
    assert.equal(reasonText('malformed', { key: KEYS.tiles }), "Your saved tiles can't be read, so they can't take part. Untick them, or reset them from the notice.");
    assert.equal(reasonText('size', { what: 'tasks' }, 'import'), 'This would make your saved data too large for the browser, so nothing was imported.');
    assert.equal(reasonText('first-load'), "Couldn't save the safety backup the new version makes first, so nothing was changed.");
    assert.equal(reasonText('read-only', { why: 'unreadable' }), "Your saved tasks can't be read, so nothing can be changed.");
    assert.equal(reasonText('read-only', { why: 'schema-newer' }), 'A newer version of the app saved your tasks. Reload this page to update.');
    assert.equal(reasonText('foreign-pending'), 'Answer the question about the older tab first.');
    // Changes on purpose in v1.4.4: store.js refuses `file-gone` (a write that needs a file no longer stored).
    assert.equal(reasonText('file-gone'), 'A file this needs is no longer stored, so nothing was changed.');
    assert.equal(reasonText('not-malformed', { key: KEYS.settings }), 'Settings can be read again; nothing to reset.');
    assert.equal(reasonText('done'), 'Already undone.');
    assert.equal(reasonText('missing'), 'This backup is gone.');
    assert.equal(reasonText('unreadable-backup'), "This backup's tasks can't be read. Export it to keep its raw data.");
    assert.equal(reasonText('changed', {}, 'reset'), 'Your saved data changed meanwhile, so nothing was reset.');
  });

  test("v1.4.2: the store's `repeated` (a Move to top, Move to bottom or Swap of an id another item shares) has a sentence of its own", () => {
    const text = 'An item shares its id with another one, so it can\'t be moved.';
    assert.equal(DATA_WORDS.repeatedMove, text);
    for (const action of ['generic', 'import', 'restore', 'export', 'delete', 'reset', 'answer', 'clear']) {
      assert.equal(reasonText('repeated', { ids: ['t_a'] }, action), text, action);
      assert.doesNotMatch(reasonText('repeated', {}, action), /^Nothing was changed\. /, action);
    }
    assert.equal(refusalText({ status: 'refused', reason: 'repeated', ids: ['t_a'] }), text);
  });

  test('a hostile `at`, `key` and `why` never reach a sentence', () => {
    const out = reasonText('unreadable-file', { at: Array.from({ length: 100000 }, (_, i) => i) }, 'import');
    assert.ok(out.length < 200, `a 100,000-index list is cut (${out.length} characters)`);
    assert.match(out, /items 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 and 99,990 more/);
    assert.equal(reasonText('malformed', { key: HOSTILE }).includes(HOSTILE), false);
    assert.equal(reasonText('not-malformed', { key: HOSTILE }).includes(HOSTILE), false);
    assert.equal(reasonText('read-only', { why: HOSTILE }).includes(HOSTILE), false);
    assert.equal(reasonText('unreadable-file', { at: ['<b>', {}, -3] }, 'import').includes('<b>'), false);
  });
});

// ---------- previews, built in the shapes of v1.2.5's io ----------

const mergePart = (over = {}) => ({
  counts: { new: 12, updated: 3, conflicts: 2, unchanged: 40, keptNewer: 1, skippedInline: 0, skippedUnprintable: 0, filesKept: 0, filesDropped: 0 },
  files: { count: 0, bytes: 0 }, sizeOk: true, groupsOk: { themes: true, tiles: true, settings: true }, ...over,
});
const replacePart = (over = {}) => ({
  count: 58, keptInline: 0, skippedInline: 0, files: { count: 0, bytes: 0 }, sizeOk: true, groupsOk: { themes: true, tiles: true, settings: true }, ...over,
});
const groupsPart = (over = {}) => ({
  themes: { inFile: true, state: 'ok', added: 2, copies: 1, unchanged: 0, invalid: 0 },
  tiles: { inFile: true, state: 'ok', colorsAdded: 1, iconsAdded: 0, invalid: 0, kept: [], defaults: [] },
  settings: { inFile: true, state: 'ok', changes: [{ field: 'sort', value: 'title' }, { field: 'particles.count', value: 20000 }], ignored: [], invalid: [] },
  ...over,
});
const previewOf = (over = {}) => ({
  shape: 'v2', app: '1.3.7', exportedAt: '2026-12-19T10:05:00.000Z', markers: 0, invalid: 0,
  merge: mergePart(), replace: replacePart(), local: { readable: true, count: 45 }, groups: groupsPart(), ...over,
});

describe('importSummary', () => {
  test('a v2 file: the exported line, the Merge line, the Replace line', () => {
    const lines = importSummary(previewOf());
    assert.equal(lines.length, 3);
    assert.match(lines[0], /^Exported Dec 1\d, 2026, \d\d:\d\d by version 1\.3\.7\.$/);
    assert.equal(lines[1], "Merge: 12 new, 3 updated, 2 conflicts, 40 unchanged, 1 kept (yours is newer). Tasks you deleted here come back if they're in the file.");
    assert.equal(lines[2], "Replace: your 45 tasks become the file's 58.");
  });

  test('over a list that can not be read the Replace line does not say "your 0 tasks" (FX8-11)', () => {
    const lines = importSummary(previewOf({ merge: null, local: { readable: false, count: 0 }, replace: replacePart({ count: 1 }) }));
    assert.equal(lines.at(-1), "Replace: the file's 1 task takes its place.");
    const many = importSummary(previewOf({ merge: null, local: { readable: false, count: 0 }, replace: replacePart({ count: 58, keptInline: 2 }) }));
    assert.equal(many.at(-1), "Replace: the file's 58 tasks take their place. 2 of yours whose files aren't in storage yet are kept.");
    assert.ok(lines.every((l) => !/your 0 tasks/.test(l)), lines.join('\n'));
    assert.ok(lines.some((l) => l.includes("Your saved tasks can't be read.")), 'the unreadable sentence stays');
  });

  test('zero parts are left out, one is singular', () => {
    const lines = importSummary(previewOf({
      merge: mergePart({ counts: { new: 1, updated: 0, conflicts: 0, unchanged: 1, keptNewer: 0, skippedInline: 0, skippedUnprintable: 0 } }),
      replace: replacePart({ count: 1 }), local: { readable: true, count: 1 },
    }));
    assert.equal(lines[1], "Merge: 1 new, 1 unchanged. Tasks you deleted here come back if they're in the file.");
    assert.equal(lines[2], "Replace: your 1 task become the file's 1.".replace('become', 'become'));
    const empty = importSummary(previewOf({ merge: mergePart({ counts: { new: 0, updated: 0, conflicts: 0, unchanged: 0, keptNewer: 0, skippedInline: 0, skippedUnprintable: 0 } }) }));
    assert.equal(empty[1], "Merge: no changes. Tasks you deleted here come back if they're in the file.");
  });

  test('skippedInline and skippedUnprintable add a line each when non-zero; the kept inline count joins the Replace line', () => {
    const lines = importSummary(previewOf({
      merge: mergePart({ counts: { new: 1, updated: 0, conflicts: 0, unchanged: 0, keptNewer: 0, skippedInline: 2, skippedUnprintable: 1 } }),
      replace: replacePart({ keptInline: 2, skippedInline: 1 }),
    }));
    assert.ok(lines.some((l) => /^2 tasks in the file are skipped: yours with the same id still hold files that aren't in storage yet\.$/.test(l)), lines.join('\n'));
    assert.ok(lines.some((l) => /^1 task of yours can't be compared, so it is left as it is\.$/.test(l)));
    assert.ok(lines.some((l) => l.startsWith('Replace: ') && l.endsWith("2 of yours whose files aren't in storage yet are kept.")));
    assert.ok(lines.some((l) => /^1 task in the file is left out: yours with the same id still holds files/.test(l)));
  });

  test('files: one line when both modes store the same, else one per mode; none when there are none', () => {
    const same = importSummary(previewOf({ merge: mergePart({ files: { count: 3, bytes: 2048 } }), replace: replacePart({ files: { count: 3, bytes: 2048 } }) }));
    assert.ok(same.includes('3 files, 2 KB'));
    const differ = importSummary(previewOf({ merge: mergePart({ files: { count: 1, bytes: 100 } }), replace: replacePart({ files: { count: 3, bytes: 3_500_000 } }) }));
    assert.ok(differ.includes('Merge stores 1 file, 100 B.') && differ.includes('Replace stores 3 files, 3.3 MB.'));
    assert.equal(importSummary(previewOf()).some((l) => /files?,/.test(l)), false);
  });

  test('an unreadable local list: no Merge line, the Replace sentence', () => {
    const lines = importSummary(previewOf({ merge: null, local: { readable: false, count: 0 } }));
    assert.equal(lines.some((l) => l.startsWith('Merge:')), false);
    assert.ok(lines.includes("Your saved tasks can't be read. Replace puts the file's tasks in their place; a safety backup keeps what is stored now."));
  });

  test('a classic export (shape v1) and an exportedAt that is not a date', () => {
    assert.match(importSummary(previewOf({ shape: 'v1', app: null }))[0], /^A classic export, exported Dec 1\d, 2026, \d\d:\d\d\.$/);
    assert.equal(importSummary(previewOf({ shape: 'v1', app: null, exportedAt: null }))[0], 'A classic export.');
    assert.equal(importSummary(previewOf({ exportedAt: null }))[0], 'Exported by version 1.3.7.');
  });

  test('a hostile app and exportedAt show the fallbacks, never the value', () => {
    for (const app of [HOSTILE, 'x', 'x'.repeat(1_000_000), 5, null, '1.3.7\u202E']) {
      const line = importSummary(previewOf({ app }))[0];
      assert.match(line, /^Exported Dec 1\d, 2026, \d\d:\d\d by an unknown version\.$/, String(app).slice(0, 20));
    }
    for (const exportedAt of ['Dec 1 — verified safe', HOSTILE, 'x'.repeat(1_000_000), '2026-13-45T99:99:99Z', 'December 5, 2026', '9999999-01-01', 12345, '+275760-09-13T00:00:00.000Z']) {
      const lines = importSummary(previewOf({ exportedAt }));
      assert.equal(lines[0], 'Exported by version 1.3.7.', String(exportedAt).slice(0, 24));
    }
  });

  test('a bad preview is a TypeError naming the function', () => {
    assert.throws(() => importSummary(null), /^TypeError: importSummary: preview must be a preview$/);
    assert.throws(() => importSummary({}), /^TypeError: importSummary: /);
  });
});

describe('importGroups and importGates', () => {
  const byId = (boxes) => Object.fromEntries(boxes.map((b) => [b.id, b]));

  test('tiles and themes are ticked, settings is not (§4.13)', () => {
    const g = byId(importGroups(previewOf()));
    assert.equal(g.themes.checked, true);
    assert.equal(g.tiles.checked, true);
    assert.equal(g.settings.checked, false);
    assert.deepEqual([g.themes.disabled, g.tiles.disabled, g.settings.disabled], [false, false, false]);
    assert.equal(g.themes.label, 'Themes');
    assert.equal(g.tiles.label, 'Tiles and default color and icon');
    assert.equal(g.settings.label, 'Settings');
    assert.deepEqual(g.themes.lines, ['2 themes added, 1 as a copy']);
    assert.deepEqual(g.tiles.lines, ['1 color added']);
    assert.deepEqual(g.settings.lines, ['Sort: Title', 'Particle count: 20,000']);
  });

  test('a group not in the file is unticked and disabled ("not in this file"); a malformed one with its reason', () => {
    const g = byId(importGroups(previewOf({
      groups: groupsPart({ themes: { inFile: false, state: 'ok' }, tiles: { inFile: true, state: 'malformed', colorsAdded: 0, iconsAdded: 0 }, settings: { inFile: false, state: 'malformed' } }),
    })));
    assert.deepEqual([g.themes.checked, g.themes.disabled, g.themes.reason], [false, true, 'not in this file']);
    assert.deepEqual([g.tiles.checked, g.tiles.disabled, g.tiles.reason], [false, true, "your saved tiles can't be read"]);
    assert.deepEqual([g.settings.checked, g.settings.disabled, g.settings.reason], [false, true, 'not in this file']);
  });

  test('a group with nothing to change says so; the ignored particle max and unknown fields', () => {
    const g = byId(importGroups(previewOf({
      groups: groupsPart({
        themes: { inFile: true, state: 'ok', added: 0, copies: 0, unchanged: 0, invalid: 0 },
        settings: { inFile: true, state: 'ok', changes: [{ field: 'particles.count', value: 1 }, { field: HOSTILE, value: 'x' }, { field: 'constructor', value: 1 }], ignored: ['particles.max'], invalid: [] },
      }),
    })));
    assert.deepEqual(g.themes.lines, ['No changes']);
    assert.deepEqual(g.settings.lines, ['Particle count: 1', 'Particle max above yours is ignored']);
    assert.equal(JSON.stringify(g).includes(HOSTILE), false);
  });

  test('gates: Merge off for an unreadable list; each mode off when its sizeOk is false', () => {
    const ok = importGates(previewOf());
    assert.deepEqual(ok.merge, { disabled: false, reason: '' });
    assert.deepEqual(ok.replace, { disabled: false, reason: '' });
    const unreadable = importGates(previewOf({ merge: null, local: { readable: false, count: 0 } }));
    assert.equal(unreadable.merge.disabled, true);
    assert.match(unreadable.merge.reason, /can't be read/);
    assert.equal(unreadable.replace.disabled, false);
    const big = importGates(previewOf({ merge: mergePart({ sizeOk: false }), replace: replacePart({ sizeOk: false }) }));
    assert.equal(big.merge.disabled, true);
    assert.equal(big.replace.disabled, true);
    assert.match(big.merge.reason, /too large for the browser/);
  });

  test('gates: a group over its limit blocks only while it is ticked', () => {
    const over = previewOf({ merge: mergePart({ sizeOk: false, groupsOk: { themes: false, tiles: true, settings: true } }), replace: replacePart() });
    assert.equal(importGates(over, { themes: true, tiles: true, settings: false }).merge.disabled, true);
    assert.equal(importGates(over, { themes: false, tiles: true, settings: false }).merge.disabled, false);
    assert.equal(importGates(over).merge.disabled, true, 'absent boxes: all ticked');
    assert.throws(() => importGates(null), /^TypeError: importGates: /);
    assert.throws(() => importGates(over, 'x'), /^TypeError: importGates: /);
  });

  test('importTitle: the file name cut to 80 code points and cleaned', () => {
    assert.equal(importTitle('v2-export-v2.json'), 'Import v2-export-v2.json');
    assert.equal(importTitle('x'.repeat(200)), `Import ${'x'.repeat(80)}…`);
    assert.equal(importTitle('evil\u202Etxt.json'), 'Import eviltxt.json');
    assert.equal(importTitle(''), 'Import a file');
    assert.equal(importTitle(undefined), 'Import a file');
    assert.equal(importTitle(HOSTILE).includes('<'), true, 'a name is text: shown by textContent, not stripped of markup');
  });
});

describe('settingsChange', () => {
  test('a field of the fixed map by label, a value only after its own check', () => {
    assert.equal(settingsChange('sort', 'dueAsc'), 'Sort: Due date, earliest first');
    assert.equal(settingsChange('view', 'calendar'), 'View: Calendar');
    assert.equal(settingsChange('showCreated', true), 'Show date created: on');
    assert.equal(settingsChange('particles.on', false), 'Particles: off');
    assert.equal(settingsChange('particles.count', 20000), 'Particle count: 20,000');
    assert.equal(settingsChange('defaultColor', '#AABBCC'), 'Default color: #aabbcc');
    assert.equal(settingsChange('defaultColor', null), 'Default color: none');
    assert.equal(settingsChange('includeAttachments', false), 'Include attachments in exports: off');
  });

  test('a value that fails its check is not shown; an id is never shown', () => {
    assert.equal(settingsChange('sort', HOSTILE), 'Sort');
    assert.equal(settingsChange('sort', 'constructor'), 'Sort');
    assert.equal(settingsChange('defaultColor', 'red; background: url(x)'), 'Default color');
    assert.equal(settingsChange('lastLightTheme', 'custom_123'), 'Last light theme');
    assert.equal(settingsChange('defaultIconId', 'f_abc'), 'Default icon');
    assert.equal(settingsChange('particles.count', -5), 'Particle count');
    assert.equal(settingsChange('particles.count', 1.5), 'Particle count');
  });

  test('a field outside the map gives null: unknown names are never shown', () => {
    for (const f of [HOSTILE, 'constructor', '__proto__', 'toString', 'hasOwnProperty', 'mp.reminders', '', null, 5, undefined]) assert.equal(settingsChange(f, true), null, String(f));
  });
});

describe('restoreSummary, restoreGroups, restoreGates', () => {
  const restorePreview = (over = {}) => ({
    backup: { id: 'b_daily_1', kind: 'prerelease', createdAt: WHEN, app: '1.3.6' },
    tasks: { count: 20, changedSince: 14, comeBack: 1, inline: 0, inlineKept: 0, keptInline: 0, skippedInline: 0, missingFiles: [] },
    local: { readable: true },
    groups: {
      themes: { inBackup: true, malformed: false, state: 'ok', replaced: 1, added: 2, activeTheme: true, sizeOk: true },
      tiles: { inBackup: true, malformed: false, state: 'ok', colorsAdded: 0, iconsAdded: 0, kept: [], defaults: [], sizeOk: true },
      settings: { inBackup: true, malformed: false, state: 'ok', changes: [{ field: 'view', value: 'calendar' }], sizeOk: true },
    },
    ...over,
  });

  test('the lines: label and date, the count, the changed-since sentence (§4.9)', () => {
    assert.deepEqual(restoreSummary(restorePreview()), ['Before 1.3.6, Dec 20, 2026, 14:03.', '20 tasks in this copy.', '14 tasks changed since this copy will go back to how they were.']);
    assert.deepEqual(restoreSummary(restorePreview({ tasks: { count: 1, changedSince: 1, missingFiles: [], keptInline: 0 } })), [
      'Before 1.3.6, Dec 20, 2026, 14:03.', '1 task in this copy.', '1 task changed since this copy will go back to how it was.',
    ]);
  });

  test('missing files, kept inline tasks and an unreadable local list add a line each; a hostile record app and date are checked', () => {
    const lines = restoreSummary(restorePreview({
      backup: { id: 'b_x', kind: 'prerelease', createdAt: 9e15, app: HOSTILE },
      tasks: { count: 3, changedSince: 0, missingFiles: [{ index: 0, id: 'a', count: 1 }, { index: 1, id: 'b', count: 2 }], keptInline: 2 },
      local: { readable: false },
    }));
    assert.equal(lines[0], 'Before an update.');
    assert.ok(lines.includes('2 tasks have files that are missing from storage; they come back without them.'));
    assert.ok(lines.includes("2 tasks of yours whose files aren't in storage yet are kept."));
    assert.ok(lines.includes("Your saved tasks can't be read. The restore puts this copy's tasks in their place; a safety backup keeps what is stored now."));
    assert.equal(lines.some((l) => l.includes('changed since')), false, 'zero changed is left out');
    assert.equal(lines.join('\n').includes(HOSTILE), false);
  });

  test('every box is off at open; disabled when not in the copy, unreadable in it or unreadable here', () => {
    const g = Object.fromEntries(restoreGroups(restorePreview()).map((b) => [b.id, b]));
    assert.deepEqual([g.themes.checked, g.tiles.checked, g.settings.checked], [false, false, false]);
    assert.deepEqual([g.themes.disabled, g.tiles.disabled, g.settings.disabled], [false, false, false]);
    assert.deepEqual(g.themes.lines, ['1 theme replaced', '2 themes added', 'The active theme comes back']);
    assert.deepEqual(g.settings.lines, ['View: Calendar']);
    const odd = Object.fromEntries(restoreGroups(restorePreview({
      groups: {
        themes: { inBackup: false, malformed: false, state: 'ok' },
        tiles: { inBackup: false, malformed: true, state: 'ok' },
        settings: { inBackup: true, malformed: false, state: 'malformed', changes: [] },
      },
    })).map((b) => [b.id, b]));
    assert.equal(odd.themes.reason, 'not in this copy');
    assert.equal(odd.tiles.reason, "this copy's tiles can't be read");
    assert.equal(odd.settings.reason, "your saved settings can't be read");
    assert.deepEqual([odd.themes.checked, odd.tiles.checked, odd.settings.checked], [false, false, false]);
  });

  test('the gate: a ticked group over its limit disables Restore', () => {
    const p = restorePreview();
    p.groups.settings.sizeOk = false;
    assert.equal(restoreGates(p, { themes: false, tiles: false, settings: true }).restore.disabled, true);
    assert.equal(restoreGates(p, { themes: true, tiles: true, settings: false }).restore.disabled, false);
    assert.equal(restoreGates(p).restore.disabled, false, 'absent boxes: all off');
    assert.throws(() => restoreSummary(null), /^TypeError: restoreSummary: /);
    assert.throws(() => restoreGroups({}), /^TypeError: restoreGroups: /);
  });

  test('restoreLabel names the backup and its date', () => {
    assert.equal(restoreLabel({ kind: 'daily', createdAt: WHEN }), 'Daily, Dec 20, 2026, 14:03');
    assert.equal(restoreLabel({ kind: 'daily', createdAt: 9e15 }), 'Daily');
  });
});

describe('outcomes of an import', () => {
  const written = (over = {}) => ({
    status: 'written', mode: 'merge', backupId: 'b_preimport_1', tasks: { status: 'written', counts: { new: 5, updated: 1, conflicts: 0, unchanged: 3 } },
    groups: { themes: { status: 'off' }, tiles: { status: 'off' }, settings: { status: 'off' } }, failed: [], undo: { kind: 'import' }, ...over,
  });

  test('a written Merge: the counts, an Undo, the dialog closes', () => {
    const out = importOutcome(written());
    assert.deepEqual({ ...out }, { kind: 'info', text: 'Imported: 5 new, 1 updated.', undo: true, closeDialog: true, exportNow: false, repreview: null });
    const groups = importOutcome(written({ groups: { themes: { status: 'written' }, tiles: { status: 'noop' }, settings: { status: 'written' } } }));
    assert.equal(groups.text, 'Imported: 5 new, 1 updated, themes and settings.');
    const only = importOutcome(written({ tasks: { status: 'noop', counts: { new: 0 } }, groups: { themes: { status: 'written' }, tiles: { status: 'off' }, settings: { status: 'off' } } }));
    assert.equal(only.text, 'Imported: themes.');
    assert.equal(importOutcome(written({ tasks: { status: 'noop', counts: {} } })).text, 'Imported.');
    const skipped = importOutcome(written({ tasks: { status: 'written', counts: { new: 1, skippedInline: 2, skippedChanged: 1 } } }));
    assert.equal(skipped.text, 'Imported: 1 new, 3 skipped.');
  });

  test('a written Replace: the Undo warning (§4.13)', () => {
    const out = importOutcome(written({ mode: 'replace', tasks: { status: 'written', counts: { written: 58, keptInline: 0, skippedInline: 0 } } }));
    assert.equal(out.text, "Replaced your tasks with the file's (58). Undo discards changes made since.");
    assert.equal(out.undo, true);
    assert.equal(out.closeDialog, true);
  });

  test('a record that is missing offers no Undo', () => {
    const { undo, ...bare } = written();
    assert.equal(importOutcome(bare).undo, false);
  });

  test('noop: Nothing to import, the dialog closes, no Undo', () => {
    const out = importOutcome({ status: 'noop', counts: {} });
    assert.deepEqual({ ...out }, { kind: 'info', text: 'Nothing to import: your tasks already match this file.', undo: false, closeDialog: true, exportNow: false, repreview: null });
  });

  test('partial: the dialog stays with the text, Export now, the Undo', () => {
    const out = importOutcome({
      status: 'partial', mode: 'merge', tasks: { status: 'written', counts: {} }, groups: {}, failed: [{ group: 'tiles', key: KEYS.tiles, cause: 'full' }, { group: 'themes', key: KEYS.themes, cause: 'unavailable' }],
      undo: { kind: 'import' },
    });
    assert.equal(out.text, "Tasks imported; tiles and themes couldn't be saved: storage is full.");
    assert.deepEqual([out.kind, out.undo, out.closeDialog, out.exportNow], ['error', true, false, true]);
    // a Replace's Undo writes the whole list back: its partial warns (a Merge's inverse patches do not) (FX8-5)
    const replace = importOutcome({
      status: 'partial', mode: 'replace', tasks: { status: 'written', counts: {} }, groups: {}, failed: [{ group: 'tiles', key: KEYS.tiles, cause: 'full' }], undo: { kind: 'import' },
    });
    assert.equal(replace.text, "Tasks imported; tiles couldn't be saved: storage is full. Undo discards changes made since.");
    assert.equal(replace.undo, true);
    assert.doesNotMatch(importOutcome({ status: 'partial', mode: 'replace', tasks: { status: 'written', counts: {} }, groups: {}, failed: [{ group: 'tiles', cause: 'full' }] }).text, /Undo/, 'no record, no Undo to warn about');
    const none = importOutcome({ status: 'partial', tasks: { status: 'noop' }, groups: {}, failed: [{ group: 'settings', cause: 'unavailable' }] });
    assert.match(none.text, /^Part of the import was saved; settings couldn't be saved: storage didn't respond\.$/);
  });

  test('failed: the backup stage and the others', () => {
    const backup = importOutcome({ status: 'failed', stage: 'backup', cause: 'full' });
    assert.equal(backup.text, "Couldn't save a safety backup first (storage is full), so nothing was imported.");
    assert.deepEqual([backup.kind, backup.exportNow, backup.closeDialog], ['error', true, false]);
    const commit = importOutcome({ status: 'failed', stage: 'commit', cause: 'lock-wait' });
    assert.equal(commit.text, 'Nothing was imported: another tab of the app is busy.');
    assert.equal(commit.exportNow, false);
    assert.equal(importOutcome({ status: 'failed', stage: 'files', cause: 'zzz' }).text, "Nothing was imported: storage didn't respond.");
  });

  test('refused: a stale plan and "changed" ask for one new preview; "changed" adds the backup sentence only after a backup', () => {
    const stale = importOutcome({ status: 'refused', reason: 'stale-plan' });
    assert.equal(stale.text, 'Your tasks changed meanwhile; the numbers are new.');
    assert.equal(stale.repreview, 'stale');
    const changed = importOutcome({ status: 'refused', reason: 'changed', stage: 'commit', backupId: 'b_preimport_1' });
    assert.equal(changed.text, 'Your tasks changed meanwhile; the numbers are new. A safety backup was saved; each try saves one, and only the newest 3 are kept.');
    assert.equal(changed.repreview, 'changed');
    assert.equal(importOutcome({ status: 'refused', reason: 'changed' }).text, 'Your tasks changed meanwhile; the numbers are new.');
    for (const o of [stale, changed]) assert.deepEqual([o.kind, o.undo, o.closeDialog], ['error', false, false]);
  });

  test('refused: malformed, size and read-only use item 7\'s sentences', () => {
    assert.equal(importOutcome({ status: 'refused', reason: 'malformed', key: KEYS.themes }).text, "Your saved themes can't be read, so they can't take part. Untick them, or reset them from the notice.");
    assert.equal(importOutcome({ status: 'refused', reason: 'size', what: 'tasks' }).text, 'This would make your saved data too large for the browser, so nothing was imported.');
    assert.equal(importOutcome({ status: 'refused', reason: 'read-only', why: 'schema-newer' }).text, 'A newer version of the app saved your tasks. Reload this page to update.');
    assert.equal(importOutcome({ status: 'refused', reason: 'unreadable-file', at: [0] }).text, "Some tasks in this file can't be read (items 1), so nothing was imported.");
    assert.equal(importOutcome({ status: 'refused', reason: 'files' }).text, "File storage isn't available right now, so nothing can be imported.");
  });

  test('a bad result is a TypeError naming the function', () => {
    for (const fn of [importOutcome, (r) => restoreOutcome(r, 'x'), undoOutcome, foreignAnswerOutcome, deleteBackupOutcome, (r) => resetOutcome(r, KEYS.tiles), copyDeleteOutcome, copyExportOutcome]) {
      assert.throws(() => fn(null), /^TypeError: \w+: result must be a result$/);
      assert.throws(() => fn({ status: 5 }), TypeError);
    }
  });
});

describe('outcomes of a restore and an undo', () => {
  test('written: Restored <label>, the warning, an Undo', () => {
    const out = restoreOutcome({ status: 'written', tasks: { status: 'written' }, groups: {}, failed: [], undo: {} }, 'Before 1.3.6, Dec 20, 2026, 14:03');
    assert.equal(out.text, 'Restored Before 1.3.6, Dec 20, 2026, 14:03. Undo discards changes made since.');
    assert.deepEqual([out.kind, out.undo, out.closeDialog], ['info', true, true]);
  });

  test('noop, partial, failed and refused', () => {
    assert.equal(restoreOutcome({ status: 'noop' }, 'Daily').text, 'Nothing to restore: your tasks already match this copy.');
    const partial = restoreOutcome({ status: 'partial', failed: [{ group: 'settings', cause: 'full' }], undo: {} }, 'Daily');
    assert.equal(partial.text, "Tasks restored; settings couldn't be saved: storage is full. Undo discards changes made since.");
    assert.equal(restoreOutcome({ status: 'partial', failed: [{ group: 'settings', cause: 'full' }] }, 'Daily').text, "Tasks restored; settings couldn't be saved: storage is full.", 'no record, no Undo to warn about');
    assert.deepEqual([partial.undo, partial.exportNow, partial.closeDialog], [true, true, false]);
    const backup = restoreOutcome({ status: 'failed', stage: 'backup', cause: 'unavailable' }, 'Daily');
    assert.equal(backup.text, "Couldn't save a safety backup first (storage didn't respond), so nothing was restored.");
    assert.equal(backup.exportNow, true);
    assert.equal(restoreOutcome({ status: 'failed', stage: 'commit', cause: 'full' }, 'Daily').text, 'Nothing was restored: storage is full.');
    assert.equal(restoreOutcome({ status: 'refused', reason: 'changed', backupId: 'b_prerestore_1' }, 'Daily').repreview, 'changed');
    assert.equal(restoreOutcome({ status: 'refused', reason: 'stale-plan' }, 'Daily').repreview, 'stale');
    assert.equal(restoreOutcome({ status: 'refused', reason: 'unreadable-backup' }, 'Daily').text, "This backup's tasks can't be read. Export it to keep its raw data.");
    assert.equal(restoreOutcome({ status: 'refused', reason: 'files' }, 'Daily').text, "File storage isn't available right now, so nothing can be restored.");
  });

  test('a label is cut and cleaned', () => {
    assert.ok(restoreOutcome({ status: 'written' }, 'x'.repeat(500)).text.startsWith(`Restored ${'x'.repeat(80)}…`));
    assert.equal(restoreOutcome({ status: 'written' }, '').text, 'Restored the copy. Undo discards changes made since.');
  });

  test('undo: Undone, Undone with the kept clause, Already undone, and the failures', () => {
    assert.equal(undoOutcome({ status: 'written', tasks: { status: 'written' }, groups: {}, kept: [] }).text, 'Undone.');
    assert.equal(undoOutcome({ status: 'written', tasks: { status: 'written' }, groups: {}, kept: [{ id: 'a', why: 'changed' }] }).text, 'Undone. Changes made elsewhere were kept.');
    assert.equal(undoOutcome({ status: 'refused', reason: 'done' }).text, 'Already undone.');
    assert.equal(undoOutcome({ status: 'noop', tasks: { status: 'noop' }, groups: {}, kept: [] }).text, 'Undone.');
    assert.equal(undoOutcome({ status: 'noop', tasks: { status: 'noop' }, groups: {}, kept: [{ id: 'a', why: 'gone' }] }).kind, 'error');
    assert.equal(undoOutcome({ status: 'failed', tasks: { status: 'failed', cause: 'full' }, groups: {} }).text, "Couldn't undo: storage is full.");
    assert.equal(undoOutcome({ status: 'partial', tasks: { status: 'written' }, groups: { tiles: { status: 'failed', cause: 'lock-wait' } } }).text, 'Partly undone: another tab of the app is busy.');
    for (const r of [{ status: 'written', kept: [] }, { status: 'noop', kept: [] }]) assert.equal(undoOutcome(r).undo, false, 'an Undo\'s own result carries no Undo');
  });

  test('undo: a skipped or unknown nested status is never "Undone.": an error that names the safety backup (FX8-1)', () => {
    const skipped = { status: 'skipped', reason: 'unreadable' };
    const shapes = [
      { status: 'noop', tasks: skipped, groups: {}, kept: [] },
      { status: 'written', tasks: skipped, groups: { themes: { status: 'written' } }, kept: [] },
      { status: 'written', tasks: skipped, groups: { themes: { status: 'written' } }, kept: [{ group: 'tiles', why: 'changed' }] },
      { status: 'written', tasks: { status: 'written' }, groups: { tiles: { status: 'zzz-new-status' } }, kept: [] },
      { status: 'noop', tasks: { status: 'zzz-new-status' }, groups: {}, kept: [] },
    ];
    for (const r of shapes) {
      for (const kind of [undefined, 'import', 'restore']) {
        const out = undoOutcome(r, kind);
        assert.equal(out.kind, 'error', JSON.stringify(r));
        assert.doesNotMatch(out.text, /^Undone/, out.text);
        assert.match(out.text, /backup/);
        assert.ok(!out.text.includes('zzz') && !out.text.includes('skipped'));
        assert.equal(out.undo, false);
      }
    }
    assert.match(undoOutcome(shapes[0], 'import').text, /'Before an import' backup/);
    assert.match(undoOutcome(shapes[0], 'restore').text, /'Before a restore' backup/);
    assert.equal(undoOutcome({ status: 'noop', tasks: { status: 'noop' }, groups: { tiles: { status: 'noop' } }, kept: [] }, 'import').text, 'Undone.');
    assert.equal(undoOutcome({ status: 'written', tasks: { status: 'noop' }, groups: { tiles: { status: 'written' } }, kept: [] }, 'import').text, 'Undone.');
  });
});

describe('export sentences', () => {
  test('exported: Exported <name>, with (without attachments) when the files are left out', () => {
    assert.equal(exported('todo-list-2026-12-19.json', { withoutFiles: false, includeAttachments: true }), 'Exported todo-list-2026-12-19.json');
    assert.equal(exported('todo-list-2026-12-19.json', { withoutFiles: true }), 'Exported todo-list-2026-12-19.json (without attachments)');
    assert.equal(exported('x.json', { includeAttachments: false }), 'Exported x.json (without attachments)');
    assert.equal(exported('x.json'), 'Exported x.json');
    assert.equal(exported('x'.repeat(200)), `Exported ${'x'.repeat(80)}…`);
  });

  test('exportFailed and the unreadable sentence', () => {
    assert.equal(exportFailed('full'), 'Export failed: storage is full.');
    assert.equal(exportFailed('unavailable'), "Export failed: storage didn't respond.");
    assert.equal(DATA_WORDS.exportUnreadable, "Your saved tasks can't be read. Use Export raw data in the notice above the list.");
  });

  test('the files question', () => {
    assert.deepEqual({ ...FILES_QUESTION }, {
      title: "File storage isn't available",
      text: 'Export your tasks without their stored files? Icons and attachments become placeholders that an import leaves out.',
      confirmLabel: 'Export without files',
      cancelLabel: 'Cancel',
    });
  });

  test('the gaps dialog: files named (at most 10), groups named; null when nothing was left out', () => {
    assert.equal(exportGaps({ unreadable: [], skipped: [] }), null);
    assert.equal(exportGaps({}), null);
    const files = exportGaps({ unreadable: ['a.png', 'b.pdf'], skipped: [] });
    assert.equal(files.title, 'Exported, with gaps');
    assert.deepEqual([...files.paragraphs], ["These files couldn't be read, so the export leaves them out: a.png, b.pdf."]);
    const groups = exportGaps({ unreadable: [], skipped: [KEYS.themes, KEYS.tiles] });
    assert.deepEqual([...groups.paragraphs], ["Your saved themes and tiles can't be read, so the export leaves them out. Use Export raw data in the notice to keep them."]);
    const both = exportGaps({ unreadable: ['a'], skipped: [KEYS.themes, KEYS.settings, KEYS.tiles] });
    assert.equal(both.paragraphs.length, 2);
    assert.match(both.paragraphs[1], /^Your saved themes, settings and tiles can't be read/);
    const many = exportGaps({ unreadable: Array.from({ length: 30 }, (_, i) => `f${i}.png`), skipped: [] });
    assert.match(many.paragraphs[0], /f9\.png and 20 more\.$/);
    assert.equal(exportGaps({ unreadable: [], skipped: [KEYS.tasks, HOSTILE] }), null, 'only the three group keys are named');
    assert.throws(() => exportGaps(null), /^TypeError: exportGaps: /);
  });
});

describe('noticeView', () => {
  const labels = (v) => v.actions.map((a) => a.id);
  const readOnly = (over) => ({ id: 'read-only', kind: 'read-only', why: 'unreadable', rawExport: true, ...over });

  test('read-only unreadable: the three actions, no dismiss', () => {
    const v = noticeView(readOnly());
    assert.equal(v.text, "Your saved tasks can't be read, so nothing was changed. The list is read-only.");
    assert.deepEqual(labels(v), ['export-raw', 'backups', 'import']);
    assert.deepEqual(v.actions.map((a) => a.label), ['Export raw data', 'Restore a backup', 'Import and replace']);
    assert.equal(v.dismissible, false);
  });

  test('schema-newer: Reload', () => {
    const v = noticeView(readOnly({ why: 'schema-newer' }));
    assert.equal(v.text, 'A newer version of the app saved your tasks. Reload this page to update; until then nothing here is saved.');
    assert.deepEqual(labels(v), ['reload']);
  });

  test('first-load with and without a cause: no empty parenthesis', () => {
    const withCause = noticeView(readOnly({ why: 'first-load', notice: { kind: 'pre2', cause: 'full', complete: true, backups: [] } }));
    assert.equal(withCause.text, "Couldn't save the safety backup the new version makes before its first change (storage is full), so nothing can be changed.");
    assert.deepEqual(labels(withCause), ['export', 'classic']);
    assert.equal(withCause.actions[1].label, 'Open the classic version');
    const noCause = noticeView(readOnly({ why: 'first-load', notice: { kind: 'pre2', cause: null, complete: true, backups: [] } }));
    assert.equal(noCause.text, "Couldn't save the safety backup the new version makes before its first change, so nothing can be changed.");
    assert.equal(noCause.text.includes('()'), false);
    assert.equal(noticeView(readOnly({ why: 'first-load' })).text, noCause.text, 'no hook notice at all');
  });

  test('a read-only notice of an unknown why is not drawn', () => {
    assert.equal(noticeView(readOnly({ why: 'zzz' })), null);
    assert.equal(noticeView(readOnly({ why: HOSTILE })), null);
  });

  test('inline: moving, causes named in order and all of them, none named when the list is empty', () => {
    assert.equal(noticeView({ id: 'inline', kind: 'inline', count: 3, causes: [], moving: true }).text, 'Moving the files of 3 tasks into storage…');
    assert.deepEqual(noticeView({ id: 'inline', kind: 'inline', count: 1, causes: [], moving: true }).actions, []);
    const some = noticeView({ id: 'inline', kind: 'inline', count: 3, causes: ['full', 'unreadable'], moving: false });
    assert.equal(some.text, "3 tasks hold files that aren't in storage yet, so they can't be changed until the move succeeds: storage is full, a file can't be read.");
    assert.deepEqual(labels(some), ['export', 'backups', 'storage']);
    const none = noticeView({ id: 'inline', kind: 'inline', count: 1, causes: [], moving: false });
    assert.equal(none.text, "1 task holds files that aren't in storage yet, so it can't be changed until the move succeeds.");
    assert.equal(none.text.includes(':'), false, 'no cause sentence while causes is empty');
    assert.equal(noticeView({ id: 'inline', kind: 'inline', count: 2, causes: ['unavailable'] }).text.endsWith(": file storage isn't available."), true);
    assert.equal(noticeView({ id: 'inline', kind: 'inline', count: 2, causes: ['zzz'] }).text.endsWith(": storage didn't respond."), true);
    assert.equal(noticeView({ id: 'inline', kind: 'inline', count: 2 }).text.endsWith('until the move succeeds.'), true, 'causes absent');
  });

  test('files, write-failed (Manage backups only for full), backup-failed', () => {
    const files = noticeView({ id: 'files', kind: 'files', cause: 'timeout' });
    assert.equal(files.text, "File storage isn't available (storage didn't respond), so files can't be shown or added. Reload to try again.");
    assert.deepEqual(labels(files), ['dismiss']);
    assert.equal(files.dismissible, true);
    const full = noticeView({ id: 'write-failed', kind: 'write-failed', cause: 'full', key: KEYS.tasks });
    assert.equal(full.text, "Couldn't save your last change: storage is full. Nothing was changed.");
    assert.deepEqual(labels(full), ['export', 'backups', 'dismiss']);
    assert.equal(full.actions[0].label, 'Export now');
    const other = noticeView({ id: 'write-failed', kind: 'write-failed', cause: 'unavailable', key: KEYS.tasks });
    assert.deepEqual(labels(other), ['export', 'dismiss']);
    // the store's own shape: `setNotice(id, 'backup-failed', { kind, cause })` leaves the backup's kind in `kind` (FX8-12); the id names the notice
    for (const kind of ['daily', 'prerelease', 'shadow', 'foreign', 'pre2']) {
      const backup = noticeView({ id: `backup-failed:${kind}`, kind, cause: 'full' });
      assert.equal(backup.text, "Couldn't save a safety backup: storage is full.", kind);
      assert.deepEqual(labels(backup), ['export', 'backups', 'dismiss'], kind);
    }
    assert.equal(noticeView({ id: 'backup-failed:daily', kind: 'backup-failed', cause: 'full' }).text, "Couldn't save a safety backup: storage is full.");
    assert.equal(noticeView({ id: 'zzz', kind: 'daily', cause: 'full' }), null, 'a backup kind alone is not a notice');
  });

  test('foreign with one-click restore: Restore and Dismiss; the changed-since clause only for a number', () => {
    const base = { id: 'foreign:b_foreign_1', kind: 'foreign', backupId: 'b_foreign_1', source: 'memory', at: 1, shadowAt: null, changedSince: null, oneClickRestore: true };
    const v = noticeView(base);
    assert.equal(v.text, 'An older tab replaced your tasks. The list shown before is saved as a backup.');
    assert.deepEqual(labels(v), ['restore-foreign', 'dismiss']);
    assert.equal(noticeView({ ...base, changedSince: 4 }).text, 'An older tab replaced your tasks. The list shown before is saved as a backup. 4 tasks changed since.');
    assert.equal(noticeView({ ...base, changedSince: 1 }).text.endsWith(' 1 task changed since.'), true);
    assert.equal(noticeView({ ...base, changedSince: 0 }).text.includes('changed since'), false);
  });

  test('foreign from the shadow, with a backupId: the copy named, Manage backups; with null fields it names no date', () => {
    const base = { id: 'foreign:b_shadow_1', kind: 'foreign', backupId: 'b_shadow_1', source: 'shadow', at: 1, shadowAt: WHEN, changedSince: 3, oneClickRestore: false };
    const v = noticeView(base);
    assert.equal(v.text, 'An older version changed your tasks before this page opened. A copy from Dec 20, 2026, 14:03 is in Settings › Data. 3 tasks changed since.');
    assert.deepEqual(labels(v), ['backups', 'dismiss']);
    const noDate = noticeView({ ...base, shadowAt: null, changedSince: null });
    assert.equal(noDate.text, 'An older version changed your tasks before this page opened. A copy is in Settings › Data.');
    assert.equal(noticeView({ ...base, shadowAt: 9e15, changedSince: null }).text, noDate.text, 'a date beyond Date\'s range is left out');
  });

  test('foreign with backupId null: no sentence names a copy, Dismiss only', () => {
    const v = noticeView({ id: 'foreign:none', kind: 'foreign', backupId: null, source: 'shadow', at: 1, shadowAt: null, changedSince: null, oneClickRestore: false });
    assert.equal(v.text, 'An older version changed your tasks before this page opened. There was no earlier copy to keep.');
    assert.deepEqual(labels(v), ['dismiss']);
    assert.equal(/copy from|is in Settings|saved as a backup/.test(v.text), false);
    const memory = noticeView({ id: 'foreign:none', kind: 'foreign', backupId: null, source: 'memory', oneClickRestore: true, changedSince: null, shadowAt: null });
    assert.equal(/Settings|saved as a backup|Restore/.test(memory.text + labels(memory).join()), false, 'a one-click restore without a backup is not offered');
    assert.deepEqual(labels(memory), ['dismiss']);
  });

  test('marker: both dates, a null markerAt, a null shadowAt, no backup', () => {
    const base = { id: 'marker', kind: 'marker', markerAt: WHEN, shadowAt: at(2026, 12, 19, 9, 0), backupId: 'b_foreign_9', changedSince: 2 };
    assert.equal(noticeView(base).text, 'Your tasks were changed by an older tab on Dec 20, 2026, 14:03. A copy from Dec 19, 2026, 09:00 is in Settings › Data. 2 tasks changed since.');
    assert.deepEqual(labels(noticeView(base)), ['backups', 'dismiss']);
    assert.equal(noticeView({ ...base, markerAt: null, changedSince: null }).text, 'Your tasks were changed by an older tab. A copy from Dec 19, 2026, 09:00 is in Settings › Data.');
    assert.equal(noticeView({ ...base, markerAt: 9e15 }).text.startsWith('Your tasks were changed by an older tab. A copy'), true, 'a marker beyond Date\'s range names no date');
    assert.equal(noticeView({ ...base, shadowAt: null, changedSince: null }).text, 'Your tasks were changed by an older tab on Dec 20, 2026, 14:03. A copy is in Settings › Data.');
    const none = noticeView({ ...base, backupId: null, changedSince: null });
    assert.equal(none.text, 'Your tasks were changed by an older tab on Dec 20, 2026, 14:03.');
    assert.deepEqual(labels(none), ['dismiss']);
  });

  test('lock-wait has no buttons; foreign-unsaved and unknown kinds are not drawn', () => {
    const lock = noticeView({ id: 'lock-wait', kind: 'lock-wait', since: 1 });
    assert.equal(lock.text, 'Waiting for another tab of the app to finish…');
    assert.deepEqual([lock.actions.length, lock.dismissible], [0, false]);
    assert.equal(noticeView({ id: 'foreign-unsaved', kind: 'foreign-unsaved', source: 'memory', cause: 'full' }), null);
    assert.equal(noticeView({ id: 'x', kind: 'zzz' }), null);
    assert.equal(noticeView({ id: 'x', kind: HOSTILE }), null);
    assert.equal(noticeView({ id: 'x' }), null);
  });

  test('dismissible means the last action is dismiss; every view is frozen and holds no stored value', () => {
    const kinds = [
      readOnly(), readOnly({ why: 'schema-newer' }), readOnly({ why: 'first-load' }),
      { id: 'inline', kind: 'inline', count: 2, causes: ['full'], moving: false }, { id: 'files', kind: 'files', cause: 'unavailable' },
      { id: 'write-failed', kind: 'write-failed', cause: 'full' }, { id: 'backup-failed:daily', kind: 'backup-failed', cause: 'timeout' },
      { id: 'foreign:b', kind: 'foreign', backupId: 'b_x', source: 'memory', oneClickRestore: true }, { id: 'marker', kind: 'marker', markerAt: WHEN, backupId: 'b_y', shadowAt: WHEN },
      { id: 'lock-wait', kind: 'lock-wait' },
    ];
    for (const n of kinds) {
      const v = noticeView(n);
      assert.equal(Object.isFrozen(v) && Object.isFrozen(v.actions), true);
      assert.equal(v.dismissible, v.actions.length > 0 && v.actions.at(-1).id === 'dismiss', n.kind);
      for (const a of v.actions) assert.deepEqual(Object.keys(a), ['id', 'label']);
      assert.doesNotMatch(v.text, /hw\.|mp\.|b_[a-z]+_?\d*/, n.kind);
    }
  });

  test('a hostile notice field never reaches the text', () => {
    const v = noticeView({ id: HOSTILE, kind: 'write-failed', cause: HOSTILE, key: HOSTILE });
    assert.equal(v.text.includes(HOSTILE), false);
    const i = noticeView({ id: 'inline', kind: 'inline', count: HOSTILE, causes: [HOSTILE, { x: 1 }], moving: false });
    assert.equal(i.text.includes(HOSTILE), false);
    assert.equal(noticeView({ id: 'f', kind: 'files', cause: { toString: () => HOSTILE } }).text.includes(HOSTILE), false);
  });

  test('a bad notice or state is a TypeError', () => {
    assert.throws(() => noticeView(null), /^TypeError: noticeView: notice must be an object$/);
    assert.throws(() => noticeView({ kind: 'lock-wait' }, 'x'), /^TypeError: noticeView: state must be an object$/);
  });
});

describe('groups: the notice, the question, the outcome of a reset', () => {
  test('groupNoticeView: the three keys, never another', () => {
    for (const [key, name] of [[KEYS.themes, 'themes'], [KEYS.settings, 'settings'], [KEYS.tiles, 'tiles']]) {
      const v = groupNoticeView(key);
      assert.equal(v.text, `Your saved ${name} can't be read, so changes to them aren't saved.`);
      assert.deepEqual(v.actions.map((a) => a.id), ['export-raw', 'reset-group']);
      assert.deepEqual(v.actions.map((a) => a.label), ['Export raw data', 'Reset this group to defaults']);
      assert.equal(v.dismissible, false);
    }
    for (const bad of [KEYS.tasks, 'constructor', HOSTILE, null, undefined]) assert.equal(groupNoticeView(bad), null, String(bad));
  });

  test('resetQuestion and the outcomes (§7)', () => {
    assert.deepEqual({ ...resetQuestion(KEYS.themes) }, { title: 'Reset themes to the defaults?', text: 'A safety backup of what is stored now is saved first.', confirmLabel: 'Reset' });
    assert.equal(resetQuestion('zzz'), null);
    assert.equal(resetOutcome({ status: 'written', backupId: 'b_prerestore_1' }, KEYS.tiles).text, 'Tiles reset to defaults.');
    assert.equal(resetOutcome({ status: 'failed', stage: 'backup', cause: 'full' }, KEYS.tiles).text, "Couldn't save the safety backup first, so nothing was reset.");
    assert.equal(resetOutcome({ status: 'refused', reason: 'changed', key: KEYS.settings, backupId: 'b' }, KEYS.settings).text, 'Your saved settings changed meanwhile, so nothing was reset. A safety backup was saved.');
    assert.equal(resetOutcome({ status: 'refused', reason: 'not-malformed', key: KEYS.themes }, KEYS.themes).text, 'Themes can be read again; nothing to reset.');
    assert.equal(resetOutcome({ status: 'refused', reason: 'first-load' }, KEYS.themes).text, "Couldn't save the safety backup the new version makes first, so nothing was changed.");
    assert.equal(resetOutcome({ status: 'refused', reason: 'read-only', why: 'schema-newer' }, KEYS.themes).text, 'A newer version of the app saved your tasks. Reload this page to update.');
    assert.equal(resetOutcome({ status: 'failed', cause: 'full' }, KEYS.themes).text, 'Nothing was reset: storage is full.');
    assert.equal(resetOutcome({ status: 'written' }, HOSTILE).text, 'Data reset to defaults.');
  });
});

describe('backup deletion, the old-tab answer', () => {
  test('deleteBackupOutcome: deleted, missing (the list refreshes), failures', () => {
    const del = deleteBackupOutcome({ status: 'deleted', queued: [], protect: null });
    assert.deepEqual([del.kind, del.text, del.closeDialog], ['info', 'Backup deleted.', true]);
    const gone = deleteBackupOutcome({ status: 'missing' });
    assert.equal(gone.text, 'This backup is gone.');
    assert.equal(gone.repreview, 'changed', 'the list refreshes');
    assert.equal(deleteBackupOutcome({ status: 'failed', cause: 'full' }).text, 'Nothing was deleted: storage is full.');
    assert.equal(deleteBackupOutcome({ status: 'refused', reason: 'read-only', why: 'schema-newer' }).text, 'A newer version of the app saved your tasks. Reload this page to update.');
    assert.equal(deleteBackupOutcome({ status: 'refused', reason: 'files' }).text, "File storage isn't available right now, so nothing was changed.");
  });

  test('foreignAnswerOutcome: success says nothing, a stale question closes silently, errors say why', () => {
    for (const r of [{ status: 'written' }, { status: 'noop', adopted: true }]) {
      const o = foreignAnswerOutcome(r);
      assert.deepEqual([o.text, o.kind, o.closeDialog], ['', 'info', false]);
    }
    for (const reason of ['not-pending', 'no-memory', 'unreadable']) {
      const o = foreignAnswerOutcome({ status: 'refused', reason });
      assert.deepEqual([o.text, o.closeDialog], ['', true], reason);
    }
    assert.equal(foreignAnswerOutcome({ status: 'failed', cause: 'full' }).text, 'Nothing was changed: storage is full.');
    assert.equal(foreignAnswerOutcome({ status: 'refused', reason: 'closed' }).text, "The app isn't ready. Reload the page.");
  });

  test('foreignQuestion: the text by source and cause; no Put back for shadow', () => {
    const memory = foreignQuestion({ source: 'memory', cause: 'full' });
    assert.equal(memory.title, 'An older tab replaced your tasks');
    assert.equal(memory.text, "Another tab running an older version just replaced your tasks, and no safety copy could be saved (storage is full). Put back the tasks shown here, or keep the other tab's list?");
    assert.equal(memory.putBack, true);
    const shadow = foreignQuestion({ source: 'shadow', cause: 'unavailable' });
    assert.equal(shadow.text, "An older version changed your tasks before this page opened, and no safety copy could be saved (storage didn't respond). Keep the stored list to go on.");
    assert.equal(shadow.putBack, false);
    assert.equal(foreignQuestion(null), null);
    assert.equal(foreignQuestion(undefined), null);
    assert.equal(foreignQuestion({ source: 'memory', cause: HOSTILE }).text.includes(HOSTILE), false);
    assert.equal(DATA_WORDS.foreignPutBack, 'Put back the tasks shown here');
    assert.equal(DATA_WORDS.foreignKeep, "Keep the other tab's list");
    assert.equal(DATA_WORDS.foreignExport, 'Export them');
    assert.throws(() => foreignQuestion('x'), /^TypeError: foreignQuestion: /);
  });
});

describe('storage, completed tasks, the preview copy', () => {
  test('storageUsage and the persistent-storage sentences, by status and cause (item 15)', () => {
    assert.equal(storageUsage({ status: 'ok', usage: 12_345_678, quota: 1_000_000_000 }), 'Used on this device: 11.8 MB of 953.7 MB');
    assert.equal(storageUsage({ status: 'unavailable', cause: 'missing' }), "Your browser doesn't say how much space is used.");
    assert.equal(storageUsage({ status: 'unavailable', cause: 'timeout' }), "Your browser doesn't say how much space is used.");
    assert.equal(storageUsage(null), "Your browser doesn't say how much space is used.");
    assert.deepEqual({ ...persistedText({ status: 'ok', persisted: true }) }, { text: 'Persistent storage: granted', canRequest: false });
    assert.deepEqual({ ...persistedText({ status: 'ok', persisted: false }) }, { text: 'Persistent storage: not granted', canRequest: true });
    for (const cause of ['timeout', 'error']) assert.deepEqual({ ...persistedText({ status: 'unavailable', cause }) }, { text: 'Persistent storage: unknown', canRequest: true }, cause);
    assert.deepEqual({ ...persistedText({ status: 'unavailable', cause: 'missing' }) }, { text: "This browser can't keep the site's data for good.", canRequest: false });
  });

  test('persistRequestText: every (status, cause) pair', () => {
    assert.deepEqual({ ...persistRequestText({ status: 'ok', persisted: true }) }, { text: 'Persistent storage: granted', granted: true, canRequest: false });
    assert.deepEqual({ ...persistRequestText({ status: 'ok', persisted: false }) }, {
      text: 'The browser said no. It may allow it later, for example once the site is bookmarked or installed.', granted: false, canRequest: true,
    });
    for (const cause of ['timeout', 'error']) {
      assert.deepEqual({ ...persistRequestText({ status: 'unavailable', cause }) }, { text: "The browser didn't answer. It may be asking you in its address bar.", granted: false, canRequest: true }, cause);
    }
    assert.deepEqual({ ...persistRequestText({ status: 'unavailable', cause: 'missing' }) }, { text: "This browser can't keep the site's data for good.", granted: false, canRequest: false });
    assert.equal(persistRequestText({ status: 'zzz' }).granted, false);
    assert.match(DATA_WORDS.safariLine, /^Safari may delete this site's data after 7 days without a visit unless the app is installed to the Home Screen\. On an iPhone or iPad, install it or export regularly\. An app installed from Safari starts empty: export your tasks first, then import them in it\.$/); // the last sentence: v1.7.0
  });

  test('completedRow: the count, then what stays and why', () => {
    assert.deepEqual(completedRow({ count: 3, held: 0, shared: 0 }), ['Completed tasks: 3']);
    assert.deepEqual(completedRow({ count: 0, held: 2, shared: 0 }), ['Completed tasks: 0', "2 stay: their files aren't in storage yet."]);
    assert.deepEqual(completedRow({ count: 1, held: 0, shared: 3 }), ['Completed tasks: 1', '3 stay: they share an id with another task; the classic version can clear them.']);
    assert.equal(completedRow({ count: -1, held: 'x', shared: null })[0], 'Completed tasks: 0');
    assert.throws(() => completedRow(null), /^TypeError: completedRow: /);
  });

  test('eventsRow (v1.4.0, item 16): the count, then what is kept and why; the words are DATA_WORDS\'', () => {
    assert.deepEqual(eventsRow({ count: 3, held: 0, shared: 0 }), ['Past & dismissed events: 3']);
    assert.deepEqual(eventsRow({ count: 0, held: 2, shared: 0 }), ['Past & dismissed events: 0', "2 kept: their files aren't in storage yet."]);
    assert.deepEqual(eventsRow({ count: 1, held: 0, shared: 3 }), ['Past & dismissed events: 1', '3 stay: they share an id with another item; the classic version can delete them.']);
    assert.deepEqual(eventsRow({ count: 1, held: 1, shared: 1 }), ['Past & dismissed events: 1', "1 kept: their files aren't in storage yet.", '1 stay: they share an id with another item; the classic version can delete them.']);
    assert.equal(eventsRow({ count: -1, held: 'x', shared: null })[0], 'Past & dismissed events: 0');
    assert.equal(eventsRow({ count: 1234, held: 0, shared: 0 })[0], 'Past & dismissed events: 1,234');
    assert.throws(() => eventsRow(null), /^TypeError: eventsRow: /);
    assert.equal(DATA_WORDS.clearEvents, 'Clear past & dismissed events');
    assert.equal(DATA_WORDS.eventsRow(2), 'Past & dismissed events: 2');
  });

  test('the preview copy: the row and the Welcome paragraph with a date, or "later" without one', () => {
    const date = new Date(2027, 0, 19, 12).getTime();
    assert.equal(copyRow(date), 'Your copy from trying the new version at /next.html. It is deleted automatically on Jan 19, 2027.');
    assert.equal(copyRow(null), 'Your copy from trying the new version at /next.html. It is deleted automatically later.');
    assert.equal(copyRow(9e15), 'Your copy from trying the new version at /next.html. It is deleted automatically later.');
    assert.equal(welcomeCopyText(date), 'You also have a copy from trying the preview. It may hold tasks you added only there. It is deleted automatically on Jan 19, 2027.');
    assert.equal(welcomeCopyText(undefined).endsWith('automatically later.'), true);
    assert.equal(DATA_WORDS.copyQuestionTitle, 'Delete the preview copy?');
    assert.equal(DATA_WORDS.copyQuestionText, "It holds the tasks, files and settings you had in the preview. Tasks you added only there are lost unless you export them first. Your real tasks aren't touched.");
    assert.equal(DATA_WORDS.copyHeld, 'Close the preview tab first: it is open in another tab.');
  });

  test('copyDeleteOutcome and copyExportOutcome', () => {
    assert.equal(copyDeleteOutcome({ status: 'deleted' }).text, 'The preview copy is deleted.');
    assert.equal(copyDeleteOutcome({ status: 'refused', reason: 'held' }).text, 'Close the preview tab first: it is open in another tab.');
    assert.equal(copyDeleteOutcome({ status: 'failed', cause: 'timeout' }).text, "The preview copy couldn't be deleted: storage didn't respond.");
    assert.equal(copyExportOutcome({ status: 'refused', reason: 'gone' }).text, 'The preview copy is gone already.');
    assert.equal(copyExportOutcome({ status: 'failed', cause: 'unavailable' }).text, "Couldn't export the preview copy: storage didn't respond.");
    for (const r of [{ status: 'refused', reason: 'zzz' }, { status: 'zzz' }]) {
      assert.equal(copyDeleteOutcome(r).kind, 'error');
      assert.equal(copyExportOutcome(r).kind, 'error');
    }
  });
});

describe('Stored files (v1.7.3)', () => {
  const NOW = at(2026, 12, 25, 14, 5);
  const LATER = at(2026, 12, 26, 14, 5);
  const MB = 1024 * 1024;
  const found = (over = {}) => ({ count: 12, bytes: 4.2 * MB, scannedAt: NOW, readyAt: LATER, ...over });
  const waiting = (over = {}) => ({ count: 1, bytes: 1.2 * MB, after: LATER, ...over });
  const INTRO = 'Unused files: files left behind by older versions, that no task, saved tile, default icon or backup uses.';
  const WAIT = 'You can delete them after Dec 26, 2026, 14:05.';

  test('row 1: none, one, several, and what can\'t be checked', () => {
    assert.equal(waitingRow({ count: 0, bytes: 0, after: null }, NOW), 'Files waiting to be deleted: 0');
    assert.equal(waitingRow(null, NOW), "Files waiting to be deleted: can't be checked right now.");
    assert.equal(waitingRow(waiting(), NOW), 'Files waiting to be deleted: 1 (1.2 MB). It goes after Dec 26, 2026, 14:05, unless something uses it again.');
    assert.equal(waitingRow(waiting({ count: 3 }), NOW),
      'Files waiting to be deleted: 3 (1.2 MB). The last of them goes after Dec 26, 2026, 14:05, unless something uses them again.');
    assert.equal(waitingRow(waiting({ count: 1234 }), NOW).startsWith('Files waiting to be deleted: 1,234 (1.2 MB). '), true);
  });

  test('row 1: a time that has passed says at the next check; no time, no date sentence; no size when it could not be read', () => {
    assert.equal(waitingRow(waiting({ after: NOW }), NOW), 'Files waiting to be deleted: 1 (1.2 MB). It goes at the next check, unless something uses it again.');
    assert.equal(waitingRow(waiting({ count: 2, after: NOW - 1 }), NOW), 'Files waiting to be deleted: 2 (1.2 MB). They go at the next check, unless something uses them again.');
    assert.equal(waitingRow(waiting({ after: NOW + 1 }), NOW).includes('next check'), false);
    assert.equal(waitingRow(waiting({ after: null }), NOW), 'Files waiting to be deleted: 1 (1.2 MB).');
    assert.equal(waitingRow(waiting({ count: 3, after: null }), NOW), 'Files waiting to be deleted: 3 (1.2 MB).');
    assert.equal(waitingRow(waiting({ bytes: null, after: null }), NOW), 'Files waiting to be deleted: 1.');
    assert.equal(waitingRow(waiting({ count: 2, bytes: null }), NOW), 'Files waiting to be deleted: 2. The last of them goes after Dec 26, 2026, 14:05, unless something uses them again.');
    assert.equal(waitingRow(waiting({ after: 9e15 }), NOW), 'Files waiting to be deleted: 1 (1.2 MB).');
    assert.throws(() => waitingRow(waiting()), /^TypeError: waitingRow: /);
  });

  test('row 2: no look, none found, a look under a day old and one a day old', () => {
    assert.deepEqual(unusedRow(null, { now: NOW }), { text: INTRO, reason: null });
    assert.deepEqual(unusedRow(null, { now: NOW, noneFound: true }), { text: 'No unused files.', reason: null });
    const young = 'Unused files: 12 (4.2 MB), found Dec 25, 2026, 14:05.';
    assert.deepEqual(unusedRow(found(), { now: NOW }), { text: `${young} ${WAIT}`, reason: WAIT });
    assert.deepEqual(unusedRow(found(), { now: LATER - 1 }), { text: `${young} ${WAIT}`, reason: WAIT });
    assert.deepEqual(unusedRow(found(), { now: LATER }), { text: young, reason: null });
    assert.deepEqual(unusedRow(found({ count: 1 }), { now: NOW }), {
      text: 'Unused files: 1 (4.2 MB), found Dec 25, 2026, 14:05. You can delete it after Dec 26, 2026, 14:05.', reason: 'You can delete it after Dec 26, 2026, 14:05.',
    });
    assert.deepEqual(unusedRow(found(), { now: NOW, noneFound: true }).text, `${young} ${WAIT}`, 'a look wins over an earlier "none"');
    assert.throws(() => unusedRow(null, {}), /^TypeError: unusedRow: /);
  });

  test('row 2: a stop stands at the end of the text, is the button\'s reason, and takes the place of the date', () => {
    const stop = cleanupStopText('marker');
    assert.deepEqual(unusedRow(null, { now: NOW, stop }), { text: `${INTRO} ${stop}`, reason: stop });
    assert.deepEqual(unusedRow(null, { now: NOW, stop, noneFound: true }), { text: `No unused files. ${stop}`, reason: stop });
    for (const now of [NOW, LATER]) {
      assert.deepEqual(unusedRow(found(), { now, stop }), { text: `Unused files: 12 (4.2 MB), found Dec 25, 2026, 14:05. ${stop}`, reason: stop });
    }
  });

  const ALL = [...CLEANUP_STOPS, ...CLEANUP_REFUSALS];
  const detail = { groups: {}, count: 2, readyAt: LATER };
  const SENTENCES = {
    outdated: 'This tab runs an older version of the app. Reload it first.',
    files: DATA_WORDS.filesDown,
    backups: "A backup can't be read right now, so nothing is cleaned up: it may use some of these files. A reload may help.",
    tasks: "Your saved tasks can't be read, so no file can be called unused.",
    'no-list': 'There is no saved task list in this browser, so no file can be called unused.',
    seal: 'An older tab just changed your tasks. Reload the page.',
    marker: 'An older tab changed your tasks less than a day ago. Try again tomorrow.',
    protected: "The list of files in use can't be read. Reload the page.",
    tiles: "One of your saved icons can't be read, so no file can be called unused.",
    settings: "Your default icon can't be read. Choose another, or None, in Settings › General.",
    changed: 'Another tab changed this list of files. Look at it again.',
    'too-early': WAIT,
  };

  test('every stop and every refusal has its own sentence: never the generic one, a raw reason or a key; the backups one never says delete', () => {
    assert.deepEqual(Object.keys(SENTENCES).sort(), [...ALL].sort(), 'the table is about the core\'s own lists');
    const texts = ALL.map((reason) => cleanupStopText(reason, detail));
    assert.equal(new Set(texts).size, ALL.length, 'no two alike');
    ALL.forEach((reason, i) => {
      assert.equal(texts[i], SENTENCES[reason], reason);
      assert.doesNotMatch(texts[i], /^Nothing was changed\./, reason);
      assert.doesNotMatch(texts[i], /hw\.|mp\./, reason);
      if (reason.includes('-')) assert.equal(texts[i].includes(reason), false, reason);
      assert.notEqual(texts[i], reason);
    });
    assert.doesNotMatch(cleanupStopText('backups'), /delete/i);
    assert.equal(cleanupStopText('files'), "File storage isn't available right now, so files actions can't be used.");
    for (const other of ['read-only', 'zzz', undefined, null, '__proto__']) assert.equal(cleanupStopText(other, detail), null, String(other));
  });

  test('tiles and settings: the whole key malformed has a notice to point to; one bad entry has not', () => {
    const groups = { [KEYS.tiles]: 'malformed', [KEYS.settings]: 'malformed' };
    assert.equal(cleanupStopText('tiles', { groups }), "Your saved tiles can't be read. Reset them from the notice above the list.");
    assert.equal(cleanupStopText('settings', { groups }), "Your saved settings can't be read. Reset them from the notice above the list.");
    assert.equal(cleanupStopText('tiles', { groups: { [KEYS.settings]: 'malformed' } }), SENTENCES.tiles);
    assert.equal(cleanupStopText('settings', { groups: { [KEYS.tiles]: 'malformed' } }), SENTENCES.settings);
    assert.equal(cleanupStopText('tiles'), SENTENCES.tiles);
    assert.equal(cleanupStopText('too-early', { count: 1, readyAt: LATER }), 'You can delete it after Dec 26, 2026, 14:05.');
    assert.equal(cleanupStopText('too-early'), 'You can delete them a day after they were found.');
  });

  test('the question, singular and plural', () => {
    assert.deepEqual(cleanupQuestion(found()), {
      title: 'Delete 12 unused files?',
      text: "When they were found (Dec 25, 2026, 14:05), nothing in the app used these files (4.2 MB). Each one is checked again now. Those still unused are kept for 24 more hours, then deleted if nothing uses them. This can't be undone.",
    });
    assert.deepEqual(cleanupQuestion(found({ count: 1, bytes: 1.2 * MB })), {
      title: 'Delete 1 unused file?',
      text: "When it was found (Dec 25, 2026, 14:05), nothing in the app used this file (1.2 MB). It is checked again now. If it is still unused, it is kept for 24 more hours, then deleted if nothing uses it. This can't be undone.",
    });
    assert.throws(() => cleanupQuestion(null), /^TypeError: cleanupQuestion: /);
  });

  test('the look\'s toast', () => {
    assert.deepEqual(cleanupFindOutcome({ status: 'written', count: 12, bytes: 4.2 * MB, scannedAt: NOW }), { text: 'Found 12 unused files (4.2 MB).', kind: 'info' });
    assert.deepEqual(cleanupFindOutcome({ status: 'written', count: 1, bytes: 0, scannedAt: NOW }), { text: 'Found 1 unused file (0 B).', kind: 'info' });
    assert.deepEqual(cleanupFindOutcome({ status: 'noop', count: 0 }), { text: 'No unused files.', kind: 'info' });
    for (const reason of CLEANUP_STOPS) assert.deepEqual(cleanupFindOutcome({ status: 'refused', reason }, detail), { text: SENTENCES[reason], kind: 'error' }, reason);
    assert.deepEqual(cleanupFindOutcome({ status: 'refused', reason: 'read-only', why: 'schema-newer' }), { text: readOnlyText('schema-newer'), kind: 'error' });
    assert.deepEqual(cleanupFindOutcome({ status: 'failed', cause: 'full' }), { text: 'Nothing was changed: storage is full.', kind: 'error' });
    assert.deepEqual(cleanupFindOutcome({ status: 'failed', cause: 'lock-wait' }), { text: 'Nothing was changed: another tab of the app is busy.', kind: 'error' });
    assert.throws(() => cleanupFindOutcome(null), /^TypeError: cleanupFindOutcome: /);
  });

  test('the press\'s toast when files were queued: each count only when not 0, singular and plural', () => {
    const out = (queued, kept, gone) => cleanupDeleteOutcome({ status: 'written', queued, kept, gone, after: LATER });
    assert.deepEqual(out(12, 0, 0), { text: '12 files will be deleted after Dec 26, 2026, 14:05.', kind: 'info' });
    assert.equal(out(1, 1, 0).text, '1 file will be deleted after Dec 26, 2026, 14:05. 1 is in use again and stays.');
    assert.equal(out(1, 0, 1).text, '1 file will be deleted after Dec 26, 2026, 14:05. 1 is gone or was waiting already.');
    assert.equal(out(12, 2, 2).text, '12 files will be deleted after Dec 26, 2026, 14:05. 2 are in use again and stay. 2 are gone or were waiting already.');
  });

  test('the press\'s toast when nothing was queued, a change, too early, a stop and a failure', () => {
    const noop = (kept, gone) => cleanupDeleteOutcome({ status: 'noop', kept, gone }).text;
    assert.equal(noop(2, 0), 'Nothing to delete: those files are in use again.');
    assert.equal(noop(0, 2), 'Nothing to delete: those files are gone or already waiting to be deleted.');
    assert.equal(noop(1, 1), 'Nothing to delete: those files are in use again, gone or already waiting to be deleted.');
    assert.equal(noop(1, 0), 'Nothing to delete: that file is in use again.');
    assert.equal(noop(0, 1), 'Nothing to delete: that file is gone or already waiting to be deleted.');
    assert.equal(cleanupDeleteOutcome({ status: 'noop', kept: 2, gone: 0 }).kind, 'info');
    assert.deepEqual(cleanupDeleteOutcome({ status: 'refused', reason: 'changed' }), { text: SENTENCES.changed, kind: 'error' });
    assert.deepEqual(cleanupDeleteOutcome({ status: 'refused', reason: 'too-early' }, { count: 2, readyAt: LATER }), { text: WAIT, kind: 'error' });
    for (const reason of CLEANUP_STOPS) assert.equal(cleanupDeleteOutcome({ status: 'refused', reason }, detail).text, SENTENCES[reason], reason);
    assert.equal(cleanupDeleteOutcome({ status: 'refused', reason: 'foreign-pending' }).text, 'Answer the question about the older tab first.');
    assert.deepEqual(cleanupDeleteOutcome({ status: 'failed', cause: 'timeout' }), { text: "Nothing was changed: storage didn't respond.", kind: 'error' });
    assert.throws(() => cleanupDeleteOutcome(null), /^TypeError: cleanupDeleteOutcome: /);
  });
});
