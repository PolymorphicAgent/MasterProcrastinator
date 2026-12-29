// tests/unit/whatsnew.test.js (v1.3.3, brief item 4): `firstLoadPlan`'s nine rows and their order, `notesBetween`, `minorOf`,
// `compareMinors`, and `NOTES_MINORS` against the notes files and the stamp. Pure, no store, no browser.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed): row 8 before rows 3 to 7 (a first-time visitor who
// saw About, then made a task, is welcomed); `<=` for `<` in `notesBetween` (a patch shows the notes again); a deleted `1.3.md` (kept in
// `NOTES_MINORS`); `compareMinors` comparing as strings; a row-4 equal version showing a dialog; row 1 removed (preview shows a dialog).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { NOTES_MINORS, compareMinors, firstLoadPlan, minorOf, notesBetween, notesIn } from '../../src/core/whatsnew.js';
import { REPO_ROOT } from '../helpers/paths.js';
import { version as stampVersion } from '../../src/version.js';

const plan = (over = {}) => firstLoadPlan({ mode: 'real', writable: true, current: '1.3.3', welcomed: null, lastSeen: null, returning: false, ...over });
const shape = (p) => ({ show: p.show, why: p.why, minors: [...p.minors], mark: p.mark === null ? null : { ...p.mark } });

describe('firstLoadPlan: one case per row of the table', () => {
  test('row 1: not real mode is null/preview with no mark, whatever else holds', () => {
    for (const mode of ['preview', 'x', '', undefined, null, 'Real']) {
      assert.deepEqual(shape(plan({ mode, returning: true, lastSeen: '1.2.5' })), { show: null, why: 'preview', minors: [], mark: null }, String(mode));
    }
  });

  test('row 2: not writable is null/read-only with no mark, even for a lower lastSeen', () => {
    assert.deepEqual(shape(plan({ writable: false })), { show: null, why: 'read-only', minors: [], mark: null });
    assert.deepEqual(shape(plan({ writable: false, lastSeen: '1.2.5', returning: true })), { show: null, why: 'read-only', minors: [], mark: null });
  });

  test('row 3: current below lastSeen is a rollback: nothing shown, nothing marked (even with welcomed unset and a returning user)', () => {
    assert.deepEqual(shape(plan({ lastSeen: '1.4.0', returning: true })), { show: null, why: 'rollback', minors: [], mark: null });
    assert.deepEqual(shape(plan({ lastSeen: '1.3.4' })), { show: null, why: 'rollback', minors: [], mark: null });
    assert.deepEqual(shape(plan({ lastSeen: '2.0.0', welcomed: '1' })), { show: null, why: 'rollback', minors: [], mark: null });
  });

  test('row 4: lastSeen equal to current is seen: nothing shown, nothing marked (build metadata is equal)', () => {
    assert.deepEqual(shape(plan({ lastSeen: '1.3.3', returning: true })), { show: null, why: 'seen', minors: [], mark: null });
    assert.deepEqual(shape(plan({ lastSeen: '1.3.3+abc' })), { show: null, why: 'seen', minors: [], mark: null });
  });

  test('row 5: lastSeen below current with notes between is whatsnew/update, the minors newest first, marking the version only', () => {
    assert.deepEqual(shape(plan({ lastSeen: '1.2.5' })), { show: 'whatsnew', why: 'update', minors: ['1.3'], mark: { version: '1.3.3' } });
    assert.deepEqual(shape(plan({ lastSeen: '1.2.5', welcomed: '1', returning: true, current: '1.3.0' })), { show: 'whatsnew', why: 'update', minors: ['1.3'], mark: { version: '1.3.0' } });
    assert.deepEqual(shape(plan({ lastSeen: '1.3.0-rc.1', current: '1.3.0' })), { show: null, why: 'patch', minors: [], mark: { version: '1.3.0' } }, 'a prerelease of the same minor has seen the notes');
  });

  test('row 6: lastSeen below current with no notes between (a patch) shows nothing and raises the version silently', () => {
    assert.deepEqual(shape(plan({ lastSeen: '1.3.0', current: '1.3.3', returning: true })), { show: null, why: 'patch', minors: [], mark: { version: '1.3.3' } });
    assert.deepEqual(shape(plan({ lastSeen: '1.1.9', current: '1.2.0' })), { show: null, why: 'patch', minors: [], mark: { version: '1.2.0' } }, 'no notes for 1.2');
    // Changes on purpose in v1.4.0: 1.4 has notes now (it was `show: null, why: 'patch'`, "no notes for 1.4 yet"), so 1.3.9 to 1.4.0 is row 5
    assert.deepEqual(shape(plan({ lastSeen: '1.3.9', current: '1.4.0' })), { show: 'whatsnew', why: 'update', minors: ['1.4'], mark: { version: '1.4.0' } }, 'notes for 1.4');
    assert.deepEqual(shape(plan({ lastSeen: '1.2.5', current: '1.4.0' })), { show: 'whatsnew', why: 'update', minors: ['1.4', '1.3'], mark: { version: '1.4.0' } }, 'both minors, newest first');
    assert.deepEqual(shape(plan({ lastSeen: '1.4.0', current: '1.4.2', returning: true })), { show: null, why: 'patch', minors: [], mark: { version: '1.4.2' } }, 'the notes of 1.4 never show twice across 1.4.x');
    // Changes on purpose in v1.5.0: 1.5 has notes (this row said ['1.4'], "no notes for 1.5 yet")
    assert.deepEqual(shape(plan({ lastSeen: '1.3.9', current: '1.5.0' })), { show: 'whatsnew', why: 'update', minors: ['1.5', '1.4'], mark: { version: '1.5.0' } }, 'notes for 1.5');
    assert.deepEqual(shape(plan({ lastSeen: '1.4.4', current: '1.5.0' })), { show: 'whatsnew', why: 'update', minors: ['1.5'], mark: { version: '1.5.0' } });
    assert.deepEqual(shape(plan({ lastSeen: '1.3.9', current: '1.4.4' })), { show: 'whatsnew', why: 'update', minors: ['1.4'], mark: { version: '1.4.4' } }, 'the notes of 1.5 wait for the stamp');
    // v1.6.0: 1.6 has notes
    assert.deepEqual(shape(plan({ lastSeen: '1.5.3', current: '1.6.0' })), { show: 'whatsnew', why: 'update', minors: ['1.6'], mark: { version: '1.6.0' } }, 'notes for 1.6');
    assert.deepEqual(shape(plan({ lastSeen: '1.4.4', current: '1.5.3' })), { show: 'whatsnew', why: 'update', minors: ['1.5'], mark: { version: '1.5.3' } }, 'the notes of 1.6 wait for the stamp');
    // v1.7.0: 1.7 has notes
    assert.deepEqual(shape(plan({ lastSeen: '1.6.1', current: '1.7.0' })), { show: 'whatsnew', why: 'update', minors: ['1.7'], mark: { version: '1.7.0' } }, 'notes for 1.7');
    assert.deepEqual(shape(plan({ lastSeen: '1.5.3', current: '1.6.1' })), { show: 'whatsnew', why: 'update', minors: ['1.6'], mark: { version: '1.6.1' } }, 'the notes of 1.7 wait for the stamp');
    assert.deepEqual(shape(plan({ lastSeen: '1.7.0', current: '1.7.3', returning: true })), { show: null, why: 'patch', minors: [], mark: { version: '1.7.3' } }, 'the notes of 1.7 never show twice across 1.7.x');
  });

  test('row 7: no usable lastSeen and welcomed "1" is silent: a welcomed user has seen the new app; the version is raised', () => {
    assert.deepEqual(shape(plan({ welcomed: '1' })), { show: null, why: 'silent', minors: [], mark: { version: '1.3.3' } });
    assert.deepEqual(shape(plan({ welcomed: '1', returning: true, lastSeen: '' })), { show: null, why: 'silent', minors: [], mark: { version: '1.3.3' } });
    assert.deepEqual(shape(plan({ welcomed: '1', lastSeen: 'garbage' })), { show: null, why: 'silent', minors: [], mark: { version: '1.3.3' } });
  });

  test('row 7 needs exactly "1": other welcomed values go on to rows 8 and 9', () => {
    for (const welcomed of ['', '0', 'true', 1, true]) {
      assert.equal(plan({ welcomed, returning: true }).show, 'welcome', JSON.stringify(welcomed));
      assert.equal(plan({ welcomed }).show, 'about', JSON.stringify(welcomed));
    }
  });

  test('row 8: a returning user with no seen keys gets Welcome, marking welcomed and the version', () => {
    assert.deepEqual(shape(plan({ returning: true })), { show: 'welcome', why: 'returning', minors: [], mark: { welcomed: true, version: '1.3.3' } });
    for (const lastSeen of ['', 'x', undefined, 5, '1.3']) {
      assert.equal(plan({ returning: true, lastSeen }).show, 'welcome', JSON.stringify(lastSeen));
    }
  });

  test('row 9: a first-time visitor gets About, marking only the version (About never sets welcomed)', () => {
    const p = plan();
    assert.deepEqual(shape(p), { show: 'about', why: 'first-visit', minors: [], mark: { version: '1.3.3' } });
    assert.equal(Object.hasOwn(p.mark, 'welcomed'), false);
  });
});

describe('firstLoadPlan: order and shape', () => {
  test('rows 3 to 7 come before the returning test: a first-time visitor who saw About, then made a task, is never welcomed (mutation: row 8 first)', () => {
    // About was shown and marked 1.3.0; later the list has an item, so `returning` is true
    assert.equal(plan({ lastSeen: '1.3.0', current: '1.3.0', returning: true }).show, null);
    assert.equal(plan({ lastSeen: '1.3.0', current: '1.3.3', returning: true }).show, null);
    // Changes on purpose in v1.4.0: 1.4 has notes, so the update shows What's new (it was null); never Welcome
    assert.equal(plan({ lastSeen: '1.3.0', current: '1.4.0', returning: true }).show, 'whatsnew');
    assert.equal(plan({ lastSeen: '1.4.0', current: '1.4.0', returning: true }).show, null);
    assert.equal(plan({ lastSeen: '1.4.0', returning: true }).show, null, 'rows 3');
    assert.equal(plan({ lastSeen: '1.3.3', returning: true }).why, 'seen', 'row 4');
    assert.equal(plan({ welcomed: '1', returning: true }).why, 'silent', 'row 7');
  });

  test('Welcome is never on the same load as What\'s new, and What\'s new never marks welcomed', () => {
    for (const returning of [false, true]) for (const welcomed of [null, '1']) for (const lastSeen of [null, '1.2.0', '1.2.9']) {
      const p = plan({ returning, welcomed, lastSeen });
      if (p.show === 'whatsnew') {
        assert.equal(Object.hasOwn(p.mark, 'welcomed'), false);
        assert.equal(lastSeen !== null, true, 'only with a stored version');
      }
    }
  });

  test('the result and its parts are frozen; minors is [] unless whatsnew; a mark is exactly the markSeen argument', () => {
    for (const p of [plan(), plan({ returning: true }), plan({ lastSeen: '1.2.0' }), plan({ mode: 'preview' }), plan({ lastSeen: '1.3.0' })]) {
      assert.equal(Object.isFrozen(p), true);
      assert.equal(Object.isFrozen(p.minors), true);
      if (p.mark !== null) assert.equal(Object.isFrozen(p.mark), true);
      if (p.show !== 'whatsnew') assert.deepEqual([...p.minors], []);
      assert.deepEqual(Object.keys(p), ['show', 'why', 'minors', 'mark']);
    }
  });

  test('the "show"/"why" pairs are exactly the table\'s', () => {
    const seen = new Set();
    const cases = [
      { mode: 'preview' }, { writable: false }, { lastSeen: '9.0.0' }, { lastSeen: '1.3.3' }, { lastSeen: '1.0.0' }, { lastSeen: '1.3.0' },
      { welcomed: '1' }, { returning: true }, {},
    ];
    for (const c of cases) {
      const p = plan(c);
      seen.add(`${p.show}/${p.why}`);
    }
    assert.deepEqual([...seen], ['null/preview', 'null/read-only', 'null/rollback', 'null/seen', 'whatsnew/update', 'null/patch', 'null/silent', 'welcome/returning', 'about/first-visit']);
  });

  test('mistakes are TypeErrors naming firstLoadPlan and the argument', () => {
    const bad = [
      [undefined, /options/], [null, /options/], [[], /options/],
      [{ mode: 'real', writable: 1, current: '1.3.3', returning: false }, /writable/],
      [{ mode: 'real', writable: true, current: '1.3.3', returning: 'no' }, /returning/],
      [{ mode: 'real', writable: true, current: 'v1.3.3', returning: false }, /current/],
      [{ mode: 'real', writable: true, current: undefined, returning: false }, /current/],
      [{ mode: 'preview', writable: true, current: '1.3', returning: false }, /current/],
    ];
    for (const [o, field] of bad) assert.throws(() => firstLoadPlan(o), (e) => e instanceof TypeError && /firstLoadPlan/.test(e.message) && field.test(e.message), JSON.stringify(o));
  });
});

describe('notesBetween, minorOf and compareMinors', () => {
  test('notesBetween: 1.2.5 to 1.3.0 holds 1.3; 1.3.0 to 1.3.9 is empty (mutation: <= for <); 1.2.5 to 2.0.0 holds 2.0 down to 1.3; 2.0.0 to 2.0.1 is empty', () => {
    assert.deepEqual([...notesBetween('1.2.5', '1.3.0')], ['1.3']);
    assert.deepEqual([...notesBetween('1.3.0', '1.3.9')], []);
    assert.deepEqual([...notesBetween('1.3.0', '1.3.0')], []);
    // Changes on purpose in v1.4.0: 1.4 has notes (these two rows said ['1.3'] and ['1.3'])
    // Changes on purpose in v1.5.0: 1.5 has notes
    // Changes on purpose in v1.6.0: 1.6 has notes (this row and the one over 1.10.0 below)
    // Changes on purpose in v1.7.0: 1.7 has notes (the same two rows)
    // Changes on purpose in v1.8.2: 1.8 has notes (the same two rows)
    assert.deepEqual([...notesBetween('1.2.5', '2.0.0')], ['2.0', '1.9', '1.8', '1.7', '1.6', '1.5', '1.4', '1.3']); // Changes on purpose in v2.0.0: 2.0 has notes
    assert.deepEqual([...notesBetween('1.7.3', '1.8.2')], ['1.8']);
    assert.deepEqual([...notesBetween('1.8.3', '1.9.0')], ['1.9']);
    assert.deepEqual([...notesBetween('1.6.1', '1.7.0')], ['1.7']);
    assert.deepEqual([...notesBetween('1.5.3', '1.6.0')], ['1.6']);
    assert.deepEqual([...notesBetween('1.3.9', '1.4.0')], ['1.4']);
    assert.deepEqual([...notesBetween('1.4.4', '1.5.0')], ['1.5']);
    assert.deepEqual([...notesBetween('1.4.0', '1.4.3')], []);
    assert.deepEqual([...notesBetween('2.0.0', '2.0.1')], []);
    assert.deepEqual([...notesBetween('1.4.0', '1.3.0')], [], 'lastSeen above current');
    assert.deepEqual([...notesBetween('1.2.5', '1.2.9')], [], 'a minor above current is not included');
  });

  test('notesIn (notesBetween\'s rule) over a longer list and a minor above 9: numbers as numbers, newest first, capped at current', () => {
    const minors = ['1.3', '1.9', '1.10', '2.0'];
    assert.deepEqual([...notesIn(minors, '1.3.0', '1.10.0')], ['1.10', '1.9']);
    assert.deepEqual([...notesIn(minors, '1.9.0', '1.10.0')], ['1.10']);
    assert.deepEqual([...notesIn(minors, '1.10.0', '1.9.9')], []);
    assert.deepEqual([...notesIn(minors, '1.10.0', '1.10.5')], []);
    assert.deepEqual([...notesIn(minors, '1.2.5', '2.0.0')], ['2.0', '1.10', '1.9', '1.3']);
    assert.deepEqual([...notesIn(minors, '1.9.9', '1.10.0')], ['1.10'], 'a prerelease-free patch of 1.9 has seen 1.9');
    assert.deepEqual([...notesIn(minors, '1.2.5', '1.10.0')], ['1.10', '1.9', '1.3']);
    assert.deepEqual(minors, ['1.3', '1.9', '1.10', '2.0'], 'the input is not reordered');
    assert.throws(() => notesIn('1.3', '1.2.0', '1.3.0'), /notesIn/);
    assert.deepEqual([...notesBetween('1.2.5', '1.10.0')], ['1.9', '1.8', '1.7', '1.6', '1.5', '1.4', '1.3'], 'the real list over a minor above 9'); // Changes on purpose in v1.9.0: 1.9
  });

  test('notesBetween: both arguments must be versions', () => {
    for (const [a, b, field] of [['1.3', '1.3.3', /lastSeen/], ['', '1.3.3', /lastSeen/], [null, '1.3.3', /lastSeen/], ['1.2.5', 'v1.3.0', /current/], ['1.2.5', undefined, /current/]]) {
      assert.throws(() => notesBetween(a, b), (e) => e instanceof TypeError && /notesBetween/.test(e.message) && field.test(e.message), `${a} ${b}`);
    }
  });

  test('minorOf: major.minor of a valid version (prerelease and build dropped), else a TypeError', () => {
    assert.equal(minorOf('1.3.3'), '1.3');
    assert.equal(minorOf('1.10.0-rc.1+x'), '1.10');
    assert.equal(minorOf('0.0.1'), '0.0');
    for (const bad of ['1.3', 'v1.3.3', '', null, undefined, 3, '1.3.3.4', '01.3.3']) assert.throws(() => minorOf(bad), (e) => e instanceof TypeError && /minorOf/.test(e.message), String(bad));
  });

  test('compareMinors: numbers as numbers, not strings (mutation: string compare)', () => {
    assert.equal(compareMinors('1.10', '1.9'), 1);
    assert.equal(compareMinors('1.9', '1.10'), -1);
    assert.equal(compareMinors('1.3', '1.3'), 0);
    assert.equal(compareMinors('2.0', '1.99'), 1);
    assert.equal(compareMinors('1.99', '2.0'), -1);
    assert.equal(compareMinors('10.0', '9.0'), 1);
    for (const bad of ['1', '1.3.3', 'a.b', '', '01.3', 1.3, null]) {
      assert.throws(() => compareMinors(bad, '1.3'), (e) => e instanceof TypeError && /compareMinors/.test(e.message), String(bad));
      assert.throws(() => compareMinors('1.3', bad), (e) => e instanceof TypeError && /compareMinors/.test(e.message), String(bad));
    }
  });
});

describe('NOTES_MINORS against the notes files and the stamp (roadmap §2.7)', () => {
  const dir = path.join(REPO_ROOT, 'version-readmes');
  const stamp = stampVersion.split('.').map(Number);
  const files = fs.readdirSync(dir).filter((f) => /^\d+\.\d+\.md$/.test(f)).map((f) => f.slice(0, -3));
  const atOrAbove13 = files.filter((m) => compareMinors(m, '1.3') >= 0);
  // 2.0.md is the finished release's note; it is left out while the stamp is below 2.0.0
  const expected = atOrAbove13.filter((m) => m !== '2.0' || stamp[0] >= 2).sort(compareMinors);

  test('NOTES_MINORS is oldest first, frozen, without duplicates, and every entry is a minor at or above 1.3', () => {
    assert.equal(Object.isFrozen(NOTES_MINORS), true);
    assert.deepEqual([...NOTES_MINORS], [...NOTES_MINORS].sort(compareMinors));
    assert.equal(new Set(NOTES_MINORS).size, NOTES_MINORS.length);
    for (const m of NOTES_MINORS) assert.ok(compareMinors(m, '1.3') >= 0, m);
  });

  test('NOTES_MINORS equals every root version-readmes/<maj>.<min>.md at or above 1.3, 2.0.md left out below 2.0.0, with no cap at the current minor (mutation: a deleted 1.3.md)', () => {
    assert.deepEqual([...NOTES_MINORS], expected);
  });

  test('every minor from 1.3 up to the stamp\'s minor has a notes file (roadmap §2.7); from 2.0 on 2.0.md exists and the 1.x run has no gap', () => {
    const have = (m) => files.includes(m);
    const last1 = stamp[0] === 1 ? stamp[1] : Math.max(3, ...files.filter((f) => f.startsWith('1.')).map((f) => Number(f.slice(2))));
    for (let n = 3; n <= last1; n++) assert.ok(have(`1.${n}`), `version-readmes/1.${n}.md exists`);
    if (stamp[0] >= 2) assert.ok(have('2.0'), 'version-readmes/2.0.md exists');
  });

  test('the check can fail: a list that misses a file or holds an extra one is caught by the same expression', () => {
    const missing = NOTES_MINORS.filter((x) => x !== '1.4');
    assert.notDeepEqual(missing, expected);
    assert.notDeepEqual([...NOTES_MINORS, '9.9'], expected);
  });
});
