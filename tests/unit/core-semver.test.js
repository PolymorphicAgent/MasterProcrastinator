// tests/unit/core-semver.test.js (v1.2.1, item 15): src/core/semver.js, strict SemVer 2.0.0 (roadmap §2.7).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { compareVersions, isVersion, parseVersion } from '../../src/core/semver.js';

describe('compareVersions', () => {
  test('§2.7: numbers are compared as numbers, never as text', () => {
    assert.equal(compareVersions('1.3.10', '1.3.9'), 1);
    assert.equal(compareVersions('1.10.0', '1.9.4'), 1);
    assert.equal(compareVersions('2.0.0', '1.10.0'), 1);
    assert.equal(compareVersions('1.3.9', '1.3.10'), -1);
    assert.equal(compareVersions('1.9.4', '1.10.0'), -1);
    assert.equal(compareVersions('10.0.0', '9.99.99'), 1);
  });

  test('equal versions give 0, and the build is ignored', () => {
    assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
    assert.equal(compareVersions('1.2.3+a', '1.2.3+b'), 0);
    assert.equal(compareVersions('1.2.3-rc.1+x', '1.2.3-rc.1'), 0);
    assert.equal(compareVersions('0.0.0', '0.0.0'), 0);
  });

  test('a prerelease is below the same version without one: 2.0.0-rc < 2.0.0, and above the version before', () => {
    assert.equal(compareVersions('2.0.0-rc', '2.0.0'), -1);
    assert.equal(compareVersions('2.0.0', '2.0.0-rc'), 1);
    assert.equal(compareVersions('2.0.0-rc', '1.10.0'), 1);
  });

  test('SemVer\'s own precedence example is strictly increasing, in both directions', () => {
    const list = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0'];
    for (let i = 0; i < list.length; i++) {
      for (let j = 0; j < list.length; j++) {
        assert.equal(compareVersions(list[i], list[j]), Math.sign(i - j), `${list[i]} vs ${list[j]}`);
      }
    }
  });

  test('prerelease identifiers: numeric as numbers, numeric below alphanumeric, alphanumeric by code unit', () => {
    assert.equal(compareVersions('1.0.0-2', '1.0.0-10'), -1);
    assert.equal(compareVersions('1.0.0-9', '1.0.0-a'), -1);
    assert.equal(compareVersions('1.0.0-B', '1.0.0-a'), -1); // 'B' (66) before 'a' (97)
    assert.equal(compareVersions('1.0.0-a-b', '1.0.0-a'), 1);
  });

  test('a string that is not a version throws a TypeError that names the function and the argument', () => {
    assert.throws(() => compareVersions('1.2', '1.2.3'), { name: 'TypeError', message: /compareVersions: a/ });
    assert.throws(() => compareVersions('1.2.3', 'v1.2.3'), { name: 'TypeError', message: /compareVersions: b/ });
    assert.throws(() => compareVersions(1, '1.2.3'), TypeError);
    assert.throws(() => compareVersions('1.2.3', null), TypeError);
  });
});

describe('parseVersion and isVersion', () => {
  test('a version gives frozen parts; a numeric prerelease identifier is a number; the build is kept', () => {
    const v = parseVersion('1.20.3-alpha.7.x-y+build.5.abc');
    assert.deepEqual({ ...v, prerelease: [...v.prerelease], build: [...v.build] }, {
      major: 1, minor: 20, patch: 3, prerelease: ['alpha', 7, 'x-y'], build: ['build', '5', 'abc'],
    });
    assert.equal(Object.isFrozen(v), true);
    assert.equal(Object.isFrozen(v.prerelease), true);
    assert.equal(Object.isFrozen(v.build), true);
    const plain = parseVersion('0.0.0');
    assert.deepEqual([plain.major, plain.minor, plain.patch, plain.prerelease.length, plain.build.length], [0, 0, 0, 0, 0]);
    assert.deepEqual([...parseVersion('1.0.0-0.3.7').prerelease], [0, 3, 7]);
    assert.deepEqual([...parseVersion('1.0.0-x.7.z.92').prerelease], ['x', 7, 'z', 92]);
    assert.deepEqual([...parseVersion('1.0.0+0.build').build], ['0', 'build']);
  });

  test('invalid inputs give null and make compareVersions throw', () => {
    const bad = ['1.2', '01.2.3', '1.02.3', '1.2.03', '1.2.3.4', ' 1.2.3', '1.2.3 ', 'v1.2.3', '1.2.3-', '1.2.3-01', '1.2.3-a..b', '1.2.3+',
      '1.2.3-a+', '', '1.2.3\n', '1.2.x', '-1.2.3', '1.2.3-a_b', '9007199254740993.0.0', '1.9007199254740993.0', '1.0.9007199254740992',
      '1.0.0-9007199254740993', '1.2.3-é'];
    for (const text of bad) {
      assert.equal(parseVersion(text), null, JSON.stringify(text));
      assert.equal(isVersion(text), false);
      assert.throws(() => compareVersions(text, '1.0.0'), TypeError, JSON.stringify(text));
    }
    for (const v of [null, undefined, 1, 1.5, {}, [], ['1.2.3'], true, { toString: () => '1.2.3' }]) {
      assert.equal(parseVersion(v), null);
      assert.equal(isVersion(v), false);
    }
  });

  test('the largest safe integer is accepted', () => {
    assert.equal(parseVersion('9007199254740991.0.0').major, 9007199254740991);
    assert.equal(isVersion('1.0.0-rc.1'), true);
    assert.equal(isVersion('1.1.6'), true);
  });
});
