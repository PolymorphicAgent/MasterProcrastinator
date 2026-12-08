// Every script in tools/ compiles (`node --check`). The tools run only by the parent (tools/look.mjs today, and later the
// doctor, the stamp and the host checks), so a syntax slip would otherwise surface in the middle of a Finalize.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOOLS = path.join(ROOT, 'tools');
const files = fs.existsSync(TOOLS) ? fs.readdirSync(TOOLS).filter((f) => f.endsWith('.mjs')).sort() : [];

test('tools/ has at least one script', () => {
  assert.ok(files.length > 0, 'no tools/*.mjs found');
});

for (const f of files) {
  test(`tools/${f} passes node --check`, () => {
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', path.join(TOOLS, f)], { stdio: 'pipe' }));
  });
}

test('tools/look.mjs parses its arguments', async () => {
  const { parseArgs } = await import(new URL('../../tools/look.mjs', import.meta.url).href);
  const o = parseArgs(['--base', 'a', '--head=b', '--scenario', 'compare,notices', '--tolerance', '2']);
  assert.deepEqual([o.base, o.head, o.scenarios, o.tolerance], ['a', 'b', ['compare', 'notices'], 2]);
  assert.throws(() => parseArgs(['--head', 'b']), /--base and --head are required/);
  assert.throws(() => parseArgs(['--base', 'a', '--head', 'b', '--scenario', 'nope']), /unknown scenario/);
  assert.throws(() => parseArgs(['--base', 'a', '--head', 'b', '--bogus']), /unknown argument/);
});
