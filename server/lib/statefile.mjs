// The reminder server's one file (v1.8.1): DATA_DIR/reminders.json, holding the devices, their schedules and what each
// key has spent today. No side effects when imported.
//
//   { "version": 1,
//     "devices":   [ { id, label, keyHash, tokenHash, topic, created, lastSync } ],
//     "schedules": [ { id, reminders: [{ rid, fireAt, title? }], batches: [{ fireAt, tries, nextAt, sending }],
//                      firedTo, lastFire, sentAt, today: { day, used, sent, limit, late, failed }, lastError } ],
//     "spent":     { day, keys: [{ label, n }] } }
//
// It holds titles and topics, so it is written with mode 0600, whole, through a temporary file that is renamed over it.
// Only this code writes it. A file that is not exactly what it writes turns reminders off and is left as it is: starting
// empty would sign out every device and lose every reminder without a word. The check never looks at the clock, so what
// this server wrote loads again at any time.
//
// openState uses the asynchronous file calls, so the hook's deadline can fire while a folder hangs. Only write() is
// synchronous: the rename of an asynchronous write could land after the last one and bring an older state back.
//
// Nothing here logs. A reason names a setting or the file, never a path or a value.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isAllowed } from './allowlist.mjs';
import { DEVICE_ID, MAX_DEVICES, TOPIC } from './devices.mjs';
import { HASH, LABEL } from './keys.mjs';
import { errorLabel } from './log.mjs';
import { MAX_PER_DEVICE, MAX_REMINDERS, MAX_TRIES, REASONS, RID, cleanTitle, isFireTime } from './schedules.mjs';

const VERSION = 1;
const FILE = 'reminders.json';
const TEMP = `${FILE}.tmp`;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const NOT_VALID = `${FILE} is not valid`;

// --- the check ---

/** Throws when `ok` is not true: stateOf catches it. */
function need(ok) {
  if (!ok) throw new Error('not valid');
}

const matches = (shape, value) => typeof value === 'string' && shape.test(value);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isCountOrNull = (value) => value === null || isCount(value);
const isFireTimeOrNull = (value) => value === null || isFireTime(value);

/** The object's own `names`, and nothing else of it. A missing one is undefined, which every check refuses. */
function fields(value, names) {
  need(value !== null && typeof value === 'object' && !Array.isArray(value));
  return Object.fromEntries(names.map((name) => [name, Object.hasOwn(value, name) ? value[name] : undefined]));
}

/** `value` as an array of at most `max`, each entry read by `read`. */
function listOf(value, read, max = Infinity) {
  need(Array.isArray(value) && value.length <= max);
  return value.map(read);
}

/** No two of `values` are the same. */
function unique(values) {
  need(new Set(values).size === values.length);
}

function deviceOf(value) {
  const device = fields(value, ['id', 'label', 'keyHash', 'tokenHash', 'topic', 'created', 'lastSync']);
  need(matches(DEVICE_ID, device.id) && matches(LABEL, device.label) && matches(HASH, device.keyHash));
  need(matches(HASH, device.tokenHash) && matches(TOPIC, device.topic));
  need(isCount(device.created) && isCountOrNull(device.lastSync));
  return device;
}

function reminderOf(value) {
  const { rid, fireAt } = fields(value, ['rid', 'fireAt']);
  need(matches(RID, rid) && isFireTime(fireAt));
  if (!Object.hasOwn(value, 'title')) return { rid, fireAt };
  const { title } = value;
  need(typeof title === 'string' && cleanTitle(title) === title);
  return { rid, fireAt, title };
}

function batchOf(value) {
  const batch = fields(value, ['fireAt', 'tries', 'nextAt', 'sending']);
  need(isFireTime(batch.fireAt) && isCount(batch.tries) && batch.tries >= 1 && batch.tries <= MAX_TRIES);
  need(isCount(batch.nextAt) && typeof batch.sending === 'boolean');
  return batch;
}

function todayOf(value) {
  const today = fields(value, ['day', 'used', 'sent', 'limit', 'late', 'failed']);
  need(Object.values(today).every(isCount));
  return today;
}

function errorOf(value) {
  if (value === null) return null;
  const error = fields(value, ['at', 'reason', 'status']);
  need(isCount(error.at) && REASONS.includes(error.reason));
  need(error.status === null || (Number.isSafeInteger(error.status) && error.status >= 100 && error.status <= 599));
  return error;
}

function scheduleOf(value) {
  const schedule = fields(value, ['id', 'reminders', 'batches', 'firedTo', 'lastFire', 'sentAt', 'today', 'lastError']);
  need(matches(DEVICE_ID, schedule.id));
  const reminders = listOf(schedule.reminders, reminderOf, MAX_PER_DEVICE);
  const batches = listOf(schedule.batches, batchOf);
  unique(reminders.map((r) => r.rid));
  unique(batches.map((b) => b.fireAt));
  const times = new Set(reminders.map((r) => r.fireAt));
  need(batches.every((b) => times.has(b.fireAt)));
  need(isFireTimeOrNull(schedule.firedTo) && isFireTimeOrNull(schedule.lastFire) && isCountOrNull(schedule.sentAt));
  return { ...schedule, reminders, batches, today: todayOf(schedule.today), lastError: errorOf(schedule.lastError) };
}

function spentOf(value) {
  const spent = fields(value, ['day', 'keys']);
  need(isCount(spent.day));
  const keys = listOf(spent.keys, (entry) => {
    const { label, n } = fields(entry, ['label', 'n']);
    need(matches(LABEL, label) && isCount(n));
    return { label, n };
  });
  unique(keys.map((k) => k.label));
  return { day: spent.day, keys };
}

/** The state a file's text holds, with only the known fields, or null. */
function stateOf(text) {
  try {
    const state = fields(JSON.parse(text), ['version', 'devices', 'schedules', 'spent']);
    need(state.version === VERSION);
    const devices = listOf(state.devices, deviceOf);
    unique(devices.map((d) => d.id));
    unique(devices.map((d) => d.tokenHash));
    const perLabel = new Map();
    for (const { label } of devices) perLabel.set(label, (perLabel.get(label) ?? 0) + 1);
    need([...perLabel.values()].every((n) => n <= MAX_DEVICES));
    const schedules = listOf(state.schedules, scheduleOf);
    unique(schedules.map((s) => s.id));
    const ids = new Set(devices.map((d) => d.id));
    need(schedules.every((s) => ids.has(s.id)));
    need(schedules.reduce((total, s) => total + s.reminders.length, 0) <= MAX_REMINDERS);
    return { devices, schedules, spent: spentOf(state.spent) };
  } catch {
    return null;
  }
}

// --- the folder and the file ---

/** Would the file be served if it lay in `folder` (a real path)? Asked for the file's path: the root itself is allowed. */
async function isServed(folder, root) {
  const inside = path.relative(await fs.promises.realpath(root), folder);
  if (inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) return false;
  const file = [...inside.split(path.sep).filter(Boolean), FILE].join('/');
  return isAllowed(file, { dev: true, caseInsensitive: true });
}

/** Make and remove a file with a random name. Throws when the folder can't be written. */
async function probe(folder) {
  const file = path.join(folder, `probe-${crypto.randomBytes(12).toString('hex')}`);
  const handle = await fs.promises.open(file, 'wx', 0o600);
  await handle.close();
  await fs.promises.unlink(file);
}

/** Flush the folder's entry of the renamed file. Not every system can; the file itself is flushed already. */
function flushFolder(folder) {
  if (process.platform === 'win32') return;
  try {
    const fd = fs.openSync(folder, 'r');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Best effort.
  }
}

/** Write the whole state, atomically. Throws when it could not be written; the old file is whole then. */
function writeState(folder, { devices, schedules, spent }) {
  const temp = path.join(folder, TEMP);
  const text = JSON.stringify({ version: VERSION, devices, schedules, spent });
  try {
    // A leftover would keep its own mode, so it goes first; 'wx' refuses one that is still there, and a link.
    fs.rmSync(temp, { force: true });
    const fd = fs.openSync(temp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, path.join(folder, FILE));
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Best effort: what matters is the error that stopped the write.
    }
    throw error;
  }
  flushFolder(folder);
}

/**
 * Check DATA_DIR and load the file. Changes nothing.
 *
 * @param {object} options
 *   dir: DATA_DIR as set, or undefined.
 *   root: the checkout, which is served.
 * @returns {Promise<{ok: true, state, corrected: boolean, write: (state) => void} | {ok: false, reason: string}>}
 *   state is { devices, schedules, spent }, empty when there is no file. corrected: the file has a mode that lets others
 *   in, or a temporary file was left over; the next write mends both.
 */
export async function openState({ dir, root }) {
  const refused = (reason) => ({ ok: false, reason });
  if ((dir ?? '') === '') return refused('DATA_DIR is not set');
  let folder;
  try {
    folder = await fs.promises.realpath(dir);
    if (!(await fs.promises.stat(folder)).isDirectory()) return refused('DATA_DIR is not a folder');
  } catch {
    return refused('DATA_DIR is not a folder');
  }
  if (await isServed(folder, root)) return refused('DATA_DIR is inside the served site');
  try {
    await probe(folder);
  } catch (error) {
    return refused(`DATA_DIR can't be written (${errorLabel(error)})`);
  }

  const file = path.join(folder, FILE);
  const unreadable = (error) => refused(`${FILE} can't be read (${errorLabel(error)})`);
  let stats = null;
  try {
    stats = await fs.promises.lstat(file);
  } catch (error) {
    if (error.code !== 'ENOENT') return unreadable(error);
  }

  let state = { devices: [], schedules: [], spent: { day: 0, keys: [] } };
  let loose = false;
  if (stats) {
    // Asked before it is opened: a pipe would block for ever.
    if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return refused(NOT_VALID);
    let text;
    try {
      text = await fs.promises.readFile(file, 'utf8');
    } catch (error) {
      return unreadable(error);
    }
    state = stateOf(text);
    if (!state) return refused(NOT_VALID);
    loose = process.platform !== 'win32' && (stats.mode & 0o077) !== 0;
  }
  const leftover = await fs.promises.lstat(path.join(folder, TEMP)).then(
    () => true,
    () => false,
  );
  return { ok: true, state, corrected: loose || leftover, write: (next) => writeState(folder, next) };
}
