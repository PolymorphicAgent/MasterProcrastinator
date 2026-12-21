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

  test('the look check bullet says the same-tree noise is not zero, with a measured number (FX-9)', () => {
    const bullet = /- \*\*The look check\*\*[\s\S]*?(?=\n- \*\*)/.exec(text)?.[0].replace(/\s+/g, ' ') ?? '';
    assert.ok(bullet.length > 200, 'the look check bullet is there');
    assert.match(bullet, /noise floor is not zero on a same-tree run/);
    assert.match(bullet, /\b49 pixels\b/);
    assert.match(bullet, /never as 0/);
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

/** The text of the `## <heading>` section of a Markdown document, up to the next `## ` heading ('' when there is none). */
export function sectionOf(markdown, heading) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => l === `## ${heading}`);
  if (start < 0) return '';
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines.slice(start, end < 0 ? undefined : end).join('\n');
}

describe("README.md's Development section (v1.1.6, item 16)", () => {
  const section = sectionOf(read('README.md'), 'Development');

  test('the section is there, and the old Python server line is gone from the whole README', () => {
    assert.ok(section.length > 200, 'a "## Development" section');
    assert.doesNotMatch(read('README.md'), /http\.server/);
    assert.doesNotMatch(read('README.md'), /^## Running it locally/m);
  });

  test('it gives the commands of the brief, and every `npm run <name>` in it is a package.json script', () => {
    const names = npmRunNames(section);
    for (const must of ['serve', 'doctor', 'test:unit', 'test:server']) assert.ok(names.includes(must), `npm run ${must} is in the section`);
    for (const name of names) assert.ok(Object.hasOwn(pkg.scripts, name), `npm run ${name}: not a package.json script`);
    assert.match(section, /\bnpm ci\b/);
    assert.match(section, /PORT=8081 npm run serve/);
    assert.match(section, /\$env:PORT=8081; npm run serve/, 'the PowerShell form');
    assert.match(section, /MP_WORKERS=\d+ npm test/);
    assert.match(section, /\.nvmrc/);
  });

  test('every repository path it names exists, and it links docs/agents/new-machine.md', () => {
    const paths = repoPathsIn(section);
    assert.ok(paths.includes('docs/agents/new-machine.md'), `read ${paths.length} paths: ${paths.join(', ')}`);
    assert.deepEqual(paths.filter((p) => !exists(p)), []);
    assert.deepEqual(commandProblems(section, { scripts: pkg.scripts, exists }), []);
  });

  test("the layout table names the folders and files the brief lists, and each one exists", () => {
    const readme = read('README.md');
    const layout = sectionOf(readme, 'Project layout');
    // Changes on purpose at the switch-over (v1.3.9): classic's js/ and css/ are in v1/ (the table names them there), the root page is the new app's.
    for (const row of ['store', 'untrusted', 'v1/', 'server/', 'tests/', 'tools/', 'deploy/']) assert.ok(layout.includes(row), `the layout table has ${row}`);
    for (const dir of ['server', 'tests', 'tools', 'deploy', 'v1/js', 'v1/css', 'vendor', 'version-readmes', 'proposals', 'docs']) assert.ok(exists(dir), dir);
    assert.ok(exists('v1/js/store.js') && exists('v1/js/untrusted.js') && exists('src/boot/classic.js'));
    assert.ok(!exists('js') && !exists('css'), "classic's folders left the root");
  });

  test('sectionOf reads one section and stops at the next heading', () => {
    const md = '# T\n\n## A\none\n\n## B\ntwo\n\n## C\nthree';
    assert.equal(sectionOf(md, 'B'), '## B\ntwo\n');
    assert.equal(sectionOf(md, 'C'), '## C\nthree');
    assert.equal(sectionOf(md, 'D'), '');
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
