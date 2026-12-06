// The console guard itself (tests/helpers/guard.js), against a fake browser context: it must fail on what it claims to
// fail on, pass what it claims to pass, and an allowance must silence only its own match.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, test } from 'node:test';
import { GLOBAL_ALLOW, PROBLEM_KINDS, VIOLATION_PREFIX, afterEachAction, allowOriginForTest, createGuard, describeViolation, originOf, originsForTest } from '../helpers/guard.js';

const ORIGIN = 'http://127.0.0.1:5000'; // the page's own origin in these tests

/** Just enough of a Playwright BrowserContext: `on`, `pages`, and a way to emit. Pages are fakes with `on('websocket')`. */
function fakeContext(existingPages = []) {
  const ee = new EventEmitter();
  const pages = existingPages.map(() => new EventEmitter());
  return {
    pages: () => pages,
    on: (event, fn) => ee.on(event, fn),
    openPage: () => {
      const page = new EventEmitter();
      ee.emit('page', page);
      return page;
    },
    websocket: (page, url) => page.emit('websocket', { url: () => url }),
    console: (type, text) => ee.emit('console', { type: () => type, text: () => text }),
    weberror: (name, message) => ee.emit('weberror', { error: () => ({ name, message }) }),
    request: (url) => ee.emit('request', { url: () => url }),
  };
}

/** The console line the guard's init script writes for a securitypolicyviolation event. */
function violationLine(v) {
  return VIOLATION_PREFIX + JSON.stringify(v);
}

function run(options, feed) {
  const ctx = fakeContext();
  const g = createGuard({ origin: ORIGIN, ...options }).attach(ctx);
  feed(ctx);
  return g;
}

describe('the guard fails on what it should', () => {
  test('a console error', () => {
    const g = run({}, (c) => c.console('error', 'Failed to load resource: the server responded with a status of 404'));
    assert.equal(g.problems().length, 1);
    assert.throws(() => g.assertClean(), /Console guard: 1 problem/);
    assert.throws(() => g.assertClean(), /console\.error: Failed to load resource/);
  });

  test('a page error', () => {
    const g = run({}, (c) => c.weberror('TypeError', "Cannot read properties of null (reading 'setSize')"));
    assert.throws(() => g.assertClean(), /page error: TypeError: Cannot read properties of null/);
  });

  test('a request to an unlisted host (http, https and websockets)', () => {
    for (const url of ['https://evil.example/x.js', 'http://example.com/', 'wss://tracker.example/socket', 'https://cdn.jsdelivr.net.evil.example/a.js', 'https://notcdn.jsdelivr.net/a.js']) {
      const g = run({}, (c) => c.request(url));
      assert.throws(() => g.assertClean(), /request: /, url);
    }
  });

  // v1.1.1: classic loads nothing from the network, so the hosts it used to load from are foreign like any other.
  test('a request to a CDN host that classic used to load from (v1.1.1: no host is allowed any more)', () => {
    for (const url of [
      'https://cdn.jsdelivr.net/',
      'https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js',
      'https://fonts.googleapis.com/css2?family=Inter',
      'https://fonts.gstatic.com/s/inter/x.woff2',
      'wss://cdn.jsdelivr.net/socket',
    ]) {
      const g = run({}, (c) => c.request(url));
      assert.throws(() => g.assertClean(), /request: /, url);
      assert.equal(g.problems()[0].text, url);
    }
  });

  test('a request to another port on the local host, or to localhost when the page is on 127.0.0.1', () => {
    for (const url of ['http://127.0.0.1:5001/', 'http://localhost:5000/', 'https://127.0.0.1:5000/', 'http://[::1]:5000/', 'http://127.0.0.1/']) {
      const g = run({}, (c) => c.request(url));
      assert.throws(() => g.assertClean(), /request: /, url);
    }
  });

  test('a guard without the page origin allows no local request at all', () => {
    const saved = process.env.MP_PORT;
    delete process.env.MP_PORT;
    try {
      const g = run({ origin: undefined }, (c) => c.request('http://127.0.0.1:5000/'));
      assert.throws(() => g.assertClean(), /request: /);
    } finally {
      if (saved !== undefined) process.env.MP_PORT = saved;
    }
  });

  test('a WebSocket to an unlisted host or another local port, on a page that exists and on one opened later', () => {
    const ctx = fakeContext([0]);
    const g = createGuard({ origin: ORIGIN }).attach(ctx);
    ctx.websocket(ctx.pages()[0], 'wss://tracker.example/socket');
    const later = ctx.openPage();
    ctx.websocket(later, 'ws://127.0.0.1:5001/live');
    ctx.websocket(later, 'ws://127.0.0.1:5000/own'); // the page's own origin: fine
    assert.deepEqual(g.problems().map((p) => p.text), ['wss://tracker.example/socket', 'ws://127.0.0.1:5001/live']);
  });

  test('a securitypolicyviolation (reported by the init script) in any frame or popup', () => {
    const g = run({}, (c) => c.console('error', violationLine({ directive: 'script-src-elem', blocked: 'inline', document: 'http://127.0.0.1:5000/', disposition: 'enforce', sample: 'window.x=1' })));
    assert.equal(g.problems().length, 1);
    assert.equal(g.problems()[0].kind, 'csp violation');
    assert.throws(() => g.assertClean(), (e) => e.message.includes('csp violation: CSP violation: script-src-elem blocked inline (document http://127.0.0.1:5000/, enforce, sample "window.x=1")'));
  });

  test('a violation line counts whatever the console type is (Firefox and WebKit may type it differently), and a report-only one counts too', () => {
    for (const type of ['error', 'log', 'warning']) {
      const g = run({}, (c) => c.console(type, violationLine({ directive: 'img-src', blocked: 'https://evil.example/p.png', document: 'http://127.0.0.1:5000/', disposition: 'report' })));
      assert.deepEqual(g.problems().map((p) => p.kind), ['csp violation'], type);
    }
  });

  test('a violation line that is not valid JSON is still a problem, and the raw line is not reported twice', () => {
    const g = run({}, (c) => c.console('error', VIOLATION_PREFIX + '{not json'));
    assert.deepEqual(g.problems().map((p) => p.kind), ['csp violation']);
    assert.equal(g.problems()[0].text, 'CSP violation: {not json');
  });

  test('and says everything that went wrong, not only the first problem', () => {
    const g = run({}, (c) => {
      c.console('error', 'one');
      c.weberror('Error', 'two');
      c.request('https://evil.example/');
    });
    assert.equal(g.problems().length, 3);
    assert.throws(() => g.assertClean(), /3 problem/);
  });
});

describe('the guard passes what it should', () => {
  test('an empty page, and logs, warnings and info', () => {
    const g = run({}, (c) => {
      c.console('log', 'hello');
      c.console('warning', 'WebGL unavailable; background particles disabled.');
      c.console('info', 'x');
      c.console('debug', 'x');
    });
    g.assertClean();
  });

  test('requests to the own origin, and data:, blob: and about: URLs', () => {
    const g = run({}, (c) => {
      for (const url of [
        'http://127.0.0.1:5000/js/app.js',
        'ws://127.0.0.1:5000/live',
        'data:text/plain,hello',
        'blob:http://127.0.0.1:5000/abc',
        'about:blank',
        'chrome-error://chromewebdata/',
      ]) {
        c.request(url);
      }
    });
    g.assertClean();
  });

  test("headless Chromium's GPU performance warning is allowed everywhere, with a reason", () => {
    assert.ok(GLOBAL_ALLOW.length >= 1);
    for (const a of GLOBAL_ALLOW) assert.ok(a.reason.length > 10);
    const g = run({}, (c) => c.console('error', '[.WebGL-0x1234] GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels'));
    g.assertClean();
  });
});

describe('describeViolation', () => {
  test('a readable line with the directive, the blocked URI, the document and the disposition', () => {
    const line = violationLine({ directive: 'connect-src', blocked: 'blob:http://127.0.0.1:5000/abc', document: 'http://127.0.0.1:5000/', disposition: 'enforce', sample: '' });
    assert.equal(describeViolation(line), 'CSP violation: connect-src blocked blob:http://127.0.0.1:5000/abc (document http://127.0.0.1:5000/, enforce)');
  });
});

describe('originOf', () => {
  test('scheme, host and port, with ws and wss counted as http and https and default ports filled in', () => {
    assert.equal(originOf('http://127.0.0.1:5000/a?b#c'), 'http://127.0.0.1:5000');
    assert.equal(originOf('ws://127.0.0.1:5000/'), 'http://127.0.0.1:5000');
    assert.equal(originOf('https://example.com/'), 'https://example.com:443');
    assert.equal(originOf('wss://example.com:443/'), 'https://example.com:443');
    assert.equal(originOf('http://example.com'), 'http://example.com:80');
    assert.equal(originOf('data:text/plain,x'), null);
    assert.equal(originOf('not a url'), null);
  });
});

describe('afterEachAction: what the guard does when a test has finished (R12)', () => {
  const passed = { status: 'passed', expectedStatus: 'passed' };
  test('no problem, or a skipped test: nothing', () => {
    assert.equal(afterEachAction(passed, 0), 'pass');
    assert.equal(afterEachAction({ status: 'skipped', expectedStatus: 'passed' }, 3), 'pass');
  });
  test('problems in a normal test throw, whatever the status of the body', () => {
    assert.equal(afterEachAction(passed, 1), 'throw');
    assert.equal(afterEachAction({ status: 'failed', expectedStatus: 'passed' }, 1), 'throw');
    assert.equal(afterEachAction({ status: 'timedOut', expectedStatus: 'passed' }, 1), 'throw');
  });
  test('a test.fail() whose body passed warns, so Playwright reports the unexpected pass', () => {
    assert.equal(afterEachAction({ status: 'passed', expectedStatus: 'failed' }, 2), 'warn');
  });
  test('a test.fail() whose body failed on its own assertion still throws (the guard problem is not hidden)', () => {
    assert.equal(afterEachAction({ status: 'failed', expectedStatus: 'failed' }, 1), 'throw');
  });
});

describe('a spec-level allowance silences only its match', () => {
  test('the matching message is silenced, a different one still fails', () => {
    const g = run({ allow: [{ match: /setSize/, reason: 'B5' }] }, (c) => {
      c.weberror('TypeError', "Cannot read properties of null (reading 'setSize')");
      c.weberror('TypeError', "Cannot read properties of undefined (reading 'foo')");
    });
    assert.equal(g.problems().length, 1);
    assert.match(g.problems()[0].text, /foo/);
    assert.throws(() => g.assertClean(), /foo/);
    assert.throws(() => g.assertClean(), (e) => !/setSize/.test(e.message));
  });

  test('a string allowance is a substring match', () => {
    const g = run({ allow: [{ match: 'PARTICLE_COLORS', reason: 'B5' }] }, (c) => {
      c.weberror('ReferenceError', 'PARTICLE_COLORS is not defined');
      c.console('error', 'something else');
    });
    assert.deepEqual(g.problems().map((p) => p.text), ['something else']);
  });

  test('an allowance for one kind of message does not silence a bad request or another error', () => {
    const g = run({ allow: [{ match: 'B5 text', reason: 'B5' }] }, (c) => {
      c.console('error', 'B5 text');
      c.request('https://evil.example/');
      c.console('error', 'unrelated');
    });
    assert.deepEqual(g.problems().map((p) => p.kind), ['request', 'console.error']);
  });

  test('an allowance can silence a request host when its match says so', () => {
    const g = run({ allow: [{ match: 'tracker.example', kind: 'request', reason: 'B17: classic fetches it' }] }, (c) => {
      c.request('https://tracker.example/a');
      c.request('https://other.example/a');
    });
    assert.deepEqual(g.problems().map((p) => p.text), ['https://other.example/a']);
  });

  test('an allowance can silence a violation by its directive and blocked URI, and silences nothing else', () => {
    const g = run({ allow: [{ match: /CSP violation: connect-src blocked blob:/, kind: 'csp violation', reason: 'B21: test' }] }, (c) => {
      c.console('error', violationLine({ directive: 'connect-src', blocked: 'blob:http://127.0.0.1:5000/x', document: 'http://127.0.0.1:5000/', disposition: 'enforce' }));
      c.console('error', violationLine({ directive: 'script-src-elem', blocked: 'inline', document: 'http://127.0.0.1:5000/', disposition: 'enforce' }));
    });
    assert.deepEqual(g.problems().map((p) => p.text.split(' ').slice(2, 5).join(' ')), ['script-src-elem blocked inline']);
  });

  // R7: an allowance is for the kinds it names; without `kind` that is console errors and page errors only.
  describe('an allowance silences only the kinds it is for (R7)', () => {
    const violation = violationLine({ directive: 'script-src-elem', blocked: 'inline', document: 'http://127.0.0.1:5000/', disposition: 'enforce' });
    const feedAll = (c) => {
      c.console('error', 'one text');
      c.weberror('Error', 'one text');
      c.request('https://one.example/one text');
      c.console('error', violation);
    };
    const kindsLeft = (options) => run(options, feedAll).problems().map((p) => p.kind);

    test('the default (no kind): console errors and page errors, never a request or a violation', () => {
      assert.deepEqual(kindsLeft({ allow: [{ match: /one text|one\.example|script-src-elem/, reason: 'r' }] }), ['request', 'csp violation']);
    });

    test('a text allowance silences neither a foreign request nor a violation whose text it happens to match', () => {
      const g = run({ allow: [{ match: 'tracker.example', reason: 'r' }] }, (c) => c.request('https://tracker.example/a'));
      assert.deepEqual(g.problems().map((p) => p.kind), ['request']);
      const v = run({ allow: [{ match: /script-src-elem blocked inline/, reason: 'r' }] }, (c) => c.console('error', violation));
      assert.deepEqual(v.problems().map((p) => p.kind), ['csp violation']);
    });

    test('a request allowance silences only requests', () => {
      assert.deepEqual(kindsLeft({ allow: [{ match: /one text|one\.example|script-src-elem/, kind: 'request', reason: 'r' }] }), ['console.error', 'page error', 'csp violation']);
    });

    test('a violation allowance silences only violations, and a list of kinds is each of them', () => {
      assert.deepEqual(kindsLeft({ allow: [{ match: /one text|one\.example|script-src-elem/, kind: 'csp violation', reason: 'r' }] }), ['console.error', 'page error', 'request']);
      assert.deepEqual(kindsLeft({ allow: [{ match: /one text|one\.example|script-src-elem/, kind: ['console.error', 'csp violation'], reason: 'r' }] }), ['page error', 'request']);
    });

    test('the global allowance (the GPU warning) is for console errors, as the guard sees it', () => {
      for (const a of GLOBAL_ALLOW) assert.equal(a.kind, 'console.error');
    });

    test('a kind that is not one of the guard own kinds is refused, so a typo cannot silence nothing quietly', () => {
      for (const kind of ['console', 'csp-violation', 'violation', [], ['request', 'nope'], 5, null]) {
        assert.throws(() => createGuard({ allow: [{ match: /x/, kind, reason: 'r' }] }), /unknown `kind`/, String(kind));
      }
      assert.deepEqual(PROBLEM_KINDS, ['console.error', 'page error', 'request', 'csp violation']);
    });
  });

  test('allowances apply to one guard only: the next test starts strict', () => {
    run({ allow: [{ match: /x/, reason: 'r' }] }, (c) => c.console('error', 'x'));
    const strict = run({}, (c) => c.console('error', 'x'));
    assert.throws(() => strict.assertClean());
  });

  test('an allowance needs a match and a reason', () => {
    assert.throws(() => createGuard({ allow: [{ match: /x/ }] }), /needs a `reason`/);
    assert.throws(() => createGuard({ allow: [{ match: /x/, reason: '  ' }] }), /needs a `reason`/);
    assert.throws(() => createGuard({ allow: [{ reason: 'r' }] }), /needs a `match`/);
    assert.throws(() => createGuard({ allow: ['x'] }), /needs a `match`/);
  });

  test('allowances that silenced nothing are reported (a fixed bug leaves a stale one)', () => {
    const g = run({ allow: [{ match: 'used', reason: 'r' }, { match: 'never', reason: 'r' }] }, (c) => c.console('error', 'used'));
    assert.deepEqual(g.unusedAllowances().map((a) => a.match), ['never']);
  });
});

// v1.1.5: a test's own fixture server (swserver.js) is another origin. The fixture registers it for that test; the guard reads
// the registration at request time, and it silences nothing but that origin's requests.
describe('allowOriginForTest: the origin of the own fixture server of a test', () => {
  const FIXTURE = 'http://127.0.0.1:6001';
  const testInfoOf = () => ({ title: 'a test' }); // any object: the registry is keyed by it

  /** A guard wired the way guard() wires it: the origins are asked for from the registry, per request. */
  const guarded = (testInfo, options = {}) => {
    const ctx = fakeContext();
    const g = createGuard({ origin: ORIGIN, allowedOrigins: () => originsForTest(testInfo), ...options }).attach(ctx);
    return { ctx, g };
  };

  test('requests (and a WebSocket) to a registered origin pass; another port, another host and the own origin of the page behave as before', () => {
    const t = testInfoOf();
    allowOriginForTest(t, FIXTURE);
    const { ctx, g } = guarded(t);
    const page = ctx.openPage();
    ctx.request(`${FIXTURE}/tests/harness/sw-page.html`);
    ctx.request(`${FIXTURE}/sw.js`);
    ctx.websocket(page, 'ws://127.0.0.1:6001/live');
    ctx.request(`${ORIGIN}/js/app.js`);
    g.assertClean();
    ctx.request('http://127.0.0.1:6002/'); // another port of the same host stays foreign
    ctx.request('http://localhost:6001/'); // and so does another name for it
    ctx.request('https://127.0.0.1:6001/'); // and another scheme
    ctx.request('https://evil.example/');
    assert.deepEqual(g.problems().map((p) => p.text), ['http://127.0.0.1:6002/', 'http://localhost:6001/', 'https://127.0.0.1:6001/', 'https://evil.example/']);
  });

  test('it is read at request time: a registration made after the guard attached counts, in either order', () => {
    const t = testInfoOf();
    const { ctx, g } = guarded(t); // the guard first, the fixture later
    ctx.request(`${FIXTURE}/before`);
    assert.equal(g.problems().length, 1, 'not registered yet: foreign');
    allowOriginForTest(t, FIXTURE);
    ctx.request(`${FIXTURE}/after`);
    assert.equal(g.problems().length, 1, 'registered: let through');
    assert.equal(g.problems()[0].text, `${FIXTURE}/before`);
  });

  test('it silences nothing else: a console error, a page error and a CSP violation of a page on that origin still fail', () => {
    const t = testInfoOf();
    allowOriginForTest(t, FIXTURE);
    const { ctx, g } = guarded(t);
    ctx.request(`${FIXTURE}/fine`);
    ctx.console('error', `Failed to load resource: ${FIXTURE}/missing.js 404`);
    ctx.weberror('TypeError', 'x is not a function');
    ctx.console('error', violationLine({ directive: 'script-src-elem', blocked: 'inline', document: `${FIXTURE}/tests/harness/sw-page.html`, disposition: 'enforce' }));
    assert.deepEqual(g.problems().map((p) => p.kind), ['console.error', 'page error', 'csp violation']);
  });

  test('a registration ends with the test: the info of another test does not see it, and the returned function ends it early', () => {
    const one = testInfoOf();
    const two = testInfoOf();
    const end = allowOriginForTest(one, FIXTURE);
    assert.deepEqual(originsForTest(one), ['http://127.0.0.1:6001']);
    assert.deepEqual(originsForTest(two), [], 'the next test starts with none');
    const { ctx, g } = guarded(two);
    ctx.request(`${FIXTURE}/x`);
    assert.equal(g.problems().length, 1);
    end();
    assert.deepEqual(originsForTest(one), []);
    const { ctx: ctx1, g: g1 } = guarded(one);
    ctx1.request(`${FIXTURE}/x`);
    assert.equal(g1.problems().length, 1, 'ended: foreign again');
  });

  test('several origins can be registered for one test, a path in the argument is dropped, and a bad value is refused', () => {
    const t = testInfoOf();
    allowOriginForTest(t, 'http://127.0.0.1:6001/ignored/path?x');
    allowOriginForTest(t, 'https://127.0.0.1:6003');
    assert.deepEqual(originsForTest(t).sort(), ['http://127.0.0.1:6001', 'https://127.0.0.1:6003']);
    for (const bad of ['', 'nope', 'ws://127.0.0.1:6001', 'data:text/plain,x', 'file:///x', undefined, null, 6001]) {
      assert.throws(() => allowOriginForTest(t, bad), /allowOriginForTest: not an http or https origin/, String(bad));
    }
  });

  test('a guard made without allowedOrigins behaves as before', () => {
    const g = run({}, (c) => c.request(`${FIXTURE}/x`));
    assert.throws(() => g.assertClean(), /request: /);
  });
});
