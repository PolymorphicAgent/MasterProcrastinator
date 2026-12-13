// No control bytes in the server's and the tests' sources (v1.1.5 review, STC-2). A raw NUL in server/lib/static.mjs (the
// serveBody cache key) made grep treat the file as binary and git's index call it `-text`, so a diff of it showed "Binary
// files differ". Every file under server/ and tests/, and playwright.config.js, must hold no byte below 0x20 except tab, LF
// and CR: write a NUL as the escape \u0000 in the source. tests/fixtures/ is out of scope, because it holds hostile bytes on
// purpose. The scan reads the tracked files and the new ones that are not ignored, so it also sees a file before its commit.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';

/** The offending bytes of a buffer: [{ offset, byte }], at most `max` of them. */
function controlBytes(buf, max = 5) {
  const found = [];
  for (let i = 0; i < buf.length && found.length < max; i++) {
    const b = buf[i];
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) found.push({ offset: i, byte: b });
  }
  return found;
}

/** Root-relative paths ("/"-separated) of the files in scope. */
function filesInScope() {
  const out = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'server', 'tests', 'playwright.config.js'],
    { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  return out
    .split('\0')
    .filter((p) => p !== '' && !p.startsWith('tests/fixtures/'))
    .filter((p) => fs.existsSync(path.join(REPO_ROOT, p)));
}

describe('control bytes', () => {
  test('the scanner finds a NUL, a bell and an escape, and lets tab, LF and CR through', () => {
    assert.deepEqual(controlBytes(Buffer.from('a\tb\r\nc\n')), []);
    assert.deepEqual(controlBytes(Buffer.from('a\0b')), [{ offset: 1, byte: 0 }]);
    assert.deepEqual(controlBytes(Buffer.from('\x07x\x1b')), [{ offset: 0, byte: 7 }, { offset: 2, byte: 0x1b }]);
    assert.deepEqual(controlBytes(Buffer.from('\x7fé€')), [], 'DEL and non-ASCII bytes are not control bytes here');
  });

  test('the scan sees the server and the tests (so an empty list cannot pass it)', () => {
    const files = filesInScope();
    for (const must of ['server/lib/static.mjs', 'server/mp-server.mjs', 'tests/helpers/mpserver.js', 'playwright.config.js', 'tests/unit/control-bytes.test.js']) {
      assert.ok(files.includes(must), `${must} is not in the scan`);
    }
    assert.ok(!files.some((p) => p.startsWith('tests/fixtures/')), 'tests/fixtures/ is excluded');
  });

  test('no file under server/ or tests/ (fixtures aside), nor playwright.config.js, has a byte below 0x20 other than tab, LF and CR', () => {
    const bad = [];
    for (const rel of filesInScope()) {
      const found = controlBytes(fs.readFileSync(path.join(REPO_ROOT, rel)));
      if (found.length) bad.push(`${rel}: ${found.map((f) => `0x${f.byte.toString(16).padStart(2, '0')} at ${f.offset}`).join(', ')}`);
    }
    assert.deepEqual(bad, [], `write a control character in a string as an escape (\\u0000), not as a raw byte:\n${bad.join('\n')}`);
  });
});
