// tools/stamp.mjs (v1.3.1, brief items 20 and 22; roadmap section 2.7): the build, the rules of the stamp, the check and the command
// line, on fixture trees in the temporary folder. Never on this repository. The git cases are the repository's first tests that
// run `git commit`, so every git command runs with the isolated configuration of tests/helpers/stamp-fixture.js.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  STAMPED, PLACEHOLDER_BUILD, TEXT_EXTENSIONS, shippedFiles, computeBuild, renderStamp, stampedFiles, readStamp, stamp, checkStamp, UsageError,
} from '../../tools/stamp.mjs';
import { listSiteFiles, precacheFiles } from '../../server/lib/allowlist.mjs';
import { PLACEHOLDER_BLOCK, findBlock, parseBlock } from '../../server/lib/swblock.mjs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { makeFixture, fixtureFiles, workerFiles, writeFiles, STAMP_CLI } from '../helpers/stamp-fixture.js';
import { stampedRepo, writeSite } from '../helpers/deploy.js';
import { REPO_ROOT } from '../helpers/mpserver.js';

/** Run `fn(fx)` with a fresh fixture, and remove it after. */
async function withFixture(options, fn) {
  const fx = makeFixture(options);
  try {
    return await fn(fx);
  } finally {
    fx.cleanup();
  }
}

const mtimes = (fx) => STAMPED.map((f) => fs.statSync(path.join(fx.dir, ...f.split('/'))).mtimeMs);
const bytesOf = (fx) => STAMPED.map((f) => fx.read(f));

describe('the constants and the pure pieces', () => {
  test('STAMPED, PLACEHOLDER_BUILD and TEXT_EXTENSIONS are what the brief says, and frozen', () => {
    assert.deepEqual([...STAMPED], ['src/version.js', 'version.json']);
    assert.equal(PLACEHOLDER_BUILD, '0000000000000000');
    assert.deepEqual([...TEXT_EXTENSIONS], ['.html', '.js', '.mjs', '.css', '.md', '.json', '.txt', '.svg', '.webmanifest']);
    assert.ok(Object.isFrozen(STAMPED) && Object.isFrozen(TEXT_EXTENSIONS));
  });

  test('renderStamp writes the exact texts of the two files', () => {
    const r = renderStamp({ version: '1.3.1', build: 'abcdef0123456789' });
    assert.deepEqual(Object.keys(r), ['src/version.js', 'version.json']);
    assert.equal(
      r['src/version.js'],
      "// Written by tools/stamp.mjs (npm run stamp -- <X.Y.Z>, roadmap §2.7). Never edit it by hand.\nexport const version = '1.3.1';\nexport const build = 'abcdef0123456789';\n",
    );
    assert.equal(r['version.json'], '{\n  "version": "1.3.1",\n  "build": "abcdef0123456789"\n}\n');
  });

  test('stampedFiles gives renderStamp of the computed build, and shippedFiles is the allowlist without the stamped files', async () => {
    await withFixture({}, (fx) => {
      assert.deepEqual(stampedFiles(fx.dir, '1.2.3'), renderStamp({ version: '1.2.3', build: computeBuild(fx.dir) }));
      assert.deepEqual(shippedFiles(fx.dir), listSiteFiles(fx.dir).filter((p) => !STAMPED.includes(p)));
      assert.ok(listSiteFiles(fx.dir).includes('version.json') && !shippedFiles(fx.dir).includes('version.json'));
      assert.match(computeBuild(fx.dir), /^[0-9a-f]{16}$/);
    });
  });
});

describe('the build', () => {
  test('the two stamped files do not enter it (editing them changes nothing)', async () => {
    await withFixture({}, (fx) => {
      const before = computeBuild(fx.dir);
      fx.write('version.json', '{\n  "version": "9.9.9",\n  "build": "ffffffffffffffff"\n}\n');
      fx.write('src/version.js', 'anything\n');
      assert.equal(computeBuild(fx.dir), before);
    });
  });

  test('a text file gives the same build in its CRLF and its LF form', async () => {
    await withFixture({}, (fx) => {
      const crlf = computeBuild(fx.dir);
      fx.write('index.html', '<!doctype html>\n<title>classic</title>\n');
      fx.write('styles/a.css', 'body {\n  margin: 0;\n}\n');
      fx.write('src/a.js', 'export const a = 1;\n// two lines\n');
      assert.equal(computeBuild(fx.dir), crlf);
    });
  });

  test('a lone CR in a text file stays, so it changes the build', async () => {
    await withFixture({}, (fx) => {
      const before = computeBuild(fx.dir);
      fx.write('src/a.js', 'export const a = 1;\r// two lines\r\n');
      assert.notEqual(computeBuild(fx.dir), before);
    });
  });

  test('the PNG is hashed as it is: its CRLF bytes give another build than their LF form', async () => {
    await withFixture({}, (fx) => {
      const before = computeBuild(fx.dir);
      const raw = fx.read('img/a.png');
      assert.ok(raw.includes(Buffer.from([0x0d, 0x0a])));
      fx.write('img/a.png', Buffer.from(raw.toString('latin1').replaceAll('\r\n', '\n'), 'latin1'));
      assert.notEqual(computeBuild(fx.dir), before);
    });
  });

  test('an extension is told in lower case: a.HTML is text, a.dat is not', async () => {
    await withFixture({}, (fx) => {
      fx.write('src/x.HTML', 'a\r\nb\r\n');
      fx.write('src/y.dat', 'a\r\nb\r\n');
      const crlf = computeBuild(fx.dir);
      fx.write('src/x.HTML', 'a\nb\n');
      assert.equal(computeBuild(fx.dir), crlf, 'upper-case .HTML is normalized');
      fx.write('src/y.dat', 'a\nb\n');
      assert.notEqual(computeBuild(fx.dir), crlf, '.dat is raw bytes');
    });
  });

  test('a file added under styles/ changes it; a file outside SITE (docs/, tests/) does not', async () => {
    await withFixture({}, (fx) => {
      const before = computeBuild(fx.dir);
      fx.write('docs/x.md', 'notes\n');
      fx.write('tests/x.js', 'export {};\n');
      fx.write('server/y.mjs', 'export {};\n');
      assert.equal(computeBuild(fx.dir), before);
      fx.write('styles/b.css', 'p { margin: 0; }\n');
      assert.notEqual(computeBuild(fx.dir), before);
    });
  });

  // Changes on purpose at the switch-over (v1.3.9, item 20): js/ left SITE (classic's code is v1/ now, where `v1/js/a.js` is shipped and `js/a.js` is nothing),
  // so a file under js/ never changes the build, and the root's next.html is no shipped file either.
  // Mutation: js/ back in SITE (server/lib/allowlist.mjs): the equality fails.
  test('a file under js/ or a next.html at the root (outside SITE since the switch-over) never changes it; one under v1/ does', async () => {
    await withFixture({}, (fx) => {
      const before = computeBuild(fx.dir);
      fx.write('js/a.js', 'export const a = 1;\r\n');
      fx.write('css/a.css', 'body {}\n');
      fx.write('next.html', '<!doctype html><title>preview</title>\n');
      assert.equal(computeBuild(fx.dir), before);
      assert.ok(!shippedFiles(fx.dir).some((f) => f.startsWith('js/') || f.startsWith('css/') || f === 'next.html'));
      fx.write('v1/js/a.js', 'export const a = 1;\r\n');
      assert.notEqual(computeBuild(fx.dir), before);
      assert.ok(shippedFiles(fx.dir).includes('v1/js/a.js'));
    });
  });

  test('a changed file changes it, and the path is part of it (the same bytes under another name give another build)', async () => {
    await withFixture({}, (fx) => {
      const before = computeBuild(fx.dir);
      fx.write('src/main.js', 'export const main = 2;\r\n');
      const edited = computeBuild(fx.dir);
      assert.notEqual(edited, before);
      fs.renameSync(path.join(fx.dir, 'src', 'main.js'), path.join(fx.dir, 'src', 'other.js'));
      assert.notEqual(computeBuild(fx.dir), edited);
    });
  });

  test('the length enters it as the bytes hashed: a text file whose CRLF form is longer gives the LF form\'s digest', async () => {
    // The digest of a known tree, worked out by hand here: one text file `index.html` holding "a\r\nb\r\n" is hashed as
    // "index.html\n4\n" then "a\nb\n" (4 bytes after the replacement, not the raw 6).
    const base = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'mp-stamp-len-'));
    try {
      writeFiles(base, { 'index.html': 'a\r\nb\r\n' });
      const { createHash } = await import('node:crypto');
      const want = createHash('sha256').update('index.html\n4\n').update('a\nb\n').digest('hex').slice(0, 16);
      assert.equal(computeBuild(base), want);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('stamp(): the rules of section 2.7', () => {
  test('a changed build is written: both files hold the new version and build', async () => {
    await withFixture({}, async (fx) => {
      const r = await stamp(fx.dir, '1.3.1');
      assert.equal(r.status, 'written');
      assert.equal(r.version, '1.3.1');
      assert.equal(r.build, computeBuild(fx.dir));
      assert.notEqual(r.build, PLACEHOLDER_BUILD);
      // Changes on purpose in v1.7.1: readStamp also tells killSW.
      assert.deepEqual(readStamp(fx.dir), { version: '1.3.1', build: r.build, killSW: false });
      assert.equal(fx.read('src/version.js').toString(), stampedFiles(fx.dir, '1.3.1')['src/version.js']);
      assert.equal(fx.read('version.json').toString(), stampedFiles(fx.dir, '1.3.1')['version.json']);
      // an edited main.js is a changed build again
      fx.write('src/main.js', 'export const main = 2;\r\n');
      const r2 = await stamp(fx.dir, '1.3.2');
      assert.equal(r2.status, 'written');
      assert.notEqual(r2.build, r.build);
      assert.deepEqual(readStamp(fx.dir), { version: '1.3.2', build: r2.build, killSW: false });
    });
  });

  test('an unchanged build writes nothing: the bytes and the times stay, and the version stays', async () => {
    await withFixture({}, async (fx) => {
      await stamp(fx.dir, '1.3.1');
      const bytes = bytesOf(fx);
      const times = mtimes(fx);
      await new Promise((r) => setTimeout(r, 30));
      const r = await stamp(fx.dir, '1.3.2');
      assert.equal(r.status, 'unchanged');
      assert.equal(r.version, '1.3.1', 'the version it kept');
      assert.deepEqual(bytesOf(fx), bytes);
      assert.deepEqual(mtimes(fx), times);
    });
  });

  test('--release writes an X.0.0 even over an unchanged build, and the version moves', async () => {
    await withFixture({}, async (fx) => {
      const first = await stamp(fx.dir, '1.9.0');
      const r = await stamp(fx.dir, '2.0.0', { release: true });
      assert.equal(r.status, 'written');
      assert.equal(r.build, first.build, 'the build did not change');
      assert.deepEqual(readStamp(fx.dir), { version: '2.0.0', build: first.build, killSW: false });
    });
  });

  test('--release for a version that is not X.0.0 is a usage error and changes nothing', async () => {
    await withFixture({}, async (fx) => {
      const bytes = bytesOf(fx);
      for (const v of ['1.9.2', '2.1.0', '2.0.1']) {
        await assert.rejects(stamp(fx.dir, v, { release: true }), UsageError, v);
      }
      assert.deepEqual(bytesOf(fx), bytes);
    });
  });

  test('a malformed version is a usage error', async () => {
    await withFixture({}, async (fx) => {
      for (const v of ['', '1.3', '1.3.1-rc1', 'v1.3.1', '01.3.1', '1.3.1 ', '1.3.x', undefined, 5]) {
        await assert.rejects(stamp(fx.dir, v), UsageError, String(v));
      }
    });
  });

  test('a lower version is refused (1.3.0 after 1.3.1), and an equal one is allowed with a changed build', async () => {
    await withFixture({}, async (fx) => {
      await stamp(fx.dir, '1.3.1');
      const bytes = bytesOf(fx);
      const low = await stamp(fx.dir, '1.3.0');
      assert.equal(low.status, 'refused');
      assert.match(low.reason, /lower/);
      assert.deepEqual(bytesOf(fx), bytes);
      // the numbers compare as numbers: 1.3.10 is above 1.3.9
      fx.write('src/main.js', 'export const main = 3;\r\n');
      assert.equal((await stamp(fx.dir, '1.3.10')).status, 'written');
      assert.equal((await stamp(fx.dir, '1.3.9')).status, 'refused');
      // an equal version with a changed build is written (v2.0.0's fix branches)
      fx.write('src/main.js', 'export const main = 4;\r\n');
      const eq = await stamp(fx.dir, '1.3.10');
      assert.equal(eq.status, 'written');
      assert.equal(readStamp(fx.dir).version, '1.3.10');
    });
  });

  test('two files that disagree are refused, and so is a hand-edited or missing one', async () => {
    await withFixture({}, async (fx) => {
      fx.write('version.json', '{\n  "version": "0.0.0",\n  "build": "1111111111111111"\n}\n');
      const r = await stamp(fx.dir, '1.3.1');
      assert.equal(r.status, 'refused');
      assert.match(r.reason, /disagree/);
      fx.write('version.json', '{"version":"0.0.0","build":"0000000000000000"}');
      assert.equal((await stamp(fx.dir, '1.3.1')).status, 'refused');
      fs.rmSync(path.join(fx.dir, 'version.json'));
      assert.equal((await stamp(fx.dir, '1.3.1')).status, 'refused');
    });
  });

  test('a tree that is not a git work tree is stamped, and the skipped check is announced once through warn', async () => {
    await withFixture({}, async (fx) => {
      const lines = [];
      const r = await stamp(fx.dir, '1.3.1', { warn: (l) => lines.push(l) });
      assert.equal(r.status, 'written');
      assert.deepEqual(lines, ['stamp: not a git work tree; the clean-tree check was skipped']);
    });
  });
});

describe('--kill-sw (v1.7.1)', () => {
  test('renderStamp puts one line in version.json and none in src/version.js', () => {
    const r = renderStamp({ version: '1.3.1', build: 'abcdef0123456789', killSW: true });
    assert.equal(r['version.json'], '{\n  "version": "1.3.1",\n  "build": "abcdef0123456789",\n  "killSW": true\n}\n');
    assert.equal(r['src/version.js'], renderStamp({ version: '1.3.1', build: 'abcdef0123456789' })['src/version.js']);
  });

  test('a stamp with it writes the line over an unchanged build (the version stays), and the next stamp without it takes it out', async () => {
    await withFixture({}, async (fx) => {
      const first = await stamp(fx.dir, '1.3.1');
      const on = await stamp(fx.dir, '1.3.2', { killSW: true });
      assert.deepEqual(on, { status: 'written', version: '1.3.1', build: first.build });
      assert.deepEqual(readStamp(fx.dir), { version: '1.3.1', build: first.build, killSW: true });
      assert.deepEqual(checkStamp(fx.dir), { ok: true, problems: [] });
      assert.deepEqual(await stamp(fx.dir, '1.3.2', { killSW: true }), { status: 'unchanged', version: '1.3.1', build: first.build });
      const off = await stamp(fx.dir, '1.3.2');
      assert.equal(off.status, 'written');
      assert.deepEqual(readStamp(fx.dir), { version: '1.3.1', build: first.build, killSW: false });
    });
  });

  test('readStamp takes the line only as the stamp writes it, and only in version.json', async () => {
    await withFixture({}, async (fx) => {
      await stamp(fx.dir, '1.3.1', { killSW: true });
      const json = fx.read('version.json').toString();
      for (const bad of [json.replace('true', 'false'), json.replace('true', '"true"'), json.replace(',\n  "killSW": true', ',\n  "killsw": true')]) {
        fx.write('version.json', bad);
        assert.match(readStamp(fx.dir).problem, /version\.json is not in the stamp's format/, bad);
      }
    });
  });

  test('the command line takes it with a version and refuses it with --check', async () => {
    await withFixture({}, async (fx) => {
      const w = await fx.cli(['1.3.1', '--kill-sw']);
      assert.equal(w.code, 0, w.stderr);
      assert.ok(fx.read('version.json').toString().includes('"killSW": true'));
      const bad = await fx.cli(['--check', '--kill-sw']);
      assert.equal(bad.code, 2, bad.stderr);
      assert.match(bad.stderr, /--check takes no --kill-sw/);
    });
  });
});

describe('checkStamp()', () => {
  test('the placeholder fails, by name', async () => {
    await withFixture({}, (fx) => {
      const r = checkStamp(fx.dir);
      assert.equal(r.ok, false);
      assert.match(r.problems.join('\n'), /not stamped/);
    });
  });

  test('a stamped tree passes; a changed file, a changed stamped build and a hand-reformatted version.json fail', async () => {
    await withFixture({}, async (fx) => {
      await stamp(fx.dir, '1.3.1');
      assert.deepEqual(checkStamp(fx.dir), { ok: true, problems: [] });
      const stamped = bytesOf(fx);

      fx.write('src/main.js', 'export const main = 9;\r\n');
      const changed = checkStamp(fx.dir);
      assert.equal(changed.ok, false);
      assert.match(changed.problems.join('\n'), /build differs: stamped [0-9a-f]{16}, files give [0-9a-f]{16}/);
      fx.write('src/main.js', 'export const main = 1;\r\n');
      assert.equal(checkStamp(fx.dir).ok, true);

      fx.write('version.json', JSON.stringify(JSON.parse(stamped[1].toString())) + '\n');
      const reformatted = checkStamp(fx.dir);
      assert.equal(reformatted.ok, false);
      assert.match(reformatted.problems.join('\n'), /format/);
      fx.write('version.json', stamped[1]);

      fx.write('src/version.js', stamped[0].toString().replace('// Written by', '// Edited by'));
      assert.equal(checkStamp(fx.dir).ok, false, 'an edited comment is a hand edit');
      fx.write('src/version.js', stamped[0].toString().replace(/\n$/, ''));
      assert.equal(checkStamp(fx.dir).ok, false, 'a missing final line feed is a hand edit');
      fx.write('src/version.js', stamped[0]);
      assert.equal(checkStamp(fx.dir).ok, true);

      const other = stamped[1].toString().replace(/"build": "[0-9a-f]{16}"/, '"build": "1111111111111111"');
      fx.write('version.json', other);
      assert.match(checkStamp(fx.dir).problems.join('\n'), /disagree/);
    });
  });

  test('a stamped tree whose stamped files and text files are rewritten with CRLF passes (same version, same build)', async () => {
    await withFixture({}, async (fx) => {
      await stamp(fx.dir, '1.3.1');
      const stamped = readStamp(fx.dir);
      for (const rel of ['src/version.js', 'version.json', 'index.html', 'src/a.js', 'next.html', 'src/main.js', 'styles/a.css']) {
        const text = fx.read(rel).toString('latin1').replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');
        fx.write(rel, Buffer.from(text, 'latin1'));
      }
      assert.ok(fx.read('version.json').includes(Buffer.from('\r\n')), 'the stamped file really holds CRLF now');
      assert.deepEqual(readStamp(fx.dir), stamped);
      assert.deepEqual(checkStamp(fx.dir), { ok: true, problems: [] });
    });
  });

  test('readStamp tells a problem for a missing file and never reads a stale module cache', async () => {
    await withFixture({}, async (fx) => {
      assert.deepEqual(readStamp(fx.dir), { version: '0.0.0', build: PLACEHOLDER_BUILD, killSW: false });
      await stamp(fx.dir, '1.3.1');
      assert.equal(readStamp(fx.dir).version, '1.3.1', 'the same process sees what was written');
      fs.rmSync(path.join(fx.dir, 'src', 'version.js'));
      assert.match(readStamp(fx.dir).problem, /src\/version\.js is missing/);
    });
  });
});

describe('the clean-tree check (a git fixture)', () => {
  test('an untracked file under a SITE folder is refused, and nothing is written', async () => {
    await withFixture({ git: true }, async (fx) => {
      fx.write('src/extra.js', 'export {};\n');
      const bytes = bytesOf(fx);
      const r = await fx.cli(['1.3.1']);
      assert.equal(r.code, 1, r.stderr);
      assert.match(r.stderr, /^stamp: refused: .*src\/extra\.js/m);
      assert.equal(r.stdout, '');
      assert.deepEqual(bytesOf(fx), bytes);
    });
  });

  test('an ignored file that listSiteFiles would hash (src/main.js~ under *~) is refused, naming that file', async () => {
    await withFixture({ git: true, files: { ...fixtureFiles(), '.gitignore': '*~\n' } }, async (fx) => {
      fx.write('src/main.js~', 'a backup\n');
      assert.ok(shippedFiles(fx.dir).includes('src/main.js~'), 'the build would hash it');
      assert.equal(fx.git(['status', '--porcelain=v1', '--untracked-files=all']).trim(), '', 'git status never lists an ignored file');
      const r = await fx.cli(['1.3.1']);
      assert.equal(r.code, 1, r.stderr);
      assert.match(r.stderr, /src\/main\.js~/);
    });
  });

  test('a committed tree with a modified shipped file is refused', async () => {
    await withFixture({ git: true }, async (fx) => {
      fx.write('src/main.js', 'export const main = 7;\r\n');
      const r = await fx.cli(['1.3.1']);
      assert.equal(r.code, 1, r.stderr);
      assert.match(r.stderr, /src\/main\.js/);
    });
  });

  test('a staged change, a deleted file and a renamed file are refused too', async () => {
    await withFixture({ git: true }, async (fx) => {
      fx.write('src/a.js', 'export const a = 2;\n');
      fx.git(['add', '--', 'src/a.js']);
      assert.equal((await fx.cli(['1.3.1'])).code, 1, 'staged');
      fx.git(['reset', '-q', '--hard']);
      fs.rmSync(path.join(fx.dir, 'styles', 'a.css'));
      const del = await fx.cli(['1.3.1']);
      assert.equal(del.code, 1, 'deleted');
      assert.match(del.stderr, /styles\/a\.css/);
      fx.git(['reset', '-q', '--hard']);
      fx.git(['mv', 'src/a.js', 'src/b.js']);
      const mv = await fx.cli(['1.3.1']);
      assert.equal(mv.code, 1, 'renamed');
      assert.match(mv.stderr, /src\/(a|b)\.js/);
    });
  });

  test('the refusal names the first three paths and counts the rest', async () => {
    await withFixture({ git: true }, async (fx) => {
      for (const n of ['a', 'b', 'c', 'd', 'e']) fx.write(`src/${n}.js`, 'export {};\n');
      const r = await fx.cli(['1.3.1']);
      assert.equal(r.code, 1);
      assert.match(r.stderr, /src\/a\.js, src\/b\.js, src\/c\.js \(and 2 more\)/);
      assert.doesNotMatch(r.stderr, /src\/d\.js/);
    });
  });

  test('a --root nested inside another git work tree is not that tree\'s top level: the check is skipped with the warn line, and the stamp is written', async () => {
    await withFixture({ git: true }, async (fx) => {
      // the scratch copy of a build step: a folder inside a work tree, untracked there, so `ls-files` from it would flag every shipped file
      const nested = path.join(fx.dir, 'scratch', 'copy');
      writeFiles(nested, fixtureFiles());
      assert.equal(fx.git(['rev-parse', '--show-toplevel'], nested).trim().length > 0, true, 'the folder is inside the work tree');
      const lines = [];
      const r = await stamp(nested, '1.3.1', { warn: (l) => lines.push(l) });
      assert.equal(r.status, 'written', JSON.stringify(r));
      assert.deepEqual(lines, ['stamp: not a git work tree; the clean-tree check was skipped']);
      const cli = await fx.cli(['1.3.2'], { root: nested });
      assert.equal(cli.code, 0, cli.stderr);
      assert.match(cli.stderr, /not a git work tree/);
      // the work tree's own top level is still checked: the untracked scratch folder under src/ would refuse it
      fx.write('src/extra.js', 'export {};\n');
      const top = await fx.cli(['1.3.2']);
      assert.equal(top.code, 1, top.stderr);
    });
  });

  test('a committed tree whose only change is the two stamped files is stamped, and then passes the check', async () => {
    await withFixture({ git: true }, async (fx) => {
      const first = await fx.cli(['1.3.1']);
      assert.equal(first.code, 0, first.stderr);
      assert.match(first.stdout, /^stamp: written 1\.3\.1 [0-9a-f]{16}\n$/);
      assert.equal(first.stderr, '', 'a work tree is checked, so no skipped line');
      assert.equal(fx.git(['status', '--porcelain=v1']).split('\n').filter(Boolean).length, 2, 'only the two stamped files changed');
      fx.git(['add', '--', '.']);
      fx.git(['commit', '-q', '-m', 'stamp']);
      const check = await fx.cli(['--check']);
      assert.equal(check.code, 0, check.stderr);
      assert.match(check.stdout, /^stamp: ok 1\.3\.1 [0-9a-f]{16}\n$/);
      // stamping again, with the stamped files committed and nothing else changed, finds the build unchanged
      const again = await fx.cli(['1.3.2']);
      assert.equal(again.code, 0, again.stderr);
      assert.match(again.stdout, /^stamp: unchanged 1\.3\.1 /);
    });
  });
});

describe('the command line', () => {
  test('--help exits 0 with a first line that starts "usage: "', async () => {
    await withFixture({}, async (fx) => {
      const r = await fx.cli(['--help'], { withRoot: false });
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.stdout.split('\n')[0], /^usage: /);
    });
  });

  test('written, unchanged and ok: one line each, exit 0, and nothing on stderr but the skipped-check line', async () => {
    await withFixture({}, async (fx) => {
      const w = await fx.cli(['1.3.1']);
      assert.equal(w.code, 0, w.stderr);
      assert.match(w.stdout, /^stamp: written 1\.3\.1 [0-9a-f]{16}\n$/);
      assert.equal(w.stderr, 'stamp: not a git work tree; the clean-tree check was skipped\n');
      const u = await fx.cli(['1.3.2']);
      assert.equal(u.code, 0);
      assert.match(u.stdout, /^stamp: unchanged 1\.3\.1 [0-9a-f]{16}\n$/);
      const c = await fx.cli(['--check']);
      assert.equal(c.code, 0);
      assert.match(c.stdout, /^stamp: ok 1\.3\.1 [0-9a-f]{16}\n$/);
      assert.equal(c.stderr, '');
      const rel = await fx.cli(['2.0.0', '--release']);
      assert.equal(rel.code, 0, rel.stderr);
      assert.match(rel.stdout, /^stamp: written 2\.0\.0 /);
      const rootEq = await fx.cli([`--root=${fx.dir}`, '--check'], { withRoot: false });
      assert.equal(rootEq.code, 0, '--root=<dir> is accepted');
    });
  });

  test('the placeholder and a changed file exit 1 with one line per problem on stderr', async () => {
    await withFixture({}, async (fx) => {
      const p = await fx.cli(['--check']);
      assert.equal(p.code, 1);
      assert.match(p.stderr, /^stamp: not stamped/m);
      assert.equal(p.stdout, '');
      await fx.cli(['1.3.1']);
      fx.write('src/main.js', 'export const main = 5;\r\n');
      const d = await fx.cli(['--check']);
      assert.equal(d.code, 1);
      assert.match(d.stderr, /^stamp: build differs: stamped [0-9a-f]{16}, files give [0-9a-f]{16}\n$/);
    });
  });

  // Node resolves a symlink in the main module's URL and leaves process.argv[1] as typed; the CLI must still run, or `--check` would
  // print nothing and exit 0 (a pass without a check). POSIX only: a symlink on Windows needs a privilege the tests don't assume.
  const viaLinks = process.platform === 'win32' ? { skip: 'symlinks need a privilege on Windows' } : {};
  for (const kind of ['the script file', 'the tools folder']) {
    test(`run through a symlink to ${kind}, --check still checks and the stamp still writes`, viaLinks, async () => {
      await withFixture({}, async (fx) => {
        const links = fs.mkdtempSync(path.join(fx.base, 'links-'));
        const script = path.join(links, 'stamp-link.mjs');
        const real = path.resolve(STAMP_CLI);
        let via;
        if (kind === 'the script file') {
          fs.symlinkSync(real, script);
          via = script;
        } else {
          fs.symlinkSync(path.dirname(real), path.join(links, 'tools'), 'dir');
          via = path.join(links, 'tools', path.basename(real));
        }
        const p = await fx.cli(['--check'], { script: via });
        assert.equal(p.code, 1, 'the placeholder fails the check');
        assert.match(p.stderr, /^stamp: not stamped/m);
        const w = await fx.cli(['1.3.1'], { script: via });
        assert.equal(w.code, 0, w.stderr);
        assert.match(w.stdout, /^stamp: written 1\.3\.1 [0-9a-f]{16}\n$/);
        const c = await fx.cli(['--check'], { script: via });
        assert.equal(c.code, 0, c.stderr);
        assert.match(c.stdout, /^stamp: ok 1\.3\.1 /);
      });
    });
  }

  test('a lower version and disagreeing files exit 1 with "stamp: refused: ..."', async () => {
    await withFixture({}, async (fx) => {
      await fx.cli(['1.3.1']);
      const low = await fx.cli(['1.3.0']);
      assert.equal(low.code, 1);
      assert.match(low.stderr, /^stamp: refused: 1\.3\.0 is lower than the current 1\.3\.1$/m);
      fx.write('version.json', '{\n  "version": "1.3.1",\n  "build": "1111111111111111"\n}\n');
      const dis = await fx.cli(['1.3.2']);
      assert.equal(dis.code, 1);
      assert.match(dis.stderr, /^stamp: refused: src\/version\.js and version\.json disagree$/m);
    });
  });

  test('usage errors exit 2 and print the usage: no version, a malformed one, an unknown flag, --release on 1.9.2, --check with a version', async () => {
    await withFixture({}, async (fx) => {
      const bytes = bytesOf(fx);
      const cases = [
        [[], /a version X\.Y\.Z or --check is required/],
        [['1.3'], /the version must be X\.Y\.Z/],
        [['v1.3.1'], /the version must be X\.Y\.Z/],
        [['1.3.1', '--bogus'], /unknown argument --bogus/],
        [['1.9.2', '--release'], /--release is allowed only for a version X\.0\.0/],
        [['--check', '1.3.1'], /--check takes no version/],
        [['--check', '--release'], /--check takes no --release/],
        [['1.3.1', '1.3.2'], /only one version/],
        [['1.3.1', '--root'], /--root needs a folder/],
      ];
      for (const [args, message] of cases) {
        const r = await fx.cli(args, { withRoot: !args.includes('--root') });
        assert.equal(r.code, 2, `${args.join(' ')}: exit ${r.code}\n${r.stderr}`);
        assert.match(r.stderr, message, args.join(' '));
        assert.match(r.stderr, /usage: node tools\/stamp\.mjs/);
        assert.equal(r.stdout, '');
      }
      assert.deepEqual(bytesOf(fx), bytes, 'a usage error writes nothing');
    });
  });

  test('a line holds no machine path and no file content', async () => {
    await withFixture({}, async (fx) => {
      const lines = [];
      for (const args of [['1.3.1'], ['1.3.2'], ['--check'], ['1.3.0'], ['--check', 'x']]) {
        const r = await fx.cli(args);
        lines.push(r.stdout, r.stderr);
      }
      const text = lines.join('\n');
      assert.ok(!text.includes(fx.base), 'the temporary folder is not named');
      assert.doesNotMatch(text, /export const|<title>/);
    });
  });
});

// v1.7.1: the block of sw.js. The fixture has a sw.js (workerFiles): LF text files, a file under v1/.
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const withWorker = (fn, options = {}) => withFixture({ files: workerFiles(), ...options }, fn);
const blockOf = (fx) => parseBlock(fx.read('sw.js').toString()).precache;
const setBlock = (fx, block) => {
  const text = fx.read('sw.js').toString();
  const found = findBlock(text);
  fx.write('sw.js', text.slice(0, found.start) + block + text.slice(found.end));
};
const hashOf = (files, url) => JSON.parse(/var PRECACHE = ([\s\S]*);\n\/\/ <\/mp-precache>/.exec(files['sw.js'])[1]).files.find((f) => f.url === url).sha256;

describe('the block of sw.js (v1.7.1)', () => {
  test('stampedFiles gives three texts, and two for a root without sw.js', async () => {
    await withWorker((fx) => assert.deepEqual(Object.keys(stampedFiles(fx.dir, '1.3.1')), ['src/version.js', 'version.json', 'sw.js']));
    await withFixture({}, (fx) => assert.deepEqual(Object.keys(stampedFiles(fx.dir, '1.3.1')), ['src/version.js', 'version.json']));
  });

  test('a stamp writes the version, the build, the cache name and a sha256 of every kept file: not sw.js, version.json or v1/', async () => {
    await withWorker(async (fx) => {
      const r = await stamp(fx.dir, '1.3.1');
      assert.equal(r.status, 'written');
      const block = blockOf(fx);
      assert.deepEqual([block.version, block.build, block.cache], ['1.3.1', r.build, `mp-1.3.1-${r.build}`]);
      assert.deepEqual(block.files.map((f) => f.url), precacheFiles(fx.dir));
      assert.deepEqual(block.files.map((f) => f.url), ['img/a.png', 'index.html', 'src/a.js', 'src/main.js', 'src/version.js', 'styles/a.css']);
      for (const f of block.files) assert.equal(f.sha256, sha(fx.read(f.url)), f.url);
      assert.deepEqual(checkStamp(fx.dir), { ok: true, problems: [] });
      // one file a line, and the rest of sw.js as it was
      assert.ok(fx.read('sw.js').toString().includes('\n{"url":"src/a.js","sha256":"'));
      const found = findBlock(fx.read('sw.js').toString());
      assert.equal(fx.read('sw.js').toString().slice(found.end), "\nself.addEventListener('fetch', function () {});\n");
    });
  });

  test("src/version.js's sha256 is of the new text, not of the file on disk", async () => {
    await withWorker((fx) => {
      const files = stampedFiles(fx.dir, '1.3.1');
      assert.notEqual(files['src/version.js'], fx.read('src/version.js').toString(), 'the disk holds the placeholder');
      assert.equal(hashOf(files, 'src/version.js'), sha(files['src/version.js']));
    });
  });

  test('a change in the block leaves build; one outside it, in sw.js, changes it', async () => {
    await withWorker((fx) => {
      const before = computeBuild(fx.dir);
      setBlock(fx, '// <mp-precache>\nvar PRECACHE = {"anything":1};\n// </mp-precache>');
      assert.equal(computeBuild(fx.dir), before);
      fx.write('sw.js', fx.read('sw.js').toString().replace("'fetch'", "'install'"));
      assert.notEqual(computeBuild(fx.dir), before);
    });
  });

  test('a stale block with the same build is written again (there would be no other way out), and the version stays', async () => {
    await withWorker(async (fx) => {
      const first = await stamp(fx.dir, '1.3.1');
      const good = fx.read('sw.js');
      setBlock(fx, PLACEHOLDER_BLOCK);
      const again = await stamp(fx.dir, '1.3.2');
      assert.deepEqual(again, { status: 'written', version: '1.3.1', build: first.build });
      assert.deepEqual(fx.read('sw.js'), good);
      assert.equal((await stamp(fx.dir, '1.3.2')).status, 'unchanged');
    });
  });

  test('--release rewrites the block: its version and cache name, over an unchanged build', async () => {
    await withWorker(async (fx) => {
      const first = await stamp(fx.dir, '1.9.0');
      const r = await stamp(fx.dir, '2.0.0', { release: true });
      assert.equal(r.status, 'written');
      assert.equal(blockOf(fx).cache, `mp-2.0.0-${first.build}`);
      assert.equal(hashOf({ 'sw.js': fx.read('sw.js').toString() }, 'src/version.js'), sha(fx.read('src/version.js')));
    });
  });

  test('a CR gives another sha256 (the hashes are of the raw bytes)', async () => {
    await withWorker((fx) => {
      const lf = hashOf(stampedFiles(fx.dir, '1.3.1'), 'src/a.js');
      fx.write('src/a.js', fx.read('src/a.js').toString().replaceAll('\n', '\r\n'));
      const crlf = stampedFiles(fx.dir, '1.3.1');
      assert.notEqual(hashOf(crlf, 'src/a.js'), lf);
      assert.equal(hashOf(crlf, 'src/a.js'), sha(fx.read('src/a.js')));
    });
  });

  test('a text file with CR LF is refused by stamp() and is a problem of checkStamp(), each naming the first; never by stampedFiles', async () => {
    await withWorker(async (fx) => {
      fx.write('styles/a.css', 'body {\r\n}\r\n');
      fx.write('src/a.js', 'export const a = 1;\r\n');
      const before = fx.read('sw.js');
      const r = await stamp(fx.dir, '1.3.1');
      assert.equal(r.status, 'refused');
      assert.match(r.reason, /^src\/a\.js holds CR LF/);
      assert.deepEqual(fx.read('sw.js'), before);
      assert.equal(readStamp(fx.dir).build, PLACEHOLDER_BUILD);
      assert.match(checkStamp(fx.dir).problems.join('\n'), /src\/a\.js holds CR LF/);
      assert.equal(Object.keys(stampedFiles(fx.dir, '1.3.1')).length, 3);
    });
  });

  test('CR LF in sw.js itself is refused; in a file under v1/ (never kept) and in a binary file it is not', async () => {
    await withWorker(async (fx) => {
      fx.write('v1/index.html', '<!doctype html>\r\n');
      assert.ok(fx.read('img/a.png').includes(Buffer.from('\r\n')));
      assert.equal((await stamp(fx.dir, '1.3.1')).status, 'written');
      fx.write('sw.js', fx.read('sw.js').toString().replaceAll('\n', '\r\n'));
      assert.match((await stamp(fx.dir, '1.3.2')).reason, /^sw\.js holds CR LF/);
    });
  });

  test('a missing or repeated marker refuses the stamp and fails the check, and nothing is written', async () => {
    for (const source of ["'use strict';\n", `${PLACEHOLDER_BLOCK}\n${PLACEHOLDER_BLOCK}\n`]) {
      await withWorker(async (fx) => {
        fx.write('sw.js', source);
        const before = bytesOf(fx);
        const r = await stamp(fx.dir, '1.3.1');
        assert.equal(r.status, 'refused');
        assert.match(r.reason, /^sw\.js: the precache markers/);
        assert.deepEqual(bytesOf(fx), before);
        assert.throws(() => computeBuild(fx.dir), /markers/);
        assert.match(checkStamp(fx.dir).problems.join('\n'), /markers/);
      });
    }
  });

  test('a shipped file name that a URL spells otherwise is refused', async () => {
    for (const name of ['src/a b.js', 'src/a#b.js', 'src/a%20b.js', 'src/é.js']) {
      await withWorker(async (fx) => {
        fx.write(name, 'export {};\n');
        const r = await stamp(fx.dir, '1.3.1');
        assert.equal(r.status, 'refused', name);
        assert.match(r.reason, /needs encoding/);
        assert.match(r.reason, new RegExp(name.replace(/[.#%]/g, '\\$&')));
      });
    }
  });

  test('--kill-sw with a sw.js: checkStamp passes and the texts are renderStamp\'s for what readStamp reads', async () => {
    await withWorker(async (fx) => {
      await stamp(fx.dir, '1.3.1', { killSW: true });
      assert.deepEqual(checkStamp(fx.dir), { ok: true, problems: [] });
      const read = readStamp(fx.dir);
      assert.equal(read.killSW, true);
      for (const [file, text] of Object.entries(renderStamp(read))) assert.equal(fx.read(file).toString(), text, file);
      assert.equal(blockOf(fx).build, read.build);
    });
  });
});

describe('checkStamp() and the block (v1.7.1)', () => {
  const stampedFixture = (fn) => withWorker(async (fx) => {
    await stamp(fx.dir, '1.3.1');
    await fn(fx, fx.read('sw.js').toString());
  });
  const problemsAfter = async (change) => {
    let problems;
    await stampedFixture((fx, text) => {
      change(fx, text);
      problems = checkStamp(fx.dir).problems;
    });
    return problems.join('\n');
  };

  test('the placeholder, by name', async () => {
    assert.match(await problemsAfter((fx) => setBlock(fx, PLACEHOLDER_BLOCK)), /^sw\.js: the precache block is the placeholder/);
  });

  test("a version, a build or a cache name that is not version.json's", async () => {
    for (const change of [(t) => t.replace('"version":"1.3.1"', '"version":"1.3.0"'), (t) => t.replace(/"build":"[0-9a-f]{16}"/, '"build":"1111111111111111"'), (t) => t.replace(/"cache":"mp-[^"]*"/, '"cache":"mp-x"')]) {
      assert.match(await problemsAfter((fx, text) => fx.write('sw.js', change(text))), /differs from version\.json's/);
    }
  });

  test('a file missing from the list, one too many, one twice, a changed hash', async () => {
    const line = /\{"url":"src\/a\.js","sha256":"[0-9a-f]{64}"\},\n/;
    assert.match(await problemsAfter((fx, t) => fx.write('sw.js', t.replace(line, ''))), /does not list src\/a\.js \(1 missing\)/);
    assert.match(await problemsAfter((fx, t) => fx.write('sw.js', t.replace(line, (m) => m.replace('src/a.js', 'src/gone.js') + m))), /lists src\/gone\.js, which is not shipped \(1 too many\)/);
    assert.match(await problemsAfter((fx, t) => fx.write('sw.js', t.replace(line, (m) => m + m))), /lists a file twice/);
    assert.match(await problemsAfter((fx, t) => fx.write('sw.js', t.replace(line, (m) => m.replace(/[0-9a-f]{64}/, '0'.repeat(64))))), /the sha256 of src\/a\.js is not the file's \(1 differ\)/);
  });

  test('a sw.js that does not compile, and a block that is not in its format', async () => {
    assert.match(await problemsAfter((fx, t) => fx.write('sw.js', `${t}function (\n`)), /sw\.js does not compile/);
    assert.match(await problemsAfter((fx) => setBlock(fx, '// <mp-precache>\nvar PRECACHE = 1 + 1;\n// </mp-precache>')), /not in its format/);
  });
});

describe('the clean-tree check and sw.js (v1.7.1)', () => {
  const git = (fn) => withWorker(fn, { git: true });

  test('a sw.js that differs from HEAD only inside its block passes (a second stamp before the commit)', async () => {
    await git(async (fx) => {
      assert.equal((await fx.cli(['1.3.1'])).code, 0);
      assert.match(fx.git(['status', '--porcelain=v1']), / sw\.js/);
      const again = await fx.cli(['1.3.2', '--kill-sw']);
      assert.equal(again.code, 0, again.stderr);
      assert.match(again.stdout, /^stamp: written 1\.3\.1 /);
    });
  });

  test('one that differs outside its block is refused, as is one without its markers', async () => {
    for (const change of [(t) => `${t}// more\n`, () => "'use strict';\n"]) {
      await git(async (fx) => {
        fx.write('sw.js', change(fx.read('sw.js').toString()));
        const r = await fx.cli(['1.3.1']);
        assert.equal(r.code, 1, r.stdout);
        assert.match(r.stderr, /not committed as they are on disk: sw\.js/);
      });
    }
  });
});

describe('the sites of tests/helpers/deploy.js (v1.7.1)', () => {
  const inTemp = async (fn) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-deploy-'));
    try {
      await fn(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  // The one test that stamps what this repository ships: names a URL takes as they are, LF text files, a sw.js that compiles.
  test("stampedRepo of this checkout passes checkStamp, holds the private files that check-host probes and lists only shipped files", async () => {
    await inTemp((dir) => {
      const { root, script } = stampedRepo(path.join(dir, 'repo'), { version: '9.9.9' });
      assert.deepEqual(checkStamp(root), { ok: true, problems: [] });
      assert.equal(readStamp(root).version, '9.9.9');
      const { files } = parseBlock(fs.readFileSync(path.join(root, 'sw.js'), 'utf8')).precache;
      assert.ok(files.length > 100);
      assert.ok(!files.some((f) => /^(v1|server|tests|tools)\//.test(f.url) || f.url === 'sw.js' || f.url === 'version.json'));
      assert.ok(fs.existsSync(script) && fs.existsSync(path.join(root, 'tools')) && fs.existsSync(path.join(root, 'tests', 'harness')));
    });
  });

  // A tree stamped with --kill-sw: --dev serves its own killSW, so the copy check-host compares with must hold the same one.
  test("stampedRepo takes killSW from this checkout's version.json, or from the caller", async () => {
    await inTemp((dir) => {
      const own = stampedRepo(path.join(dir, 'own'));
      assert.equal(readStamp(own.root).killSW, readStamp(REPO_ROOT).killSW);
      for (const killSW of [true, false]) {
        assert.equal(readStamp(stampedRepo(path.join(dir, String(killSW)), { killSW }).root).killSW, killSW);
      }
    });
  });

  test('writeSite: a change makes another build; worker: false gives a root without sw.js; harness and killSW', async () => {
    await inTemp((dir) => {
      const a = writeSite(path.join(dir, 'a'), { version: '9.9.9' });
      const b = writeSite(path.join(dir, 'b'), { version: '9.9.9', change: (root) => fs.appendFileSync(path.join(root, 'ABOUT.md'), 'more\n'), killSW: true });
      assert.notEqual(a.build, b.build);
      assert.deepEqual(checkStamp(b.root), { ok: true, problems: [] });
      assert.equal(readStamp(b.root).killSW, true);
      assert.ok(!fs.existsSync(path.join(a.root, 'tests')));
      const c = writeSite(path.join(dir, 'c'), { worker: false, harness: true });
      assert.ok(!fs.existsSync(path.join(c.root, 'sw.js')));
      assert.ok(fs.existsSync(path.join(c.root, 'tests', 'harness', 'sw-page.html')));
      assert.throws(() => writeSite(c.root), /not empty/);
    });
  });
});
