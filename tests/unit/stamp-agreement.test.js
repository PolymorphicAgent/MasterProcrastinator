// src/version.js and version.json agree (v1.3.1, brief item 22; roadmap section 2.7: "npm test checks that version.js, version.json
// ... agree"). The values are read from the files, never a literal here: they change at every Finalize. It never compares `build`
// with the files: that is `npm run check:stamp`, which passes only after a stamp.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from '../helpers/paths.js';
import { renderStamp } from '../../tools/stamp.mjs';
import { listSiteFiles } from '../../server/lib/allowlist.mjs';
import { parseBlock } from '../../server/lib/swblock.mjs';
import { isVersion } from '../../src/core/semver.js';

const mod = await import(pathToFileURL(path.join(REPO_ROOT, 'src', 'version.js')).href);
const json = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8'));

test('src/version.js and version.json hold the same version and build', () => {
  assert.equal(mod.version, json.version);
  assert.equal(mod.build, json.build);
});

test('the version is X.Y.Z and a version; the build is 16 lowercase hex digits (the placeholder passes)', () => {
  assert.match(json.version, /^\d+\.\d+\.\d+$/);
  assert.ok(isVersion(json.version));
  assert.match(json.build, /^[0-9a-f]{16}$/);
});

// Changes on purpose in v1.7.1: rendered with the killSW that version.json holds, so a tree stamped with --kill-sw passes.
test("both files are byte for byte renderStamp's text for those values", () => {
  const want = renderStamp({ version: json.version, build: json.build, killSW: json.killSW === true });
  for (const file of Object.keys(want)) {
    assert.equal(fs.readFileSync(path.join(REPO_ROOT, ...file.split('/')), 'utf8'), want[file], file);
  }
});

// v1.7.1: only the three values are compared, never the block's hashes, which are stale on every branch until Finalize's stamp.
test("sw.js's block is the placeholder, or names version.json's version, build and cache name", () => {
  const block = parseBlock(fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8'));
  assert.equal(block.problem, undefined);
  if (block.precache === null) return;
  const { version, build, cache } = block.precache;
  assert.deepEqual({ version, build, cache }, { version: json.version, build: json.build, cache: `mp-${json.version}-${json.build}` });
});

test('both files are served (listed by listSiteFiles)', () => {
  const listed = listSiteFiles(REPO_ROOT);
  assert.ok(listed.includes('src/version.js'));
  assert.ok(listed.includes('version.json'));
});
