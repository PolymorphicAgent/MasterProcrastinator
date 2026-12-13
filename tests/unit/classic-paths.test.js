// Classic fetches its own files by paths relative to the page (v1.1.4, B17): ABOUT.md and the version notes are fetched as
// `ABOUT.md` and `version-readmes/<major>.<minor>.md`, never with a leading slash, so a site served under a path still finds them.
// The scan reads the code of js/ with its comments blanked (tests/helpers/js-code.js).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { stripComments } from '../helpers/js-code.js';
import { classicPath } from '../helpers/paths.js';

const dir = path.dirname(classicPath('js', 'store.js'));
const sources = Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));

/** The string literals (and template texts) of `src`, comments excluded, that start with one of the site-root paths. */
export function rootedPaths(src) {
  const code = stripComments(src);
  return [...code.matchAll(/(['"`])\/(version-readmes\/|ABOUT\.md|latest\.json)/g)].map((m) => m[0]);
}

describe('classic fetches its files by relative paths (B17)', () => {
  test('no string literal in the code of js/ starts with /version-readmes/, /ABOUT.md or /latest.json', () => {
    const found = Object.entries(sources).flatMap(([file, src]) => rootedPaths(src).map((p) => `${file}: ${p}`));
    assert.deepEqual(found, []);
  });

  test('the scanner can fail: a rooted path is found, a relative one and a commented one are not', () => {
    assert.deepEqual(rootedPaths("const p = '/version-readmes/' + v;"), ["'/version-readmes/"]);
    assert.deepEqual(rootedPaths('fetch("/ABOUT.md")'), ['"/ABOUT.md']);
    assert.deepEqual(rootedPaths('fetch(`/latest.json`)'), ['`/latest.json']);
    assert.deepEqual(rootedPaths("const p = 'version-readmes/' + v; fetch('ABOUT.md'); // fetch('/latest.json')\n/* '/ABOUT.md' */"), []);
  });

  test("showVersionReadme's path expression starts with the literal 'version-readmes/'", () => {
    const code = stripComments(sources['utils.js']);
    const body = /async function showVersionReadme\(\)\s*\{([\s\S]*?)\n\}/.exec(code)?.[1] ?? '';
    assert.match(body, /const path = 'version-readmes\/'\s*\+/);
    assert.match(body, /fetch\(path\)/);
    assert.match(sources['utils.js'], /fetch\('ABOUT\.md'\)/);
  });
});
