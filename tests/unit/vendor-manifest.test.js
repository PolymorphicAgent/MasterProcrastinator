// vendor/: every file is in vendor/MANIFEST.json with a matching sha256, and every manifest entry exists (v1.1.1, item 1).
// The manifest is the record of where each vendored byte came from; the tarballs' sha512 were checked against
// tests/fixtures/vendor-sources/npm-view-*.json before unpacking (docs/progress/v1.1.1.md, Log).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';

const VENDOR = path.join(REPO_ROOT, 'vendor');
const manifest = JSON.parse(fs.readFileSync(path.join(VENDOR, 'MANIFEST.json'), 'utf8'));
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Every file under dir, as '/'-separated paths relative to it. */
function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

describe('vendor/MANIFEST.json', () => {
  test('lists every file under vendor/ (MANIFEST.json itself excepted), and every entry exists', () => {
    const listed = manifest.files.map((f) => f.path).sort();
    const onDisk = walk(VENDOR).filter((p) => p !== 'MANIFEST.json').sort();
    assert.deepEqual(onDisk.filter((p) => !listed.includes(p)), [], 'files under vendor/ that the manifest does not list');
    assert.deepEqual(listed.filter((p) => !onDisk.includes(p)), [], 'manifest entries whose file does not exist');
    assert.equal(new Set(listed).size, listed.length, 'a path is listed twice');
  });

  test("every entry's sha256 is the sha256 of the raw bytes on disk", () => {
    assert.ok(manifest.files.length > 0);
    for (const f of manifest.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/, f.path);
      assert.equal(sha256(path.join(VENDOR, f.path)), f.sha256, `${f.path} differs from its manifest sha256`);
    }
  });

  test("every entry names its source: package, version, tarball and license, or the generated stylesheet's source", () => {
    for (const f of manifest.files) {
      assert.match(f.date, /^\d{4}-\d{2}-\d{2}$/, f.path);
      assert.equal(typeof f.license, 'string', f.path);
      if (f.package === null) {
        // The generated stylesheet: no tarball, a source naming the saved CSS.
        assert.equal(f.path, 'fonts/2026-12-05/fonts.css');
        assert.equal(f.tarball, null);
        assert.match(f.source, /google-fonts\/css2\.css/);
      } else {
        assert.ok(f.path.startsWith(`${f.package}/${f.version}/`), `${f.path} is not under vendor/<package>/<version>/`);
        assert.match(f.tarball, /^https:\/\/registry\.npmjs\.org\/.+\.tgz$/, f.path);
      }
    }
  });

  test('the tarball URLs and versions are the saved npm-view ones', () => {
    const dir = path.join(REPO_ROOT, 'tests', 'fixtures', 'vendor-sources');
    const views = fs.readdirSync(dir).filter((n) => /^npm-view-.*\.json$/.test(n));
    assert.equal(views.length, 4);
    for (const file of views) {
      const view = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))[0];
      const entries = manifest.files.filter((f) => f.tarball === view.tarball);
      assert.ok(entries.length > 0, `no manifest entry for ${view.tarball}`);
    }
    const pkgs = new Set(manifest.files.filter((f) => f.package).map((f) => `${f.package}@${f.version}`));
    assert.deepEqual([...pkgs].sort(), ['@fontsource/inter@5.3.0', '@fontsource/share-tech-mono@5.3.0', 'marked@15.0.12', 'three@0.149.0']);
  });

  test('each package ships its license file', () => {
    const pkgs = new Set(manifest.files.filter((f) => f.package).map((f) => `${f.package}/${f.version}`));
    for (const p of pkgs) {
      assert.ok(manifest.files.some((f) => f.path.startsWith(`${p}/LICENSE`)), `${p} has no license file`);
    }
  });
});
