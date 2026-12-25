// src/net/updates.js (v1.7.0, the brief's item 3), in Node with `fetch`, `navigator` and the timers faked: every verdict, the deadline (before the
// headers and in the body), one request for two calls, `offline` sending nothing, the failure count, the listeners (before the promise; a throwing one),
// `look()`'s minute, the request's options, and the repository's own version.json against src/version.js. No failure rejects or leaves a timer.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): `res.ok` not read, an array or a bad
// `version` or `build` accepted, `version` compared as well as `build`, no `clearTimeout`, no deadline, `credentials` or `redirect` dropped, two requests
// for two calls, (v1.7.1) `killSW` read as truthy or from a malformed answer, `gone` for any failed status, `build` missing, `offline` sent, `offline` resetting the count, the listeners after the promise, `look()` without its minute.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';
import { DEADLINE_MS, LOOK_MS, createUpdates } from '../../src/net/updates.js';
import { build as ownBuild, version as ownVersion } from '../../src/version.js';

const OWN = '0123456789abcdef';
const OTHER = 'fedcba9876543210';

const realFetch = globalThis.fetch;
const navigatorOf = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
let online;
let calls;

const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const answer = (body, { ok = true, status = ok ? 200 : 500 } = {}) => ({ ok, status, json: async () => JSON.parse(body) });
/** `fetch` answers each request with `make(url, options)`. */
const serve = (make) => {
  globalThis.fetch = async (url, options) => {
    calls.push([url, options]);
    return make(url, options);
  };
};
const serveJson = (value) => serve(() => answer(JSON.stringify(value)));
const good = (build = OWN, version = '1.7.0') => ({ version, build });

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  calls = [];
  online = true;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return online; } } });
});
afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = realFetch;
  Object.defineProperty(globalThis, 'navigator', navigatorOf);
});

describe('the verdicts', () => {
  const verdictOf = async (make) => {
    serve(make);
    const u = createUpdates({ build: OWN });
    const verdict = await u.check();
    assert.equal(u.state().last.verdict, verdict);
    return verdict;
  };

  test('the own build is `same`, another one `different`, whatever the version says, lower or equal', async () => {
    assert.equal(await verdictOf(() => answer(JSON.stringify(good(OWN, '1.7.0')))), 'same');
    assert.equal(await verdictOf(() => answer(JSON.stringify(good(OWN, '9.0.0')))), 'same');
    assert.equal(await verdictOf(() => answer(JSON.stringify(good(OTHER, '1.3.9')))), 'different');
    assert.equal(await verdictOf(() => answer(JSON.stringify(good(OTHER, '1.7.0')))), 'different');
    assert.equal(await verdictOf(() => answer(JSON.stringify(good(OTHER, '1.7.0-rc.1')))), 'different');
  });

  test('further fields are ignored: { …, killSW: true } is well-formed', async () => {
    assert.equal(await verdictOf(() => answer(JSON.stringify({ ...good(), killSW: true, more: [1] }))), 'same');
  });

  test('anything else is `failed`', async () => {
    const bodies = ['[]', `[${JSON.stringify(good(OTHER))}]`, 'null', '"x"', '5', 'true', '{}', '<!DOCTYPE html>', '',
      JSON.stringify({ build: OTHER }), JSON.stringify({ version: 1, build: OTHER }), JSON.stringify({ version: 'v1.7', build: OTHER }),
      JSON.stringify({ version: '1.7', build: OTHER }), JSON.stringify({ version: '1.7.0' }), JSON.stringify(good('0123456789abcde')),
      JSON.stringify(good('0123456789abcdef0')), JSON.stringify(good('0123456789ABCDEF')), JSON.stringify(good('0123456789abcdeg')),
      JSON.stringify({ version: '1.7.0', build: 1234567890123456 }), JSON.stringify({ version: '1.7.0', build: [OTHER] })];
    for (const body of bodies) assert.equal(await verdictOf(() => answer(body)), 'failed', body);
  });

  test('a status that is not ok, a rejected request and a body that rejects are `failed`, never a rejection', async () => {
    assert.equal(await verdictOf(() => answer(JSON.stringify(good(OTHER)), { ok: false })), 'failed');
    assert.equal(await verdictOf(() => { throw new TypeError('network'); }), 'failed');
    assert.equal(await verdictOf(() => ({ ok: true, json: async () => { throw new Error('cut off'); } })), 'failed');
  });

  test('a `fetch` that throws at the call (no promise) is `failed` too', async () => {
    globalThis.fetch = () => { throw new TypeError('no'); };
    assert.equal(await createUpdates({ build: OWN }).check(), 'failed');
  });
});

describe('the request', () => {
  test('one literal URL, no store, no cookie, no redirect, an abort signal', async () => {
    serveJson(good());
    await createUpdates({ build: OWN }).check();
    assert.equal(calls.length, 1);
    const [url, options] = calls[0];
    assert.equal(url, 'version.json');
    assert.deepEqual(Object.keys(options).sort(), ['cache', 'credentials', 'redirect', 'signal']);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.signal.aborted, false);
  });

  test('two calls during a check make one request and get the same promise; the next call after it makes another', async () => {
    serveJson(good());
    const u = createUpdates({ build: OWN });
    const first = u.check();
    const second = u.check();
    assert.equal(second, first);
    await first;
    assert.equal(calls.length, 1);
    await u.check();
    assert.equal(calls.length, 2);
  });

  test('offline sends nothing and gives `offline`; online again it asks', async () => {
    serveJson(good(OTHER));
    const u = createUpdates({ build: OWN });
    online = false;
    assert.equal(await u.check(), 'offline');
    assert.equal(calls.length, 0);
    online = true;
    assert.equal(await u.check(), 'different');
    assert.equal(calls.length, 1);
  });
});

describe('the deadline', () => {
  const rejectOnAbort = (signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });

  for (const where of ['before the headers', 'in the body']) {
    test(`10 s ${where}: \`failed\`, the request aborted, not a moment earlier`, async () => {
      assert.equal(DEADLINE_MS, 10_000);
      serve((_url, { signal }) => (where === 'in the body' ? { ok: true, json: () => rejectOnAbort(signal) } : rejectOnAbort(signal)));
      let verdict = null;
      createUpdates({ build: OWN }).check().then((v) => { verdict = v; });
      await settle();
      mock.timers.tick(DEADLINE_MS - 1);
      await settle();
      assert.equal(verdict, null);
      assert.equal(calls[0][1].signal.aborted, false);
      mock.timers.tick(1);
      await settle();
      assert.equal(verdict, 'failed');
      assert.equal(calls[0][1].signal.aborted, true);
    });
  }

  test('no timer is left after any outcome: a later tick aborts no finished request', async () => {
    const outcomes = [() => answer(JSON.stringify(good())), () => answer(JSON.stringify(good()), { ok: false }), () => answer('<html>'), () => { throw new Error('x'); }];
    for (const make of outcomes) {
      calls = [];
      serve(make);
      await createUpdates({ build: OWN }).check();
      mock.timers.tick(DEADLINE_MS * 2);
      assert.equal(calls[0][1].signal.aborted, false);
    }
  });
});

describe('state() and onChange', () => {
  test('before any check: no last, no failures; `at` is the time of the verdict', async () => {
    serveJson(good());
    const u = createUpdates({ build: OWN });
    assert.deepEqual(u.state(), { last: null, failures: 0 });
    mock.timers.tick(5_000);
    await u.check();
    assert.deepEqual(u.state(), { last: { at: 1_005_000, verdict: 'same', build: OWN, killSW: false, gone: false }, failures: 0 }); // v1.7.1: the last three
    assert.ok(Object.isFrozen(u.state()) && Object.isFrozen(u.state().last));
  });

  test('`failures` counts `failed` in a row: `same` and `different` reset it, `offline` leaves it', async () => {
    const u = createUpdates({ build: OWN });
    const run = async (kind) => {
      online = kind !== 'offline';
      serve(() => (kind === 'failed' ? answer('x') : answer(JSON.stringify(good(kind === 'same' ? OWN : OTHER)))));
      assert.equal(await u.check(), kind);
      return u.state().failures;
    };
    assert.deepEqual([await run('failed'), await run('failed'), await run('offline'), await run('failed')], [1, 2, 2, 3]);
    assert.equal(await run('same'), 0);
    assert.equal(await run('failed'), 1);
    assert.equal(await run('different'), 0);
  });

  test('the listeners get the new state before check() resolves; an unsubscribed one gets none', async () => {
    serveJson(good(OTHER));
    const u = createUpdates({ build: OWN });
    const seen = [];
    u.onChange((s) => seen.push(['listener', s.last.verdict, s.failures]));
    const off = u.onChange(() => seen.push(['off']));
    off();
    await u.check().then((v) => seen.push(['resolved', v]));
    assert.deepEqual(seen, [['listener', 'different', 0], ['resolved', 'different']]);
  });

  test('a listener that throws stops neither the next one nor the verdict, and its error is thrown from a timer', async () => {
    serveJson(good(OTHER));
    const u = createUpdates({ build: OWN });
    const boom = new Error('boom');
    const seen = [];
    u.onChange(() => { throw boom; });
    u.onChange(() => seen.push('next'));
    assert.equal(await u.check(), 'different');
    assert.deepEqual(seen, ['next']);
    assert.throws(() => mock.timers.runAll(), (e) => e === boom);
  });

  test('a listener is asked for by a function', () => {
    assert.throws(() => createUpdates({ build: OWN }).onChange('x'), TypeError);
  });
});

// v1.7.1 (item 4): what the service worker's side reads. The verdicts are as they were.
describe('last: build, killSW and gone', () => {
  const lastOf = async (make) => {
    serve(make);
    const u = createUpdates({ build: OWN });
    await u.check();
    const { at, ...rest } = u.state().last;
    return rest;
  };
  const none = { build: null, killSW: false, gone: false };

  test('a well-formed answer gives its build, and `killSW` only for exactly true', async () => {
    assert.deepEqual(await lastOf(() => answer(JSON.stringify(good(OTHER)))), { ...none, verdict: 'different', build: OTHER });
    assert.deepEqual(await lastOf(() => answer(JSON.stringify({ ...good(), killSW: true }))), { ...none, verdict: 'same', build: OWN, killSW: true });
    for (const killSW of [false, 1, 'true', null, {}]) {
      assert.deepEqual(await lastOf(() => answer(JSON.stringify({ ...good(), killSW }))), { ...none, verdict: 'same', build: OWN }, JSON.stringify(killSW));
    }
  });

  test('a malformed answer gives neither, whatever it says', async () => {
    for (const body of [{ killSW: true }, { version: 'x', build: OTHER, killSW: true }, { version: '1.7.0', build: 'x', killSW: true }]) {
      assert.deepEqual(await lastOf(() => answer(JSON.stringify(body))), { ...none, verdict: 'failed' });
    }
  });

  test('`gone` is a 404 and nothing else', async () => {
    assert.deepEqual(await lastOf(() => answer('x', { ok: false, status: 404 })), { ...none, verdict: 'failed', gone: true });
    for (const status of [400, 403, 410, 500, 502, 503]) assert.deepEqual(await lastOf(() => answer('x', { ok: false, status })), { ...none, verdict: 'failed' }, String(status));
    assert.deepEqual(await lastOf(() => { throw new TypeError('network'); }), { ...none, verdict: 'failed' });
    online = false;
    assert.deepEqual(await lastOf(() => answer('x', { ok: false, status: 404 })), { ...none, verdict: 'offline' });
  });
});

describe('look()', () => {
  test('nothing within a minute of the start of the last check, a check from then on', async () => {
    serveJson(good());
    const u = createUpdates({ build: OWN });
    assert.equal(LOOK_MS, 60_000);
    u.look(); // no check yet
    assert.equal(calls.length, 1);
    await settle();
    mock.timers.tick(59_000);
    u.look();
    assert.equal(calls.length, 1);
    mock.timers.tick(2_000);
    u.look();
    assert.equal(calls.length, 2);
    await settle();
    u.look();
    assert.equal(calls.length, 2);
  });

  test('the minute counts from the start of a check() too, and from an offline one', async () => {
    serveJson(good());
    const u = createUpdates({ build: OWN });
    online = false;
    await u.check();
    online = true;
    u.look();
    assert.equal(calls.length, 0);
    mock.timers.tick(LOOK_MS);
    u.look();
    assert.equal(calls.length, 1);
  });

  test('a clock set back does not hold the check off', async () => {
    serveJson(good());
    const u = createUpdates({ build: OWN });
    await u.check();
    mock.timers.setTime(500_000);
    u.look();
    assert.equal(calls.length, 2);
  });
});

describe('the arguments and the repository\'s own file', () => {
  test('build must be 16 lower-case hex digits', () => {
    for (const build of [undefined, '', 'x', 12, '0123456789ABCDEF']) assert.throws(() => createUpdates({ build }), /createUpdates: build/);
    assert.throws(() => createUpdates(), /createUpdates: build/);
  });

  test('version.json is well-formed and gives `same` against src/version.js', async () => {
    const text = fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8');
    assert.equal(JSON.parse(text).version, ownVersion);
    serve(() => answer(text));
    assert.equal(await createUpdates({ build: ownBuild }).check(), 'same');
  });
});
