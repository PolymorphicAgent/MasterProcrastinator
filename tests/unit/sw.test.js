// sw.js (v1.7.1, brief items 1 and 2), run as a service worker would run it: its source in a vm context with fakes for `caches`,
// `fetch`, `registration`, `skipWaiting` and BroadcastChannel, and Node's own URL, Response, Headers, TextDecoder and crypto.
// The block between the markers is replaced by a small list the test makes, so no test depends on the committed one (a
// placeholder until Finalize). index.html is the repository's own, for the beacon's cases. The block's format itself
// (server/lib/swblock.mjs) is at the end.

import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import vm from 'node:vm';
import { NEWAPP_CSP, securityHeaders } from '../../server/lib/headers.mjs';
import { BEACON_FORMS, BLOCK_END, BLOCK_START, PLACEHOLDER_BLOCK, findBlock, parseBlock, renderBlock } from '../../server/lib/swblock.mjs';
import { APP_PAGE, REPO_ROOT } from '../helpers/paths.js';
import { stripComments } from '../helpers/js-code.js';

const unhandled = [];
const spy = (reason) => unhandled.push(reason);
before(() => process.on('unhandledRejection', spy));
after(() => process.off('unhandledRejection', spy));

const SOURCE = fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8');
const INDEX = fs.readFileSync(path.join(REPO_ROOT, APP_PAGE));
const ORIGIN = 'http://127.0.0.1:5000';
const BUILD = 'abcdef0123456789';
const NAME = `mp-1.2.3-${BUILD}`;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** Objects made in the vm context have its prototypes; a copy made here compares with deepStrictEqual. */
const plain = (value) => JSON.parse(JSON.stringify(value));

const FILES = {
  'index.html': INDEX,
  'ABOUT.md': Buffer.from('# about\n'),
  'src/main.js': Buffer.from('export {};\n'),
  'src/version.js': Buffer.from("export const build = 'x';\n"),
};

const SERVER_HEADERS = {
  'content-type': 'text/plain; charset=utf-8',
  'content-security-policy': NEWAPP_CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=()',
  'content-encoding': 'gzip',
  'content-length': '7',
  vary: 'Accept-Encoding',
  'cache-control': 'no-cache',
  etag: '"abc"',
};

const stamped = (files = FILES) => {
  const block = renderBlock({ version: '1.2.3', build: BUILD, cache: NAME, files: Object.entries(files).map(([url, bytes]) => ({ url, sha256: sha(bytes) })) });
  const found = findBlock(SOURCE);
  return SOURCE.slice(0, found.start) + block + SOURCE.slice(found.end);
};

/**
 * A worker over fake storage and network. `deliver` changes what the server answers for one path: { bytes, ok, type, headers },
 * or an Error to reject with. `putFails(url)` makes a put throw. `caches` of `seeded` are there before anything runs.
 */
function load({ source = stamped(), deliver = {}, putFails = () => false, seeded = {}, newer = {}, matchFails = false } = {}) {
  const store = new Map(Object.entries(seeded).map(([name, urls]) => [name, new Map(urls.map((u) => [u, { body: Buffer.from('old') }]))]));
  const log = { fetches: [], opened: [], deleted: [], skipWaiting: 0, channel: [], closed: 0, network: [] };
  const listeners = {};
  const caches = {
    has: async (name) => store.has(name),
    open: async (name) => {
      log.opened.push(name);
      if (!store.has(name)) store.set(name, new Map());
      const entries = store.get(name);
      return {
        put: async (url, response) => {
          if (putFails(url)) throw new Error('quota');
          entries.set(url, { status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
        },
      };
    },
    delete: async (name) => {
      log.deleted.push(name);
      return store.delete(name);
    },
    keys: async () => [...store.keys()],
    match: async (url, { cacheName }) => {
      if (matchFails) throw new Error('no such cache');
      const hit = store.get(cacheName)?.get(url);
      return hit ? { from: 'cache', url, ...hit } : undefined;
    },
  };
  const fetch = async (input, options) => {
    if (typeof input !== 'string') {
      log.network.push(input.url);
      return { from: 'network', url: input.url };
    }
    log.fetches.push({ url: input, options });
    const rel = new URL(input).pathname.slice(1);
    const answer = deliver[rel] ?? {};
    if (answer instanceof Error) throw answer;
    const bytes = answer.bytes ?? FILES[rel];
    return {
      ok: answer.ok ?? true,
      type: answer.type ?? 'basic',
      headers: new Headers(answer.headers ?? SERVER_HEADERS),
      arrayBuffer: async () => Uint8Array.from(bytes).buffer,
    };
  };
  class BroadcastChannel {
    constructor(name) {
      this.name = name;
    }

    postMessage(message) {
      log.channel.push({ name: this.name, message: plain(message) });
    }

    close() {
      log.closed += 1;
    }
  }
  const sandbox = {
    URL,
    Response,
    Headers,
    TextDecoder,
    TextEncoder,
    BroadcastChannel,
    crypto: webcrypto,
    caches,
    fetch,
    location: { href: `${ORIGIN}/sw.js`, origin: ORIGIN },
    registration: { installing: null, waiting: null, ...newer },
    skipWaiting: async () => {
      log.skipWaiting += 1;
    },
    addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'sw.js' });

  /** Dispatch a lifecycle or message event; resolves when everything handed to waitUntil has settled. */
  const dispatch = async (type, event = {}) => {
    const waits = [];
    for (const fn of listeners[type] ?? []) fn({ waitUntil: (p) => waits.push(p), ...event });
    await Promise.all(waits);
  };
  /** Dispatch a fetch; resolves to what respondWith was given, or to 'left alone'. */
  const request = async (pathname, { method = 'GET', mode = 'no-cors', origin = ORIGIN } = {}) => {
    let answered = 'left alone';
    for (const fn of listeners.fetch ?? []) {
      fn({ request: { url: `${origin}${pathname}`, method, mode }, respondWith: (p) => { answered = p; } });
    }
    return answered;
  };
  return { sandbox, store, log, listeners, dispatch, install: () => dispatch('install'), request };
}

const stored = (worker, rel) => worker.store.get(NAME)?.get(`${ORIGIN}/${rel}`);

describe('install', () => {
  test('every entry is asked as <url>?b=<build>, fresh, without credentials, refusing a redirect', async () => {
    const w = load();
    await w.install();
    assert.deepEqual(w.log.fetches.map((f) => f.url).sort(), Object.keys(FILES).map((rel) => `${ORIGIN}/${rel}?b=${BUILD}`).sort());
    for (const { options } of w.log.fetches) assert.deepEqual(plain(options), { cache: 'reload', credentials: 'omit', redirect: 'error' });
  });

  test("each file is stored under its URL without the query, as a new 200 response of the checked bytes, in the block's cache", async () => {
    const w = load();
    await w.install();
    assert.deepEqual([...w.store.keys()], [NAME]);
    assert.deepEqual([...w.store.get(NAME).keys()].sort(), Object.keys(FILES).map((rel) => `${ORIGIN}/${rel}`).sort());
    for (const [rel, bytes] of Object.entries(FILES)) {
      assert.equal(stored(w, rel).status, 200);
      assert.ok(stored(w, rel).body.equals(bytes), rel);
    }
  });

  test('the stored headers are the six, and nothing that is not true of the stored bytes', async () => {
    const w = load();
    await w.install();
    assert.deepEqual(Object.keys(stored(w, 'src/main.js').headers).sort(), [
      'content-security-policy', 'content-type', 'cross-origin-opener-policy', 'permissions-policy', 'referrer-policy', 'x-content-type-options',
    ]);
    assert.equal(stored(w, 'index.html').headers['content-security-policy'], NEWAPP_CSP);
  });

  test('an index.html with a Report-Only policy and no enforced one rejects the install; with both, only the enforced one is kept', async () => {
    const { 'content-security-policy': policy, ...rest } = SERVER_HEADERS;
    const only = load({ deliver: { 'index.html': { headers: { ...rest, 'content-security-policy-report-only': policy } } } });
    await assert.rejects(only.install(), /without its policy/);
    assert.deepEqual(only.log.opened, []);
    const both = load({ deliver: { 'index.html': { headers: { ...SERVER_HEADERS, 'content-security-policy-report-only': "default-src 'none'" } } } });
    await both.install();
    assert.equal(stored(both, 'index.html').headers['content-security-policy'], NEWAPP_CSP);
    assert.equal(stored(both, 'index.html').headers['content-security-policy-report-only'], undefined);
    // a file that is not the page may come with no policy at all
    const other = load({ deliver: { 'src/main.js': { headers: { 'content-type': 'text/javascript' } } } });
    await other.install();
    assert.deepEqual(Object.keys(stored(other, 'src/main.js').headers), ['content-type']);
  });

  const failures = {
    'not ok': { ok: false },
    'not of type basic': { type: 'cors' },
    'a wrong byte': { bytes: Buffer.concat([FILES['src/main.js'], Buffer.from(' ')]) },
    'a request that fails': new Error('offline'),
  };
  for (const [name, answer] of Object.entries(failures)) {
    test(`${name}: the install is rejected and no cache is opened`, async () => {
      const w = load({ deliver: { 'src/main.js': answer }, seeded: { 'mp-other': [`${ORIGIN}/x`] } });
      await assert.rejects(w.install());
      assert.deepEqual(w.log.opened, []);
      assert.deepEqual(w.log.deleted, []);
      assert.deepEqual([...w.store.keys()], ['mp-other']);
    });
  }

  test('a put that fails: the cache this install made is deleted, every other stays', async () => {
    const w = load({ putFails: (url) => url.endsWith('/src/main.js'), seeded: { 'mp-old': [`${ORIGIN}/x`], other: [`${ORIGIN}/y`] } });
    await assert.rejects(w.install(), /quota/);
    assert.deepEqual(w.log.deleted, [NAME]);
    assert.deepEqual([...w.store.keys()], ['mp-old', 'other']);
  });

  test('a failed install with a cache of that name already there leaves it and its entries (a rollback: it is the active worker\'s)', async () => {
    const before = [`${ORIGIN}/index.html`, `${ORIGIN}/kept`];
    const put = load({ putFails: (url) => url.endsWith('/src/main.js'), seeded: { [NAME]: before } });
    await assert.rejects(put.install(), /quota/);
    const check = load({ deliver: { 'src/main.js': failures['a wrong byte'] }, seeded: { [NAME]: before } });
    await assert.rejects(check.install());
    for (const w of [put, check]) {
      assert.deepEqual(w.log.deleted, []);
      assert.ok(w.store.get(NAME).has(`${ORIGIN}/kept`));
    }
  });
});

describe("install: Cloudflare's beacon", () => {
  const TAG = '<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/v123" integrity="sha512-abc" data-cf-beacon=\'{"token":"0123abcd"}\' crossorigin="anonymous"></script>';
  const inject = (tag) => {
    const at = INDEX.lastIndexOf('</body>');
    assert.ok(at > 0, 'index.html has a </body>');
    return Buffer.concat([INDEX.subarray(0, at), Buffer.from(tag), INDEX.subarray(at)]);
  };
  for (const [name, tag] of Object.entries({ 'the tag alone': TAG, 'with the line break after': `${TAG}\n`, 'with the line break before': `\n${TAG}`, 'with a CR LF after': `${TAG}\r\n` })) {
    test(`${name}: taken out of index.html, and what is stored is the stamped file byte for byte`, async () => {
      // index.html holds characters beyond ASCII, so a decoder that is not UTF-8 would not give these bytes back
      assert.ok(INDEX.some((b) => b > 0x7f));
      const w = load({ deliver: { 'index.html': { bytes: inject(tag) } } });
      await w.install();
      assert.ok(stored(w, 'index.html').body.equals(INDEX));
    });
  }

  test('rejected: the tag in another file, the tag and one more byte, two line breaks, another script', async () => {
    const other = load({ deliver: { 'ABOUT.md': { bytes: Buffer.concat([FILES['ABOUT.md'], Buffer.from(TAG)]) } } });
    await assert.rejects(other.install(), /does not match/);
    for (const tag of [`${TAG}x`, `\n${TAG}\n`, TAG.replace('static.cloudflareinsights.com', 'static.cloudflareinsights.com.evil.test'), `${TAG}<script>x()</script>`]) {
      const w = load({ deliver: { 'index.html': { bytes: inject(tag) } } });
      await assert.rejects(w.install(), /does not match/, tag.slice(-20));
      assert.deepEqual(w.log.opened, []);
    }
  });

  test('its beacon rule is server/lib/swblock.mjs\'s', () => {
    assert.deepEqual(plain(load().sandbox.BEACON_FORMS), [...BEACON_FORMS]);
  });
});

describe('fetch', () => {
  const run = async () => {
    const w = load();
    await w.install();
    return w;
  };
  const cached = async (w, pathname, options) => {
    const answer = await w.request(pathname, options);
    assert.notEqual(answer, 'left alone', `${pathname} is answered`);
    return answer;
  };

  test('a navigation ignores the query, and / means index.html: from the cache', async () => {
    const w = await run();
    for (const [pathname, file] of [['/', 'index.html'], ['/?v2', 'index.html'], ['/index.html', 'index.html'], ['/index.html?x', 'index.html'], ['/ABOUT.md?x', 'ABOUT.md']]) {
      const hit = await cached(w, pathname, { mode: 'navigate' });
      assert.equal(hit.from, 'cache', pathname);
      assert.equal(hit.url, `${ORIGIN}/${file}`, pathname);
    }
    assert.deepEqual(w.log.network, []);
  });

  test('a path of the list without a query is answered from the cache', async () => {
    const w = await run();
    for (const pathname of ['/src/main.js', '/ABOUT.md', '/index.html', '/src/version.js']) assert.equal((await cached(w, pathname)).url, `${ORIGIN}${pathname}`);
  });

  test('left alone, with no respondWith: network-only paths, a query, what is not listed, another method, another origin', async () => {
    const w = await run();
    const navigations = ['/version.json', '/sw.js', '/api/health', '/v1', '/v1/', '/v1/index.html', '/v10', '/next.html', '/nope', '/src/', '/real.html'];
    for (const pathname of navigations) assert.equal(await w.request(pathname, { mode: 'navigate' }), 'left alone', `${pathname} (a navigation)`);
    for (const pathname of [...navigations, '/', '/ABOUT.md?x', '/src/main.js?b=1', '/index.html?x']) assert.equal(await w.request(pathname), 'left alone', pathname);
    assert.equal(await w.request('/src/main.js', { method: 'POST' }), 'left alone');
    assert.equal(await w.request('/src/main.js', { method: 'HEAD' }), 'left alone');
    assert.equal(await w.request('/src/main.js', { origin: 'http://localhost:5000' }), 'left alone');
    assert.equal(await w.request('/', { mode: 'navigate', method: 'POST' }), 'left alone');
  });

  test('the network-only paths stay alone even when the list names them', async () => {
    const files = { ...FILES, 'v1/index.html': Buffer.from('v1'), 'version.json': Buffer.from('{}'), 'sw.js': Buffer.from('x'), 'api/x': Buffer.from('x') };
    const w = load({ source: stamped(files) });
    for (const pathname of ['/v1/index.html', '/version.json', '/sw.js', '/api/x']) assert.equal(await w.request(pathname), 'left alone', pathname);
  });

  test('a listed path with no entry, and a cache that fails, go to the network; nothing is cached on the way', async () => {
    const w = await run();
    w.store.get(NAME).delete(`${ORIGIN}/src/main.js`);
    const missed = await cached(w, '/src/main.js');
    assert.equal(missed.from, 'network');
    assert.equal(w.store.get(NAME).has(`${ORIGIN}/src/main.js`), false);
    const broken = load({ matchFails: true });
    assert.equal((await cached(broken, '/src/main.js')).from, 'network');
  });

  test('after its cache was deleted (a retire), a request goes to the network and makes no cache again', async () => {
    const w = await run();
    w.store.delete(NAME);
    assert.equal((await cached(w, '/', { mode: 'navigate' })).from, 'network');
    assert.deepEqual([...w.store.keys()], []);
  });
});

describe('activate', () => {
  const seeded = { 'mp-1.0.0-0000000000000001': [], 'mp-newer': [], [NAME]: [], 'someone-elses': [], 'xmp-': [] };

  test('deletes every other mp- cache, keeps its own and foreign names, then says so on the channel with asked false', async () => {
    const w = load({ seeded });
    await w.dispatch('activate');
    assert.deepEqual([...w.store.keys()], [NAME, 'someone-elses', 'xmp-']);
    assert.deepEqual(w.log.channel, [{ name: 'mp-update', message: { type: 'mp-activated', build: BUILD, asked: false } }]);
    assert.equal(w.log.closed, 1);
  });

  for (const which of ['installing', 'waiting']) {
    test(`with a newer worker ${which} nothing is deleted (the cache could be its own); the channel still hears`, async () => {
      const w = load({ seeded, newer: { [which]: {} } });
      await w.dispatch('activate');
      assert.deepEqual(w.log.deleted, []);
      assert.equal(w.log.channel.length, 1);
    });
  }

  test('asked is true after mp-skip-waiting, which calls skipWaiting', async () => {
    const w = load();
    await w.dispatch('message', { data: { type: 'mp-skip-waiting' } });
    assert.equal(w.log.skipWaiting, 1);
    await w.dispatch('activate');
    assert.equal(w.log.channel[0].message.asked, true);
  });
});

describe('message', () => {
  const port = () => {
    const posted = [];
    return { posted, postMessage: (m) => posted.push(plain(m)) };
  };

  test('mp-build answers its build on the port; anything else does nothing', async () => {
    const w = load();
    const p = port();
    await w.dispatch('message', { data: { type: 'mp-build' }, ports: [p] });
    assert.deepEqual(p.posted, [{ type: 'mp-build', build: BUILD }]);
    for (const data of [null, undefined, 'mp-build', { type: 'mp-other' }, {}]) await w.dispatch('message', { data, ports: [p] });
    await w.dispatch('message', { data: { type: 'mp-build' }, ports: [] });
    assert.equal(p.posted.length, 1);
    assert.equal(w.log.skipWaiting, 0);
  });
});

describe('the placeholder', () => {
  const source = () => {
    const found = findBlock(SOURCE);
    return SOURCE.slice(0, found.start) + PLACEHOLDER_BLOCK + SOURCE.slice(found.end);
  };

  test('an install rejects, every request is left alone, mp-build answers null', async () => {
    const w = load({ source: source() });
    await assert.rejects(w.install(), /never stamped/);
    assert.deepEqual(w.log.fetches, []);
    assert.equal(await w.request('/', { mode: 'navigate' }), 'left alone');
    const posted = [];
    await w.dispatch('message', { data: { type: 'mp-build' }, ports: [{ postMessage: (m) => posted.push(plain(m)) }] });
    assert.deepEqual(posted, [{ type: 'mp-build', build: null }]);
  });
});

describe('the source', () => {
  test('no importScripts, claim, page storage, log or timer', () => {
    const code = stripComments(SOURCE);
    assert.ok(code.includes("addEventListener('install'"), 'the code is read');
    for (const re of [/importScripts/, /\.claim\b/, /localStorage/, /sessionStorage/, /indexedDB/, /\bconsole\b/, /setTimeout|setInterval/]) assert.doesNotMatch(code, re);
  });

  test("HEADERS is the hash of the headers the server sends the app: a changed policy changes sw.js", () => {
    const want = createHash('sha256').update(JSON.stringify([NEWAPP_CSP, securityHeaders({ production: true })])).digest('hex').slice(0, 16);
    assert.equal(load().sandbox.HEADERS, want, `server/lib/headers.mjs changed: set HEADERS in sw.js to '${want}'`);
  });

  test('its block is well formed (the placeholder, or a stamped list) and the whole compiles', () => {
    assert.equal(parseBlock(SOURCE).problem, undefined);
    new vm.Script(SOURCE, { filename: 'sw.js' });
  });

  test('nothing in this file left a rejection unhandled', async () => {
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unhandled, []);
  });
});

// server/lib/swblock.mjs
describe('the block', () => {
  const precache = { version: '1.2.3', build: BUILD, cache: NAME, files: [{ url: 'a.js', sha256: '0'.repeat(64) }, { url: 'b.js', sha256: '1'.repeat(64) }] };

  test('one file a line, and parseBlock reads back what renderBlock wrote, with either line ending', () => {
    const block = renderBlock(precache);
    assert.equal(block.split('\n').length, 2 + 1 + 2 + 1, 'marker, head, two files, close, marker');
    assert.deepEqual(parseBlock(`x\n${block}\ny\n`).precache, precache);
    assert.deepEqual(parseBlock(`x\r\n${block.replaceAll('\n', '\r\n')}\r\ny\r\n`).precache, precache);
    assert.equal(parseBlock(PLACEHOLDER_BLOCK).precache, null);
    assert.equal(PLACEHOLDER_BLOCK, `${BLOCK_START}\nvar PRECACHE = null;\n${BLOCK_END}`);
  });

  test('a missing or repeated marker is a problem, and so is an end before the start', () => {
    const block = renderBlock(precache);
    for (const text of ['', BLOCK_START, BLOCK_END, `${block}\n${BLOCK_START}`, `${BLOCK_END}\n${block}`, `${BLOCK_END}\nvar PRECACHE = null;\n${BLOCK_START}`, `  ${BLOCK_START}\n${BLOCK_END}`]) {
      assert.match(parseBlock(text).problem, /markers/, JSON.stringify(text.slice(0, 40)));
    }
    assert.equal(findBlock(`a comment that names ${BLOCK_START}\n${block}`).problem, undefined, 'only a whole line is a marker');
  });

  test('the block is JSON, never evaluated, and of the right shape', () => {
    const wrap = (statement) => `${BLOCK_START}\n${statement}\n${BLOCK_END}`;
    globalThis.__swblockRan = false;
    for (const statement of [
      'var PRECACHE = (globalThis.__swblockRan = true, null);', 'var PRECACHE = {"version": x};', 'var OTHER = null;', 'var PRECACHE = null',
      'var PRECACHE = {};', 'var PRECACHE = [];', `var PRECACHE = ${JSON.stringify({ ...precache, build: 'zz' })};`,
      `var PRECACHE = ${JSON.stringify({ ...precache, files: [{ url: 'a', sha256: 'short' }] })};`,
    ]) {
      assert.match(parseBlock(wrap(statement)).problem, /format/, statement);
    }
    assert.equal(globalThis.__swblockRan, false);
    delete globalThis.__swblockRan;
  });
});
