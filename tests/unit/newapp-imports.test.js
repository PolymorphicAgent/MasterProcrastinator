// Where a static import of the new app may point (v1.3.1, item 18b). Every e2e run uses --dev, which also serves tests/harness/, so a shipped
// module that imported from there would pass every e2e test and be a 404 in production. For every .js file under src/ (comments blanked):
// each `import ... from '<spec>'`, `import '<spec>'` and `export ... from '<spec>'` has a relative (./ or ../) or root-relative (/) specifier
// (no bare name, no scheme), and its target, resolved against the file, exists on disk in its exact case (every segment is found by
// readdirSync, so a case-folding file system can't hide a wrong spelling) and is allowed by the production allowlist (`isAllowed(target,
// { dev: false })`). A dynamic `import(` is core-greps.test.js's rule.
//
// Mutation this file must fail on (shown once in a scratch copy, never committed): checking the target with { dev: true } (the planted
// tests/harness import passes).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { isAllowed } from '../../server/lib/allowlist.mjs';
import { stripComments } from '../helpers/js-code.js';
import { REPO_ROOT } from '../helpers/paths.js';

/** The specifiers of the static imports and re-exports of a source. */
function specifiers(code) {
  const out = [];
  // A statement starts at a line start or after `;`, `{` or `}`, so the word inside a string ('import') is not one.
  for (const m of code.matchAll(/(?:^|[;{}])[ \t]*(?:import|export)\s+[^'"`;]*?\s*from\s*(['"`])([^'"`]*)\1/gm)) out.push(m[2]);
  for (const m of code.matchAll(/(?:^|[;{}])[ \t]*import\s*(['"`])([^'"`]*)\1/gm)) out.push(m[2]);
  return out;
}

/** [{ file, spec, why }] for a set of sources { 'src/...js': text }; `exists(rel)` says whether a repository path exists with exactly that spelling. */
function judge(sources, exists) {
  const problems = [];
  for (const [file, text] of Object.entries(sources)) {
    for (const spec of specifiers(stripComments(text))) {
      const relative = spec.startsWith('./') || spec.startsWith('../');
      const rooted = spec.startsWith('/') && !spec.startsWith('//');
      if (!relative && !rooted) {
        problems.push({ file, spec, why: 'not a relative or root-relative path' });
        continue;
      }
      const target = rooted ? path.posix.normalize(spec.slice(1)) : path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
      if (target.startsWith('..') || path.posix.isAbsolute(target)) problems.push({ file, spec, why: 'leaves the repository' });
      else if (!exists(target)) problems.push({ file, spec, why: 'target not found in its exact case' });
      else if (!isAllowed(target, { dev: false, caseInsensitive: false })) problems.push({ file, spec, why: 'target is not served in production' });
    }
  }
  return problems;
}

/** Does the path exist with exactly this spelling? Each segment is looked up in its directory listing. */
function existsOnDisk(rel) {
  let dir = REPO_ROOT;
  const segments = rel.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i++) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return false;
    }
    const hit = entries.find((e) => e.name === segments[i]);
    if (!hit) return false;
    if (i < segments.length - 1 && !hit.isDirectory()) return false;
    dir = path.join(dir, hit.name);
  }
  return segments.length > 0 && fs.statSync(dir).isFile();
}

function readSrc() {
  const out = {};
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) out[path.relative(REPO_ROOT, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(path.join(REPO_ROOT, 'src'));
  return out;
}

describe('the new app imports only what production serves', () => {
  test('every static import of src/ resolves to an existing, served file', () => {
    const sources = readSrc();
    assert.ok(sources['src/main.js'] && sources['src/core/store.js'], 'the scan reads src/');
    assert.deepEqual(judge(sources, existsOnDisk), []);
  });

  test('the scan sees the imports of main.js (it is not vacuous)', () => {
    const found = specifiers(stripComments(readSrc()['src/main.js']));
    for (const want of ['./core/store.js', './core/adapters.js', './version.js', './ui/preview-banner.js', './ui/select-mode.js']) assert.ok(found.includes(want), want);
  });

  const files = new Set(['src/core/store.js', 'src/ui/a.js', 'tests/harness/core.js', 'src/version.js', 'package.json']);
  const exists = (rel) => files.has(rel);
  const plant = (text, file = 'src/ui/a.js') => judge({ [file]: text }, exists).map((p) => p.why);

  test('planted sources: a harness import, a bare name, a scheme, a missing target and a wrong case fail', () => {
    assert.deepEqual(plant("import x from '../../tests/harness/core.js';"), ['target is not served in production']);
    assert.deepEqual(plant("import x from 'lodash';"), ['not a relative or root-relative path']);
    assert.deepEqual(plant("import x from 'https://x.test/a.js';"), ['not a relative or root-relative path']);
    assert.deepEqual(plant("import x from '//x.test/a.js';"), ['not a relative or root-relative path']);
    assert.deepEqual(plant("import x from '../core/missing.js';"), ['target not found in its exact case']);
    assert.deepEqual(plant("import x from '../core/Store.js';"), ['target not found in its exact case']);
    assert.deepEqual(plant("import x from '../../package.json';"), ['target is not served in production']);
    assert.deepEqual(plant("export * from '../../tests/harness/core.js';"), ['target is not served in production']);
    assert.deepEqual(plant("import '../../../outside.js';"), ['leaves the repository']);
    assert.deepEqual(plant("import {\n  a,\n  b,\n} from '../../tests/harness/core.js';"), ['target is not served in production']);
  });

  test('planted sources: a relative or root-relative import of a served file, a re-export, and a comment pass', () => {
    assert.deepEqual(plant("import { a } from '../core/store.js';"), []);
    assert.deepEqual(plant("import { a } from '/src/core/store.js';"), []);
    assert.deepEqual(plant("export { a } from '../core/store.js';"), []);
    assert.deepEqual(plant("import '../version.js';"), []);
    assert.deepEqual(plant("const mode = { status: 'import', name: 'export' }; const t = 'import';"), []);
    assert.deepEqual(plant("// import x from 'lodash';\n/* import y from '../../tests/harness/core.js'; */"), []);
  });
});
