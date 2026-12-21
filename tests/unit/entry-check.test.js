// The entry check's pure part (tests/helpers/entry-check.js, v1.3.0): which classic entry documents a test's pages loaded,
// judged against the base the test belongs to. characterize.js (Playwright) feeds it framenavigated URLs. Messages name a
// pathname, never a query, a hash or content.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { classicDirOf, classicEntries, entryProblems } from '../helpers/entry-check.js';
import { CLASSIC_DIR, V1_DIR } from '../helpers/paths.js';
import { CLASSIC_URL, V1_URL } from '../helpers/urls.js';

const ORIGIN = 'http://127.0.0.1:4321';
const at = (p) => `${ORIGIN}${p}`;
// The pair of entries these cases are about, written out: at the switch-over CLASSIC_URL becomes '/v1/' and the helper's default `urls` becomes
// ['/v1/', '/v1/'], so every case that names '/' passes its `urls` itself (v1.3.9, item 20).
const URLS = ['/', '/v1/'];

describe('classicEntries', () => {
  test('the pathnames u and u + index.html for each url', () => {
    assert.deepEqual([...classicEntries(URLS)].sort(), ['/', '/index.html', '/v1/', '/v1/index.html']);
    assert.deepEqual([...classicEntries(['/x/'])].sort(), ['/x/', '/x/index.html']);
    assert.deepEqual([...classicEntries([])], []);
  });
});

describe('entryProblems', () => {
  test('a load at the base is fine, index.html and a query or hash included', () => {
    assert.deepEqual(entryProblems([at('/')], '/', ORIGIN, URLS), []);
    assert.deepEqual(entryProblems([at('/index.html?a=1#b')], '/', ORIGIN, URLS), []);
    assert.deepEqual(entryProblems([at('/v1/index.html?x#y')], '/v1/', ORIGIN, URLS), []);
    assert.deepEqual(entryProblems([at('/v1/?a=1'), at('/v1/')], '/v1/', ORIGIN, URLS), []); // a reload
  });

  test('a load at the other entry is a problem naming its pathname, and the base was then never loaded', () => {
    const problems = entryProblems([at('/')], '/v1/', ORIGIN, URLS);
    assert.equal(problems.filter((p) => p.startsWith('loaded classic at /,')).length, 1);
    assert.deepEqual(problems, ['loaded classic at /, not at /v1/', 'never loaded classic at /v1/']);
    assert.deepEqual(entryProblems([at('/v1/')], '/', ORIGIN, URLS), ['loaded classic at /v1/, not at /', 'never loaded classic at /']);
  });

  test('a test that loads both is a problem for the one that is not its base', () => {
    assert.deepEqual(entryProblems([at('/v1/'), at('/')], '/v1/', ORIGIN, URLS), ['loaded classic at /, not at /v1/']);
    assert.deepEqual(entryProblems([at('/'), at('/v1/index.html')], '/', ORIGIN, URLS), ['loaded classic at /v1/index.html, not at /']);
  });

  test('only the seed page and blob: URLs: the base was never loaded', () => {
    assert.deepEqual(entryProblems([at('/__mp_seed__'), 'blob:http://127.0.0.1:4321/abc', 'about:blank'], '/v1/', ORIGIN, URLS), [
      'never loaded classic at /v1/',
    ]);
    assert.deepEqual(entryProblems([], '/', ORIGIN, URLS), ['never loaded classic at /']);
  });

  test('another origin is ignored', () => {
    assert.deepEqual(entryProblems(['http://example.test/v1/', at('/v1/')], '/v1/', ORIGIN, URLS), []);
    assert.deepEqual(entryProblems(['http://example.test/'], '/v1/', ORIGIN, URLS), ['never loaded classic at /v1/']);
    assert.deepEqual(entryProblems([at('/v1/'), 'https://127.0.0.1:4321/'], '/v1/', ORIGIN, URLS), []); // another scheme, another origin
  });

  test('/v1 is not an entry (the browser reports /v1/ after the 301), and neither is /v10/ or a file below an entry', () => {
    assert.deepEqual(entryProblems([at('/v1'), at('/')], '/', ORIGIN, URLS), []);
    assert.deepEqual(entryProblems([at('/v10/'), at('/v1/')], '/v1/', ORIGIN, URLS), []);
    assert.deepEqual(entryProblems([at('/v1/js/app.js'), at('/')], '/', ORIGIN, URLS), []);
    assert.deepEqual(entryProblems([at('/v1')], '/v1/', ORIGIN, URLS), ['never loaded classic at /v1/']);
  });

  test('a message holds no query, hash or content', () => {
    const problems = entryProblems([at('/?secret=1#frag')], '/v1/', ORIGIN, URLS);
    for (const p of problems) assert.doesNotMatch(p, /secret|frag|\?|#/);
  });

  test('a malformed URL is ignored, and the urls argument decides what an entry is', () => {
    assert.deepEqual(entryProblems(['not a url', at('/v1/')], '/v1/', ORIGIN, URLS), []);
    assert.deepEqual(entryProblems([at('/v1/'), at('/')], '/v1/', ORIGIN, [V1_URL]), []); // after the switch-over only /v1/ is classic
  });
});

describe('the default urls', () => {
  test('are CLASSIC_URL and V1_URL (what a test that passes none is judged against)', () => {
    for (const [navigations, base] of [[[at('/v1/')], '/v1/'], [[at(CLASSIC_URL)], CLASSIC_URL], [[at(CLASSIC_URL), at(V1_URL)], V1_URL], [[at(V1_URL)], CLASSIC_URL]]) {
      assert.deepEqual(entryProblems(navigations, base, ORIGIN), entryProblems(navigations, base, ORIGIN, [CLASSIC_URL, V1_URL]));
    }
  });
});

describe('classicDirOf', () => {
  test('the folder of each base', () => {
    assert.equal(classicDirOf(V1_URL), V1_DIR);
    assert.equal(classicDirOf(CLASSIC_URL), CLASSIC_DIR);
    assert.equal(V1_DIR, 'v1');
  });
  test('any other base is a TypeError', () => {
    assert.throws(() => classicDirOf('/v2/'), TypeError);
    assert.throws(() => classicDirOf(undefined), TypeError);
  });
});
