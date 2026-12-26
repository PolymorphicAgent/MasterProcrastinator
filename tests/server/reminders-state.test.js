// The reminder server's file (v1.8.1, item 2): server/lib/statefile.mjs, without a server. Every folder is a temporary one:
// no test makes a file in the checkout, which other server tests list at the same time.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { DAY, MINUTE, createSchedules, parseReminders } from '../../server/lib/schedules.mjs';
import { openState } from '../../server/lib/statefile.mjs';
import { REPO_ROOT } from '../helpers/mpserver.js';

const POSIX = process.platform !== 'win32';
const posixOnly = POSIX ? {} : { skip: 'POSIX file modes and links' };
// Modes don't stop root.
const asUser = POSIX && process.getuid() !== 0 ? {} : { skip: 'needs a POSIX user that a mode can stop' };

const NOT_VALID = 'reminders.json is not valid';
const EMPTY = { devices: [], schedules: [], spent: { day: 0, keys: [] } };

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const id = (n) => n.toString(16).padStart(16, '0');
const fileIn = (dir) => path.join(dir, 'reminders.json');
const tempIn = (dir) => path.join(dir, 'reminders.json.tmp');
const modeOf = (file) => fs.statSync(file).mode & 0o777;

/** A temporary folder, removed after the test. */
function folder(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-state-')));
  t.after(() => {
    fs.chmodSync(dir, 0o700);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

const open = (dir, root = REPO_ROOT) => openState({ dir, root });

function device(n, fields = {}) {
  return {
    id: id(n),
    label: 'phone',
    keyHash: sha('key'),
    tokenHash: sha(`token ${n}`),
    topic: 'topic-0123456789abcdef',
    created: 1_000,
    lastSync: null,
    ...fields,
  };
}

function schedule(n, fields = {}) {
  return {
    id: id(n),
    reminders: [{ rid: 'a', fireAt: 10 * MINUTE, title: 'one' }, { rid: 'b', fireAt: 10 * MINUTE }, { rid: 'c', fireAt: 20 * MINUTE }],
    batches: [{ fireAt: 10 * MINUTE, tries: 1, nextAt: 12_345, sending: false }],
    firedTo: 10 * MINUTE,
    lastFire: 10 * MINUTE,
    sentAt: 12_345,
    today: { day: 3, used: 1, sent: 2, limit: 3, late: 4, failed: 5 },
    lastError: { at: 9, reason: 'busy', status: 429 },
    ...fields,
  };
}

const sample = () => ({
  version: 1,
  devices: [device(1), device(2, { label: 'laptop', lastSync: 5 })],
  schedules: [schedule(1), schedule(2, { firedTo: null, lastFire: null, sentAt: null, lastError: null })],
  spent: { day: 3, keys: [{ label: 'phone', n: 2 }] },
});

/** Put `value` (or a text) into dir as the file, and open it. Asserts that the bytes did not change. */
async function openWith(dir, value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  fs.writeFileSync(fileIn(dir), text, { mode: 0o600 });
  const opened = await open(dir);
  assert.equal(fs.readFileSync(fileIn(dir), 'utf8'), text, 'the bytes are as they were');
  return opened;
}

/** The longest values each field may have. */
function longest() {
  const big = Math.floor(Number.MAX_SAFE_INTEGER / MINUTE) * MINUTE;
  const label = 'L'.repeat(32);
  const emoji = '\u{1F600}'.repeat(120);
  return {
    devices: [device(1, { id: 'f'.repeat(16), label, topic: 'T'.repeat(64), created: Number.MAX_SAFE_INTEGER, lastSync: Number.MAX_SAFE_INTEGER })],
    schedules: [
      schedule(1, {
        id: 'f'.repeat(16),
        reminders: [{ rid: 'r'.repeat(40), fireAt: big, title: emoji }, { rid: '__proto__', fireAt: 0 }],
        batches: [{ fireAt: big, tries: 5, nextAt: Number.MAX_SAFE_INTEGER, sending: true }],
        firedTo: big,
        lastFire: big,
        sentAt: Number.MAX_SAFE_INTEGER,
        today: {
          day: Number.MAX_SAFE_INTEGER,
          used: Number.MAX_SAFE_INTEGER,
          sent: Number.MAX_SAFE_INTEGER,
          limit: Number.MAX_SAFE_INTEGER,
          late: Number.MAX_SAFE_INTEGER,
          failed: Number.MAX_SAFE_INTEGER,
        },
        lastError: { at: Number.MAX_SAFE_INTEGER, reason: 'stopped', status: null },
      }),
    ],
    spent: { day: Number.MAX_SAFE_INTEGER, keys: [{ label, n: Number.MAX_SAFE_INTEGER }] },
  };
}

describe('a round trip', () => {
  test('a folder without the file is an empty state, and opening writes nothing', async (t) => {
    const dir = folder(t);
    const opened = await open(dir);
    assert.deepEqual([opened.ok, opened.corrected, opened.state], [true, false, EMPTY]);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  test('what is written loads again, every field and the longest values', async (t) => {
    for (const state of [sample(), longest()]) {
      const dir = folder(t);
      const first = await open(dir);
      first.write(state);
      const again = await open(dir);
      assert.equal(again.ok, true, again.reason);
      assert.deepEqual(again.state, { devices: state.devices, schedules: state.schedules, spent: state.spent });
      assert.equal(again.corrected, false);
      assert.equal(JSON.parse(fs.readFileSync(fileIn(dir), 'utf8')).version, 1);
      assert.deepEqual(fs.readdirSync(dir), ['reminders.json']);
    }
  });

  test('unknown fields are not copied', async (t) => {
    const value = sample();
    value.extra = 1;
    value.devices[0].extra = 2;
    value.schedules[0].extra = 3;
    value.schedules[0].reminders[0].extra = 4;
    value.spent.extra = 5;
    const opened = await openWith(folder(t), value);
    assert.equal(opened.ok, true, opened.reason);
    assert.ok(!JSON.stringify(opened.state).includes('extra'));
  });

  test('the file is 0600, also over a leftover temporary file of another mode', posixOnly, async (t) => {
    const dir = folder(t);
    const opened = await open(dir);
    opened.write(EMPTY);
    assert.equal(modeOf(fileIn(dir)), 0o600);
    fs.writeFileSync(tempIn(dir), 'left over');
    fs.chmodSync(tempIn(dir), 0o644);
    opened.write(EMPTY);
    assert.equal(modeOf(fileIn(dir)), 0o600);
    assert.ok(!fs.existsSync(tempIn(dir)));
  });
});

describe('the folder', () => {
  const refused = async (dir, reason, root) => assert.deepEqual(await open(dir, root), { ok: false, reason }, String(dir));

  test('unset, missing or a file', async (t) => {
    const dir = folder(t);
    fs.writeFileSync(path.join(dir, 'plain'), 'x');
    await refused(undefined, 'DATA_DIR is not set');
    await refused('', 'DATA_DIR is not set');
    await refused(path.join(dir, 'nothing'), 'DATA_DIR is not a folder');
    await refused(path.join(dir, 'plain'), 'DATA_DIR is not a folder');
    assert.ok(!fs.existsSync(path.join(dir, 'nothing')), 'never created');
  });

  test('one that can\'t be written', asUser, async (t) => {
    const dir = folder(t);
    fs.chmodSync(dir, 0o500);
    await refused(dir, "DATA_DIR can't be written (EACCES)");
  });

  test('inside the served site, asked for the file it would hold', posixOnly, async (t) => {
    const checkout = folder(t);
    for (const sub of ['img', 'tests/harness', 'deploy', 'data', 'IMG']) fs.mkdirSync(path.join(checkout, sub), { recursive: true });
    fs.symlinkSync(path.join(checkout, 'img'), path.join(checkout, 'deploy', 'link'));
    const served = 'DATA_DIR is inside the served site';
    for (const sub of ['img', 'tests/harness', 'deploy/link', 'IMG']) await refused(path.join(checkout, sub), served, checkout);
    for (const sub of ['', 'deploy', 'data']) {
      assert.equal((await open(path.join(checkout, sub), checkout)).ok, true, sub);
      assert.deepEqual(fs.readdirSync(path.join(checkout, sub)).filter((n) => n.startsWith('probe')), []);
    }
  });

  test('inside this checkout: refused before anything is written', async () => {
    const img = path.join(REPO_ROOT, 'img');
    const before = fs.readdirSync(img);
    await refused(img, 'DATA_DIR is inside the served site');
    assert.deepEqual(fs.readdirSync(img), before);
  });

  test('the reads are asynchronous: what was waiting runs before openState settles', async (t) => {
    const dir = folder(t);
    fs.writeFileSync(fileIn(dir), JSON.stringify(sample()), { mode: 0o600 });
    const calls = ['accessSync', 'existsSync', 'lstatSync', 'openSync', 'readFileSync', 'readdirSync', 'realpathSync', 'statSync', 'writeFileSync'];
    const spies = calls.map((name) => t.mock.method(fs, name));
    let ran = false;
    setImmediate(() => (ran = true));
    const opened = await open(dir);
    const used = calls.filter((_, i) => spies[i].mock.callCount() > 0);
    t.mock.restoreAll();
    assert.equal(opened.ok, true, opened.reason);
    assert.equal(ran, true);
    assert.deepEqual(used, [], 'no synchronous file call: a folder that hangs would stop the site');
  });
});

describe('the file that is there', () => {
  test('a folder, a link or a file over 64 MB in its place', async (t) => {
    const asFolder = folder(t);
    fs.mkdirSync(fileIn(asFolder));
    assert.deepEqual(await open(asFolder), { ok: false, reason: NOT_VALID });

    // A good state with spaces after it: only the size can refuse it.
    const large = folder(t);
    const bytes = Buffer.alloc(64 * 1024 * 1024 + 1, ' ');
    bytes.write(JSON.stringify(sample()));
    fs.writeFileSync(fileIn(large), bytes.subarray(0, -1), { mode: 0o600 });
    assert.equal((await open(large)).ok, true, 'exactly 64 MB');
    fs.appendFileSync(fileIn(large), ' ');
    assert.deepEqual(await open(large), { ok: false, reason: NOT_VALID });
    assert.equal(fs.statSync(fileIn(large)).size, bytes.length, 'as it was');

    if (!POSIX) return;
    const linked = folder(t);
    fs.writeFileSync(path.join(linked, 'target'), JSON.stringify(sample()));
    fs.symlinkSync(path.join(linked, 'target'), fileIn(linked));
    assert.deepEqual(await open(linked), { ok: false, reason: NOT_VALID });
  });

  test('one that can\'t be read', asUser, async (t) => {
    const dir = folder(t);
    fs.writeFileSync(fileIn(dir), JSON.stringify(sample()), { mode: 0o000 });
    assert.deepEqual(await open(dir), { ok: false, reason: "reminders.json can't be read (EACCES)" });
  });

  test('not JSON, not an object, or another version', async (t) => {
    const dir = folder(t);
    for (const text of ['', '{', 'null', '[]', '"x"', '7', JSON.stringify({ ...sample(), version: 2 }), JSON.stringify({ ...sample(), version: '1' })]) {
      assert.deepEqual(await openWith(dir, text), { ok: false, reason: NOT_VALID }, text.slice(0, 40));
    }
  });

  // One bad value per field: `spoil` changes a good state.
  const rows = {
    'version missing': (s) => delete s.version,
    'devices not an array': (s) => (s.devices = {}),
    'schedules missing': (s) => delete s.schedules,
    'spent not an object': (s) => (s.spent = []),
    'a device not an object': (s) => (s.devices[0] = null),
    // Its schedule goes, so that only the id's shape is wrong.
    'device id': (s) => {
      s.devices[0].id = 'x'.repeat(16);
      s.schedules.shift();
    },
    'device label': (s) => (s.devices[0].label = '-x'),
    'device keyHash': (s) => (s.devices[0].keyHash = sha('a').toUpperCase()),
    'device tokenHash': (s) => (s.devices[0].tokenHash = 'ab'),
    'device topic': (s) => (s.devices[0].topic = 'short'),
    'device topic a number': (s) => (s.devices[0].topic = 1111111111111111),
    'device created': (s) => (s.devices[0].created = -1),
    'device created null': (s) => (s.devices[0].created = null),
    'device lastSync': (s) => (s.devices[0].lastSync = 1.5),
    'device lastSync missing': (s) => delete s.devices[0].lastSync,
    'schedule id': (s) => (s.schedules[0].id = 'no'),
    'reminders not an array': (s) => (s.schedules[0].reminders = {}),
    'a reminder not an object': (s) => (s.schedules[0].reminders[2] = 'c'),
    'rid': (s) => (s.schedules[0].reminders[2].rid = 'a b'),
    'rid a number': (s) => (s.schedules[0].reminders[2].rid = 7),
    'fireAt not a minute': (s) => (s.schedules[0].reminders[2].fireAt = 20 * MINUTE + 1),
    'fireAt negative': (s) => (s.schedules[0].reminders[2].fireAt = -MINUTE),
    'title not a string': (s) => (s.schedules[0].reminders[2].title = 1),
    'title empty': (s) => (s.schedules[0].reminders[2].title = ''),
    'title with a line break': (s) => (s.schedules[0].reminders[2].title = 'a\nb'),
    'title untrimmed': (s) => (s.schedules[0].reminders[2].title = ' a'),
    'title too long': (s) => (s.schedules[0].reminders[2].title = 'x'.repeat(121)),
    'batches not an array': (s) => (s.schedules[0].batches = null),
    'batch fireAt': (s) => (s.schedules[0].batches[0].fireAt = 1),
    'batch tries 0': (s) => (s.schedules[0].batches[0].tries = 0),
    'batch tries 6': (s) => (s.schedules[0].batches[0].tries = 6),
    'batch nextAt': (s) => (s.schedules[0].batches[0].nextAt = null),
    'batch sending': (s) => (s.schedules[0].batches[0].sending = 1),
    'firedTo': (s) => (s.schedules[0].firedTo = 1),
    'lastFire': (s) => (s.schedules[0].lastFire = 'x'),
    'sentAt': (s) => (s.schedules[0].sentAt = -1),
    'today missing': (s) => delete s.schedules[0].today,
    'today.day': (s) => (s.schedules[0].today.day = -1),
    'today.used': (s) => delete s.schedules[0].today.used,
    'today.sent': (s) => (s.schedules[0].today.sent = 1.5),
    'today.limit': (s) => (s.schedules[0].today.limit = '1'),
    'today.late': (s) => (s.schedules[0].today.late = null),
    'today.failed': (s) => (s.schedules[0].today.failed = -1),
    'lastError missing': (s) => delete s.schedules[0].lastError,
    'lastError.at': (s) => (s.schedules[0].lastError.at = null),
    'lastError.reason': (s) => (s.schedules[0].lastError.reason = 'other'),
    'lastError.status 99': (s) => (s.schedules[0].lastError.status = 99),
    'lastError.status 600': (s) => (s.schedules[0].lastError.status = 600),
    'spent.day': (s) => (s.spent.day = null),
    'spent.keys': (s) => (s.spent.keys = {}),
    'spent label': (s) => (s.spent.keys[0].label = 'a b'),
    'spent n': (s) => (s.spent.keys[0].n = -1),
  };

  test('one bad value in any field, and the bytes stay as they are', async (t) => {
    const dir = folder(t);
    assert.equal((await openWith(dir, sample())).ok, true, 'the good state');
    for (const [name, spoil] of Object.entries(rows)) {
      const value = sample();
      spoil(value);
      assert.deepEqual(await openWith(dir, value), { ok: false, reason: NOT_VALID }, name);
    }
  });

  test('a field that is only inherited does not count', async (t) => {
    // JSON.parse makes "__proto__" an own field, so the device below has no topic of its own.
    const text = JSON.stringify(sample()).replace('"topic":"topic-0123456789abcdef",', '"__proto__":{"topic":"topic-0123456789abcdef"},');
    assert.deepEqual(await openWith(folder(t), text), { ok: false, reason: NOT_VALID });
  });

  const reminders = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ rid: `r${from + i}`, fireAt: MINUTE }));
  const empty = (n) => schedule(n, { reminders: [], batches: [], firedTo: null, lastFire: null, lastError: null });
  const caps = {
    'ten devices per label': [(s) => (s.devices = Array.from({ length: 10 }, (_, i) => device(i + 1))), true],
    'eleven devices of one label': [(s) => (s.devices = Array.from({ length: 11 }, (_, i) => device(i + 1))), false],
    'ten devices each of two labels': [
      (s) => (s.devices = Array.from({ length: 20 }, (_, i) => device(i + 1, { label: i < 10 ? 'phone' : 'other' }))),
      true,
    ],
    '1,000 reminders of one device': [(s) => (s.schedules = [{ ...empty(1), reminders: reminders(1000) }]), true],
    '1,001 reminders of one device': [(s) => (s.schedules = [{ ...empty(1), reminders: reminders(1001) }]), false],
  };
  const references = {
    'a repeated device id': (s) => {
      s.devices[1].id = s.devices[0].id;
      s.schedules.pop();
    },
    'a repeated token hash': (s) => (s.devices[1].tokenHash = s.devices[0].tokenHash),
    'a repeated rid': (s) => (s.schedules[0].reminders[2].rid = 'a'),
    'a repeated batch fire time': (s) => s.schedules[0].batches.push({ ...s.schedules[0].batches[0] }),
    'a batch with no reminder': (s) => (s.schedules[0].batches[0].fireAt = 30 * MINUTE),
    'a schedule of no device': (s) => (s.schedules[0].id = id(9)),
    'two schedules of one device': (s) => (s.schedules[1].id = s.schedules[0].id),
    'a repeated spent label': (s) => s.spent.keys.push({ label: 'phone', n: 1 }),
  };

  test('the caps, at the last allowed and one more', async (t) => {
    const dir = folder(t);
    for (const [name, [change, ok]] of Object.entries(caps)) {
      const value = { ...sample(), schedules: [] };
      change(value);
      assert.equal((await openWith(dir, value)).ok, ok, name);
    }
  });

  test('50,000 reminders in all, and not one more', async (t) => {
    const dir = folder(t);
    const full = (last) => {
      const devices = Array.from({ length: 51 }, (_, i) => device(i + 1, { label: `k${Math.floor(i / 10)}` }));
      const schedules = devices.map((d, i) => ({ ...empty(i + 1), reminders: reminders(i < 50 ? 1000 : last) }));
      return { version: 1, devices, schedules, spent: EMPTY.spent };
    };
    // Not the whole result in one assertion: the difference of 50,000 entries takes minutes to print.
    assert.equal((await openWith(dir, full(0))).ok, true);
    const over = await openWith(dir, full(1));
    assert.equal(over.ok, false);
    assert.equal(over.reason, NOT_VALID);
  });

  test('ids, hashes, rids, batch times and labels are unique, and each reference leads somewhere', async (t) => {
    const dir = folder(t);
    for (const [name, spoil] of Object.entries(references)) {
      const value = sample();
      spoil(value);
      assert.deepEqual(await openWith(dir, value), { ok: false, reason: NOT_VALID }, name);
    }
  });

  test('a file that lets others in, and a left-over temporary file, are corrections', posixOnly, async (t) => {
    const loose = folder(t);
    fs.writeFileSync(fileIn(loose), JSON.stringify(sample()));
    for (const [mode, corrected] of [
      [0o600, false],
      [0o400, false],
      [0o640, true],
      [0o604, true],
      [0o644, true],
    ]) {
      fs.chmodSync(fileIn(loose), mode);
      const opened = await open(loose);
      assert.deepEqual([opened.ok, opened.corrected], [true, corrected], mode.toString(8));
      assert.equal(modeOf(fileIn(loose)), mode, 'opening changes nothing');
    }

    const leftover = folder(t);
    fs.writeFileSync(tempIn(leftover), 'titles');
    const opened = await open(leftover);
    assert.equal(opened.corrected, true);
    assert.ok(fs.existsSync(tempIn(leftover)), 'opening changes nothing');
    opened.write(opened.state);
    assert.ok(!fs.existsSync(tempIn(leftover)));
  });
});

describe('any clock', () => {
  test('a fireAt of exactly now + 400 days that is no whole minute is accepted, written and loads at once', async (t) => {
    const now = Date.UTC(2026, 11, 26, 12, 0, 30);
    const reminders = parseReminders({ reminders: [{ rid: 'a', fireAt: now + 400 * DAY, title: 'far' }] }, now);
    assert.equal(reminders.length, 1);
    assert.ok(reminders[0].fireAt > now + 400 * DAY);
    const schedules = createSchedules({ now: () => now });
    schedules.replace(id(1), reminders);
    const dir = folder(t);
    (await open(dir)).write({ devices: [device(1)], schedules: schedules.snapshot(), spent: EMPTY.spent });
    const again = await open(dir);
    assert.equal(again.ok, true, again.reason);
    assert.deepEqual(again.state.schedules[0].reminders, reminders);
  });

  test('a file whose times are all far more than 400 days ahead of the clock loads', async (t) => {
    const far = Math.ceil((Date.now() + 5000 * DAY) / MINUTE) * MINUTE;
    const value = sample();
    value.devices[0] = device(1, { created: far, lastSync: far });
    value.schedules[0] = schedule(1, {
      reminders: [{ rid: 'a', fireAt: far }],
      batches: [{ fireAt: far, tries: 1, nextAt: far, sending: false }],
      firedTo: far,
      lastFire: far,
      sentAt: far,
      lastError: { at: far, reason: 'network', status: null },
    });
    const opened = await openWith(folder(t), value);
    assert.equal(opened.ok, true, opened.reason);
  });
});

describe('a write that fails', () => {
  test('at the rename: it throws and leaves no temporary file', async (t) => {
    const dir = folder(t);
    const opened = await open(dir);
    fs.mkdirSync(fileIn(dir));
    assert.throws(() => opened.write(EMPTY));
    assert.deepEqual(fs.readdirSync(dir), ['reminders.json']);
  });

  test('at the temporary file: it throws and the old file is whole', async (t) => {
    const dir = folder(t);
    const opened = await open(dir);
    opened.write({ devices: [device(1)], schedules: [], spent: EMPTY.spent });
    const before = fs.readFileSync(fileIn(dir), 'utf8');
    fs.mkdirSync(tempIn(dir));
    fs.writeFileSync(path.join(tempIn(dir), 'x'), 'x');
    assert.throws(() => opened.write(EMPTY));
    assert.equal(fs.readFileSync(fileIn(dir), 'utf8'), before);
  });
});
