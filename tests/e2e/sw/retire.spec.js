// The retire of a rollback and of the dev fault `tombstone` (v1.7.2): a browser with the app's worker meets a server whose /sw.js is
// the tombstone. Real browsers, a server of the test's own (swserver.js). Every test carries @timing (the second pass, one worker).
//
// R0 is the ground of the rollback cases: the tag v1.3 as it is, served by its own server on the port of the test (writeRef). A
// rollback deploys an old commit exactly, so nothing of this checkout may stand in for it.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   R0   writeRef writing another commit's tree; the restart keeping this checkout's server; no sentence for a clone without the tag

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { TOMBSTONE_JS } from '../../../server/lib/tombstone.mjs';
import { writeRef } from '../../helpers/deploy.js';
import { guard } from '../../helpers/guard.js';
import { expect, test } from '../../helpers/swserver.js';
import { noWebGL } from '../app/support.js';

// firefox and webkit scan this folder under their own `use` (serviceWorkers: 'block' from the config): this file allows them.
test.use({ serviceWorkers: 'allow' });

guard();

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

test('R0. the tag v1.3 as it is, on the same origin: its version.json, and the tombstone at /sw.js', { tag: '@timing' }, async ({ swServer }, testInfo) => {
  const origin = swServer.url;
  const read = async (file) => (await fetch(`${swServer.url}${file}`, { signal: AbortSignal.timeout(10_000) })).text();
  expect(await read('/sw.js'), 'before: this checkout serves its own worker').not.toBe(TOMBSTONE_JS);

  // A clone without the tag (a repository with none) fails with a sentence that names it.
  const bare = testInfo.outputPath('no-tag');
  fs.mkdirSync(bare);
  execFileSync('git', ['init', '--quiet'], { cwd: bare });
  await expect(writeRef(testInfo.outputPath('never'), 'cp2b', { cwd: bare })).rejects.toThrow('this clone needs the tag v1.3 (git fetch --tags)');

  const old = await writeRef(testInfo.outputPath('v13'), 'cp2b');
  await swServer.restart({ script: old.script });
  expect(swServer.url, 'the same origin').toBe(origin);
  expect(JSON.parse(await read('/version.json'))).toEqual({ version: '1.3.9', build: '97bfa05cfd375592' });
  expect(await read('/sw.js'), "v1.3 has no sw.js: its server's built-in tombstone, the one this checkout has").toBe(TOMBSTONE_JS);
});
