// The docs name what exists (v1.1.6, item 12; the README's Development section joins in item 16). docs/agents/new-machine.md is
// what a new session reads first, so it must carry no version marker that went stale ("from v1.1.6", "until it exists"), and
// every `npm run <name>` it gives is a package.json script and every file under tools/, tests/, docs/, deploy/, server/ ... that
// it names is there. The reader and the verdict are in tests/helpers/docs-commands.js.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';
import { commandProblems, npmRunNames, repoPathsIn, staleMarkers } from '../helpers/docs-commands.js';

const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
const read = (file) => fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
const exists = (p) => fs.existsSync(path.join(REPO_ROOT, p));

describe('docs/agents/new-machine.md', () => {
  const text = read('docs/agents/new-machine.md');

  test('it has no version marker: no "from v1.1.5", "until v1.1.6", "(From v1.1.6)" or "until it exists"', () => {
    assert.deepEqual(staleMarkers(text), []);
    assert.doesNotMatch(text, /\b(from|until) v1\.1\.[56]\b/i);
    assert.doesNotMatch(text, /until it exists/i);
    assert.doesNotMatch(text, /^Markers:/m, 'the legend is gone too');
  });

  test('every `npm run <name>` it gives is a package.json script, and it names at least the ones it must', () => {
    const names = npmRunNames(text);
    assert.ok(names.includes('doctor'), `read ${names.length} names; doctor is among them`);
    for (const name of names) assert.ok(Object.hasOwn(pkg.scripts, name), `npm run ${name}: not a package.json script`);
  });

  test('every tools/, tests/, docs/, deploy/ and server/ path it names exists', () => {
    const paths = repoPathsIn(text);
    assert.ok(paths.includes('tools/check-container.mjs') && paths.includes('tools/look.mjs'), `read ${paths.length} paths`);
    assert.deepEqual(paths.filter((p) => !exists(p)), []);
  });

  test('the whole verdict is empty', () => {
    assert.deepEqual(commandProblems(text, { scripts: pkg.scripts, exists }), []);
  });

  test("docs/agents/rules.md's {MP_WORKERS} row carries no marker either", () => {
    assert.deepEqual(staleMarkers(read('docs/agents/rules.md')), []);
  });
});

describe('the reader and the verdict, on planted text', () => {
  const scripts = { doctor: 'x', 'test:unit': 'x', test: 'x' };
  const here = new Set(['tools/doctor.mjs', 'docs/agents/new-machine.md', 'deploy/']);
  const verdict = (text) => commandProblems(text, { scripts, exists: (p) => here.has(p) });

  test('a clean text has no problem', () => {
    assert.deepEqual(verdict('Run `npm run doctor`, then `npm.cmd run test:unit`; see tools/doctor.mjs and docs/agents/new-machine.md.'), []);
  });

  test('a left marker, in any case or bracket form, is a problem', () => {
    for (const text of ['`npm run doctor` **(from v1.1.6)**', 'From v1.1.6 it exists', '(until v1.1.5 merges)', 'Until it exists, by hand', 'FROM V1.1.5']) {
      assert.ok(verdict(text).some((p) => p.what === 'marker'), text);
    }
    assert.deepEqual(verdict('a later version, v1.1.6, is fine; so is "from v1.2"'), []);
  });

  test('a misspelled script is a problem', () => {
    assert.deepEqual(verdict('`npm run doctorr`'), [{ what: 'npm run', detail: 'doctorr is not a package.json script' }]);
    assert.deepEqual(verdict('npm run test:e2e'), [{ what: 'npm run', detail: 'test:e2e is not a package.json script' }]);
  });

  test('a path that is not there is a problem; a placeholder, a wildcard, a URL path and a branch name are not read', () => {
    assert.deepEqual(verdict('see tools/missing.mjs'), [{ what: 'path', detail: 'tools/missing.mjs does not exist' }]);
    assert.deepEqual(verdict('see deploy/ and tools/doctor.mjs.'), []);
    assert.deepEqual(verdict('docs/<name>.md, tests/*.js, https://host.test/tools/x.mjs, a docs/machine-move branch, tools/{a,b}.mjs, ~/src/tools/z.mjs'), []);
    assert.deepEqual(repoPathsIn('`docs/progress/state.md`, then `tests/e2e/classic/smoke-engines.spec.js`'), ['docs/progress/state.md', 'tests/e2e/classic/smoke-engines.spec.js']);
  });
});
