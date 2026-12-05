// The console guard itself (tests/helpers/guard.js), against a fake browser context: it must fail on what it claims to
// fail on, pass what it claims to pass, and an allowance must silence only its own match.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, test } from 'node:test';
import { ALLOWED_HOSTS, GLOBAL_ALLOW, createGuard } from '../helpers/guard.js';

/** Just enough of a Playwright BrowserContext: `on`, and a way to emit. */
function fakeContext() {
  const ee = new EventEmitter();
  return {
    on: (event, fn) => ee.on(event, fn),
    console: (type, text) => ee.emit('console', { type: () => type, text: () => text }),
    weberror: (name, message) => ee.emit('weberror', { error: () => ({ name, message }) }),
    request: (url) => ee.emit('request', { url: () => url }),
  };
}

function run(options, feed) {
  const ctx = fakeContext();
  const g = createGuard(options).attach(ctx);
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

  test('requests to classic CDN hosts and to the local server', () => {
    assert.deepEqual(ALLOWED_HOSTS, ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com']);
    const g = run({}, (c) => {
      for (const url of [
        'https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js',
        'https://fonts.googleapis.com/css2?family=Inter',
        'https://fonts.gstatic.com/s/inter/x.woff2',
        'http://127.0.0.1:5000/js/app.js',
        'http://localhost:5000/',
        'http://[::1]:5000/',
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
    const g = run({ allow: [{ match: 'tracker.example', reason: 'B17: classic fetches it' }] }, (c) => {
      c.request('https://tracker.example/a');
      c.request('https://other.example/a');
    });
    assert.deepEqual(g.problems().map((p) => p.text), ['https://other.example/a']);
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
