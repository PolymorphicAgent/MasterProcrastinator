// server/lib/fault.mjs without a server: the mode table, the switch state, the header and body rules (brief item 9). The route
// itself (status codes, headers, production) is tests/server/fault.test.js.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  BEACON_SAMPLE, DUMMY_SW_JS, FAULT_BODY_LIMIT, FAULT_MODES, MIXED_LINE, createFaultState, hasBuildQuery, hasDevHeader, parseFaultBody, withBeacon,
} from '../../server/lib/fault.mjs';
import { BEACON_FORMS } from '../../server/lib/swblock.mjs';
import { TOMBSTONE_JS } from '../../server/lib/tombstone.mjs';

describe('the mode table', () => {
  // Changes on purpose in v1.7.1: four rows more, for the service worker's tests; in v1.7.2: `tombstone` after dummy-sw. Only those two have a worker.
  test('seven rows: dummy-sw, whose worker only skips waiting and never claims, tombstone (v1.7.2), v1-missing (v1.3.9) and the four of v1.7.1', () => {
    assert.deepEqual(FAULT_MODES.map((m) => m.name), ['dummy-sw', 'tombstone', 'v1-missing', 'sw-404', 'precache-mixed', 'precache-fail', 'beacon']);
    assert.equal(FAULT_MODES[0].swScript, DUMMY_SW_JS);
    assert.equal(FAULT_MODES[1].swScript, TOMBSTONE_JS, 'the built-in one, byte for byte');
    for (const m of FAULT_MODES.slice(2)) assert.equal('swScript' in m, false, `${m.name} serves no worker at /sw.js`);
    assert.match(DUMMY_SW_JS, /addEventListener\('install'/);
    assert.match(DUMMY_SW_JS, /skipWaiting\(\)/);
    assert.doesNotMatch(DUMMY_SW_JS.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n'), /claim|fetch|activate/);
    assert.notEqual(DUMMY_SW_JS, TOMBSTONE_JS);
  });

  test('the table and its rows are frozen', () => {
    assert.ok(Object.isFrozen(FAULT_MODES));
    for (const m of FAULT_MODES) assert.ok(Object.isFrozen(m));
  });

  test('the body limit is 1 KiB', () => {
    assert.equal(FAULT_BODY_LIMIT, 1024);
  });
});

describe('createFaultState', () => {
  const modes = [
    { name: 'plain' }, // a mode with no worker (acts on other paths in later versions)
    { name: 'first', swScript: 'FIRST' },
    { name: 'second', swScript: 'SECOND' },
  ];

  test('starts with everything off, and /sw.js serves nothing special', () => {
    const s = createFaultState(modes);
    assert.equal(s.swScript(), null);
    assert.deepEqual(s.active(), []);
    for (const m of modes) assert.equal(s.isOn(m.name), false);
  });

  test('set turns a mode on and off; an unknown mode is refused and changes nothing', () => {
    const s = createFaultState(modes);
    assert.equal(s.set('first', true), true);
    assert.equal(s.isOn('first'), true);
    assert.equal(s.set('first', false), true);
    assert.equal(s.isOn('first'), false);
    for (const name of ['nope', '', '__proto__', 'constructor', 'toString', 'FIRST', undefined, 5, null]) {
      assert.equal(s.set(name, true), false, String(name));
      assert.equal(s.has(name), false, String(name));
    }
    assert.deepEqual(s.active(), []);
  });

  test('switching on twice, or off when it is off, is harmless', () => {
    const s = createFaultState(modes);
    s.set('first', true);
    s.set('first', true);
    assert.deepEqual(s.active(), ['first']);
    s.set('second', false);
    assert.deepEqual(s.active(), ['first']);
    s.set('first', false);
    assert.equal(s.swScript(), null);
  });

  test('/sw.js serves the swScript of the first ACTIVE row that has one, in table order, not in switching order', () => {
    const s = createFaultState(modes);
    s.set('second', true);
    assert.equal(s.swScript(), 'SECOND');
    s.set('first', true);
    assert.equal(s.swScript(), 'FIRST', 'first in the table wins although it was switched on later');
    s.set('first', false);
    assert.equal(s.swScript(), 'SECOND');
    s.set('plain', true);
    assert.equal(s.swScript(), 'SECOND', 'a row without a swScript is never served');
    s.set('second', false);
    assert.equal(s.swScript(), null);
    assert.deepEqual(s.active(), ['plain']);
  });

  test('two states do not share anything', () => {
    const a = createFaultState(modes);
    const b = createFaultState(modes);
    a.set('first', true);
    assert.equal(b.isOn('first'), false);
    assert.equal(b.swScript(), null);
  });

  test('the default table is the real one', () => {
    const s = createFaultState();
    assert.equal(s.has('dummy-sw'), true);
    s.set('dummy-sw', true);
    assert.equal(s.swScript(), DUMMY_SW_JS);
  });

  test('tombstone serves the built-in tombstone; dummy-sw, which is before it in the table, wins over it', () => {
    const s = createFaultState();
    assert.equal(s.set('tombstone', true), true);
    assert.equal(s.swScript(), TOMBSTONE_JS);
    s.set('dummy-sw', true);
    assert.equal(s.swScript(), DUMMY_SW_JS);
    s.set('dummy-sw', false);
    assert.equal(s.swScript(), TOMBSTONE_JS);
    s.set('tombstone', false);
    assert.equal(s.swScript(), null);
  });

  test('v1-missing is a switch of its own and never changes what /sw.js serves', () => {
    const s = createFaultState();
    assert.equal(s.has('v1-missing'), true);
    assert.equal(s.has('V1-MISSING'), false);
    assert.equal(s.isOn('v1-missing'), false);
    s.set('v1-missing', true);
    assert.equal(s.isOn('v1-missing'), true);
    assert.equal(s.swScript(), null);
    assert.deepEqual(s.active(), ['v1-missing']);
    s.set('dummy-sw', true);
    assert.equal(s.swScript(), DUMMY_SW_JS);
    assert.deepEqual(s.active(), ['dummy-sw', 'v1-missing'], 'table order');
    s.set('v1-missing', false);
    assert.equal(s.isOn('v1-missing'), false);
    assert.equal(createFaultState().isOn('v1-missing'), false, 'per state');
  });
});

describe('hasDevHeader: exactly one X-MP-Dev header with the value 1', () => {
  test('accepted: any spelling of the name, spaces around the value', () => {
    for (const raw of [['X-MP-Dev', '1'], ['x-mp-dev', '1'], ['X-Mp-DEV', ' 1 ']]) assert.equal(hasDevHeader(['Host', 'x', ...raw]), true, raw.join(': '));
  });

  test('refused: absent, another value, empty, twice (even with the right value both times), or part of another name', () => {
    assert.equal(hasDevHeader([]), false);
    assert.equal(hasDevHeader(['Host', 'x']), false);
    for (const v of ['0', '', 'true', '1, 1', '11', '01', 'yes']) assert.equal(hasDevHeader(['X-MP-Dev', v]), false, JSON.stringify(v));
    assert.equal(hasDevHeader(['X-MP-Dev', '1', 'x-mp-dev', '1']), false);
    assert.equal(hasDevHeader(['X-MP-Dev', '1', 'X-MP-Dev', '0']), false);
    assert.equal(hasDevHeader(['X-MP-Dev-2', '1']), false);
    assert.equal(hasDevHeader(['X-MP', '1']), false);
  });
});

describe('parseFaultBody', () => {
  const parse = (text) => parseFaultBody(Buffer.from(text, 'utf8'));

  test('{"mode": <string>, "on": <boolean>}; extra keys are ignored', () => {
    assert.deepEqual(parse('{"mode":"dummy-sw","on":true}'), { ok: true, mode: 'dummy-sw', on: true });
    assert.deepEqual(parse(' {"on":false, "mode":"x", "extra": [1]} '), { ok: true, mode: 'x', on: false });
  });

  test('everything else is a bad body', () => {
    for (const bad of ['', 'x', '{', 'null', '[]', '[{"mode":"a","on":true}]', '"mode"', '5', '{}', '{"mode":"a"}', '{"on":true}', '{"mode":1,"on":true}', '{"mode":"a","on":"true"}', '{"mode":"a","on":1}', '{"mode":null,"on":false}', '﻿{"mode":"a","on":true}']) {
      assert.deepEqual(parse(bad), { ok: false }, JSON.stringify(bad));
    }
  });
});

describe('what the v1.7.1 faults put in a response', () => {
  const TAGGED = `<html><body>\n<p>x</p>\n${BEACON_SAMPLE}\n</body></html>\n`;

  test('the beacon goes before the last </body> with a line break, or at the end of a text without one', () => {
    assert.equal(withBeacon('<html><body>\n<p>x</p>\n</body></html>\n'), TAGGED);
    assert.equal(withBeacon('a</body>b</body>'), `a</body>b${BEACON_SAMPLE}\n</body>`);
    assert.equal(withBeacon('abc'), `abc${BEACON_SAMPLE}\n`);
  });

  test("the sample is a tag the worker and check-host know: one of BEACON_FORMS takes it out and leaves the file's own bytes", () => {
    const original = '<html><body>\n<p>x</p>\n</body></html>\n';
    assert.ok(BEACON_FORMS.some((form) => TAGGED.replace(new RegExp(form, 'i'), '') === original));
  });

  test('precache-mixed adds one line', () => {
    assert.match(MIXED_LINE, /^[^\n]+\n$/);
  });

  test('hasBuildQuery: a parameter named b, with or without a value', () => {
    for (const query of ['b=0123456789abcdef', 'b=', 'b', 'x=1&b=2']) assert.equal(hasBuildQuery(query), true, query);
    for (const query of ['', 'x=1', 'bb=1', 'x=b', 'B=1']) assert.equal(hasBuildQuery(query), false, query);
  });
});
