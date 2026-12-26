// The reminder server's libraries (v1.8.0, items 1 to 4), without starting a server: server/lib/keys.mjs, devices.mjs,
// limiter.mjs and addr.mjs. Every clock is injected: nothing here waits.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, test } from 'node:test';
import { createAddr } from '../../server/lib/addr.mjs';
import { DEVICE_ID, MAX_DEVICES, createDevices } from '../../server/lib/devices.mjs';
import { matchKey, newSecret, parseKeys, runNewKey, sha256Hex } from '../../server/lib/keys.mjs';
import { createLimiter } from '../../server/lib/limiter.mjs';

const KEY_A = 'A'.repeat(43);
const KEY_B = 'B'.repeat(43);
const KEY_C = 'c_-'.repeat(14) + 'C';
const HASH_A = sha256Hex(KEY_A);
const HASH_B = sha256Hex(KEY_B);
const HASH_C = sha256Hex(KEY_C);
const TOPIC = 'topic-0123456789abcdef';
const TOPIC_2 = 'other-topic-fedcba9876543210';

const notShaped = (n) => `MP_KEYS entry ${n} is not label:sha256 or label:sha256:budget`;
const repeats = (n) => `MP_KEYS entry ${n} repeats a label or a key`;

function keysOf(text) {
  const parsed = parseKeys(text);
  assert.equal(parsed.ok, true, parsed.reason);
  return parsed.keys;
}

function clock(start = 1_000_000) {
  const c = { t: start, now: () => c.t };
  return c;
}

describe('secrets and hashes', () => {
  test('a secret is 32 random bytes in 43 base64url characters; a hash is of the text', () => {
    const one = newSecret();
    assert.match(one, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(one, 'base64url').length, 32);
    assert.notEqual(one, newSecret());
    assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('parseKeys', () => {
  test('one entry, two, spaces around an entry, with and without a budget', () => {
    assert.deepEqual([...keysOf(`phone:${HASH_A}`)], [['phone', { label: 'phone', hash: HASH_A, budget: null }]]);
    assert.deepEqual(
      [...keysOf(`  phone:${HASH_A}:120 ,  laptop_2-x:${HASH_B}  `)],
      [
        ['phone', { label: 'phone', hash: HASH_A, budget: 120 }],
        ['laptop_2-x', { label: 'laptop_2-x', hash: HASH_B, budget: null }],
      ],
    );
    assert.equal(keysOf(`a:${HASH_A}:999999`).get('a').budget, 999999);
    assert.equal(keysOf(`${'a'.repeat(32)}:${HASH_A}`).size, 1);
  });

  test('constructor is a label like any other', () => {
    const keys = keysOf(`constructor:${HASH_A}`);
    assert.deepEqual(keys.get('constructor'), { label: 'constructor', hash: HASH_A, budget: null });
    assert.equal(keys.get('toString'), undefined);
  });

  test('each malformed shape is refused by the number of its entry', () => {
    const good = `ok:${HASH_C}`;
    const rows = [
      ['', 1],
      [`${good},`, 2],
      [`,${good}`, 1],
      [`${good},,x:${HASH_A}`, 2],
      [`x:${HASH_A}:5:6`, 1],
      [`${good},x:${HASH_A}:5:`, 2],
      ['x', 1],
      ['x:', 1],
      [`:${HASH_A}`, 1],
      [`-x:${HASH_A}`, 1],
      [`_x:${HASH_A}`, 1],
      [`__proto__:${HASH_A}`, 1],
      [`${good},__proto__:${HASH_A}`, 2],
      [`a b:${HASH_A}`, 1],
      [`a.b:${HASH_A}`, 1],
      [`x:${HASH_A.slice(1)}`, 1],
      [`x:${HASH_A}0`, 1],
      [`x:${HASH_A.toUpperCase()}`, 1],
      [`x:${'g'.repeat(64)}`, 1],
      [`x:${HASH_A}:`, 1],
      [`x:${HASH_A}:0`, 1],
      [`x:${HASH_A}:007`, 1],
      [`x:${HASH_A}:1e3`, 1],
      [`x:${HASH_A}:-1`, 1],
      [`x:${HASH_A}:1000000`, 1],
      [`${good};x:${HASH_A}`, 1],
    ];
    for (const [text, n] of rows) assert.deepEqual(parseKeys(text), { ok: false, reason: notShaped(n) }, JSON.stringify(text));
  });

  test('a long value is never repeated: a raw key for the hash, a bad label', () => {
    const rawKey = `RAWKEYMARK${'q'.repeat(33)}`;
    const badLabel = `BADLABELMARK${'z'.repeat(40)}`;
    for (const [text, mark] of [
      [`phone:${rawKey}`, 'RAWKEYMARK'],
      [rawKey, 'RAWKEYMARK'],
      [`${badLabel}:${HASH_A}`, 'BADLABELMARK'],
    ]) {
      const parsed = parseKeys(text);
      assert.deepEqual(parsed, { ok: false, reason: notShaped(1) });
      assert.ok(!JSON.stringify(parsed).includes(mark));
    }
  });

  test('a repeated label and a repeated hash are refused at the second one', () => {
    assert.deepEqual(parseKeys(`a:${HASH_A},a:${HASH_B}`), { ok: false, reason: repeats(2) });
    assert.deepEqual(parseKeys(`a:${HASH_A},b:${HASH_B},c:${HASH_A}:7`), { ok: false, reason: repeats(3) });
  });
});

describe('matchKey', () => {
  const keys = keysOf(`first:${HASH_A},middle:${HASH_B},last:${HASH_C}`);

  test('the first entry, the last one and none', () => {
    assert.equal(matchKey(keys, KEY_A), keys.get('first'));
    assert.equal(matchKey(keys, KEY_C), keys.get('last'));
    assert.equal(matchKey(keys, 'D'.repeat(43)), null);
  });

  test('one constant-time compare per key, every time, whatever was submitted', (t) => {
    const spy = t.mock.method(crypto, 'timingSafeEqual');
    for (const submitted of [KEY_A, KEY_B, KEY_C, 'D'.repeat(43), 'password', '', `${KEY_A}A`, undefined, 7, { toString: () => KEY_A }]) {
      spy.mock.resetCalls();
      matchKey(keys, submitted);
      assert.equal(spy.mock.callCount(), keys.size, String(typeof submitted));
      for (const call of spy.mock.calls) {
        assert.equal(call.arguments[0].length, 32);
        assert.equal(call.arguments[1].length, 32);
      }
    }
  });

  test('only a string of a key\'s shape matches, even where the hash is right', () => {
    for (const chosen of ['password', KEY_A.slice(1), `${KEY_A}A`, `${'A'.repeat(42)}=`, `${KEY_A}\n`]) {
      const own = keysOf(`x:${sha256Hex(chosen)}`);
      assert.equal(matchKey(own, chosen), null, JSON.stringify(chosen));
    }
    assert.equal(matchKey(keys, { toString: () => KEY_A }), null);
  });
});

describe('runNewKey', () => {
  const run = (label, args = []) => {
    const out = [];
    const err = [];
    const code = runNewKey(label, { env: {}, stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, args });
    return { code, out: out.join(''), err: err.join('') };
  };

  test('a label gives four lines, and its entry matches its key', () => {
    const { code, out, err } = run('phone');
    assert.equal(code, 0);
    assert.equal(err, '');
    const lines = out.split('\n');
    assert.equal(lines.length, 5);
    assert.equal(lines[0], 'Access key for "phone" (shown only now, so save it):');
    assert.equal(lines[2], 'Add this entry to MP_KEYS (entries are separated by commas):');
    assert.equal(lines[4], '');
    assert.equal(matchKey(keysOf(lines[3]), lines[1])?.label, 'phone');
  });

  test('a bad label or an argument: 2, one fixed line on stderr that repeats neither', () => {
    const usage = run('').err;
    assert.equal(usage.split('\n').length, 2);
    for (const [label, args] of [
      [`MARKLABEL${'x'.repeat(40)}`, []],
      ['bad label MARKLABEL', []],
      ['phone', ['MARKARG']],
    ]) {
      const { code, out, err } = run(label, args);
      assert.equal(code, 2);
      assert.equal(out, '');
      assert.equal(err, usage);
      assert.ok(!err.includes('MARK'));
    }
  });
});

describe('createLimiter', () => {
  const make = (max = 3, windowMs = 10_000) => {
    const c = clock();
    return { c, limiter: createLimiter({ max, windowMs, now: c.now }) };
  };

  test('the last allowed one, then the next is refused', () => {
    const { limiter } = make();
    for (let i = 0; i < 2; i += 1) limiter.add('k');
    assert.equal(limiter.wait('k'), 0);
    limiter.add('k');
    assert.equal(limiter.wait('k'), 10);
    assert.equal(limiter.wait('other'), 0);
  });

  test('1 ms before the end of the window and at it', () => {
    const { c, limiter } = make(1);
    limiter.add('k');
    c.t += 9_999;
    assert.equal(limiter.wait('k'), 1);
    c.t += 1;
    assert.equal(limiter.wait('k'), 0);
  });

  test('wait changes nothing', () => {
    const { c, limiter } = make(1);
    for (let i = 0; i < 5; i += 1) assert.equal(limiter.wait('k'), 0);
    limiter.add('k');
    c.t += 4_000;
    for (let i = 0; i < 5; i += 1) assert.equal(limiter.wait('k'), 6);
    c.t += 6_000;
    assert.equal(limiter.wait('k'), 0);
  });

  test('the seconds are rounded up, and count to when one more is allowed', () => {
    const { c, limiter } = make(2);
    limiter.add('k');
    c.t += 3_000;
    limiter.add('k');
    c.t += 1;
    assert.equal(limiter.wait('k'), 7); // 6,999 ms until the first one expires
    // Over the limit (nobody asked first): two must expire before one more fits.
    limiter.add('k');
    assert.equal(limiter.wait('k'), 10); // 9,999 ms: until the second one expires
  });

  // The keys a call takes out of a Map: the limiter's own map can't be seen any other way.
  const deletedBy = (t, call) => {
    const spy = t.mock.method(Map.prototype, 'delete');
    call();
    const keys = spy.mock.calls.map((c) => c.arguments[0]);
    spy.mock.restore();
    return keys;
  };

  test('recording one drops every key that has nothing left', (t) => {
    const { c, limiter } = make(1);
    limiter.add('gone');
    c.t += 10_000;
    assert.deepEqual(deletedBy(t, () => limiter.add('other')), ['gone']);
    // A clock set back would bring a kept timestamp to life again: there is none.
    c.t -= 10_000;
    assert.equal(limiter.wait('gone'), 0);
  });

  test('forget drops the key', (t) => {
    const { limiter } = make(1);
    limiter.add('k');
    limiter.add('other');
    assert.deepEqual(deletedBy(t, () => limiter.forget('k')), ['k']);
    assert.equal(limiter.wait('k'), 0);
    assert.equal(limiter.wait('other'), 10);
  });

  test('a clock set back locks nobody out', () => {
    const { c, limiter } = make(1);
    limiter.add('k');
    c.t -= 1;
    assert.equal(limiter.wait('k'), 0);
    c.t -= 86_400_000;
    assert.equal(limiter.wait('k'), 0);
  });
});

describe('createAddr', () => {
  const build = (env, c = clock()) => {
    const lines = [];
    const addr = createAddr({ env, now: c.now, log: (line) => lines.push(line) });
    return { addr, lines, c };
  };
  const req = (peer, headers = {}) => ({ socket: { remoteAddress: peer }, headers });
  const IGNORED = (n) => `mp-server: forwarding header ignored ${n} times: check TRUSTED_PROXY_CIDRS`;
  const TUNNEL = { CLIENT_IP_HEADER: 'CF-Connecting-IP', TRUSTED_PROXY_CIDRS: '172.18.0.0/16, fd00:aa::/32' };
  const header = (value) => ({ 'cf-connecting-ip': value });

  test('the header counts from a trusted peer only, IPv4 and IPv6', () => {
    const { addr, lines } = build(TUNNEL);
    assert.equal(addr.ok, true);
    assert.equal(addr.who(req('172.18.3.4', header('203.0.113.9'))), '203.0.113.9');
    assert.equal(addr.who(req('fd00:aa::5', header('203.0.113.9'))), '203.0.113.9');
    assert.equal(addr.who(req('172.18.3.4', header('2001:db8:1:2:3:4:5:6'))), '2001:db8:1:2::/64');
    assert.equal(addr.who(req('172.18.3.4')), '172.18.3.4');
    assert.deepEqual(lines, []);
    assert.equal(addr.who(req('172.19.0.1', header('203.0.113.9'))), '172.19.0.1');
    assert.equal(addr.who(req('fd00:bb::5', header('203.0.113.9'))), 'fd00:bb:0:0::/64');
  });

  test('a mapped IPv4 address is the IPv4 address, for the peer and the value', () => {
    const { addr, lines } = build(TUNNEL);
    assert.equal(addr.who(req('::ffff:172.18.0.9', header('::ffff:203.0.113.9'))), '203.0.113.9');
    assert.equal(addr.who(req('::FFFF:198.51.100.7')), '198.51.100.7');
    assert.equal(addr.who(req('172.18.0.9', header('::ffff:cb00:7109'))), '203.0.113.9');
    assert.deepEqual(lines, []);
  });

  test('a value that is not one plain address gives the peer', () => {
    const { addr, lines } = build(TUNNEL);
    const values = ['1.1.1.1, 2.2.2.2', '::1%eth0', 'fe80::1%1', '1.2.3.4:80', '[::1]', '1.2.3', '001.2.3.4', 'junk', '', '1.2.3.0/24'];
    for (const value of values) assert.equal(addr.who(req('172.18.0.9', header(value))), '172.18.0.9', value);
    assert.equal(addr.who(req('172.18.0.9', header(['203.0.113.9']))), '172.18.0.9');
    assert.deepEqual(lines, []);
  });

  test('a header named constructor is read only when it was sent', () => {
    const { addr, lines } = build({ CLIENT_IP_HEADER: 'constructor', TRUSTED_PROXY_CIDRS: '127.0.0.0/8' });
    assert.equal(addr.who(req('127.0.0.1')), '127.0.0.1');
    assert.equal(addr.who(req('192.0.2.1')), '192.0.2.1');
    assert.deepEqual(lines, []);
    assert.equal(addr.who(req('127.0.0.1', { constructor: '203.0.113.9' })), '203.0.113.9');
  });

  // A client that resets its connection leaves no peer: that says nothing about the trusted networks.
  test('no peer: unknown, and no warning', () => {
    const { addr, lines } = build(TUNNEL);
    assert.equal(addr.who(req(undefined)), 'unknown');
    assert.equal(addr.who({ headers: {} }), 'unknown');
    assert.equal(addr.who(req(undefined, header('203.0.113.9'))), 'unknown');
    assert.deepEqual(lines, []);
  });

  test('two addresses of one /64 count as one, however they are written; of two /64 as two', () => {
    const { addr } = build({});
    const one = addr.who(req('2001:db8:0:1::1'));
    assert.equal(one, '2001:db8:0:1::/64');
    assert.equal(addr.who(req('2001:0DB8:0000:0001:ffff:ffff:ffff:ffff')), one);
    assert.equal(addr.who(req('2001::1:2:3:4:192.0.2.1')), '2001:0:1:2::/64'); // a dotted tail is two groups
    assert.notEqual(addr.who(req('2001:db8:0:2::1')), one);
    assert.equal(addr.who(req('::1')), '0:0:0:0::/64');
    assert.equal(addr.who(req('fe80::1%eth0')), 'fe80:0:0:0::/64');
  });

  test('each bad setting has its reason, which never repeats the value', () => {
    const notHeader = 'CLIENT_IP_HEADER is not a header name';
    const notNetwork = (n) => `TRUSTED_PROXY_CIDRS entry ${n} is not a network such as 172.18.0.0/16`;
    const noHeader = 'TRUSTED_PROXY_CIDRS is set but CLIENT_IP_HEADER is not';
    const h = 'x-real-ip';
    const rows = [
      [{ CLIENT_IP_HEADER: 'a b' }, notHeader],
      [{ CLIENT_IP_HEADER: 'a_b' }, notHeader],
      [{ CLIENT_IP_HEADER: 'MARK:'.repeat(3) }, notHeader],
      [{ CLIENT_IP_HEADER: 'M'.repeat(65) }, notHeader],
      ...[
        '10.0.0.0',
        '10.0.0.0/',
        '10.0.0.0/33',
        '::1/129',
        '10.0.0.0/1e1',
        '10.0.0.0/ 8',
        '10.0.0/8',
        'fe80::1%eth0/64',
        'MARKNETWORKMARKNETWORK/8',
        '10.0.0.0/8/8',
        '0.0.0.0/0',
        '::/0',
        '10.0.0.0/00',
      ].map((bad) => [{ CLIENT_IP_HEADER: h, TRUSTED_PROXY_CIDRS: bad }, notNetwork(1)]),
      [{ CLIENT_IP_HEADER: h, TRUSTED_PROXY_CIDRS: '10.0.0.0/8,' }, notNetwork(2)],
      [{ CLIENT_IP_HEADER: h, TRUSTED_PROXY_CIDRS: '10.0.0.0/8,::1/128,nonsense' }, notNetwork(3)],
      [{ TRUSTED_PROXY_CIDRS: '172.18.0.0/16' }, noHeader],
      [{ CLIENT_IP_HEADER: '', TRUSTED_PROXY_CIDRS: '172.18.0.0/16' }, noHeader],
    ];
    for (const [env, reason] of rows) {
      const { addr, lines } = build(env);
      assert.deepEqual(addr, { ok: false, reason }, JSON.stringify(env));
      assert.ok(!addr.reason.includes('MARK'));
      assert.deepEqual(lines, []);
    }
  });

  test('unset settings, empty ones and a header without networks are ok', () => {
    for (const env of [{}, { CLIENT_IP_HEADER: '', TRUSTED_PROXY_CIDRS: '' }, { CLIENT_IP_HEADER: 'X-Real-IP' }]) {
      assert.equal(build(env).addr.ok, true, JSON.stringify(env));
    }
    const { addr } = build({ CLIENT_IP_HEADER: 'X-Real-IP' });
    assert.equal(addr.who(req('127.0.0.1', { 'x-real-ip': '203.0.113.9' })), '127.0.0.1');
  });

  test('the warning: at the first ignored header, then silent for an hour, then the total', () => {
    const c = clock();
    const { addr, lines } = build(TUNNEL, c);
    const ignored = () => addr.who(req('192.0.2.1', header('junk')));
    ignored();
    assert.deepEqual(lines, [IGNORED(1)]);
    ignored();
    c.t += 3_599_999;
    ignored();
    assert.deepEqual(lines, [IGNORED(1)]);
    c.t += 1;
    assert.deepEqual(lines, [IGNORED(1)], 'no line without a request');
    ignored();
    assert.deepEqual(lines, [IGNORED(1), IGNORED(4)]);
    ignored();
    c.t += 3_600_000;
    ignored();
    assert.deepEqual(lines, [IGNORED(1), IGNORED(4), IGNORED(6)]);
    c.t -= 7_200_000;
    ignored();
    assert.deepEqual(lines, [IGNORED(1), IGNORED(4), IGNORED(6), IGNORED(7)], 'a clock set back does not silence it');
  });

  test('a header without networks warns; no warning while the header is not configured, or from a trusted peer', () => {
    const only = build({ CLIENT_IP_HEADER: 'cf-connecting-ip' });
    only.addr.who(req('172.18.0.9', header('203.0.113.9')));
    assert.deepEqual(only.lines, [IGNORED(1)]);

    const none = build({});
    none.addr.who(req('192.0.2.1', header('203.0.113.9')));
    assert.deepEqual(none.lines, []);

    const trusted = build(TUNNEL);
    trusted.addr.who(req('172.18.0.9', header('203.0.113.9')));
    trusted.addr.who(req('172.18.0.9', header('junk')));
    trusted.addr.who(req('192.0.2.1'));
    assert.deepEqual(trusted.lines, []);
  });
});

describe('createDevices', () => {
  const keys = keysOf(`phone:${HASH_A},laptop:${HASH_B}`);
  const phone = keys.get('phone');
  const laptop = keys.get('laptop');
  const make = (options = {}) => {
    const c = clock();
    const changes = [];
    const devices = createDevices({ keys, now: c.now, onChange: () => changes.push(1), ...options });
    return { c, changes, devices };
  };

  test('a new device: its id, its token once, and a record of exactly these fields', () => {
    const { c, devices } = make();
    const { id, token } = devices.add(phone, TOPIC);
    assert.match(id, /^[0-9a-f]{16}$/);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    const record = { id, label: 'phone', keyHash: HASH_A, tokenHash: sha256Hex(token), topic: TOPIC, created: c.t, lastSync: null };
    assert.deepEqual(devices.snapshot(), [record]);
    assert.deepEqual(devices.byToken(token), record);
    const second = devices.add(phone, TOPIC);
    assert.notEqual(second.id, id);
    assert.notEqual(second.token, token);
  });

  test('an id already taken is never given out again', (t) => {
    const { devices } = make();
    const real = crypto.randomBytes;
    let eights = 0;
    // The first two 8-byte draws are the same.
    t.mock.method(crypto, 'randomBytes', (n) => (n === 8 ? Buffer.alloc(8, (eights += 1) < 3 ? 1 : 2) : real(n)));
    const one = devices.add(phone, TOPIC);
    const two = devices.add(phone, TOPIC);
    assert.notEqual(one.id, two.id);
    assert.equal(devices.snapshot().length, 2);
  });

  test('byToken: null for an unknown token and, without hashing it, for another shape', (t) => {
    const { devices } = make();
    const { token } = devices.add(phone, TOPIC);
    assert.equal(devices.byToken('x'.repeat(43)), null);
    const spy = t.mock.method(crypto, 'createHash');
    for (const other of [undefined, null, '', 'constructor', '__proto__', `${token}x`, token.slice(1), [token]]) {
      assert.equal(devices.byToken(other), null, String(other));
    }
    assert.equal(spy.mock.callCount(), 0);
  });

  test('ten per label; another label is free; a removal makes room', () => {
    const { devices, changes } = make();
    assert.equal(MAX_DEVICES, 10);
    const made = Array.from({ length: 10 }, () => devices.add(phone, TOPIC));
    assert.ok(made.every(Boolean));
    assert.equal(devices.add(phone, TOPIC), null);
    assert.equal(changes.length, 10);
    assert.ok(devices.add(laptop, TOPIC));
    assert.equal(devices.remove('phone', made[0].id), true);
    assert.ok(devices.add(phone, TOPIC));
    assert.equal(devices.add(phone, TOPIC), null);
  });

  test('list: one label, oldest first, and no token, hash, topic or label', () => {
    const { c, devices } = make();
    const one = devices.add(phone, TOPIC);
    c.t -= 500;
    const two = devices.add(phone, TOPIC);
    devices.add(laptop, TOPIC_2);
    assert.deepEqual(devices.list('phone'), [
      { id: two.id, created: c.t, lastSync: null },
      { id: one.id, created: c.t + 500, lastSync: null },
    ]);
    assert.deepEqual(devices.list('nobody'), []);
    assert.deepEqual(devices.list('constructor'), []);
    for (const text of [JSON.stringify(devices.list('phone')), JSON.stringify(devices.snapshot())]) {
      assert.ok(!text.includes(one.token) && !text.includes(two.token));
    }
  });

  test('setTopic changes one record only', () => {
    const { devices, changes } = make();
    const one = devices.add(phone, TOPIC);
    devices.add(phone, TOPIC);
    devices.add(laptop, TOPIC);
    const before = devices.snapshot();
    assert.equal(devices.setTopic(one.id, TOPIC_2), true);
    assert.deepEqual(devices.snapshot(), [{ ...before[0], topic: TOPIC_2 }, before[1], before[2]]);
    assert.equal(changes.length, 4);
    assert.equal(devices.setTopic(one.id, TOPIC_2), true, 'the same topic again');
    for (const id of ['0'.repeat(16), '__proto__', 'constructor']) assert.equal(devices.setTopic(id, TOPIC), false, id);
    assert.equal(changes.length, 4, 'no onChange when nothing changed');
  });

  test('remove: only by the label of the device, and it leaves no trace', () => {
    const { devices, changes } = make();
    const { id, token } = devices.add(phone, TOPIC_2);
    devices.add(phone, TOPIC);
    for (const [label, other] of [
      ['laptop', id],
      ['constructor', id],
      ['phone', '0'.repeat(16)],
      ['phone', '__proto__'],
      ['phone', 'constructor'],
    ]) {
      assert.equal(devices.remove(label, other), false, `${label} ${other}`);
    }
    assert.equal(changes.length, 2);
    assert.ok(devices.byToken(token));
    const before = JSON.stringify(devices.snapshot());
    assert.ok(before.includes(sha256Hex(token)) && before.includes(TOPIC_2));
    assert.equal(devices.remove('phone', id), true);
    assert.equal(changes.length, 3);
    assert.equal(devices.byToken(token), null);
    const after = JSON.stringify(devices.snapshot());
    assert.ok(!after.includes(sha256Hex(token)) && !after.includes(TOPIC_2) && !after.includes(id));
    assert.equal(devices.remove('phone', id), false);
    assert.equal(changes.length, 3);
  });

  // Changes on purpose in v1.8.1: get and touch.
  test('get: a copy of one record, null for an unknown id', () => {
    const { devices } = make();
    const { id } = devices.add(phone, TOPIC);
    assert.match(id, DEVICE_ID);
    assert.deepEqual(devices.get(id), devices.snapshot()[0]);
    devices.get(id).topic = TOPIC_2;
    assert.equal(devices.get(id).topic, TOPIC);
    for (const other of ['0'.repeat(16), '__proto__', 'constructor', undefined]) assert.equal(devices.get(other), null, String(other));
  });

  test('touch sets lastSync to now, on that device only, and says so', () => {
    const { c, changes, devices } = make();
    const one = devices.add(phone, TOPIC);
    const two = devices.add(phone, TOPIC);
    c.t += 5_000;
    assert.equal(devices.touch(one.id), true);
    assert.equal(devices.get(one.id).lastSync, c.t);
    assert.equal(devices.get(two.id).lastSync, null);
    assert.equal(changes.length, 3);
    for (const other of ['0'.repeat(16), '__proto__']) assert.equal(devices.touch(other), false, other);
    assert.equal(changes.length, 3);
  });

  test('what goes out is a copy', () => {
    const { devices } = make();
    const { id, token } = devices.add(phone, TOPIC);
    devices.byToken(token).label = 'laptop';
    devices.snapshot()[0].topic = TOPIC_2;
    devices.list('phone')[0].created = 0;
    assert.equal(devices.snapshot()[0].label, 'phone');
    assert.equal(devices.snapshot()[0].topic, TOPIC);
    assert.notEqual(devices.snapshot()[0].created, 0);
    assert.equal(devices.remove('phone', id), true);
  });

  test('revocation at start: a removed label and a replaced key lose their devices, the others keep theirs', () => {
    const { devices } = make();
    const a = devices.add(phone, TOPIC);
    const b = devices.add(laptop, TOPIC_2);
    const saved = devices.snapshot();

    const all = make({ saved }).devices;
    assert.deepEqual(all.snapshot(), saved);
    assert.equal(all.byToken(a.token).id, a.id);

    const removed = make({ keys: keysOf(`laptop:${HASH_B}`), saved }).devices;
    assert.equal(removed.byToken(a.token), null);
    assert.equal(removed.byToken(b.token).id, b.id);
    assert.deepEqual(removed.snapshot().map((r) => r.id), [b.id]);

    const replaced = make({ keys: keysOf(`phone:${HASH_C},laptop:${HASH_B}`), saved }).devices;
    assert.equal(replaced.byToken(a.token), null);
    assert.deepEqual(replaced.list('phone'), []);
    assert.equal(replaced.byToken(b.token).id, b.id);
  });
});
