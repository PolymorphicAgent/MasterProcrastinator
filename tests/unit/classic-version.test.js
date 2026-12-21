// tests/helpers/classic-version.js: classic's VERSION read from js/globals.js of each classic folder (v1.3.0: the root and
// v1/; since the switch-over only v1/), and the fixture mapping.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, mock, test } from 'node:test';
import { classicVersion, knownUser, withCurrentVersion } from '../helpers/classic-version.js';
import { CLASSIC_DIRS, classicPathIn } from '../helpers/paths.js';

describe('classicVersion', () => {
  // Changes on purpose at the switch-over (v1.3.9): classic lives in one folder, `v1/`, so there is no second folder for the cache to be
  // keyed against; what stays is that the version is read from that folder's own globals.js, the default is CLASSIC_DIR, and a folder
  // that holds no classic (the root, which is the new app) is refused rather than read.
  // Mutation: the default dir '.' (the root has no js/globals.js).
  test('the default folder is v1 and its own globals.js is what is read; the root is no classic folder', async () => {
    const { classicVersion } = await import('../helpers/classic-version.js?own-cache');
    const v1Globals = classicPathIn('v1', 'js', 'globals.js');
    const real = fs.readFileSync;
    const spy = mock.method(fs, 'readFileSync', (file, ...rest) => {
      if (path.resolve(String(file)) === v1Globals) return 'const VERSION = { major: 9, minor: 9, ver: 9.9 };';
      return real(file, ...rest);
    });
    try {
      assert.deepEqual(classicVersion(), { major: 9, minor: 9, ver: 9.9 });
      assert.deepEqual(classicVersion('v1'), { major: 9, minor: 9, ver: 9.9 });
      assert.throws(() => classicVersion('.'), TypeError);
    } finally {
      spy.mock.restore();
    }
  });

  for (const dir of CLASSIC_DIRS) {
    test(`is the VERSION of js/globals.js in ${dir}, as classic stores it (JSON of the object)`, () => {
      const v = classicVersion(dir);
      assert.equal(typeof v.major, 'number');
      assert.equal(typeof v.minor, 'number');
      assert.equal(typeof v.ver, 'number');
      const src = fs.readFileSync(classicPathIn(dir, 'js', 'globals.js'), 'utf8');
      const literal = /const VERSION = (\{[^}]*\})/.exec(src)[1];
      assert.deepEqual(v, JSON.parse(JSON.stringify(new Function(`return (${literal});`)())));
    });
  }

  test('gives a fresh copy each time', () => {
    const a = classicVersion();
    a.major = 99;
    assert.notEqual(classicVersion().major, 99);
  });
});

describe('knownUser and withCurrentVersion', () => {
  test('knownUser: noFirstVisit and the current version, plus extras', () => {
    assert.deepEqual(knownUser({ 'hw.tasks': [] }), { noFirstVisit: 'true', lastLoadedVersion: classicVersion(), 'hw.tasks': [] });
  });

  test('a fixture with lastLoadedVersion gets the current one; nothing else changes', () => {
    const fx = { local: { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 }, 'hw.tasks': [{ id: 't' }] }, files: [1] };
    const out = withCurrentVersion(fx);
    assert.deepEqual(out.local.lastLoadedVersion, classicVersion());
    assert.deepEqual(out.local['hw.tasks'], [{ id: 't' }]);
    assert.deepEqual(out.files, [1]);
    assert.deepEqual(fx.local.lastLoadedVersion, { major: 1, minor: 0, ver: 1 }, 'the input is not modified');
  });

  test('a fixture without lastLoadedVersion (a first visit, a legacy user) and non-fixtures are returned as they are', () => {
    const noKey = { local: { noFirstVisit: 'true' } };
    assert.equal(withCurrentVersion(noKey), noKey);
    const exportFile = { version: 1, tasks: [] };
    assert.equal(withCurrentVersion(exportFile), exportFile);
    assert.equal(withCurrentVersion(null), null);
  });
});
