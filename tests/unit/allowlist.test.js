// The allowlist module (server/lib/allowlist.mjs, v1.1.5 item 1): its data, isAllowed with both case rules (this machine
// exercises only one by default, and the container runs the other), and listSiteFiles on throwaway trees and on this checkout.
// The expectations are spelled out here on purpose: the test must not follow a mistake in the module.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { DEV_ONLY, SITE, isAllowed, listSiteFiles } from '../../server/lib/allowlist.mjs';
import { REPO_ROOT } from '../helpers/paths.js';

const EXACT = { caseInsensitive: false };
const FOLDED = { caseInsensitive: true };
const both = (fn) => {
  fn(EXACT, 'exact');
  fn(FOLDED, 'case-insensitive');
};

describe('SITE and DEV_ONLY', () => {
  test('SITE is exactly the files and directories of the brief, frozen, directories ending in "/"', () => {
    assert.deepEqual(
      SITE.map((e) => `${e.kind}:${e.path}`),
      [
        'file:index.html', 'file:ABOUT.md', 'file:next.html', 'file:version.json', 'dir:js/', 'dir:css/', 'dir:img/', 'dir:vendor/',
        'dir:version-readmes/', 'dir:v1/', 'dir:src/', 'dir:styles/',
      ],
    );
    assert.ok(Object.isFrozen(SITE));
    for (const e of SITE) assert.ok(Object.isFrozen(e), e.path);
  });
  test('DEV_ONLY is tests/harness/ only (v1.3.1 moved src/ into SITE), frozen', () => {
    assert.deepEqual(DEV_ONLY.map((e) => `${e.kind}:${e.path}`), ['dir:tests/harness/']);
    assert.ok(Object.isFrozen(DEV_ONLY));
    for (const e of DEV_ONLY) assert.ok(Object.isFrozen(e), e.path);
  });
  test('a "dir" path ends in "/", a "file" path does not, and nothing is root-absolute', () => {
    for (const e of [...SITE, ...DEV_ONLY]) {
      assert.equal(e.path.endsWith('/'), e.kind === 'dir', e.path);
      assert.ok(!e.path.startsWith('/') && !e.path.includes('\\'), e.path);
    }
  });
});

describe('isAllowed', () => {
  test('the root means index.html', () => both((o, label) => assert.equal(isAllowed('', o), true, label)));

  test('listed files, listed directories (with or without the slash), and anything under a directory', () =>
    both((o, label) => {
      for (const p of [
        'index.html', 'ABOUT.md', 'js', 'js/', 'css', 'css/', 'img', 'img/', 'vendor', 'vendor/', 'version-readmes', 'version-readmes/',
        'js/app.js', 'js/sub/deep/x.js', 'css/styles.css', 'vendor/three/0.149.0/build/three.min.js', 'img/a.png', 'version-readmes/1.0.md',
        'v1', 'v1/', 'v1/index.html', 'v1/js/app.js', 'v1/vendor/three/0.149.0/build/three.min.js',
        'next.html', 'version.json', 'src', 'src/', 'src/main.js', 'src/core/store.js', 'styles', 'styles/', 'styles/preview.css',
        'js/sub/', 'js/nonexistent-file', // existence is the file system's business, not the allowlist's
      ]) {
        assert.equal(isAllowed(p, o), true, `${label}: ${p}`);
      }
    }));

  test('everything else is private, a private directory\'s own name included (no 301 may reveal it)', () =>
    both((o, label) => {
      for (const p of [
        'package.json', 'package-lock.json', 'server', 'server/', 'server/mp-server.mjs', 'deploy', 'deploy/.env', 'tests', 'tests/',
        'tests/unit/x.test.js', 'tests/harness', 'tests/harness/page.html', 'docs', 'docs/decisions.md', 'proposals/x.html', '.git',
        '.git/HEAD', 'node_modules', 'node_modules/x/y.js', 'latest.json', 'README.md', 'CLAUDE.md', 'playwright.config.js', '.env',
        '.gitignore', 'sw.js', 'real.html', 'next.htm', 'nextx.html', 'version.json/', 'stylesx/a.css', 'srcx/a.js', 'v10', 'v10/x', 'v1x/index.html', 'xv1/index.html', 'manifest.webmanifest',
      ]) {
        assert.equal(isAllowed(p, o), false, `${label}: ${p}`);
      }
    }));

  test('a name that merely starts like a listed one is not under it', () =>
    both((o, label) => {
      for (const p of ['js2/a.js', 'jsx', 'css-old/x.css', 'index.html.bak', 'index.htm', 'ABOUT.md.bak', 'ABOUT.mdx', 'vendors/x.js', 'imgs/a.png', 'version-readmes-old/1.md', 'index.html2', 'v1old/index.html']) {
        assert.equal(isAllowed(p, o), false, `${label}: ${p}`);
      }
    }));

  test('a file asked for with a trailing slash is not allowed (a directory may have one)', () =>
    both((o, label) => {
      assert.equal(isAllowed('index.html/', o), false, label);
      assert.equal(isAllowed('ABOUT.md/', o), false, label);
      assert.equal(isAllowed('js/', o), true, label);
    }));

  test('only the exact spelling in an exact-case file system, any case where the file system ignores case', () => {
    for (const p of ['JS/app.js', 'Js', 'CSS/styles.css', 'INDEX.HTML', 'index.HTML', 'about.md', 'About.md', 'Vendor/x.js', 'IMG/', 'Version-Readmes/1.0.md']) {
      assert.equal(isAllowed(p, EXACT), false, `exact: ${p}`);
      assert.equal(isAllowed(p, FOLDED), true, `case-insensitive: ${p}`);
    }
    // A private name stays private in every case.
    for (const p of ['SERVER/x.mjs', 'Docs', 'PACKAGE.JSON', 'Tests/Harness/x.html', '.GIT/HEAD', 'README.MD']) {
      assert.equal(isAllowed(p, EXACT), false, `exact: ${p}`);
      assert.equal(isAllowed(p, FOLDED), false, `case-insensitive: ${p}`);
    }
  });

  test('the default follows the platform (win32 and darwin ignore case)', () => {
    const folds = process.platform === 'win32' || process.platform === 'darwin';
    assert.equal(isAllowed('JS/app.js'), folds);
    assert.equal(isAllowed('js/app.js'), true);
  });

  test('DEV_ONLY paths are allowed only with dev', () =>
    both((o, label) => {
      for (const p of ['tests/harness', 'tests/harness/', 'tests/harness/sw-page.html']) {
        assert.equal(isAllowed(p, o), false, `${label}: ${p} in production`);
        assert.equal(isAllowed(p, { ...o, dev: false }), false, `${label}: ${p} with dev false`);
        assert.equal(isAllowed(p, { ...o, dev: true }), true, `${label}: ${p} in dev`);
      }
      // dev adds exactly that directory: the rest of tests/ and everything else private stay private.
      for (const p of ['tests', 'tests/unit/x.test.js', 'server/mp-server.mjs', 'docs/x.md', '.git/HEAD', 'package.json', 'real.html']) {
        assert.equal(isAllowed(p, { ...o, dev: true }), false, `${label}: ${p} in dev`);
      }
      // src/ is in SITE since v1.3.1: allowed in both modes.
      assert.equal(isAllowed('src/main.js', { ...o, dev: false }), true, `${label}: src/main.js in production`);
      assert.equal(isAllowed('src/main.js', { ...o, dev: true }), true, `${label}: src/main.js in dev`);
    }));

  test('the dev-only case rule follows the same flag', () => {
    assert.equal(isAllowed('TESTS/Harness/x.html', { ...EXACT, dev: true }), false);
    assert.equal(isAllowed('TESTS/Harness/x.html', { ...FOLDED, dev: true }), true);
    assert.equal(isAllowed('SRC/x.js', { ...FOLDED, dev: false }), true);
    assert.equal(isAllowed('SRC/x.js', { ...EXACT, dev: false }), false);
  });

  test('it never trusts its input to be clean: dot-segments, empty segments, backslashes, control characters, non-strings', () =>
    both((o, label) => {
      for (const p of [
        'js/../package.json', 'js/..', '../js/app.js', 'js/./app.js', './js/app.js', 'js//app.js', '/js/app.js', '/', '//', 'js\\app.js', 'js/app.js\0',
        'js/a\nb.js', 'js/a\x7f.js', 'js/../../etc/passwd', 'vendor/..', 'tests/harness/../../package.json',
      ]) {
        assert.equal(isAllowed(p, { ...o, dev: true }), false, `${label}: ${JSON.stringify(p)}`);
      }
      for (const p of [undefined, null, 0, {}, [], ['js/app.js']]) assert.equal(isAllowed(p, o), false, `${label}: ${String(p)}`);
    }));
});

describe('listSiteFiles', () => {
  const made = [];
  after(() => {
    for (const d of made) fs.rmSync(d, { recursive: true, force: true });
  });
  const tmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-list-'));
    made.push(d);
    return d;
  };
  const put = (base, rel, body = 'x') => {
    const f = path.join(base, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body);
  };

  test('lists the regular files SITE serves, sorted, and nothing else', () => {
    const base = tmp();
    for (const f of [
      'index.html', 'ABOUT.md', 'js/b.js', 'js/a.js', 'js/sub/deep/c.js', 'css/s.css', 'img/i.png', 'vendor/x/1.0.0/x.js',
      'version-readmes/1.0.md', 'src/m.js', 'styles/a.css', 'next.html', 'version.json',
      // private or not listed: never in the list
      'package.json', 'README.md', 'latest.json', 'server/mp-server.mjs', 'docs/a.md', 'tests/harness/p.html', '.env', 'node_modules/n/i.js', 'deploy/Dockerfile',
    ]) put(base, f);
    assert.deepEqual(listSiteFiles(base), [
      'ABOUT.md', 'css/s.css', 'img/i.png', 'index.html', 'js/a.js', 'js/b.js', 'js/sub/deep/c.js', 'next.html', 'src/m.js', 'styles/a.css',
      'vendor/x/1.0.0/x.js', 'version-readmes/1.0.md', 'version.json',
    ]);
  });

  test('it skips dotfiles, names the path rules refuse, and links (a junction on Windows, a symlink elsewhere)', () => {
    const base = tmp();
    const outside = tmp();
    put(outside, 'secret.txt');
    for (const f of ['index.html', 'js/ok.js', 'js/.hidden.js', 'js/.dir/inner.js', 'js/short~1.js', 'js/a b.js', 'js/50%.js']) {
      try {
        put(base, f);
      } catch {
        // a name the file system refuses is simply not made
      }
    }
    fs.symlinkSync(outside, path.join(base, 'js', 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
    fs.symlinkSync(path.join(base, 'js'), path.join(base, 'css'), process.platform === 'win32' ? 'junction' : 'dir'); // a listed directory that is itself a link
    const list = listSiteFiles(base);
    assert.deepEqual(list, ['index.html', 'js/50%.js', 'js/a b.js', 'js/ok.js']);
  });

  test('a listed entry that is missing, or of the wrong kind, is skipped without an error', () => {
    const base = tmp();
    put(base, 'js/x.js');
    fs.mkdirSync(path.join(base, 'index.html')); // a directory where a file is listed
    put(base, 'ABOUT.md/inner.md'); // ditto
    fs.writeFileSync(path.join(base, 'css'), 'a file where a directory is listed');
    assert.deepEqual(listSiteFiles(base), ['js/x.js']);
    assert.deepEqual(listSiteFiles(path.join(base, 'does-not-exist')), []);
  });

  test('on this checkout it lists the files of the site and none of the private ones', () => {
    const list = listSiteFiles(REPO_ROOT);
    assert.deepEqual(list, [...list].sort());
    for (const f of ['index.html', 'ABOUT.md', 'js/app.js', 'css/styles.css']) assert.ok(list.includes(f), f);
    assert.ok(list.some((f) => f.startsWith('vendor/three/0.149.0/')), 'vendor/');
    assert.ok(list.some((f) => f.startsWith('version-readmes/')), 'version-readmes/');
    assert.ok(list.some((f) => f.startsWith('img/')), 'img/');
    assert.ok(list.includes('v1/index.html') && list.includes('v1/js/app.js'), 'v1/');
    for (const f of ['src/main.js', 'next.html', 'version.json', 'styles/preview.css']) assert.ok(list.includes(f), f);
    for (const f of list) {
      assert.equal(isAllowed(f), true, `${f} is listed but not allowed`);
      assert.ok(!f.split('/').some((s) => s.startsWith('.')), f);
      assert.ok(fs.statSync(path.join(REPO_ROOT, ...f.split('/'))).isFile(), f);
    }
    for (const bad of ['package.json', 'README.md', 'CLAUDE.md', 'latest.json', 'playwright.config.js']) assert.ok(!list.includes(bad), bad);
    assert.ok(!list.some((f) => /^(server|tests|docs|proposals|node_modules|deploy)\//.test(f)));
  });
});
