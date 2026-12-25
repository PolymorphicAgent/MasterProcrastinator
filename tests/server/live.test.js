// The live stamped files of --dev (v1.7.1, server/lib/live.mjs) on real servers: sw.js, version.json and src/version.js as
// tools/stamp.mjs' stampedFiles writes them for the files on disk; the disk's files in production, without the tool and for a
// tree that can't be stamped; an edit at the next request. Plus: every file the worker keeps is served as itself. No test
// compares a hash with the committed tree: a tree that needs a good list is a stamped copy (tests/helpers/deploy.js).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { precacheFiles } from '../../server/lib/allowlist.mjs';
import { LIVE_FILES, createLive } from '../../server/lib/live.mjs';
import { parseBlock } from '../../server/lib/swblock.mjs';
import { TOMBSTONE_JS } from '../../server/lib/tombstone.mjs';
import { readStamp, stampedFiles } from '../../tools/stamp.mjs';
import { stampedRepo } from '../helpers/deploy.js';
import { REPO_ROOT, request, startServer } from '../helpers/mpserver.js';

let tmp;
before(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-live-')));
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const fileIn = (root, rel) => path.join(root, ...rel.split('/'));
const read = (root, rel) => fs.readFileSync(fileIn(root, rel));
const append = (root, rel, text) => fs.appendFileSync(fileIn(root, rel), text);

let counter = 0;
/** A stamped copy of the site and its server; `tool` puts tools/stamp.mjs beside that server, as a checkout has it. */
function makeSite({ tool = true } = {}) {
  const root = path.join(tmp, `site-${(counter += 1)}`);
  const { script } = stampedRepo(root);
  if (tool) {
    fs.mkdirSync(path.join(root, 'tools'), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, 'tools', 'stamp.mjs'), path.join(root, 'tools', 'stamp.mjs'));
  }
  return { root, script };
}

async function withServer(options, run) {
  const srv = await startServer(options);
  try {
    return await run(srv);
  } finally {
    await srv.stop();
  }
}

/** The three served files, as Buffers, by root-relative path. */
async function served(srv) {
  const out = {};
  for (const rel of LIVE_FILES) {
    const r = await request(srv, `/${rel}`);
    assert.equal(r.status, 200, rel);
    out[rel] = r.body;
  }
  return out;
}

/** What a stamp of `root` would write now, with the version and killSW its version.json holds. */
function expected(root) {
  const { version, killSW } = readStamp(root);
  const texts = stampedFiles(root, version, { killSW });
  return Object.fromEntries(LIVE_FILES.map((rel) => [rel, Buffer.from(texts[rel], 'utf8')]));
}
const onDisk = (root) => Object.fromEntries(LIVE_FILES.map((rel) => [rel, read(root, rel)]));
const buildOf = (files) => JSON.parse(files['version.json'].toString()).build;
const equalFiles = (got, want, message) => {
  for (const rel of LIVE_FILES) assert.ok(got[rel].equals(want[rel]), `${message}: ${rel}`);
};

describe('a dev server over the repository', () => {
  let srv;
  before(async () => {
    srv = await startServer({ dev: true });
  });
  after(() => srv.stop());

  test('serves sw.js, version.json and src/version.js as a stamp of the files on disk would write them, not the committed ones', async () => {
    const got = await served(srv);
    equalFiles(got, expected(REPO_ROOT), 'live');
    // the committed sw.js is a placeholder or stale: the served one lists the files as they are
    assert.notEqual(parseBlock(got['sw.js'].toString()).precache, null);
    assert.equal(parseBlock(got['sw.js'].toString()).precache.build, buildOf(got));
  });

  test('each is no-cache with its type and no CSP, has an ETag of the bytes sent and answers 304', async () => {
    const types = { 'sw.js': 'text/javascript; charset=utf-8', 'version.json': 'application/json; charset=utf-8', 'src/version.js': 'text/javascript; charset=utf-8' };
    for (const rel of LIVE_FILES) {
      const r = await request(srv, `/${rel}`);
      assert.equal(r.headers['content-type'], types[rel], rel);
      assert.equal(r.headers['cache-control'], 'no-cache', rel);
      assert.equal(r.headers['content-security-policy'], undefined, rel);
      const again = await request(srv, `/${rel}`, { headers: { 'If-None-Match': r.headers.etag } });
      assert.equal(again.status, 304, rel);
      const head = await request(srv, `/${rel}`, { method: 'HEAD' });
      assert.equal(Number(head.headers['content-length']), r.body.length, rel);
      assert.equal(head.headers.etag, r.headers.etag, rel);
    }
  });

  test('another spelling is still a 404 (/SW.js)', async () => {
    assert.equal((await request(srv, '/SW.js')).status, 404);
  });
});

describe('every file the worker keeps is served as itself: a 200, its own bytes, no Location', () => {
  for (const dev of [false, true]) {
    test(dev ? 'dev: src/version.js is the live one' : 'production: the files on disk', async () => {
      const list = precacheFiles(REPO_ROOT);
      assert.ok(list.includes('index.html') && list.includes('src/version.js') && list.length > 100, `${list.length} files`);
      const live = dev ? expected(REPO_ROOT) : {};
      await withServer({ dev }, async (srv) => {
        for (const rel of list) {
          const r = await request(srv, `/${rel}?b=0123456789abcdef`);
          assert.equal(r.status, 200, rel);
          assert.equal(r.headers.location, undefined, rel);
          assert.ok(r.body.equals(live[rel] ?? read(REPO_ROOT, rel)), `the bytes of ${rel}`);
        }
      });
    });
  }
});

describe('a stamped copy', () => {
  test('dev: the three files equal the disk, with the ETags production sends', async () => {
    const { root, script } = makeSite();
    const etags = async (options) => withServer(options, async (srv) => Promise.all(LIVE_FILES.map(async (rel) => (await request(srv, `/${rel}`)).headers.etag)));
    await withServer({ dev: true, script }, async (srv) => equalFiles(await served(srv), onDisk(root), 'dev'));
    assert.deepEqual(await etags({ dev: true, script }), await etags({ dev: false, script }));
  });

  test('an edit shows at the next request, and the start line keeps the build of the start', async () => {
    const { root, script } = makeSite();
    await withServer({ dev: true, script }, async (srv) => {
      const first = await served(srv);
      await srv.until(/^build: [0-9a-f]{16}\r?$/m);
      assert.ok(srv.output().includes(`build: ${buildOf(first)}`));

      append(root, 'ABOUT.md', '\nAn edit.\n');
      const second = await served(srv);
      assert.notEqual(buildOf(second), buildOf(first));
      equalFiles(second, expected(root), 'after the edit');
      assert.ok(!second['sw.js'].equals(read(root, 'sw.js')), 'the disk holds the older block');

      fs.writeFileSync(path.join(root, 'styles', 'zz-new.css'), '/* a new file */\n');
      const third = await served(srv);
      assert.ok(parseBlock(third['sw.js'].toString()).precache.files.some((f) => f.url === 'styles/zz-new.css'), 'a new file is listed');
      equalFiles(third, expected(root), 'after the new file');
    });
  });

  test("the version and killSW are those of the root's own version.json", async () => {
    const { root, script } = makeSite();
    for (const [rel, text] of Object.entries(stampedFiles(root, '9.8.7', { killSW: true }))) fs.writeFileSync(fileIn(root, rel), text);
    append(root, 'ABOUT.md', '\nAn edit.\n');
    await withServer({ dev: true, script }, async (srv) => {
      const got = await served(srv);
      const json = JSON.parse(got['version.json'].toString());
      assert.deepEqual([json.version, json.killSW], ['9.8.7', true]);
      assert.notEqual(json.build, JSON.parse(read(root, 'version.json').toString()).build, 'computed, not copied');
      assert.match(got['src/version.js'].toString(), /version = '9\.8\.7'/);
    });
  });

  test("production serves the disk's files, whatever has changed since the stamp", async () => {
    const { root, script } = makeSite();
    append(root, 'ABOUT.md', '\nAn edit.\n');
    await withServer({ dev: false, script }, async (srv) => equalFiles(await served(srv), onDisk(root), 'production'));
  });

  test("a server without tools/ serves the disk's files in dev too, and its start lines name no build", async () => {
    const { root, script } = makeSite({ tool: false });
    append(root, 'ABOUT.md', '\nAn edit.\n');
    await withServer({ dev: true, script }, async (srv) => {
      equalFiles(await served(srv), onDisk(root), 'no tool');
      await srv.until(/^dev-only features on: .*\n/m);
      assert.doesNotMatch(srv.output(), /^build:/m);
      assert.equal(srv.stderr(), '');
    });
  });

  test("the tool comes from the server's own location: this checkout's server with --root <a copy without tools/> is live", async () => {
    const { root } = makeSite({ tool: false });
    append(root, 'ABOUT.md', '\nAn edit.\n');
    await withServer({ dev: true, root }, async (srv) => equalFiles(await served(srv), expected(root), '--root'));
  });

  const cannot = [
    ['version.json is not in the format', (root) => fs.writeFileSync(path.join(root, 'version.json'), '{ "version": "1.0.0" }\n')],
    ['the two files disagree', (root) => fs.writeFileSync(path.join(root, 'version.json'), read(root, 'version.json').toString().replace(/"build": "[0-9a-f]{16}"/, '"build": "ffffffffffffffff"'))],
    ['sw.js has no markers', (root) => fs.writeFileSync(path.join(root, 'sw.js'), '// no block\n')],
  ];
  for (const [name, edit] of cannot) {
    test(`a tree that can't be stamped is served from the disk: ${name}`, async () => {
      const { root, script } = makeSite();
      append(root, 'ABOUT.md', '\nAn edit.\n');
      edit(root);
      await withServer({ dev: true, script }, async (srv) => {
        equalFiles(await served(srv), onDisk(root), name);
        await srv.until(/^dev-only features on: .*\n/m);
        assert.doesNotMatch(srv.output(), /^build:/m);
        assert.equal(srv.stderr(), '');
      });
    });
  }

  test("a root without sw.js keeps the tombstone and the disk's version files", async () => {
    const { root, script } = makeSite();
    fs.rmSync(path.join(root, 'sw.js'));
    append(root, 'ABOUT.md', '\nAn edit.\n');
    await withServer({ dev: true, script }, async (srv) => {
      assert.equal((await request(srv, '/sw.js')).text, TOMBSTONE_JS);
      for (const rel of ['version.json', 'src/version.js']) assert.ok((await request(srv, `/${rel}`)).body.equals(read(root, rel)), rel);
      assert.equal(srv.stderr(), '', 'a root without a worker is no error');
    });
  });

  test('a file name the stamp refuses turns live off with one fixed line, and the disk is served', async () => {
    const { root, script } = makeSite();
    fs.writeFileSync(path.join(root, 'styles', 'a b.css'), '/* needs encoding */\n');
    await withServer({ dev: true, script }, async (srv) => {
      equalFiles(await served(srv), onDisk(root), 'refused');
      await served(srv);
      assert.match(srv.stderr(), /^mp-server: live stamped files are off \([A-Za-z0-9_.-]+\)\r?\n$/, 'once, not at every request');
    });
  });
});

describe('createLive', () => {
  test('gives the same object until a shipped file changes', async () => {
    const { root } = makeSite({ tool: false });
    const live = await createLive(root);
    const first = live.current();
    assert.equal(live.current(), first, 'kept by the stat signature');
    append(root, 'ABOUT.md', '\nAn edit.\n');
    const second = live.current();
    assert.notEqual(second, first);
    assert.notEqual(second.build, first.build);
    assert.equal(live.current(), second);
  });

  test('gives null without the tool', async () => {
    // An absolute path on every OS: a file URL without a drive letter is refused by fileURLToPath on Windows.
    const missing = pathToFileURL(path.join(os.tmpdir(), 'mp-no-such-folder', 'stamp.mjs'));
    assert.equal(await createLive(REPO_ROOT, { toolUrl: missing }), null);
  });
});
