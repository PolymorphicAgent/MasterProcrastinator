// src/core/migrate.js (v1.2.4, roadmap §4.9, §4.5, §4.10, §7 v1.2.4): v2's first-load steps. `createFirstLoad({ app, build })` makes the two
// hooks the store's `load({ backups, migrate })` calls inside its one `mp.tasks` hold (item 6, steps 5.1 and 5.6), and the `daily` check
// that the 20-minute tick runs through the store's `run`.
//
// What it holds:
//   - The `backups` hook: the `pre2` backup once, before v2 first writes anything, unless the profile is already migrated (`hw.schema` is
//     `'2'` or a `b_pre2` record exists) or holds no key a backup would hold; the `prerelease` backup on the first load of each new build
//     (none on a rollback); the `daily` backup on the first load or tick of each local day (none on a day that already has a `pre2`,
//     `prerelease` or `daily`, and none for an empty profile, which takes no `prerelease` either); and the pressure
//     roll-off for a quota failure of the last two, recorded in `mp.lastRollOff` before its first deletion and at most once per build.
//     `pre2` is a hard gate (a failure is `{ ok: false, notice }` and the store opens read-only); the other two are soft (the load continues, the failure is a `failures` entry the store shows once).
//     In an outdated tab (v1.7.0) `prerelease`, `daily` and the roll-off don't run, and the build keys stay: the next load does them.
//   - The `migrate` hook: `hw.schema` `'2'` (only once `pre2` exists or the profile is empty).
//   - `dailyTick(store, fl)` and `fl.daily(held, env)`; `lastRun()` (what each hook last did, for tests and the harness); and the pure
//     rules `isRollback`, `dailyDue`, `rollOffCandidates`, `readRollOff`, `backupCause` and `isEmptyProfile` (the one definition of an empty
//     profile, which both hooks use).
//
// Every condition is read again inside the lock each time a hook runs (a store that leaves `'unreadable'` runs them later), a newer
// `hw.schema` is refused before anything is written, and `isHeld` is checked after every await before a key is written. Nothing here knows
// the mode: a preview store's env is the copy's local adapter and `mpPreview`'s file store, so the same steps run on the copy.
//
// It must never: be the writer of any key but `hw.schema`, `mp.lastBackupBuild`, `mp.lastBackupVersion` and `mp.lastRollOff` (it is, from
// v1.2.4, the only writer of those four, and the greps of tests/unit/core-greps.test.js say so), take the lock itself (it runs inside the
// holds the store gives it), put or delete a record itself (backups.js does), roll off a `pre2`, `foreign`, `preimport`, `prerestore` or
// `shadow` backup or an unreadable record, write over a newer `hw.schema`, log, alert, confirm or prompt, touch `document` or `window`,
// or put a stored value into a notice or an error (ids, kinds, times and causes only). A caller's mistake is a TypeError that names the
// function and the argument; a storage failure is a result; a ReadOnlyError passes through. The clock is the global `Date.now()`.

import { ReadOnlyError, isHeld } from './adapters.js';
import { createBackup, isBackedUpKey, listBackups, removeBackups } from './backups.js';
import { parseBackupId } from './ids.js';
import { assertEnv, isOutdated, recomputeProtected } from './refs.js';
import { KEYS, isObj, parseJSON } from './schema.js';
import { compareVersions, isVersion } from './semver.js';
import { localDate } from './time.js';

export const SCHEMA = '2';
export const FIRST_LOAD_KINDS = Object.freeze(['pre2', 'prerelease', 'daily']);
export const ROLL_OFF_KINDS = Object.freeze(['prerelease', 'daily']);
export const FIRST_LOAD_KEYS = Object.freeze([KEYS.schema, KEYS.lastBackupBuild, KEYS.lastBackupVersion, KEYS.lastRollOff]);

/**
 * The keys that never make a profile non-empty (v1.3.3, D31): the first-load keys and the two seen keys. A first-time visitor's About dialog writes
 * `mp.lastSeenVersion` on a profile whose first load already wrote `hw.schema`; counted, a profile holding only the seen keys would take a `daily`
 * and a `prerelease` per build (backups of nothing), and, where they exist before v2's first load, a `pre2`. Both are per-browser bookkeeping that
 * a restore never writes (§4.9), so they carry nothing a backup must keep.
 */
export const NOT_COUNTED_KEYS = Object.freeze([...FIRST_LOAD_KEYS, KEYS.welcomed, KEYS.lastSeenVersion]);

const BACKUP_CAUSES = Object.freeze(['full', 'timeout', 'unavailable']);

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

const isText = (s) => typeof s === 'string' && s !== '';

// ---------------------------------------------------------------------------------------------------------------------
// Pure rules
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The cause of a failed backup step (§4.9, the words the UI gives): `'full'` for a result whose `cause` is `'full'`, or `'protect'` with a
 * `QuotaExceededError`; `'timeout'` for `'timeout'`; else `'unavailable'`. A result with no `cause` (a listing that rejected: `{ error }`)
 * maps by its error's name the same way.
 */
export function backupCause(r) {
  if (!isObj(r)) throw fail('backupCause', 'r must be an object');
  const name = isObj(r.error) ? r.error.name : undefined;
  if (r.cause === undefined) return name === 'QuotaExceededError' ? 'full' : name === 'TimeoutError' ? 'timeout' : 'unavailable';
  if (r.cause === 'full') return 'full';
  if (r.cause === 'protect' && name === 'QuotaExceededError') return 'full';
  if (r.cause === 'timeout') return 'timeout';
  return 'unavailable';
}

/** Is `lastVersion` (`mp.lastBackupVersion`) a version higher than `app`? A value that is not a version is never a rollback (§4.9). */
export function isRollback(app, lastVersion) {
  if (typeof app !== 'string' || !isVersion(app)) throw fail('isRollback', 'app must be a version');
  if (typeof lastVersion !== 'string' || !isVersion(lastVersion)) return false;
  return compareVersions(app, lastVersion) < 0;
}

/**
 * Is a `daily` backup due (§4.9, item 15)? `ids` are the parsed `{ kind, createdAt }` of the listed backups. Not due when a `pre2`, `prerelease`
 * or `daily` has today's local date, or when a `daily` is dated later than `now` (a clock moved back: `createBackup` dates a new `daily` after
 * the newest of its kind, so a "day differs" rule would take one on every tick). A `pre2` or `prerelease` dated ahead counts only on its own day.
 */
export function dailyDue(ids, now) {
  if (!Array.isArray(ids)) throw fail('dailyDue', 'ids must be an array');
  if (!Number.isFinite(now)) throw fail('dailyDue', 'now must be a finite number');
  const today = localDate(now);
  for (const b of ids) {
    if (!isObj(b) || !Number.isFinite(b.createdAt)) continue;
    if (b.kind === 'daily' && b.createdAt > now) return false;
    if (FIRST_LOAD_KINDS.includes(b.kind) && localDate(b.createdAt) === today) return false;
  }
  return true;
}

const oldestFirst = (a, b) => (a.createdAt - b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The ids a pressure roll-off may delete, in order (§4.9, item 14), from `listBackups`' readable records. For `daily`: the `daily` records
 * older than `now`, oldest first. For `prerelease`: every `daily`, oldest first, then every `prerelease` but the newest, oldest first (a
 * `prerelease` from the last 30 days goes only once every `daily` is gone). Never a `pre2`, `foreign`, `preimport`, `prerestore` or `shadow`,
 * and never a record whose id isn't its kind's.
 */
export function rollOffCandidates(backups, kind, now) {
  if (!Array.isArray(backups)) throw fail('rollOffCandidates', 'backups must be an array');
  if (!ROLL_OFF_KINDS.includes(kind)) throw fail('rollOffCandidates', 'kind must be prerelease or daily');
  if (!Number.isFinite(now)) throw fail('rollOffCandidates', 'now must be a finite number');
  const own = (k) => backups.filter((b) => isObj(b) && b.kind === k && typeof b.id === 'string' && Number.isFinite(b.createdAt)
    && parseBackupId(b.id)?.kind === k);
  const dailies = own('daily').sort(oldestFirst);
  if (kind === 'daily') return dailies.filter((b) => b.createdAt < now).map((b) => b.id);
  const pres = own('prerelease').sort(oldestFirst);
  return [...dailies, ...pres.slice(0, Math.max(0, pres.length - 1))].map((b) => b.id);
}

/** The `{ build, date }` of a stored `mp.lastRollOff` (`build` a string), else null. */
export function readRollOff(raw) {
  if (typeof raw !== 'string') return null;
  let v;
  try {
    v = parseJSON(raw);
  } catch {
    return null;
  }
  if (!isObj(v) || Array.isArray(v) || typeof v.build !== 'string') return null;
  return { build: v.build, date: v.date };
}

/**
 * Does the profile hold no key a backup would hold, the first-load keys apart (item 16)? `keys` is `local.keys()`: an array of names. The
 * `backups` hook's own writes of the build keys would otherwise make the profile non-empty for the `migrate` hook in the same hold.
 */
export function isEmptyProfile(keys) {
  if (!Array.isArray(keys)) throw fail('isEmptyProfile', 'keys must be an array');
  return !keys.some((k) => isBackedUpKey(k) && !NOT_COUNTED_KEYS.includes(k));
}

const isNewerSchema = (s) => s !== null && s !== '' && s !== SCHEMA;

// ---------------------------------------------------------------------------------------------------------------------
// In-lock helpers
// ---------------------------------------------------------------------------------------------------------------------

/** "Empty profile" in one synchronous read; a `keys()` that throws is not empty. */
function emptyNow(local) {
  try {
    return isEmptyProfile(local.keys());
  } catch {
    return false;
  }
}

/** The listing of the file store's `b_` keys: `{ ok: true, ids }` (parsed, `{ id, kind, createdAt }`) or `{ ok: false, cause }`. */
async function listIds(env) {
  if (env.files === null) return { ok: false, cause: 'unavailable' };
  let keys;
  try {
    keys = await env.files.listBackupIds();
  } catch (err) {
    if (err instanceof ReadOnlyError) throw err;
    return { ok: false, cause: backupCause({ error: err }) };
  }
  const ids = [];
  for (const id of keys) {
    const parsed = parseBackupId(id);
    if (parsed !== null) ids.push({ id, kind: parsed.kind, createdAt: parsed.createdAt });
  }
  return { ok: true, ids };
}

/** B and V, each in its own try: a failure is ignored (the next load takes one backup more, nothing is lost). */
function writeBuildKeys(local, build, app) {
  for (const [key, value] of [[KEYS.lastBackupBuild, build], [KEYS.lastBackupVersion, app]]) {
    try {
      local.set(key, value);
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
    }
  }
}

const noticeIds = (ids) => Object.freeze([...ids]
  .sort((a, b) => (b.createdAt - a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
  .map((b) => Object.freeze({ id: b.id, kind: b.kind, createdAt: b.createdAt })));

/** The `pre2` notice of item 12 (frozen; ids, kinds and times only). */
const pre2Notice = (cause, complete, ids) => Object.freeze({ kind: 'pre2', cause, complete, backups: noticeIds(ids) });

const NEWER = () => Object.freeze({ ok: false, notice: Object.freeze({ kind: 'schema-newer' }) });

/**
 * The pressure roll-off of item 14 for the failed `createBackup` of `kind` (in-lock). `{ ran: false }` (no roll-off: the failure stays; `dead`
 * when the token died) or `{ ran: true, removed, result }`, `result` the retry's `written` result or `{ status: 'failed', cause }`. An outdated
 * tab runs none, and a tab that becomes outdated during one ends it before the next record.
 */
async function rollOff(held, env, ctx, kind, first) {
  const { local } = env;
  if (!isHeld(held)) return { ran: false, dead: true };
  if (isOutdated(env)) return { ran: false };
  // 1. The record, read fresh in this step's own synchronous step.
  let raw = null;
  try {
    raw = local.get(KEYS.lastRollOff);
  } catch {
    raw = null;
  }
  const prior = readRollOff(raw);
  if (prior !== null && prior.build === ctx.build) return { ran: false };
  // 2. The metadata.
  const listing = await listBackups(env);
  if (!isHeld(held)) return { ran: false, dead: true };
  if (!listing.complete || isOutdated(env)) return { ran: false }; // read again: the write of step 4 is in this synchronous step
  // 3. The candidates.
  const candidates = rollOffCandidates(listing.backups, kind, Date.now());
  if (candidates.length === 0) return { ran: false };
  // 4. The record first: a roll-off that can't record itself doesn't run.
  try {
    local.set(KEYS.lastRollOff, JSON.stringify({ build: ctx.build, date: Date.now() }));
  } catch (err) {
    if (err instanceof ReadOnlyError) throw err;
    return { ran: false };
  }
  // 5. One candidate at a time.
  const removed = [];
  let result = { status: 'failed', cause: backupCause(first) };
  for (const id of candidates) {
    if (isOutdated(env)) break;
    const rm = await removeBackups(held, env, [id]);
    if (!isHeld(held)) return { ran: true, removed, result: { status: 'failed', cause: 'lock' } };
    if (rm.status === 'failed') break;
    if (rm.status === 'missing') continue;
    for (const r of rm.removed) removed.push(r);
    const retry = await createBackup(held, env, { kind, app: ctx.app, build: ctx.build });
    if (!isHeld(held)) return { ran: true, removed, result: { status: 'failed', cause: 'lock' } };
    if (retry.status === 'written') {
      result = retry;
      break;
    }
    if (retry.cause === 'full') continue;
    result = { status: 'failed', cause: backupCause(retry) };
    break;
  }
  // 6. Something was removed and the backup still failed: the protected set once (a written backup's retention has recomputed it).
  if (removed.length > 0 && result.status !== 'written' && isHeld(held)) await recomputeProtected(held, env);
  return { ran: true, removed, result };
}

/**
 * A `prerelease` or `daily` backup with the roll-off for a quota failure (items 12, 14). `{ status: 'written', id, rollOff }` or `{ status:
 * 'failed', cause, rollOff }` (`rollOff` the report `{ kind, removed, recorded }` of the roll-off that ran, else null).
 */
async function attempt(held, env, ctx, kind) {
  const first = await createBackup(held, env, { kind, app: ctx.app, build: ctx.build });
  if (first.status === 'written') return { status: 'written', id: first.id, rollOff: null };
  if (first.cause !== 'full') return { status: 'failed', cause: backupCause(first), rollOff: null };
  const ro = await rollOff(held, env, ctx, kind, first);
  if (!ro.ran) return { status: 'failed', cause: backupCause(first), rollOff: null };
  const report = Object.freeze({ kind, removed: Object.freeze([...ro.removed]), recorded: true });
  if (ro.result.status === 'written') return { status: 'written', id: ro.result.id, rollOff: report };
  return { status: 'failed', cause: ro.result.cause, rollOff: report };
}

/**
 * The `daily` step on the listing of the hold (the hook's, or the tick's own): `{ status: 'skipped' }` in an outdated tab (v1.7.0; no notice:
 * the next load or a current tab takes it) and for an empty profile (nothing to back up),
 * `{ status: 'unknown', cause }` for a listing that failed, `{ status: 'not-due' }`, `{ status: 'written', id, rollOff }` or `{ status: 'failed', cause, rollOff }` (`cause: 'lock'` for a dead token,
 * which is not a backup cause).
 */
async function dailyStep(held, env, ctx, listing) {
  if (isOutdated(env)) return { status: 'skipped' };
  // An empty profile takes no daily, on the load and on the tick alike (D4-3 and C4-5: the one definition, `emptyNow`).
  if (emptyNow(env.local)) return { status: 'skipped' };
  if (!listing.ok) return { status: 'unknown', cause: listing.cause };
  if (!dailyDue(listing.ids, Date.now())) return { status: 'not-due' };
  const res = await attempt(held, env, ctx, 'daily');
  if (!isHeld(held)) return { status: 'failed', cause: 'lock', rollOff: res.rollOff };
  return res;
}

// ---------------------------------------------------------------------------------------------------------------------
// createFirstLoad
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The first-load steps for one store: a frozen `{ backups, migrate, daily, lastRun }` (item 12). `app` is the running version and `build` its
 * build string, both equal to the store's own. `backups(held, env)` and `migrate(held, env)` are the store's `load` hooks; `daily(held, env)` is
 * the in-lock `daily` check for `run`'s `tx.held` and `tx.env`.
 */
export function createFirstLoad(options) {
  if (!isObj(options)) throw fail('createFirstLoad', 'options must be an object');
  const { app, build } = options;
  if (typeof app !== 'string' || !isVersion(app)) throw fail('createFirstLoad', 'options.app must be a version');
  if (!isText(build)) throw fail('createFirstLoad', 'options.build must be a non-empty string');
  const ctx = Object.freeze({ app, build });

  const last = { backups: null, migrate: null };
  /** The hold's record for the `migrate` hook: `{ held, pre2 }`, memory only; it decides nothing but "no second listing" and the empty re-check. */
  let record = null;

  async function backups(held, env) {
    assertEnv(held, env, 'backups');
    record = null;
    const out = { pre2: 'failed', prerelease: 'skipped', daily: 'skipped', rollOff: null };
    const done = (result) => {
      last.backups = Object.freeze({ ...out });
      return result;
    };
    const dead = () => done(Object.freeze({ ok: false }));
    const { local } = env;

    // 1. One synchronous step: S, B, V and "empty profile".
    let S;
    let B;
    let V;
    try {
      S = local.get(KEYS.schema);
      B = local.get(KEYS.lastBackupBuild);
      V = local.get(KEYS.lastBackupVersion);
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      return done(Object.freeze({ ok: false }));
    }
    if (isNewerSchema(S)) {
      out.pre2 = 'newer';
      return done(NEWER());
    }
    const empty = emptyNow(local);

    // 2. The id listing.
    const listing = await listIds(env);
    if (!isHeld(held)) return dead();
    const listed = listing.ok ? [...listing.ids] : [];
    const add = (id) => {
      const parsed = parseBackupId(id);
      if (parsed !== null) listed.push({ id, kind: parsed.kind, createdAt: parsed.createdAt });
    };

    // 3. pre2.
    let wrote = false;
    if (S === SCHEMA) {
      out.pre2 = 'already';
    } else if (listing.ok && listed.some((b) => b.kind === 'pre2')) {
      out.pre2 = 'existing';
    } else if (empty) {
      out.pre2 = 'empty';
      out.prerelease = 'covered';
      out.daily = 'skipped';
      record = { held, pre2: 'empty' };
      writeBuildKeys(local, build, app);
      return done(Object.freeze({ ok: true, failures: Object.freeze([]) }));
    } else if (!listing.ok) {
      return done(Object.freeze({ ok: false, notice: pre2Notice(listing.cause, false, []) }));
    } else {
      const r = await createBackup(held, env, { kind: 'pre2', app, build });
      if (!isHeld(held)) return dead();
      if (r.status !== 'written') return done(Object.freeze({ ok: false, notice: pre2Notice(backupCause(r), true, listed) }));
      writeBuildKeys(local, build, app);
      add(r.id);
      out.pre2 = 'written';
      out.prerelease = 'covered';
      wrote = true;
    }
    record = { held, pre2: out.pre2 };

    const failures = [];
    // 4. prerelease (pre2 counts as that build's).
    if (!wrote && !isOutdated(env)) { // outdated: 'skipped', and the build keys stay, so the next load takes it
      if (B === build) {
        out.prerelease = 'current';
      } else if (isRollback(app, V)) {
        out.prerelease = 'rollback';
      } else if (empty) {
        // Nothing a backup would hold (the first-load keys apart): no prerelease, the build is still recorded (D4-3 and C4-5).
        writeBuildKeys(local, build, app);
        out.prerelease = 'covered';
      } else {
        const res = await attempt(held, env, ctx, 'prerelease');
        if (res.rollOff !== null) out.rollOff = res.rollOff;
        if (!isHeld(held)) return dead();
        if (res.status === 'written') {
          writeBuildKeys(local, build, app);
          add(res.id);
          out.prerelease = 'written';
        } else {
          failures.push(Object.freeze({ kind: 'prerelease', cause: res.cause }));
          out.prerelease = 'failed';
        }
      }
    }

    // 5. daily.
    const day = await dailyStep(held, env, ctx, listing.ok ? { ok: true, ids: listed } : listing);
    if (day.rollOff !== undefined && day.rollOff !== null) out.rollOff = day.rollOff;
    if (!isHeld(held)) return dead();
    if (day.status === 'failed') failures.push(Object.freeze({ kind: 'daily', cause: day.cause }));
    out.daily = day.status;
    return done(Object.freeze({ ok: true, failures: Object.freeze(failures) }));
  }

  /** Writes `hw.schema` after an `isHeld` check, reading it again in the same step: a newer value is never written over. */
  function writeSchema(held, local) {
    if (!isHeld(held)) {
      last.migrate = 'refused';
      return Object.freeze({ ok: false });
    }
    let S;
    try {
      S = local.get(KEYS.schema);
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      last.migrate = 'refused';
      return Object.freeze({ ok: false });
    }
    if (isNewerSchema(S)) {
      last.migrate = 'newer';
      return NEWER();
    }
    if (S === SCHEMA) {
      last.migrate = 'already';
      return Object.freeze({ ok: true });
    }
    try {
      local.set(KEYS.schema, SCHEMA);
      last.migrate = 'written';
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      last.migrate = 'write-failed';
    }
    return Object.freeze({ ok: true });
  }

  async function migrate(held, env) {
    assertEnv(held, env, 'migrate');
    const { local } = env;
    // 1. One synchronous step.
    let S;
    try {
      S = local.get(KEYS.schema);
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      last.migrate = 'refused';
      return Object.freeze({ ok: false });
    }
    if (isNewerSchema(S)) {
      last.migrate = 'newer';
      return NEWER();
    }
    if (S === SCHEMA) {
      last.migrate = 'already';
      return Object.freeze({ ok: true });
    }
    // 2. The hold's record.
    if (record !== null && record.held === held && isHeld(held)) {
      if (record.pre2 === 'written' || record.pre2 === 'existing') return writeSchema(held, local);
      if (record.pre2 === 'empty' && emptyNow(local)) return writeSchema(held, local);
    }
    // 3. No usable record.
    if (emptyNow(local)) return writeSchema(held, local);
    const listing = await listIds(env);
    if (!isHeld(held)) {
      last.migrate = 'refused';
      return Object.freeze({ ok: false });
    }
    if (listing.ok && listing.ids.some((b) => b.kind === 'pre2')) return writeSchema(held, local);
    last.migrate = 'refused';
    if (!listing.ok) return Object.freeze({ ok: false, notice: pre2Notice(listing.cause, false, []) });
    return Object.freeze({ ok: false, notice: pre2Notice(null, true, listing.ids) });
  }

  async function daily(held, env) {
    assertEnv(held, env, 'daily');
    // The first synchronous step (D4-1, §4.9 "the daily check on the tick does the same"): `hw.schema` is read before anything is listed. A
    // newer value writes nothing and lists nothing; a read that throws is a failure that is not a backup failure (`stage: 'schema'`).
    let S;
    try {
      S = env.local.get(KEYS.schema);
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      return { status: 'failed', cause: 'unavailable', stage: 'schema' };
    }
    if (isNewerSchema(S)) return { status: 'newer' };
    const listing = await listIds(env);
    if (!isHeld(held)) return { status: 'failed', cause: 'lock' };
    const res = await dailyStep(held, env, ctx, listing);
    if (res.status === 'written') return { status: 'written', id: res.id };
    if (res.status === 'failed') return { status: 'failed', cause: res.cause };
    return res;
  }

  return Object.freeze({
    backups,
    migrate,
    daily,
    lastRun: () => Object.freeze({ backups: last.backups, migrate: last.migrate }),
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The tick
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The 20-minute tick's `daily` check (item 15): `store.run('daily', …)` with no deadline on the wait (§4.4: background work waits and says so
 * after 20 s). Only `fl.daily`'s own result is judged, and only when it ran: a backup failure is noted once per load
 * (`store.noteBackupFailure`), a written backup dismisses the notice; every other result (a refusal, a failure of `run` itself, a `'lock'`)
 * is returned as it is and noted nowhere, the next tick tries again. Resolves `run`'s result.
 */
export async function dailyTick(store, fl) {
  if (!isObj(store) || typeof store.run !== 'function' || typeof store.noteBackupFailure !== 'function' || typeof store.dismissNotice !== 'function') {
    throw fail('dailyTick', 'store must be a store');
  }
  if (!isObj(fl) || typeof fl.daily !== 'function') throw fail('dailyTick', 'fl must come from createFirstLoad');
  let ran = null;
  const res = await store.run('daily', async (tx) => (ran = await fl.daily(tx.held, tx.env)), { kind: 'background', needsFiles: true, wait: 'background' });
  if (isObj(ran)) {
    if (ran.status === 'failed' && ran.stage !== 'schema' && BACKUP_CAUSES.includes(ran.cause)) store.noteBackupFailure({ kind: 'daily', cause: ran.cause });
    else if (ran.status === 'written') store.dismissNotice('backup-failed:daily');
  }
  return res;
}
