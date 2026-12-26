// tests/unit/core-reminders.test.js (v1.8.2, item 1): src/core/reminders.js, the two reminder keys and the schedule.
//
// The keys run over the real local adapter and a fake Web Storage (tests/helpers/fake-storage.js), with Node's own `navigator.locks`. The
// expectations are written out here (the brief's mode table and limits), never read back from the code, and every body the builder makes is
// read by the server's own `parseReminders`. `mock.timers` is used only where a wait ends (the hold's 20 s, the fresh-read guard's 10 s).

import assert from 'node:assert/strict';
import { after, before, describe, mock, test } from 'node:test';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { finish, settle } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { parseReminders } from '../../server/lib/schedules.mjs';
import { LOCK_GEN_KEY, createLocalAdapter } from '../../src/core/adapters.js';
import {
  READ_FAILED, buildSchedule, concernsReminders, createRemindersKeys, deviceOf, remindersView,
} from '../../src/core/reminders.js';
import { listView } from '../../src/core/schema.js';
import { reminderInstant } from '../../src/core/time.js';

const TOKEN = 'Tok-_'.repeat(8) + 'abc'; // 43 characters
const OTHER_TOKEN = 'Oth_-'.repeat(8) + 'xyz';
const ID = '0123456789abcdef';
const TOPIC = 'a-topic_of_22_chars_xy';
const DEVICE = { token: TOKEN, deviceId: ID, topic: TOPIC };
const S = 'mp.reminders';
const D = 'mp.reminders.device';
const j = JSON.stringify;

/** A tab over a fake storage: `{ origin, local, keys, stored(key), snapshot() }`. `wrap(storage)` replaces what the adapter writes to. */
function world(initial = {}, { wrap = null, quotaChars = Infinity } = {}) {
  const origin = createFakeOrigin({ initial, quotaChars });
  const tab = origin.tab('A');
  const local = createLocalAdapter({ storage: wrap === null ? tab.storage : wrap(tab.storage), events: tab.events });
  return {
    origin,
    local,
    keys: createRemindersKeys({ local }),
    stored: (key) => (origin.map.has(key) ? origin.map.get(key) : null),
    /** Every key but the lock counter. */
    snapshot: () => Object.fromEntries([...origin.map].filter(([k]) => k !== LOCK_GEN_KEY)),
  };
}

/** A storage whose `method` throws `error()` for the keys `match` accepts. */
const failing = (method, match, error) => (storage) => new Proxy(storage, {
  get(target, prop) {
    if (prop === method) {
      return (...args) => {
        if (match(args[0])) throw error();
        return target[method](...args);
      };
    }
    const v = target[prop];
    return typeof v === 'function' ? v.bind(target) : v;
  },
});
const securityError = () => new DOMException('no', 'SecurityError');
const quotaError = () => new DOMException('full', 'QuotaExceededError');

const view = (settings, device = j(DEVICE)) => remindersView({ settings, device });

// ---------------------------------------------------------------------------------------------------------------------------------
describe('remindersView: the mode table', () => {
  test('no device is locked, whatever the settings say', () => {
    for (const settings of [null, '', '{', j({ enabled: true }), j({ enabled: false }), j({ enabled: true, paused: true })]) {
      assert.equal(remindersView({ settings, device: null }).mode, 'locked', String(settings));
    }
  });

  test('a device with a bad token, id or topic, or no object at all, is no device', () => {
    const bad = {
      'token short': { ...DEVICE, token: TOKEN.slice(1) },
      'token long': { ...DEVICE, token: `${TOKEN}a` },
      'token with =': { ...DEVICE, token: `${TOKEN.slice(1)}=` },
      'token number': { ...DEVICE, token: 5 },
      'token absent': { deviceId: ID, topic: TOPIC },
      'id short': { ...DEVICE, deviceId: ID.slice(1) },
      'id upper case': { ...DEVICE, deviceId: ID.toUpperCase() },
      'id absent': { token: TOKEN, topic: TOPIC },
      'topic short': { ...DEVICE, topic: 'a'.repeat(15) },
      'topic long': { ...DEVICE, topic: 'a'.repeat(65) },
      'topic with space': { ...DEVICE, topic: 'a topic of 22 chars xx' },
      'topic absent': { token: TOKEN, deviceId: ID },
    };
    for (const [name, value] of Object.entries(bad)) {
      assert.equal(deviceOf(value), null, name);
      const v = view(j({ enabled: true }), j(value));
      assert.deepEqual([v.mode, v.topic, v.deviceId], ['locked', null, null], name);
    }
    for (const raw of ['', '{', 'null', '5', '"x"', j([DEVICE])]) assert.equal(view(j({ enabled: true }), raw).mode, 'locked', raw);
    for (const topic of ['a'.repeat(16), 'a'.repeat(64)]) assert.equal(view(null, j({ ...DEVICE, topic })).mode, 'paused', topic);
  });

  test('a valid device with enabled true and paused absent or false is on', () => {
    for (const s of [{ enabled: true }, { enabled: true, paused: false }]) assert.equal(view(j(s)).mode, 'on', j(s));
  });

  test('a valid device with enabled false is leaving, paused or not', () => {
    for (const s of [{ enabled: false }, { enabled: false, paused: true }, { enabled: false, paused: 'x' }]) assert.equal(view(j(s)).mode, 'leaving', j(s));
  });

  test('a valid device with anything else is paused: paused true or odd, enabled odd or absent, a malformed or absent value', () => {
    const settings = [
      null, '', '{', 'null', '[]', '5', j({}), j({ paused: false }), j({ enabled: 'true' }), j({ enabled: 1 }), j({ enabled: null }),
      j({ enabled: true, paused: true }), j({ enabled: true, paused: 'false' }), j({ enabled: true, paused: null }), j({ enabled: true, paused: 0 }),
    ];
    for (const s of settings) assert.equal(view(s).mode, 'paused', String(s));
  });

  test('a read that threw is unknown, never locked', () => {
    for (const args of [{ settings: READ_FAILED, device: null }, { settings: null, device: READ_FAILED }, { settings: READ_FAILED, device: j(DEVICE) }]) {
      const v = remindersView(args);
      assert.deepEqual([v.mode, v.topic, v.deviceId, v.includeTitles], ['unknown', null, null, false]);
    }
  });

  test('the read settings: includeTitles only for true, the defaults cleaned (else none), the all-day time or 09:00; never the token', () => {
    const v = view(j({ enabled: true, includeTitles: true, defaults: [1440, 60, 60, -1, 'x', 1.5, 0], allDayTime: '07:45', token: 'x' }));
    assert.deepEqual(v.defaults, [0, 60, 1440]);
    assert.equal(v.includeTitles, true);
    assert.equal(v.allDayTime, '07:45');
    assert.equal(v.topic, TOPIC);
    assert.equal(v.deviceId, ID);
    assert.equal(Object.isFrozen(v) && Object.isFrozen(v.defaults), true);
    assert.equal(j(v).includes(TOKEN), false);
    for (const includeTitles of ['true', 1, null, undefined, false]) assert.equal(view(j({ includeTitles })).includeTitles, false, String(includeTitles));
    for (const allDayTime of ['24:00', '9:00', '', 900, null]) assert.equal(view(j({ allDayTime })).allDayTime, '09:00', String(allDayTime));
    const ten = Array.from({ length: 10 }, (_, i) => i + 1);
    assert.deepEqual(view(j({ defaults: ten })).defaults, ten);
    assert.deepEqual(view(j({ defaults: [...ten, 11] })).defaults, [], '11 entries');
    assert.deepEqual(view(j({ defaults: [525600] })).defaults, [525600]);
    assert.deepEqual(view(j({ defaults: [60, 525601] })).defaults, [], 'more than 365 days');
    for (const defaults of [{}, '60', 60, null]) assert.deepEqual(view(j({ defaults })).defaults, [], j(defaults));
  });

  test('a wrong argument is a TypeError naming it, and the two keys and a cleared storage concern reminders', () => {
    assert.throws(() => remindersView({ settings: 5, device: null }), (e) => e instanceof TypeError && /remindersView: settings/.test(e.message));
    assert.throws(() => remindersView({ settings: null, device: {} }), /remindersView: device/);
    for (const key of [null, S, D]) assert.equal(concernsReminders(key), true, String(key));
    for (const key of ['mp.reminders.keys', 'hw.tasks', 'mp.settings', '']) assert.equal(concernsReminders(key), false, key);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the keys: the one writer', () => {
  test('read() is the view of the two keys now, unknown when a get throws', () => {
    const w = world({ [S]: j({ enabled: true }), [D]: j(DEVICE) });
    assert.equal(w.keys.read().mode, 'on');
    w.origin.write(S, j({ enabled: false }));
    assert.equal(w.keys.read().mode, 'leaving');
    for (const key of [S, D]) {
      const broken = world({ [S]: j({ enabled: true }) }, { wrap: failing('getItem', (k) => k === key, securityError) });
      assert.equal(broken.keys.read().mode, 'unknown', key);
    }
  });

  test('patch sets the named fields and keeps the others, unknown ones too; a malformed value is replaced; only mp.reminders is written', async () => {
    const w = world({ [S]: j({ enabled: true, defaults: [60], later: { a: [1] }, x: 'y' }), [D]: j(DEVICE), 'hw.tasks': '[]' });
    assert.deepEqual(await w.keys.patch({ paused: true }), { status: 'ok' });
    assert.deepEqual(JSON.parse(w.stored(S)), { enabled: true, defaults: [60], later: { a: [1] }, x: 'y', paused: true });
    await w.keys.patch({ enabled: false, paused: false, includeTitles: true, defaults: [], allDayTime: '06:00' });
    assert.deepEqual(JSON.parse(w.stored(S)), { enabled: false, defaults: [], later: { a: [1] }, x: 'y', paused: false, includeTitles: true, allDayTime: '06:00' });
    assert.equal(w.stored(D), j(DEVICE));
    assert.equal(w.stored('hw.tasks'), '[]');
    for (const raw of ['{', '[1]', '5', 'null']) {
      const broken = world({ [S]: raw });
      await broken.keys.patch({ paused: true });
      assert.equal(broken.stored(S), j({ paused: true }), raw);
    }
  });

  test('patch refuses another field and a wrong value with a TypeError that names no value, and writes nothing', async () => {
    const w = world({ [S]: j({ enabled: true }) });
    const bad = [
      { token: 'SECRET-VALUE' }, { enabled: 'SECRET-VALUE' }, { paused: 1 }, { includeTitles: null }, { defaults: [60, 60] }, { defaults: [1440, 60] },
      { defaults: [-1] }, { defaults: [525601] }, { defaults: Array.from({ length: 11 }, (_, i) => i) }, { defaults: 'SECRET-VALUE' }, { allDayTime: '' },
      { allDayTime: 'SECRET-VALUE' },
    ];
    for (const change of bad) {
      await assert.rejects(() => w.keys.patch(change), (e) => e instanceof TypeError && /^patch: /.test(e.message) && !e.message.includes('SECRET'), j(change));
    }
    await assert.rejects(() => w.keys.patch(null), /patch: change/);
    assert.equal(w.stored(S), j({ enabled: true }));
  });

  test('setDevice writes the device, then enabled true and includeTitles false; paused and the rest stay', async () => {
    const w = world({ [S]: j({ enabled: false, paused: true, includeTitles: true, defaults: [60], allDayTime: '07:00', z: 1 }) });
    assert.deepEqual(await w.keys.setDevice({ ...DEVICE, extra: 'not stored' }), { status: 'ok' });
    assert.deepEqual(w.origin.log.filter((e) => e.key === S || e.key === D).map((e) => e.key), [D, S], 'the device first');
    assert.equal(w.stored(D), j(DEVICE), 'the three fields only');
    assert.deepEqual(JSON.parse(w.stored(S)), { enabled: true, paused: true, includeTitles: false, defaults: [60], allDayTime: '07:00', z: 1 });
  });

  test('setDevice leaves a device that is there: nothing changes', async () => {
    const before = { [S]: j({ enabled: false, includeTitles: true }), [D]: j(DEVICE) };
    const w = world(before);
    assert.deepEqual(await w.keys.setDevice({ ...DEVICE, token: OTHER_TOKEN }), { status: 'noop', why: 'present' });
    assert.deepEqual(w.snapshot(), before);
    const broken = world({ [D]: j({ ...DEVICE, topic: 'short' }) });
    assert.equal((await broken.keys.setDevice(DEVICE)).status, 'ok', 'a malformed value is replaced');
    assert.equal(broken.stored(D), j(DEVICE));
  });

  test('setDevice whose settings write fails leaves no new device: the old value is back', async () => {
    for (const before of [null, 'junk']) {
      const initial = { [S]: j({ enabled: true, includeTitles: true }), ...(before === null ? {} : { [D]: before }) };
      const w = world(initial);
      w.origin.failWrites(({ key }) => key === S);
      assert.deepEqual(await w.keys.setDevice(DEVICE), { status: 'failed', cause: 'full' });
      assert.deepEqual(w.snapshot(), initial, String(before));
    }
  });

  test('setDevice takes a whole device only, and never names its value', async () => {
    const w = world();
    for (const device of [null, { ...DEVICE, token: 'SECRET-VALUE' }, { token: TOKEN }]) {
      await assert.rejects(() => w.keys.setDevice(device), (e) => e instanceof TypeError && /^setDevice: /.test(e.message) && !e.message.includes('SECRET'));
    }
    assert.deepEqual(w.snapshot(), {});
  });

  test('setTopic and correctTopic write only for the stored token (and the old topic); unknown fields stay', async () => {
    const w = world({ [D]: j({ ...DEVICE, note: 'kept' }) });
    assert.deepEqual(await w.keys.setTopic(OTHER_TOKEN, 'b'.repeat(16)), { status: 'noop', why: 'gone' });
    assert.equal(JSON.parse(w.stored(D)).topic, TOPIC);
    assert.deepEqual(await w.keys.setTopic(TOKEN, 'b'.repeat(16)), { status: 'ok' });
    assert.deepEqual(JSON.parse(w.stored(D)), { ...DEVICE, topic: 'b'.repeat(16), note: 'kept' });
    assert.deepEqual(await w.keys.correctTopic(TOKEN, TOPIC, 'c'.repeat(16)), { status: 'noop', why: 'changed' });
    assert.equal(JSON.parse(w.stored(D)).topic, 'b'.repeat(16));
    assert.deepEqual(await w.keys.correctTopic(TOKEN, 'b'.repeat(16), 'c'.repeat(16)), { status: 'ok' });
    assert.equal(JSON.parse(w.stored(D)).topic, 'c'.repeat(16));
    const none = world();
    assert.deepEqual(await none.keys.setTopic(TOKEN, 'b'.repeat(16)), { status: 'noop', why: 'gone' });
    assert.deepEqual(none.snapshot(), {});
    await assert.rejects(() => w.keys.setTopic(TOKEN, 'short'), /setTopic: topic/);
    await assert.rejects(() => w.keys.setTopic('short', 'b'.repeat(16)), /setTopic: token/);
  });

  test('clearDevice with another token changes nothing', async () => {
    const before = { [S]: j({ enabled: true }), [D]: j(DEVICE) };
    const w = world(before);
    assert.deepEqual(await w.keys.clearDevice(OTHER_TOKEN), { status: 'ok', cleared: false, wasEnabled: false });
    assert.deepEqual(w.snapshot(), before);
    const none = world({ [S]: j({ enabled: true }) });
    assert.deepEqual(await none.keys.clearDevice(TOKEN), { status: 'ok', cleared: false, wasEnabled: false });
    assert.deepEqual(none.snapshot(), { [S]: j({ enabled: true }) });
  });

  test('clearDevice removes its device and sets enabled false in the same step, saying what enabled was', async () => {
    const w = world({ [S]: j({ enabled: true, paused: true, z: 1 }), [D]: j(DEVICE) });
    assert.deepEqual(await w.keys.clearDevice(TOKEN), { status: 'ok', cleared: true, wasEnabled: true });
    assert.equal(w.stored(D), null);
    assert.deepEqual(JSON.parse(w.stored(S)), { enabled: false, paused: true, z: 1 });
    for (const [raw, expected] of [[j({ enabled: false }), j({ enabled: false })], ['{', j({ enabled: false })], [null, j({ enabled: false })]]) {
      const other = world({ [D]: j(DEVICE), ...(raw === null ? {} : { [S]: raw }) });
      assert.deepEqual(await other.keys.clearDevice(TOKEN), { status: 'ok', cleared: true, wasEnabled: false }, String(raw));
      assert.equal(other.stored(S), expected);
    }
  });

  test('a write that is refused or finds the storage full is a result with its cause, and nothing is changed', async () => {
    const initial = { [S]: j({ enabled: true }), [D]: j(DEVICE) };
    for (const [error, cause] of [[securityError, 'unavailable'], [quotaError, 'full']]) {
      for (const call of [(k) => k.patch({ paused: true }), (k) => k.setTopic(TOKEN, 'b'.repeat(16)), (k) => k.clearDevice(TOKEN)]) {
        const w = world(initial, { wrap: failing('setItem', (key) => key === S || key === D, error) });
        assert.deepEqual(await call(w.keys), { status: 'failed', cause });
        assert.deepEqual(w.snapshot(), initial);
      }
      const w = world({}, { wrap: failing('setItem', (key) => key === D, error) });
      assert.deepEqual(await w.keys.setDevice(DEVICE), { status: 'failed', cause });
      assert.deepEqual(w.snapshot(), {});
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the hold: waited for 20 s, fresh, and the only way in', () => {
  /** Take `name` and keep it until `release()`. */
  async function holdLock(name) {
    let release;
    let taken;
    const got = new Promise((r) => { taken = r; });
    const ended = navigator.locks.request(name, () => new Promise((r) => { release = r; taken(); }));
    await got;
    return async () => { release(); await ended; };
  }

  test('a write whose wait for mp.tasks ends after 20 s is failed lock-wait and writes nothing; before that it waits', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
    const release = await holdLock('mp.tasks');
    try {
      const w = world({ [D]: j(DEVICE) });
      let result = null;
      const p = w.keys.patch({ paused: true }).then((r) => { result = r; });
      await settle(19999, 1000);
      assert.equal(result, null, 'still waiting at 19,999 ms');
      await settle(1);
      await settle(0);
      assert.deepEqual(result, { status: 'failed', cause: 'lock-wait' }, 'ended at 20,000 ms');
      await p;
      await release();
      await settle(100);
      assert.deepEqual(w.snapshot(), { [D]: j(DEVICE) });
    } finally {
      await release();
      mock.timers.reset();
    }
  });

  test('readDevice: the view and the device with its token, in every mode, without a look at the list; a read that throws is failed', async () => {
    const wrap = failing('getItem', (k) => k === 'hw.tasks', securityError);
    for (const [settings, mode] of [[{ enabled: true }, 'on'], [{ enabled: true, paused: true }, 'paused'], [{ enabled: false }, 'leaving']]) {
      const got = await world({ [S]: j(settings), [D]: j(DEVICE) }, { wrap }).keys.readDevice();
      assert.deepEqual([got.status, got.mode, got.device, got.topic], ['ok', mode, DEVICE, TOPIC]);
    }
    const none = await world({ [S]: j({ enabled: true }) }).keys.readDevice();
    assert.deepEqual([none.status, none.mode, none.device], ['ok', 'locked', null]);
    for (const key of [S, D]) {
      const w = world({ [D]: j(DEVICE) }, { wrap: failing('getItem', (k) => k === key, securityError) });
      assert.deepEqual(await w.keys.readDevice(), { status: 'failed', cause: 'unavailable' }, key);
    }
  });

  test('resume: enabled true and paused false, unknown fields kept, a malformed value mended; never over a Turn off or without a device', async () => {
    for (const [raw, expected] of [
      [j({ enabled: true, paused: true, mine: 1 }), { enabled: true, paused: false, mine: 1 }], ['{', { enabled: true, paused: false }], [null, { enabled: true, paused: false }],
    ]) {
      const w = world({ [D]: j(DEVICE), ...(raw === null ? {} : { [S]: raw }) });
      assert.deepEqual(await w.keys.resume(), { status: 'ok' });
      assert.deepEqual(JSON.parse(w.stored(S)), expected);
    }
    for (const [initial, why] of [[{ [S]: j({ enabled: false, paused: true }), [D]: j(DEVICE) }, 'leaving'], [{ [S]: j({ enabled: true, paused: true }) }, 'gone']]) {
      const w = world(initial);
      assert.deepEqual(await w.keys.resume(), { status: 'noop', why });
      assert.deepEqual(w.snapshot(), initial);
    }
  });

  test('a write granted before 20 s is not cut off by the timer afterwards', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
    const release = await holdLock('mp.tasks');
    try {
      const w = world();
      const p = w.keys.patch({ paused: true });
      await settle(19000, 1000);
      await release();
      assert.deepEqual(await finish(p), { status: 'ok' });
      assert.equal(w.stored(S), j({ paused: true }));
    } finally {
      await release();
      mock.timers.reset();
    }
  });

  test('a hold whose reads cannot be shown fresh writes nothing and sends nothing on: failed stale', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
    // A receipt that says a hold this page can't see has written: the counter here never reaches it.
    const release = await holdLock('mp.tasks.gen:0000000000009999');
    try {
      const w = world({ [S]: j({ enabled: true }), [D]: j(DEVICE) });
      assert.deepEqual(await finish(w.keys.patch({ paused: true }), 11000), { status: 'failed', cause: 'stale' });
      assert.deepEqual(await finish(w.keys.readForSend({ trusted: () => ({ pendingForeign: null, hasItems: false }) }), 11000), { status: 'failed', cause: 'stale' });
      assert.equal(w.stored(S), j({ enabled: true }));
    } finally {
      await release();
      mock.timers.reset();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('readForSend: one fresh read, and never an empty list for one it cannot trust', () => {
  const LIST = [{ id: 't_1', title: 'one', due: '2027-01-01', reminders: [60] }];
  const trustedStore = (hasItems = true, pendingForeign = null) => () => ({ pendingForeign, hasItems });
  const onKeys = { [S]: j({ enabled: true }), [D]: j(DEVICE) };
  const onWorld = (list = sealedLocal(LIST), options = {}) => world({ ...onKeys, ...list }, options);

  test('on: the views of the list, the settings and the device with its token', async () => {
    const w = onWorld();
    const got = await w.keys.readForSend({ trusted: trustedStore() });
    assert.equal(got.status, 'ok');
    assert.deepEqual([got.mode, got.unreadable, got.why], ['on', false, null]);
    assert.deepEqual(got.views.map((v) => [v.id, v.title, v.reminders]), [['t_1', 'one', [60]]]);
    assert.deepEqual(got.device, DEVICE);
    assert.equal(got.topic, TOPIC);
    assert.equal(w.snapshot()['hw.tasks'], sealedLocal(LIST)['hw.tasks'], 'only read');
  });

  test('an absent or empty list is an empty one only while the store holds no item', async () => {
    for (const list of [{}, { 'hw.tasks': '' }, { 'hw.tasks': '[]', 'hw.tasksSeal': sealOf('[]') }]) {
      const got = await onWorld(list).keys.readForSend({ trusted: trustedStore(false) });
      assert.deepEqual([got.views, got.why], [[], null], j(list));
    }
    for (const list of [{}, { 'hw.tasks': '' }]) {
      const got = await onWorld(list).keys.readForSend({ trusted: trustedStore(true) });
      assert.deepEqual([got.unreadable, got.why, got.views], [true, 'gone', null], j(list));
    }
  });

  const untrusted = {
    unreadable: [{ 'hw.tasks': '{', 'hw.tasksSeal': sealOf('{') }, trustedStore()],
    'unreadable ({})': [{ 'hw.tasks': '{}', 'hw.tasksSeal': sealOf('{}') }, trustedStore()],
    schema: [{ ...sealedLocal(LIST), 'hw.schema': '3' }, trustedStore()],
    foreign: [sealedLocal(LIST), trustedStore(true, { source: 'load', cause: 'ask' })],
    'seal missing': [{ 'hw.tasks': j(LIST) }, trustedStore()],
    'seal wrong': [{ 'hw.tasks': j(LIST), 'hw.tasksSeal': sealOf('[]') }, trustedStore()],
    'a list [] without its seal': [{ 'hw.tasks': '[]' }, trustedStore(false)],
  };
  for (const [name, [list, trusted]] of Object.entries(untrusted)) {
    test(`on, and the list can't be trusted (${name}): unreadable, no views`, async () => {
      const got = await onWorld(list).keys.readForSend({ trusted });
      assert.equal(got.status, 'ok');
      const why = name.startsWith('unreadable') ? 'unreadable' : name === 'schema' ? 'schema' : name === 'foreign' ? 'foreign' : 'seal';
      assert.deepEqual([got.unreadable, got.why, got.views], [true, why, null]);
    });
  }

  test('a schema of 2, empty or absent is not newer', async () => {
    for (const schema of ['2', '']) {
      const got = await onWorld({ ...sealedLocal(LIST), 'hw.schema': schema }).keys.readForSend({ trusted: trustedStore() });
      assert.equal(got.unreadable, false, schema);
    }
  });

  test('paused, leaving and locked do not look at the list (a list that cannot be read keeps neither back)', async () => {
    const wrap = failing('getItem', (k) => k === 'hw.tasks' || k === 'hw.schema' || k === 'hw.tasksSeal', securityError);
    for (const [initial, mode] of [
      [{ [S]: j({ enabled: true, paused: true }), [D]: j(DEVICE) }, 'paused'],
      [{ [S]: j({ enabled: false }), [D]: j(DEVICE) }, 'leaving'],
      [{ [S]: j({ enabled: true }) }, 'locked'],
    ]) {
      const w = world({ ...initial, 'hw.tasks': '{' }, { wrap });
      const got = await w.keys.readForSend({ trusted: () => assert.fail('the store is not asked') });
      assert.deepEqual([got.status, got.mode, got.unreadable, got.views], ['ok', mode, false, null]);
      assert.equal(got.device === null, mode === 'locked', mode);
    }
  });

  test('a read that throws ends it: failed, nothing to send, never locked or an empty list', async () => {
    for (const key of [S, D, 'hw.schema', 'hw.tasks', 'hw.tasksSeal']) {
      const w = onWorld(sealedLocal(LIST), { wrap: failing('getItem', (k) => k === key, securityError) });
      assert.deepEqual(await w.keys.readForSend({ trusted: trustedStore() }), { status: 'failed', cause: 'unavailable' }, key);
    }
  });

  test('the store is asked while mp.tasks is held', async () => {
    const w = onWorld();
    let other;
    await w.keys.readForSend({
      trusted: () => {
        other = navigator.locks.request('mp.tasks', { ifAvailable: true }, (lock) => lock === null);
        return { pendingForeign: null, hasItems: true };
      },
    });
    assert.equal(await other, true, 'mp.tasks was held when the store was asked');
  });

  test('a caller\'s mistake is a TypeError', async () => {
    const w = onWorld();
    await assert.rejects(() => w.keys.readForSend(), /readForSend: trusted/);
    await assert.rejects(() => w.keys.readForSend({ trusted: () => true }), /readForSend: trusted\(\)/);
    await assert.rejects(() => w.keys.readForSend({ trusted: () => ({ hasItems: true }) }), /readForSend: trusted\(\)/);
    await assert.rejects(() => w.keys.readForSend({ trusted: () => ({ pendingForeign: null }) }), /readForSend: trusted\(\)/);
    assert.throws(() => createRemindersKeys({}), /createRemindersKeys: local/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The builder

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const RID = /^[0-9a-f]{16}-[0-9]+(-[0-9]+)?$/;
const NOW = new Date(2026, 11, 19, 10, 0).getTime();
const bytes = (text) => Buffer.byteLength(text, 'utf8');

/** One item of a list, with a lead of 0 minutes unless said. */
const it = (id, extra = {}) => ({ id, title: `title of ${id}`, due: '2027-01-10', reminders: [0], ...extra });

/** `buildSchedule` over stored items, its body parsed by the server's own `parseReminders`: `{ ...result, list }`. */
function build(items, { includeTitles = false, allDayTime = '09:00', now = NOW } = {}) {
  const views = listView(items);
  const got = buildSchedule(views, { includeTitles, allDayTime }, now);
  const sent = JSON.parse(got.body);
  assert.deepEqual(Object.keys(sent), ['reminders']);
  const list = parseReminders(sent, now);
  assert.ok(Array.isArray(list), `the server refuses the body: ${String(list)}`);
  assert.equal(list.length, got.count);
  assert.deepEqual(list.map((r) => [r.rid, r.fireAt]), sent.reminders.map((r) => [r.rid, r.fireAt]), 'the server rounds no fire time');
  for (const r of sent.reminders) assert.equal(r.fireAt % MIN, 0, 'whole minutes');
  return { ...got, list: sent.reminders };
}

describe('buildSchedule: what is in it', () => {
  test('every lead time of every item that is not completed, by reminderInstant, sorted by fire time', () => {
    const items = [
      it('t_later', { due: '2027-02-01', dueTime: '15:30', reminders: [0, 60, 1440, 1] }),
      it('t_sooner', { due: '2027-01-05', dueTime: '08:00', reminders: [30] }),
      it('t_done', { completed: true }),
      it('e_dismissed', { kind: 'event', completed: true }),
      it('t_undated', { due: '' }),
      it('t_none', { reminders: [] }),
    ];
    const r = build(items);
    const expected = [
      reminderInstant('2027-01-05', '08:00', 30, '09:00'),
      reminderInstant('2027-02-01', '15:30', 1440, '09:00'),
      reminderInstant('2027-02-01', '15:30', 60, '09:00'),
      reminderInstant('2027-02-01', '15:30', 1, '09:00'),
      reminderInstant('2027-02-01', '15:30', 0, '09:00'),
    ];
    assert.deepEqual(r.list.map((x) => x.fireAt), expected);
    assert.deepEqual([r.count, r.untitled, r.over, r.far], [5, 0, 0, 0]);
  });

  test('an item without a time counts from the all-day time, and a bad one from 09:00', () => {
    const items = [it('t_a', { due: '2027-01-10', reminders: [15] })];
    assert.equal(build(items, { allDayTime: '07:30' }).list[0].fireAt, new Date(2027, 0, 10, 7, 15).getTime());
    assert.equal(build(items, { allDayTime: 'junk' }).list[0].fireAt, new Date(2027, 0, 10, 8, 45).getTime());
  });

  test('"past" is not asked: an event over at its start keeps the reminder due then; a task done late too', () => {
    const r = build([it('e_a', { kind: 'event', due: '2026-12-19', dueTime: '09:00' }), it('t_a', { due: '2026-12-19', dueTime: '05:00' })]);
    assert.deepEqual(r.list.map((x) => x.fireAt), [new Date(2026, 11, 19, 5, 0).getTime(), new Date(2026, 11, 19, 9, 0).getTime()]);
  });

  test('a fire time from now - 7 h on is kept, one 1 ms older is left out (and counted nowhere)', () => {
    const fireAt = new Date(2026, 11, 19, 3, 0).getTime();
    const items = [it('t_a', { due: '2026-12-19', dueTime: '03:00' })];
    assert.equal(build(items, { now: fireAt + 7 * HOUR }).count, 1);
    const late = build(items, { now: fireAt + 7 * HOUR + 1 });
    assert.deepEqual([late.count, late.over, late.far, late.body], [0, 0, 0, '{"reminders":[]}']);
  });

  test('a fire time 399 days ahead is sent, one 1 ms further is counted in far', () => {
    const fireAt = new Date(2028, 1, 1, 9, 0).getTime();
    const items = [it('t_a', { due: '2028-02-01' })];
    const at = build(items, { now: fireAt - 399 * DAY });
    assert.deepEqual([at.count, at.far], [1, 0]);
    const beyond = build(items, { now: fireAt - 399 * DAY - 1 });
    assert.deepEqual([beyond.count, beyond.far], [0, 1]);
  });

  test('1,000 reminders all go; of 1,001 the latest is counted in over', () => {
    const items = Array.from({ length: 1001 }, (_, i) => it(`t_${i}`, { due: '2027-01-10', dueTime: `${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}` }));
    const thousand = build(items.slice(0, 1000));
    assert.deepEqual([thousand.count, thousand.over], [1000, 0]);
    const more = build([...items].reverse());
    assert.deepEqual([more.count, more.over], [1000, 1]);
    assert.equal(Math.max(...more.list.map((r) => r.fireAt)), reminderInstant('2027-01-10', '16:39', 0, '09:00'), 'the latest one is out');
  });

  test('a title only with includeTitles and not blank, trimmed and cut to 120 code points; never anything else of an item', () => {
    const emoji = (n) => '\u{1F600}'.repeat(n);
    const items = [
      it('t_a', { title: `  ${emoji(120)}  ` }),
      it('t_b', { title: emoji(121), due: '2027-01-11' }),
      it('t_c', { title: '   ', due: '2027-01-12' }),
      it('t_d', { title: 'Plain', due: '2027-01-13', description: 'SECRET-DESCRIPTION', location: 'SECRET-LOCATION', color: '#123456', iconId: 'f_secreticon', attachments: [{ id: 'f_secretfile', name: 'SECRET-FILE.txt', type: 'text/plain' }] }),
    ];
    const r = build(items, { includeTitles: true });
    assert.deepEqual(r.list.map((x) => x.title), [emoji(120), emoji(120), undefined, 'Plain']);
    for (const x of r.list) assert.deepEqual(Object.keys(x).filter((k) => k !== 'title'), ['rid', 'fireAt']);
    for (const secret of ['SECRET', 'f_secret', '#123456', 't_a', 't_b']) assert.equal(r.body.includes(secret), false, secret);
    const off = build(items);
    assert.equal(off.body.includes('title'), false);
    assert.equal(off.body.includes('Plain'), false);
  });

  test('sorted by fire time, then rid: the eleventh repeat of an id stands before the second', () => {
    const r = build(Array.from({ length: 11 }, () => it('same')));
    const hash = r.list[0].rid.slice(0, 16);
    assert.deepEqual(r.list.map((x) => x.rid), [`${hash}-0`, `${hash}-0-10`, `${hash}-0-11`, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${hash}-0-${n}`)]);
  });

  test('the views are only read', () => {
    const views = listView([it('t_a', { reminders: [60, 1440] })]);
    const before = j(views);
    buildSchedule(views, { includeTitles: true, allDayTime: '09:00' }, NOW);
    assert.equal(j(views), before);
  });

  test('a wrong argument is a TypeError naming the field', () => {
    assert.throws(() => buildSchedule(null, { includeTitles: false }, NOW), /buildSchedule: views/);
    assert.throws(() => buildSchedule([], {}, NOW), /buildSchedule: options.includeTitles/);
    assert.throws(() => buildSchedule([], { includeTitles: false }, undefined), /buildSchedule: now/);
  });
});

describe('buildSchedule: the rids', () => {
  const HOSTILE = ['__proto__', 'constructor', 'a"b\\c', 'line\nbreak\u2028', 'x'.repeat(10000), '\uD800', 'emoji \u{1F600}', ' ', '../../etc', 'toString'];

  test('any id is safe: 16 hex digits and the lead time, no raw id in the body, each different', () => {
    const r = build(HOSTILE.map((id, i) => it(id, { due: `2027-01-${String(i + 1).padStart(2, '0')}`, reminders: [60] })));
    assert.equal(r.count, HOSTILE.length);
    for (const x of r.list) assert.match(x.rid, /^[0-9a-f]{16}-60$/);
    assert.equal(new Set(r.list.map((x) => x.rid)).size, HOSTILE.length);
    assert.equal(r.body.includes('constructor'), false);
    assert.equal(r.body.includes('etc'), false);
  });

  test('a repeated id gets -2, -3; a lead time has its own rid', () => {
    const r = build([it('same'), it('same'), it('same', { reminders: [0, 60] })]);
    const hash = r.list[0].rid.slice(0, 16);
    assert.deepEqual(r.list.map((x) => x.rid).sort(), [`${hash}-0`, `${hash}-0-2`, `${hash}-0-3`, `${hash}-60`]);
    for (const x of r.list) assert.match(x.rid, RID);
  });

  test('an item without an id is told apart by createdAt, due and dueTime; the same inputs twice repeat with -2', () => {
    const noId = (extra) => ({ title: 'x', due: '2027-01-10', reminders: [0], ...extra });
    const items = [noId({ createdAt: 1 }), noId({ createdAt: 2 }), noId({ createdAt: 1, due: '2027-01-11' }), noId({ createdAt: 1, dueTime: '10:00' }), noId({ id: 7, createdAt: 3 })];
    const r = build(items);
    assert.equal(new Set(r.list.map((x) => x.rid.slice(0, 16))).size, 5);
    const twice = build([noId({ createdAt: 1 }), noId({ createdAt: 1 })]);
    assert.deepEqual(twice.list.map((x) => x.rid.endsWith('-2')), [false, true]);
  });

  test('the same list gives the same body from a second build, and in any order', () => {
    const items = [it('t_a', { reminders: [0, 60] }), it('t_b', { due: '2027-01-09' }), it('same'), it('same', { title: 'other' }), { due: '2027-01-10', reminders: [0], createdAt: 9 }];
    const first = build(items, { includeTitles: true });
    assert.equal(build(items, { includeTitles: true }).body, first.body);
    assert.equal(build([...items].reverse(), { includeTitles: true }).body, first.body);
    assert.equal(build([items[3], items[0], items[4], items[1], items[2]], { includeTitles: true }).body, first.body);
  });

  test('with titles off, a changed title of an item without an id gives a byte-identical body', () => {
    const items = (title) => [{ title, description: `about ${title}`, due: '2027-01-10', reminders: [0, 60], createdAt: 5 }];
    assert.equal(build(items('one')).body, build(items('two')).body);
  });
});

describe('buildSchedule: one budget of 245,760 bytes', () => {
  const CYRILLIC = '\u0416'.repeat(120); // 2 bytes each in UTF-8, 1 code unit each
  const thousand = (title) => Array.from({ length: 1000 }, (_, i) => it(`t_${i}`, {
    title, due: '2027-01-10', dueTime: `${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`,
  }));

  test('over it, titles are left out from the latest reminder back, just until the body fits, and counted', () => {
    const r = build(thousand(CYRILLIC), { includeTitles: true });
    assert.equal(r.count, 1000, 'no reminder is dropped for size');
    assert.ok(r.untitled > 0 && r.untitled < 1000, String(r.untitled));
    assert.ok(bytes(r.body) <= 245760, `${bytes(r.body)} bytes`);
    const cost = bytes(`,"title":${j(CYRILLIC)}`);
    assert.ok(bytes(r.body) + cost > 245760, 'no title was left out for nothing');
    const titled = r.list.map((x) => x.title !== undefined);
    assert.equal(titled.indexOf(false), 1000 - r.untitled, 'the titles kept are the soonest');
    assert.equal(titled.lastIndexOf(true), 1000 - r.untitled - 1);
  });

  test('a list that fits keeps every title', () => {
    const r = build(thousand('short'), { includeTitles: true });
    assert.equal(r.untitled, 0);
    assert.ok(r.list.every((x) => x.title === 'short'));
  });

  test('titles that JSON escapes are counted as they are written', () => {
    const r = build(thousand('\u0001"\\'.repeat(40)), { includeTitles: true });
    assert.ok(bytes(r.body) <= 245760 && r.untitled > 0, `${bytes(r.body)} bytes, ${r.untitled}`);
  });
});

describe('buildSchedule: a daylight-saving change (America/New_York)', () => {
  let zone;
  before(() => {
    zone = process.env.TZ;
    process.env.TZ = 'America/New_York';
    assert.equal(new Date(2027, 0, 15, 12).getTimezoneOffset(), 300, 'the zone took effect');
    assert.equal(new Date(2027, 6, 15, 12).getTimezoneOffset(), 240, 'the zone took effect');
  });
  after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  test('a lead of a day keeps the wall-clock time across the spring change; hours are elapsed time', () => {
    // 2027-03-14 02:00 the clocks jump to 03:00.
    const items = [it('t_a', { due: '2027-03-14', dueTime: '09:00', reminders: [1440, 600] })];
    const r = build(items, { now: new Date(2027, 2, 1).getTime() });
    const due = new Date(2027, 2, 14, 9, 0).getTime();
    assert.deepEqual(r.list.map((x) => due - x.fireAt), [23 * HOUR, 10 * HOUR]);
    assert.equal(r.list[0].fireAt, new Date(2027, 2, 13, 9, 0).getTime());
  });
});
