// No machine path, user name or e-mail address in a tracked file (v1.1.6, item 11). The repository is pushed to GitHub, and a
// path like a home folder or a Windows user folder names the person and the machine that wrote it. The patterns are in
// tests/helpers/machine-patterns.js, built from pieces; so are the planted strings and the allow-list below, so this file
// holds none of what it looks for. Scanned: every tracked text file outside vendor/ (packed libraries) and tests/fixtures/
// (data, hostile on purpose). When git cannot run the test fails and names the cause; it never skips.
//
// The allow-list is exact: a (file, matched text) pair with its reason. An entry that matches nothing fails, so a stale
// entry is caught. Every other hit fails, listed by file, line and kind (never spelled out). A new hit is judged where it
// is found: rebuild the string from pieces, or add an entry here with its reason.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';
import { findings, isExampleHost, isUrlUserinfo } from '../helpers/machine-patterns.js';
import { trackedFiles } from '../helpers/repo-lint.js';

const PROFILE_VAR = `%${'User'}Profile%`;
const LOCAL_DATA_VAR = `%LOCAL${'APP'}DATA%`;
const SCHOOL_ADDRESS = `you@${'school'}.edu`;

/** { file, text, reason }: `text` is the exact matched text. */
const ALLOWED = [
  { file: 'docs/agents/new-machine.md', text: PROFILE_VAR, reason: "a documented example: where the owner's .wslconfig goes on the Windows side" },
  { file: 'docs/progress/v1.1.0.md', text: LOCAL_DATA_VAR, reason: "a history line: where that session's Playwright browsers were installed" },
  { file: 'proposals/ui-proposals.html', text: SCHOOL_ADDRESS, reason: 'a form placeholder in a design mockup' },
  { file: 'proposals/ui-proposals-r2.html', text: SCHOOL_ADDRESS, reason: 'a form placeholder in a design mockup' },
];

const SKIPPED = (file) => file.startsWith('vendor/') || file.startsWith('v1/vendor/') || file.startsWith('tests/fixtures/');

describe('the tracked files hold no machine path and no e-mail address', () => {
  let scanned = 0;
  let hits = [];
  before(async () => {
    for (const file of (await trackedFiles()).filter((f) => !SKIPPED(f))) {
      const full = path.join(REPO_ROOT, file);
      let stat;
      try {
        stat = fs.lstatSync(full);
      } catch (err) {
        if (err.code === 'ENOENT') continue; // tracked but deleted in the working tree: nothing to scan
        throw err;
      }
      if (!stat.isFile()) continue; // a symlink or a submodule: git holds the link, not text
      const bytes = fs.readFileSync(full);
      if (bytes.subarray(0, 8000).includes(0)) continue; // binary
      scanned++;
      for (const h of findings(bytes.toString('utf8'))) hits.push({ file, ...h });
    }
  });

  test('it scanned the tree (a scan that reads nothing must fail)', () => {
    assert.ok(scanned > 200, `scanned ${scanned} files`);
  });

  test('every hit is on the allow-list', () => {
    const unexpected = hits.filter((h) => !ALLOWED.some((a) => a.file === h.file && a.text === h.text));
    assert.deepEqual(
      unexpected.map((h) => `${h.file}:${h.line} (${h.kind})`),
      [],
      'rebuild the string from pieces, or allow it above with its reason',
    );
  });

  test('every allow-list entry still matches something (a stale entry fails)', () => {
    for (const a of ALLOWED) {
      assert.ok(hits.some((h) => h.file === a.file && h.text === a.text), `${a.file}: nothing matches the allowed string (${a.reason}); delete the entry`);
    }
  });
});

describe('the patterns, on planted strings', () => {
  const kinds = (text) => findings(text).map((f) => f.kind);
  const U = 'Us' + 'ers';
  const HOME = 'ho' + 'me';

  test('a home folder with a real name, on Linux and macOS', () => {
    assert.deepEqual(kinds(`cd /${HOME}/alice/src/app`), ['home']);
    assert.deepEqual(kinds(`open /${U}/bob/Library`), ['home']);
    assert.deepEqual(kinds(`/mnt/c/${U}/carol/Downloads`), ['home']);
  });

  test('a home folder with no slash after the name: bare, in a command, an assignment, quotes or at the end of a sentence (FX-7)', () => {
    for (const bare of [`cd /${HOME}/alice`, `HOME=/${HOME}/alice\n`, `"/${HOME}/alice"`, `'/${U}/bob'`, `\`/${HOME}/alice\``, `~ is /${HOME}/alice.`, `(/${HOME}/alice)`, `/${U}/carol`, `path=/${HOME}/dev-user_1\nnext`]) {
      assert.deepEqual(kinds(bare), ['home'], JSON.stringify(bare));
    }
    assert.deepEqual(findings(`cd /${HOME}/alice`).map((f) => f.text), [`/${HOME}/alice`]);
    assert.deepEqual(kinds(`/${HOME}/alice/x and /${HOME}/bob`), ['home', 'home'], 'with and without the slash');
    for (const ok of [`/${HOME}/<you>`, `/${U}/<name>`, `/${HOME}/$USER`, `/${HOME}/%USER%`, `/${HOME}/{name}`, `/${HOME}/.hidden`, `/${HOME}/`, `/${HOME}`, `/${HOME}\n`, `a /${HOME} folder`, `/${U}/ and`]) {
      assert.deepEqual(kinds(ok), [], JSON.stringify(ok));
    }
  });

  test('a placeholder name is no name', () => {
    for (const ok of [`/${HOME}/<you>/src`, `/${U}/<name>/x`, `/${HOME}/<x>/`, `/${HOME}/$USER/x`, `/${HOME}/{name}/x`, `/${HOME}/ and more`, `a /${HOME}/ folder`]) {
      assert.deepEqual(kinds(ok), [], ok);
    }
  });

  test('a Windows user path, with a slash, one backslash or two', () => {
    assert.deepEqual(kinds(`C:\\${U}\\dave\\x`), ['windows-user']);
    assert.deepEqual(kinds(`D:\\\\${U}\\\\dave`), ['windows-user']);
    assert.deepEqual(kinds(`c:/${U}/dave`), ['windows-user']);
    assert.deepEqual(kinds(`<drive>:\\${U}\\<x>\\`), [], 'a placeholder for the drive is no drive');
    assert.deepEqual(kinds(`C:\\src\\master-procrastinator`), [], 'a short path outside the users folder');
  });

  test('the application-data spellings: the folder name and the percent variables', () => {
    assert.deepEqual(kinds(`C:\\x\\${'App' + 'Data'}\\Local`), ['app-data']);
    assert.deepEqual(kinds(`${LOCAL_DATA_VAR}\\ms-playwright`), ['app-data']);
    assert.deepEqual(kinds(`%${'App' + 'Data'}%\\npm`), ['app-data']);
    assert.deepEqual(kinds(`${PROFILE_VAR}\\.wslconfig`), ['app-data']);
    assert.deepEqual(kinds(`$env:LOCAL${'APP' + 'DATA'}`), ['app-data']);
  });

  test('an e-mail address', () => {
    assert.deepEqual(kinds(`mail ${'erin'}@${'mail'}.org now`), ['email']);
    assert.deepEqual(kinds(`Co-Authored-By: Name <${'name'}@${'users.noreply.github'}.com>`), ['email']);
    assert.deepEqual(findings(`${SCHOOL_ADDRESS}`).map((f) => f.text), [SCHOOL_ADDRESS]);
  });

  test("a URL's user-and-password part is not an address, and neither is an address at a reserved example host", () => {
    assert.deepEqual(kinds('fetch("https://user:pass@host.org/x")'), []);
    assert.deepEqual(kinds('https://user@host.org/'), []);
    assert.deepEqual(kinds('ftp://anon:secret%40@files.org/'), []);
    for (const ok of ['a@example.com', 'a@mail.example.com', 'a@host.example', 'a@x.test', 'A@Example.COM']) assert.deepEqual(kinds(ok), [], ok);
    // but an address on the same line after a URL is still found
    assert.deepEqual(kinds(`see https://host.org/x and mail ${'erin'}@${'mail'}.org`), ['email']);
    // npm and CDN spellings that contain an at sign are no addresses
    for (const ok of ['npm i @types/node', 'three@0.149.0/build', '@fontsource/inter@5.3.0', 'playwright@1.64.1', '@playwright/test']) assert.deepEqual(kinds(ok), [], ok);
  });

  test('line numbers and order', () => {
    const f = findings(`one\n/${HOME}/alice/x\n\nmail ${'erin'}@${'mail'}.org`);
    assert.deepEqual(f.map((x) => [x.kind, x.line]), [['home', 2], ['email', 4]]);
  });

  test('the two small judges', () => {
    assert.ok(isExampleHost('example.com') && isExampleHost('x.example') && isExampleHost('a.b.test'));
    assert.ok(!isExampleHost('notexample.com') && !isExampleHost('example.org') && !isExampleHost('testing'));
    assert.ok(isUrlUserinfo('https://user:') && isUrlUserinfo('https://') && !isUrlUserinfo('https://host/path '));
  });
});
