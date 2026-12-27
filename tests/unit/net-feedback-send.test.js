// src/net/feedback-send.js (v1.9.1, the brief's item 5), in Node with `fetch`, `navigator` and the timers faked: the request and its body, every status and its
// `why`, the Retry-After, a 201 without an id, the deadline (before the headers and during the body), offline, and the wait in words. Never a rejection, no
// timer left.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): a status in the wrong row, `ok` for any 2xx, a 201
// without an id read as sent, a body that is not JSON read as `unsure`, a deadline that ends before the body, no `clearTimeout`, `offline` still sent, an option
// of the request left out, the report spread into the body, the hidden field's text sent, a `wait` for another status than 429, and minutes rounded down.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { DEADLINE_MS, sendReport, waitText } from '../../src/net/feedback-send.js';

const realFetch = globalThis.fetch;
const navigatorOf = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
let online;
let calls;

const REPORT = Object.freeze({ kind: 'problem', text: 'broke', steps: 'press it', email: 'me@example.test', details: Object.freeze({ build: '1.9.1', errors: [] }) });
const ENVELOPE = Object.freeze({ website: '', elapsed: 12.3 });

const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
/** A Response with a body and headers; `text()` can be a promise of its own. */
const answer = (status, body = '', headers = {}) => ({
  status, ok: status >= 200 && status < 300, headers: new Headers(headers), text: async () => body,
});
const OK = () => answer(201, JSON.stringify({ ok: true, id: 'r_1' }));
const serve = (make) => {
  globalThis.fetch = async (url, options) => {
    calls.push([url, options]);
    return make(url, options);
  };
};

/** How many timers are waiting: counted through setTimeout and clearTimeout. */
let pending;
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  pending = new Set();
  const set = globalThis.setTimeout;
  const clear = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => { const id = set(() => { pending.delete(id); fn(); }, ms); pending.add(id); return id; };
  globalThis.clearTimeout = (id) => { pending.delete(id); clear(id); };
  calls = [];
  online = true;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return online; } } });
});
afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = realFetch;
  Object.defineProperty(globalThis, 'navigator', navigatorOf);
});

describe('the request', () => {
  test('one POST of the site\'s own route, with its options, and a body of the report\'s five fields and the envelope', async () => {
    serve(OK);
    assert.deepEqual(await sendReport(REPORT, ENVELOPE), { sent: true });
    assert.equal(calls.length, 1);
    const [url, options] = calls[0];
    assert.equal(url, '/api/feedback');
    assert.deepEqual(Object.keys(options).sort(), ['body', 'cache', 'credentials', 'headers', 'method', 'redirect', 'signal']);
    assert.deepEqual([options.method, options.cache, options.credentials, options.redirect], ['POST', 'no-store', 'omit', 'error']);
    assert.deepEqual(options.headers, { 'Content-Type': 'application/json' });
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.body, JSON.stringify({
      v: 1, kind: 'problem', text: 'broke', steps: 'press it', email: 'me@example.test', details: { build: '1.9.1', errors: [] }, website: '', elapsed: 12.3,
    }));
    assert.deepEqual(Object.keys(JSON.parse(options.body)), ['v', 'kind', 'text', 'steps', 'email', 'details', 'website', 'elapsed']);
    assert.equal(pending.size, 0);
  });

  test('nothing but the report\'s own five fields goes; the hidden field goes as `filled`, never as its text', async () => {
    serve(OK);
    await sendReport({ ...REPORT, extra: 'no', app: 'mp' }, { website: 'my own secret', elapsed: 4 });
    const body = JSON.parse(calls[0][1].body);
    assert.deepEqual(Object.keys(body), ['v', 'kind', 'text', 'steps', 'email', 'details', 'website', 'elapsed']);
    assert.equal(body.website, 'filled');
    assert.doesNotMatch(calls[0][1].body, /secret|extra|"app"/);
  });

  test('offline: no request at all', async () => {
    online = false;
    serve(OK);
    assert.deepEqual(await sendReport(REPORT, ENVELOPE), { sent: false, why: 'offline', wait: 0 });
    assert.equal(calls.length, 0);
    assert.equal(pending.size, 0);
  });
});

describe('the answer', () => {
  const answerTo = async (make) => {
    serve(make);
    const result = await sendReport(REPORT, ENVELOPE);
    assert.equal(pending.size, 0, 'no timer left');
    assert.equal(calls.length, 1, 'one request');
    calls.length = 0;
    return result;
  };
  const not = (why, wait = 0) => ({ sent: false, why, wait });

  test('each status has its why, and only a 201 with an id is sent', async () => {
    const rows = [
      [404, 'off'], [405, 'off'], [429, 'limit'], [503, 'undelivered'], [504, 'unsure'], [400, 'refused'], [403, 'refused'], [413, 'refused'], [415, 'refused'],
      [200, 'unsure'], [202, 'unsure'], [301, 'unsure'], [401, 'unsure'], [409, 'unsure'], [500, 'unsure'], [502, 'unsure'], [520, 'unsure'],
    ];
    for (const [status, why] of rows) {
      assert.deepEqual(await answerTo(() => answer(status, JSON.stringify({ ok: true, id: 'r_1' }))), not(why), String(status));
    }
    assert.deepEqual(await answerTo(OK), { sent: true });
  });

  test('a 201 without an id, or with a body that is not JSON, is `undelivered`', async () => {
    for (const body of ['{"ok":true}', '{}', '{"id":""}', '{"id":5}', '{"id":null}', '{"id":["a"]}', 'null', '"r_1"', '[]', '', '<!DOCTYPE html>', '{"ok":true,"id":']) {
      assert.deepEqual(await answerTo(() => answer(201, body)), not('undelivered'), body);
    }
  });

  test('429: `wait` is the Retry-After in seconds; 0 without a readable one; capped', async () => {
    const rows = [['120', 120], ['1', 1], ['86400', 86_400], ['999999', 86_400], ['-1', 0], ['1.5', 0], ['1e3', 0], ['Wed, 21 Oct 2026 07:28:00 GMT', 0], ['', 0], ['9999999', 0]];
    for (const [header, wait] of rows) {
      assert.deepEqual(await answerTo(() => answer(429, '', { 'Retry-After': header })), not('limit', wait), header);
    }
    assert.deepEqual(await answerTo(() => answer(429)), not('limit', 0));
    assert.deepEqual(await answerTo(() => answer(503, '', { 'Retry-After': '30' })), not('undelivered'), 'only a limit has a wait');
  });

  test('a rejected request, a lost body and a `fetch` that throws are `unsure`, never a rejection', async () => {
    assert.deepEqual(await answerTo(() => { throw new TypeError('network'); }), not('unsure'));
    assert.deepEqual(await answerTo(() => ({ status: 201, headers: new Headers(), text: async () => { throw new TypeError('cut off'); } })), not('unsure'));
    globalThis.fetch = () => { throw new TypeError('no'); };
    assert.deepEqual(await sendReport(REPORT, ENVELOPE), not('unsure'));
    assert.equal(pending.size, 0);
  });

  test('a report that is none never rejects', async () => {
    serve(OK);
    assert.deepEqual(await sendReport(null, ENVELOPE), not('unsure'));
    assert.equal(calls.length, 0);
  });
});

describe('the deadline', () => {
  /** A `fetch` that never answers until its signal aborts, then rejects as a browser does. */
  const held = (signal) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))); });
  const startSend = () => {
    const state = { result: null };
    sendReport(REPORT, ENVELOPE).then((r) => { state.result = r; });
    return state;
  };
  const expectEndsAt = async (state) => {
    await settle();
    mock.timers.tick(DEADLINE_MS - 1);
    await settle();
    assert.equal(state.result, null, 'not before the deadline');
    mock.timers.tick(1);
    await settle();
    assert.deepEqual(state.result, { sent: false, why: 'unsure', wait: 0 });
    assert.equal(pending.size, 0);
  };

  test('it is 12 seconds, before the headers', async () => {
    assert.equal(DEADLINE_MS, 12_000);
    serve((url, { signal }) => held(signal));
    await expectEndsAt(startSend());
  });

  test('over the body too: headers at once, then silence', async () => {
    serve((url, { signal }) => ({ status: 201, headers: new Headers(), text: () => held(signal) }));
    await expectEndsAt(startSend());
  });
});

describe('a wait in words', () => {
  test('minutes, rounded up and at least one; hours from 90 minutes on', () => {
    const rows = [
      [0, '1 minute'], [1, '1 minute'], [60, '1 minute'], [61, '2 minutes'], [600, '10 minutes'], [89 * 60, '89 minutes'], [89 * 60 + 1, '2 hours'],
      [90 * 60, '2 hours'], [120 * 60, '2 hours'], [120 * 60 + 1, '3 hours'], [86_400, '24 hours'], [NaN, '1 minute'],
    ];
    for (const [seconds, words] of rows) assert.equal(waitText(seconds), words, String(seconds));
  });
});
