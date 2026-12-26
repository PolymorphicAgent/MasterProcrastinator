// Sending a reminder (v1.8.1, item 4): server/lib/ntfy.mjs against a fake ntfy on 127.0.0.1 or a fake fetch. Nothing here
// reaches another host, and the deadline runs on a fake clock.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEADLINE_MS, MAX_MESSAGE_BYTES, TEST_WORDS, createNtfy, parseNtfy, wordsFor } from '../../server/lib/ntfy.mjs';
import { fakeNtfy, fakeTime } from './reminders.helpers.js';

const TOPIC = 'topic-MARKTOPIC-0123456789';
const TITLE = 'MARKTITLE buy milk \u{1F95B}';
const TOKEN = 'tk_MARKTOKEN123';

const settingsOf = (env) => {
  const parsed = parseNtfy(env);
  assert.ok(parsed.ok, parsed.reason);
  return parsed.settings;
};

/** A sender to a fake ntfy, on a fake clock. */
async function setup(t, env = {}) {
  const fake = await fakeNtfy(t);
  const time = fakeTime();
  const ntfy = createNtfy({ settings: settingsOf({ NTFY_SERVER: fake.url, ...env }), fetch, timers: time.timers });
  const send = (signal) => ntfy.send({ topic: TOPIC, message: TITLE }, signal);
  return { fake, time, ntfy, send };
}

/** A sender whose fetch is the test's. */
function withFetch(fetchFn, env = { NTFY_SERVER: 'http://127.0.0.1:9' }) {
  const time = fakeTime();
  const ntfy = createNtfy({ settings: settingsOf(env), fetch: fetchFn, timers: time.timers });
  return { time, send: (signal) => ntfy.send({ topic: TOPIC, message: TITLE }, signal) };
}

const result = (ok, retry, reason, status, retryAfter = null) => ({ ok, retry, reason, status, retryAfter });
const OK = result(true, false, null, 200);
const NETWORK = result(false, true, 'network', null);

describe('the request', () => {
  test('one POST of the JSON to the root, with no click and no Authorization when unset', async (t) => {
    const { fake, send, time } = await setup(t);
    assert.deepEqual(await send(), OK);
    assert.equal(fake.requests.length, 1);
    const [got] = fake.requests;
    assert.equal(got.method, 'POST');
    assert.equal(got.path, '/');
    assert.equal(got.headers['content-type'], 'application/json');
    assert.equal(got.headers.authorization, undefined);
    assert.deepEqual(JSON.parse(got.body), { topic: TOPIC, title: 'Master Procrastinator', message: TITLE, tags: ['alarm_clock'] });
    assert.deepEqual(time.pending(), [], 'the deadline is cleared');
  });

  test('with PUBLIC_URL the JSON has click, with NTFY_TOKEN the header has the token', async (t) => {
    const { fake, send } = await setup(t, { NTFY_TOKEN: TOKEN, PUBLIC_URL: 'https://todo.example/app' });
    assert.deepEqual(await send(), OK);
    const [got] = fake.requests;
    assert.equal(got.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(JSON.parse(got.body).click, 'https://todo.example/app');
    assert.ok(!got.body.includes(TOKEN), 'the token is in no body');
  });

  test('only two headers are set, no redirect is followed, and the title and topic are in no header or URL', async () => {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return new Response('', { status: 200 });
    };
    await withFetch(fetchFn, { NTFY_SERVER: 'http://127.0.0.1:9', NTFY_TOKEN: TOKEN }).send();
    const [{ url, init }] = calls;
    assert.equal(url, 'http://127.0.0.1:9/');
    assert.deepEqual(init.headers, { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` });
    assert.equal(init.redirect, 'manual');
    assert.deepEqual(Object.keys(init).sort(), ['body', 'headers', 'method', 'redirect', 'signal']);
  });

  test('a title and a topic are in no header and no path', async (t) => {
    const { fake, send } = await setup(t, { NTFY_TOKEN: TOKEN, PUBLIC_URL: 'https://todo.example' });
    await send();
    const [got] = fake.requests;
    const outside = `${got.path}\n${JSON.stringify(got.headers)}`;
    assert.ok(!outside.includes('MARKTITLE') && !outside.includes('MARKTOPIC'), outside);
    assert.ok(got.body.includes('MARKTITLE') && got.body.includes('MARKTOPIC'));
  });

  test('without NTFY_SERVER the address is https://ntfy.sh (a fake fetch: nothing is sent)', async () => {
    const urls = [];
    const fetchFn = async (url) => {
      urls.push(url);
      return new Response('', { status: 200 });
    };
    await withFetch(fetchFn, {}).send();
    await withFetch(fetchFn, { NTFY_SERVER: '' }).send();
    assert.deepEqual(urls, ['https://ntfy.sh/', 'https://ntfy.sh/']);
  });
});

describe('the answer', () => {
  const rows = [
    [[200, 201, 204], (status) => result(true, false, null, status)],
    [[429], (status) => result(false, true, 'busy', status)],
    [[500, 502, 503, 599], (status) => result(false, true, 'server', status)],
    [[400, 401, 403, 404, 413, 418], (status) => result(false, false, 'rejected', status)],
  ];
  for (const [statuses, expected] of rows) {
    test(`${statuses.join(', ')}`, async (t) => {
      const { fake, send } = await setup(t);
      for (const status of statuses) {
        fake.script({ status });
        assert.deepEqual(await send(), expected(status), String(status));
      }
      assert.equal(fake.requests.length, statuses.length, 'one try each');
    });
  }

  test('a redirect is rejected for good and not followed', async (t) => {
    const elsewhere = await fakeNtfy(t);
    const { fake, send } = await setup(t, { NTFY_TOKEN: TOKEN });
    for (const status of [301, 302, 303, 307, 308]) {
      fake.script({ status, headers: { Location: `${elsewhere.url}/other` } });
      assert.deepEqual(await send(), result(false, false, 'rejected', status), String(status));
    }
    assert.equal(elsewhere.requests.length, 0);
    assert.equal(fake.requests.length, 5);
  });

  test('a cut connection is a network error', async (t) => {
    const { fake, send, time } = await setup(t);
    fake.script({ destroy: true });
    assert.deepEqual(await send(), NETWORK);
    assert.equal(fake.requests.length, 1);
    assert.deepEqual(time.pending(), []);
  });

  test('no answer for 10 s is a network error, and not a millisecond before', async (t) => {
    const { fake, send, time } = await setup(t);
    fake.script({ hold: true });
    let got = null;
    const sent = send().then((value) => (got = value));
    await fake.next(1);
    assert.equal(DEADLINE_MS, 10_000);
    assert.deepEqual(time.pending(), [10_000]);
    await time.advance(9999, { open: true });
    assert.equal(got, null);
    await time.advance(1, { open: true });
    assert.deepEqual(await sent, NETWORK);
  });

  test("the caller's signal ends the POST; one that is aborted already sends nothing", async (t) => {
    const { fake, send, time } = await setup(t);
    fake.script({ hold: true });
    const controller = new AbortController();
    const sent = send(controller.signal);
    await fake.next(1);
    controller.abort();
    assert.deepEqual(await sent, NETWORK);
    assert.deepEqual(time.pending(), []);
    assert.deepEqual(await send(controller.signal), NETWORK);
    assert.equal(fake.requests.length, 1);
  });

  test('Retry-After is read in whole seconds only, and only for a try that is repeated', async (t) => {
    const { fake, send } = await setup(t);
    const rows = [
      [429, '120', 120],
      [503, '7', 7],
      [429, '0', 0],
      [429, '999999999999999999999999', Number.MAX_SAFE_INTEGER],
      [429, 'Sat, 26 Dec 2026 13:00:00 GMT', null],
      [429, 'soon', null],
      [429, '1.5', null],
      [429, '-3', null],
      [429, '', null],
      [403, '120', null],
      [200, '120', null],
    ];
    for (const [status, header, seconds] of rows) {
      fake.script({ status, headers: { 'Retry-After': header } });
      assert.equal((await send()).retryAfter, seconds, `${status} ${header}`);
    }
  });

  test("the answer's body is cancelled unread", async () => {
    let cancelled = 0;
    let read = 0;
    const body = {
      cancel: async () => {
        cancelled += 1;
        // A failed cancel changes nothing, and is no unhandled rejection.
        throw new Error('cancel failed');
      },
    };
    const fetchFn = async () => ({
      status: 200,
      headers: new Headers(),
      body,
      text: async () => (read += 1),
      json: async () => (read += 1),
    });
    assert.deepEqual(await withFetch(fetchFn).send(), OK);
    assert.deepEqual([cancelled, read], [1, 0]);
  });

  test("no result holds the answer's body or an error's message", async (t) => {
    const { fake, send } = await setup(t, { NTFY_TOKEN: TOKEN });
    fake.script({ status: 403, body: 'MARKBODY' }, { status: 500, body: 'MARKBODY' });
    const results = [await send(), await send()];
    const failing = [
      () => Promise.reject(new TypeError(`MARKERROR ${TOKEN}`)),
      () => {
        throw new TypeError(`MARKERROR ${TOKEN}`);
      },
    ];
    for (const fetchFn of failing) results.push(await withFetch(fetchFn).send());
    assert.deepEqual(results, [result(false, false, 'rejected', 403), result(false, true, 'server', 500), NETWORK, NETWORK]);
    assert.doesNotMatch(JSON.stringify(results), /MARK/);
  });
});

describe('the settings', () => {
  const NOT = (name) => `${name} is not an http or https address`;
  const PATH = "NTFY_SERVER must be the server's address without a topic or path";
  const badAddresses = [
    'MARKHOST.example',
    '//MARKHOST.example',
    'http:MARKHOST.example',
    'ftp://MARKHOST.example',
    'file:///MARK',
    'http://',
    'http://MARK host',
    'http://MARKUSER@127.0.0.1',
    'http://:MARKPASSWORD@127.0.0.1',
    'http://127.0.0.1/?MARK=1',
    'http://127.0.0.1/?',
    'http://127.0.0.1/#MARK',
    'http://127.0.0.1#',
  ];

  test('the address with and without a final slash, and nothing set at all', () => {
    for (const text of ['http://127.0.0.1:1', 'http://127.0.0.1:1/']) {
      assert.deepEqual(parseNtfy({ NTFY_SERVER: text }), { ok: true, settings: { server: 'http://127.0.0.1:1/', click: null, token: null } });
    }
    assert.equal(settingsOf({ NTFY_SERVER: 'HTTPS://Ntfy.Example' }).server, 'https://ntfy.example/');
    const empty = settingsOf({ NTFY_SERVER: '', PUBLIC_URL: '', NTFY_TOKEN: '' });
    assert.deepEqual([empty.click, empty.token], [null, null]);
  });

  test('NTFY_SERVER with a topic or a path is refused', () => {
    for (const path of ['/mytopic', '/mytopic/', '/a/b', '//']) {
      assert.deepEqual(parseNtfy({ NTFY_SERVER: `http://127.0.0.1:1${path}` }), { ok: false, reason: PATH }, path);
    }
  });

  test('NTFY_SERVER and PUBLIC_URL that are no plain http address are refused, without the value', () => {
    for (const name of ['NTFY_SERVER', 'PUBLIC_URL']) {
      for (const text of badAddresses) {
        assert.deepEqual(parseNtfy({ [name]: text }), { ok: false, reason: NOT(name) }, `${name}=${text}`);
      }
    }
  });

  test('PUBLIC_URL may have a path', () => {
    assert.equal(settingsOf({ PUBLIC_URL: 'https://todo.example/app/' }).click, 'https://todo.example/app/');
    assert.equal(settingsOf({ PUBLIC_URL: 'http://127.0.0.1:8/a/b' }).click, 'http://127.0.0.1:8/a/b');
  });

  test('NTFY_TOKEN is 1 to 256 visible ASCII characters', () => {
    for (const token of ['!', '~', 'tk_abc123', 'x'.repeat(256)]) assert.equal(settingsOf({ NTFY_TOKEN: token }).token, token);
    for (const token of ['x'.repeat(257), 'MARK token', ' MARK', 'MARK\n', 'MARK\r\nX-Other: 1', 'MARK\u007F', 'MARK\u00E9']) {
      assert.deepEqual(parseNtfy({ NTFY_TOKEN: token }), { ok: false, reason: 'NTFY_TOKEN is not a token' }, JSON.stringify(token));
    }
  });

  test('the first problem is the reason: the server, then PUBLIC_URL, then the token', () => {
    const env = { NTFY_SERVER: 'x', PUBLIC_URL: 'y', NTFY_TOKEN: 'a b' };
    assert.equal(parseNtfy(env).reason, NOT('NTFY_SERVER'));
    assert.equal(parseNtfy({ ...env, NTFY_SERVER: '' }).reason, NOT('PUBLIC_URL'));
    assert.equal(parseNtfy({ NTFY_TOKEN: 'a b' }).reason, 'NTFY_TOKEN is not a token');
  });
});

describe('the words', () => {
  const titled = (...titles) => titles.map((title, i) => (title === null ? { rid: `r${i}`, fireAt: 0 } : { rid: `r${i}`, fireAt: 0, title }));
  const bytes = (text) => Buffer.byteLength(text, 'utf8');

  test('one reminder is its title, or says that an item is due', () => {
    assert.equal(wordsFor(titled('Buy milk')), 'Buy milk');
    assert.equal(wordsFor(titled(null)), 'An item is due');
    assert.equal(wordsFor(titled('Buy milk'), { late: true }), 'Buy milk (late)');
    assert.equal(wordsFor(titled(null), { late: true }), 'An item is due (late)');
    assert.equal(TEST_WORDS, 'This is a test notification');
  });

  test('several are their number, then each title there is', () => {
    assert.equal(wordsFor(titled('a', 'b', 'c')), '3 items are due\na\nb\nc');
    assert.equal(wordsFor(titled(null, 'b', null)), '3 items are due\nb');
    assert.equal(wordsFor(titled(null, null)), '2 items are due');
    assert.equal(wordsFor(titled('a', 'b'), { late: true }), '2 items are due (late)\na\nb');
  });

  test('1,000 titles: whole lines within 3,500 bytes, then the number of titles left out', () => {
    for (const [late, width] of [[false, 1], [true, 7], [false, 40], [true, 120]]) {
      // Two bytes a letter, so characters and bytes differ.
      const titles = Array.from({ length: 1000 }, (_, i) => `${i} ${'\u00E9'.repeat(width)}`);
      const reminders = titled(...titles, null, null);
      const words = wordsFor(reminders, { late });
      const [first, ...lines] = words.split('\n');
      const more = lines.pop();
      assert.equal(first, `1002 items are due${late ? ' (late)' : ''}`);
      assert.deepEqual(lines, titles.slice(0, lines.length), 'whole titles, in order');
      assert.equal(more, `and ${1000 - lines.length} more`);
      assert.ok(bytes(words) <= MAX_MESSAGE_BYTES, `${bytes(words)} bytes`);
      // One more title would not have fitted.
      const longer = [first, ...titles.slice(0, lines.length + 1), `and ${999 - lines.length} more`].join('\n');
      assert.ok(bytes(longer) > 3500, `room was left: ${bytes(longer)} bytes`);
    }
  });

  test('exactly 3,500 bytes are whole; one more byte leaves a title out', () => {
    const first = '2 items are due';
    const a = 'a'.repeat(1000);
    const b = 'b'.repeat(3500 - bytes(`${first}\n${a}\n`));
    const fits = wordsFor(titled(a, b));
    assert.equal(bytes(fits), 3500);
    assert.equal(fits, `${first}\n${a}\n${b}`);
    assert.equal(wordsFor(titled(a, `${b}b`)), `${first}\n${a}\nand 1 more`);
  });

  test('the last line has its room even when the titles before it fill the message', () => {
    const first = '3 items are due';
    // With "a", 3,495 bytes: "and 2 more" would not fit after it.
    const a = 'a'.repeat(3495 - bytes(`${first}\n`));
    assert.equal(wordsFor(titled(a, 'bbbbbbbbbb', 'c')), `${first}\nand 3 more`);
  });
});
