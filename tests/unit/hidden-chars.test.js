// No hidden characters in the docs and the code (v1.1.3, R16). The description renderer uses U+E000 and U+E001 as placeholders
// and U+2028 and U+2029 are line terminators in JavaScript, so a test or a note that needs one builds it with
// String.fromCharCode. A tool that expands escapes can write the character itself into a file, where nobody sees it (it did,
// twice, while v1.1.3 was written). This test scans every .md and .js file of the repository outside vendor/ and
// tests/fixtures/ (data, and hostile on purpose) and fails on any of the four.
// A file that needs one on purpose goes into ALLOWED with its reason; none does today.
// The scanner is checked on in-memory text (a planted character), so it can't silently pass everything. The four characters are
// built here with String.fromCharCode, so this file holds none.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';

const HIDDEN = [0xe000, 0xe001, 0x2028, 0x2029].map((code) => ({ code, char: String.fromCharCode(code) }));

/** Files that may hold one of the characters, by repo-relative path (forward slashes), with the reason. */
const ALLOWED = {};

/** Directories that are never scanned: the libraries, the fixtures, the dependencies, git's and the runs' own output. */
const SKIPPED_DIRS = new Set(['node_modules', '.git', '.claude', 'vendor', 'fixtures', 'playwright-report']);

/** The hidden characters in a text, as { line, code } (1-based line numbers, counted on \n). */
function hiddenCharsIn(text) {
  const found = [];
  text.split('\n').forEach((line, i) => {
    for (const { code, char } of HIDDEN) if (line.includes(char)) found.push({ line: i + 1, code });
  });
  return found;
}

/** Every .md and .js file under `dir` (relative paths with forward slashes), skipping SKIPPED_DIRS and test-results*. */
function sourceFiles(dir, rel = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const here = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name) || entry.name.startsWith('test-results')) continue;
      out.push(...sourceFiles(dir, here));
    } else if (/\.(md|js)$/.test(entry.name)) {
      out.push(here);
    }
  }
  return out;
}

describe('hidden characters (R16)', () => {
  test('the scanner finds each of the four in a text, with its line', () => {
    for (const { code, char } of HIDDEN) {
      assert.deepEqual(hiddenCharsIn(`one\ntwo ${char} three\nfour`), [{ line: 2, code }]);
    }
    assert.deepEqual(hiddenCharsIn('plain text, U+E000 and U+2028 written as text\nand `String.fromCharCode(0xe000)`'), []);
  });

  test('the scan sees the repository: it reaches the docs and the code it is about', () => {
    const files = sourceFiles(REPO_ROOT);
    for (const expected of ['CLAUDE.md', 'v1/js/untrusted.js', 'tests/helpers/README.md', 'tests/unit/hidden-chars.test.js']) {
      assert.ok(files.includes(expected), `${expected} is scanned`);
    }
    assert.ok(!files.some((f) => f.startsWith('vendor/') || f.startsWith('tests/fixtures/') || f.startsWith('node_modules/')));
  });

  test('no .md or .js file outside vendor/ and tests/fixtures/ holds U+E000, U+E001, U+2028 or U+2029', () => {
    const problems = [];
    for (const file of sourceFiles(REPO_ROOT)) {
      if (ALLOWED[file]) continue;
      const text = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
      for (const { line, code } of hiddenCharsIn(text)) {
        problems.push(`${file}:${line} holds U+${code.toString(16).toUpperCase()}`);
      }
    }
    assert.deepEqual(problems, []);
  });
});
