// server/lib/cli.mjs and server/lib/log.mjs: the command line as a pure function, and what an error line may hold
// (v1.1.5, brief items 11 and 12). Nothing here starts a server, so nothing can bind a port (8080 included).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEFAULT_HOST, DEFAULT_PORT, NEW_KEY_USAGE, USAGE, parseArgs } from '../../server/lib/cli.mjs';
import { errorLabel, isClientGone } from '../../server/lib/log.mjs';

const ok = (argv, env = {}) => {
  const r = parseArgs(argv, env);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.opts;
};
const bad = (argv, env = {}) => {
  const r = parseArgs(argv, env);
  assert.equal(r.ok, false, `${argv.join(' ')} should be refused`);
  assert.equal(typeof r.usage, 'string');
  return r.usage;
};

describe('parseArgs: the server command line', () => {
  test('defaults: production, 127.0.0.1, 8080, the enforced CSP, no --new-key', () => {
    assert.deepEqual(ok([]), { dev: false, port: 8080, host: '127.0.0.1', root: null, cspMode: 'enforce', newKey: null });
    assert.equal(DEFAULT_PORT, '8080');
    assert.equal(DEFAULT_HOST, '127.0.0.1');
  });

  test('PORT and HOST are the defaults; an empty value is unset (compose and .env files give empty strings)', () => {
    assert.equal(ok([], { PORT: '' }).port, 8080);
    assert.equal(ok([], { HOST: '' }).host, '127.0.0.1');
    assert.deepEqual({ ...ok([], { PORT: '', HOST: '', CSP_MODE: '' }) }, ok([]));
    assert.equal(ok([], { PORT: '9123' }).port, 9123);
    assert.equal(ok([], { HOST: '0.0.0.0' }).host, '0.0.0.0');
  });

  test('--port and --host override the environment, with a space or with =', () => {
    assert.equal(ok(['--port', '0'], { PORT: '9123' }).port, 0);
    assert.equal(ok(['--port=0'], { PORT: '9123' }).port, 0);
    assert.equal(ok(['--host', '::1'], { HOST: '0.0.0.0' }).host, '::1');
    assert.equal(ok(['--host=localhost'], { HOST: '0.0.0.0' }).host, 'localhost');
    assert.equal(ok(['--root', 'some/dir']).root, 'some/dir');
    assert.equal(ok(['--root=some/dir']).root, 'some/dir');
    assert.equal(ok(['--dev']).dev, true);
  });

  test('the usage and error strings are the ones v1.1.0 printed', () => {
    assert.equal(USAGE, 'usage: node server/mp-server.mjs [--dev] [--port N] [--host ADDR] [--root DIR]');
    assert.equal(bad(['--nope']), `unknown argument "--nope"\n${USAGE}`);
    assert.equal(bad(['--port']), `--port needs a value\n${USAGE}`);
    assert.equal(bad(['--root']), `--root needs a value\n${USAGE}`);
    assert.equal(bad(['--port', 'abc']), `invalid port "abc"\n${USAGE}`);
    assert.equal(bad(['--port', '70000']), `invalid port "70000"\n${USAGE}`);
    assert.equal(bad([], { PORT: 'x' }), `invalid port "x"\n${USAGE}`);
    assert.equal(bad(['--port=']), `invalid port ""\n${USAGE}`);
  });

  test('CSP_MODE: report-only and enforce, unset or empty is enforce, any other value is a usage error naming the valid ones', () => {
    assert.equal(ok([], { CSP_MODE: 'report-only' }).cspMode, 'report-only');
    assert.equal(ok([], { CSP_MODE: 'enforce' }).cspMode, 'enforce');
    assert.equal(ok([], { CSP_MODE: '' }).cspMode, 'enforce');
    for (const value of ['report', 'Report-Only', 'off', ' report-only', '0']) {
      const usage = bad([], { CSP_MODE: value });
      assert.match(usage, /^invalid CSP_MODE /);
      assert.match(usage, /enforce and report-only/);
      assert.ok(usage.endsWith(USAGE));
    }
  });

  test('it never exits and never prints', () => {
    const logged = [];
    const orig = [console.log, console.error];
    console.log = console.error = (...a) => logged.push(a);
    const exit = process.exit;
    process.exit = () => assert.fail('parseArgs must not exit');
    try {
      parseArgs(['--nope'], {});
      parseArgs(['--new-key'], {});
      parseArgs(['--port', 'x'], {});
    } finally {
      [console.log, console.error] = orig;
      process.exit = exit;
    }
    assert.deepEqual(logged, []);
  });
});

describe('parseArgs: --new-key', () => {
  test('--new-key <label> alone, and --new-key=<label>', () => {
    assert.deepEqual(ok(['--new-key', 'phone']), { newKey: { label: 'phone', args: [] } });
    assert.deepEqual(ok(['--new-key=phone']), { newKey: { label: 'phone', args: [] } });
    assert.deepEqual(ok(['--new-key=two words']), { newKey: { label: 'two words', args: [] } });
  });

  test('every argument after the label is passed through unparsed, server flags and the environment included', () => {
    assert.deepEqual(ok(['--new-key', 'phone', '--dev', '--port', 'abc', '--nope', 'x']), {
      newKey: { label: 'phone', args: ['--dev', '--port', 'abc', '--nope', 'x'] },
    });
    assert.deepEqual(ok(['--new-key=phone', '--days', '30']), { newKey: { label: 'phone', args: ['--days', '30'] } });
    // a server-only environment is not validated for it: it starts no server
    assert.deepEqual(ok(['--new-key', 'phone'], { PORT: 'x', CSP_MODE: 'nonsense' }), { newKey: { label: 'phone', args: [] } });
  });

  test('a missing label is a usage error, for both spellings', () => {
    for (const argv of [['--new-key'], ['--new-key='], ['--new-key', '']]) {
      assert.equal(bad(argv), `--new-key needs a label\n${NEW_KEY_USAGE}`, argv.join(' '));
    }
  });

  test('it must be the first argument: anywhere else it is a usage error', () => {
    for (const argv of [['--dev', '--new-key', 'phone'], ['--port', '0', '--new-key=phone'], ['--new-key-x']]) {
      bad(argv);
    }
    assert.match(bad(['--dev', '--new-key', 'phone']), /^--new-key must be the first argument/);
  });
});

describe('errorLabel and isClientGone (the logging policy)', () => {
  test('a code, else a name, else the fallback; never a message', () => {
    assert.equal(errorLabel(Object.assign(new Error('EBUSY: busy, open C:\\secret\\file'), { code: 'EBUSY' })), 'EBUSY');
    assert.equal(errorLabel(new TypeError('/private/path')), 'TypeError');
    assert.equal(errorLabel(new Error('x')), 'Error');
    assert.equal(errorLabel({}), 'unknown');
    assert.equal(errorLabel(undefined, 'Error'), 'Error');
    assert.equal(errorLabel(null), 'unknown');
  });

  test('a code or name that is not a short plain token is dropped (a module can throw anything)', () => {
    assert.equal(errorLabel({ code: '/index.html?key=secret', name: 'Error' }), 'Error');
    assert.equal(errorLabel({ code: `C:\\${'Us' + 'ers'}\\x`, name: 'bad name' }), 'unknown');
    assert.equal(errorLabel({ code: 42, name: 'X' }), 'X');
    assert.equal(errorLabel({ code: 'A'.repeat(65) }), 'unknown');
  });

  test('a client that left is not an error', () => {
    assert.equal(isClientGone({ code: 'ECONNRESET' }), true);
    assert.equal(isClientGone({ code: 'ERR_STREAM_UNABLE_TO_PIPE' }), true);
    assert.equal(isClientGone({ code: 'ERR_STREAM_PREMATURE_CLOSE' }), true);
    assert.equal(isClientGone({ code: 'EPIPE' }), true);
    assert.equal(isClientGone(new Error('boom')), false);
    assert.equal(isClientGone(new Error('boom'), { destroyed: false, socket: { destroyed: false } }), false);
    assert.equal(isClientGone(new Error('boom'), { destroyed: true }), true);
    assert.equal(isClientGone(new Error('boom'), { destroyed: false, socket: { destroyed: true } }), true);
  });
});
