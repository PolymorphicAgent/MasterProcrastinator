// src/core/whatsnew.js (v1.3.3, roadmap §2.7 and §7; brief item 4): which first-load dialog the new app shows, and which notes "What's new" holds.
//
// What it is: `NOTES_MINORS` (the minors that have new-app notes, `version-readmes/<major>.<minor>.md`, oldest first), `minorOf`,
// `compareMinors`, `notesIn(minors, lastSeen, current)` (the rule over any list), `notesBetween(lastSeen, current)` (the notes of the minors above the last seen one and up to the current one, newest first)
// and `firstLoadPlan({ mode, writable, current, welcomed, lastSeen, returning })`: a frozen `{ show, why, minors, mark }`, where `show` is
// `'about'`, `'welcome'`, `'whatsnew'` or `null` and `mark` is the argument of the store's `tx.markSeen` or `null`.
//
// The notes are per minor, so a patch of a seen minor shows nothing and raises `mp.lastSeenVersion` silently (row 6): the notes of 1.3 never
// show twice across 1.3.x. Rows 3 to 7 come before the returning test, so a first-time visitor who saw About and then made tasks is never
// "welcomed" later, and Welcome is never on the same load as What's new. About marks only the version; only Welcome sets `mp.welcomed`. A
// `lastSeen` that is not a version (hand-edited, `''`) counts as absent.
//
// Pure: it imports `semver.js` only, and has no DOM, no storage and no clock. A caller's mistake is a `TypeError` naming the function and the
// argument, never a value.

import { compareVersions, isVersion, parseVersion } from './semver.js';

/** The minors that have new-app notes, oldest first. A later minor's first user-visible sub-version appends its minor and creates its file. */
export const NOTES_MINORS = Object.freeze(['1.3', '1.4', '1.5', '1.6', '1.7', '1.8', '1.9', '2.0']);

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

const MINOR_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function minorParts(fnName, argName, minor) {
  const m = typeof minor === 'string' ? MINOR_RE.exec(minor) : null;
  if (m === null) throw fail(fnName, `${argName} must be a minor like "1.3"`);
  const major = Number(m[1]);
  const num = Number(m[2]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(num)) throw fail(fnName, `${argName} must be a minor like "1.3"`);
  return [major, num];
}

/** `'<major>.<minor>'` of a valid version, else a `TypeError`. */
export function minorOf(version) {
  const v = parseVersion(version);
  if (v === null) throw fail('minorOf', 'version must be a version');
  return `${v.major}.${v.minor}`;
}

/** -1, 0 or 1; numbers are compared as numbers (`'1.10'` is above `'1.9'`). */
export function compareMinors(a, b) {
  const [am, an] = minorParts('compareMinors', 'a', a);
  const [bm, bn] = minorParts('compareMinors', 'b', b);
  if (am !== bm) return am < bm ? -1 : 1;
  if (an !== bn) return an < bn ? -1 : 1;
  return 0;
}

/** The minors of `minors` above `minorOf(lastSeen)` and at most `minorOf(current)`, newest first (`notesBetween`'s rule over any list). */
export function notesIn(minors, lastSeen, current) {
  if (!Array.isArray(minors)) throw fail('notesIn', 'minors must be an array');
  if (!isVersion(lastSeen)) throw fail('notesIn', 'lastSeen must be a version');
  if (!isVersion(current)) throw fail('notesIn', 'current must be a version');
  const from = minorOf(lastSeen);
  const to = minorOf(current);
  return Object.freeze(minors.filter((m) => compareMinors(m, from) > 0 && compareMinors(m, to) <= 0).reverse());
}

/** The entries of `NOTES_MINORS` above `minorOf(lastSeen)` and at most `minorOf(current)`, newest first. Both must be versions. */
export function notesBetween(lastSeen, current) {
  if (!isVersion(lastSeen)) throw fail('notesBetween', 'lastSeen must be a version');
  if (!isVersion(current)) throw fail('notesBetween', 'current must be a version');
  return notesIn(NOTES_MINORS, lastSeen, current);
}

const NONE = Object.freeze([]);
const plan = (show, why, minors, mark) => Object.freeze({ show, why, minors, mark: mark === null ? null : Object.freeze({ ...mark }) });

/**
 * The first-load dialog of this load (the table of the brief's item 4; the first matching row wins). `welcomed` and `lastSeen` are the raw
 * stored values (a string, or null or undefined when absent), `returning` is whether `noFirstVisit` is set or the list has an item.
 */
export function firstLoadPlan(opts) {
  if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) throw fail('firstLoadPlan', 'options must be an object');
  const { mode, writable, current, welcomed, lastSeen, returning } = opts;
  if (typeof writable !== 'boolean') throw fail('firstLoadPlan', 'writable must be a boolean');
  if (typeof returning !== 'boolean') throw fail('firstLoadPlan', 'returning must be a boolean');
  if (!isVersion(current)) throw fail('firstLoadPlan', 'current must be a version');
  if (mode !== 'real') return plan(null, 'preview', NONE, null); // 1
  if (!writable) return plan(null, 'read-only', NONE, null); // 2
  const seen = isVersion(lastSeen);
  if (seen) {
    const order = compareVersions(lastSeen, current);
    if (order > 0) return plan(null, 'rollback', NONE, null); // 3
    if (order === 0) return plan(null, 'seen', NONE, null); // 4
    const minors = notesBetween(lastSeen, current);
    if (minors.length > 0) return plan('whatsnew', 'update', minors, { version: current }); // 5
    return plan(null, 'patch', NONE, { version: current }); // 6
  }
  if (welcomed === '1') return plan(null, 'silent', NONE, { version: current }); // 7
  if (returning) return plan('welcome', 'returning', NONE, { welcomed: true, version: current }); // 8
  return plan('about', 'first-visit', NONE, { version: current }); // 9
}
