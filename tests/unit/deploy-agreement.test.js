// The Dockerfile, the .dockerignore and the allowlist agree (v1.1.6, brief items 1 and 2). The three files name the same set
// of served paths; the image runs as an unprivileged user from an exec-form CMD with no shell and no npm; the two RUN lines
// are the only shell-form instructions and are pinned by their content. No Docker here: the files are read by
// tests/helpers/deploy-parse.js, which refuses what it doesn't know and fails when it reads no FROM, COPY or CMD.
//
// A failure of the set comparisons says which three files to edit: a version that adds a served path changes
// server/lib/allowlist.mjs, deploy/Dockerfile and .dockerignore in one commit.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import { DEV_ONLY, SITE, listSiteFiles } from '../../server/lib/allowlist.mjs';
import {
  contextFiles,
  jsonForm,
  parseArg,
  parseCopy,
  parseEnv,
  readDockerfile,
  readDockerignore,
} from '../helpers/deploy-parse.js';
import { REPO_ROOT } from '../helpers/paths.js';

const THREE_FILES =
  'A served path is added or removed in three files in one commit: server/lib/allowlist.mjs (SITE), deploy/Dockerfile (a COPY) and .dockerignore (a "!" line).';

const NPM_REMOVAL =
  'rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*';
const HARDENING =
  'chmod -R u=rwX,go=rX /app && find / -xdev -type f -perm /6000 -exec chmod ug-s {} + && ! find / -xdev -type f -perm /6000 | grep .';

const norm = (p) => p.replace(/^\.\//, '').replace(/\/+$/, '');
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const siteNames = () => SITE.map((e) => norm(e.path));
const sorted = (xs) => [...new Set(xs)].sort();

function copies(dockerfile) {
  return dockerfile.filter((i) => i.op === 'COPY').map((i) => ({ ...parseCopy(i.args), line: i.line }));
}

/** Tracked and untracked-but-not-ignored files, as Docker's context would hold them from a checkout; git must run. */
async function checkoutFiles() {
  let stdout;
  try {
    ({ stdout } = await promisify(execFile)('git', ['-C', REPO_ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
    }));
  } catch (err) {
    assert.fail(`git ls-files could not run (${err.code ?? err.name}); this test needs git and a repository this user owns`);
  }
  return stdout
    .split('\0')
    .filter(Boolean)
    .filter((f) => {
      try {
        return fs.lstatSync(path.join(REPO_ROOT, f)).isFile();
      } catch {
        return false; // deleted from the working tree
      }
    });
}

describe('the parsers read the real files', () => {
  test('the Dockerfile holds a FROM, COPY and CMD, and the .dockerignore at least one rule', () => {
    const d = readDockerfile();
    for (const op of ['FROM', 'COPY', 'CMD']) assert.ok(d.some((i) => i.op === op), op);
    assert.ok(readDockerignore().rules.length >= 2);
  });
});

describe('the three files name the same paths', () => {
  test('the Dockerfile COPY sources (minus server), the .dockerignore "!" set (minus server) and SITE are the same set', () => {
    const fromDockerfile = sorted(copies(readDockerfile()).flatMap((c) => c.sources.map(norm)).filter((s) => s !== 'server'));
    const fromIgnore = sorted(
      readDockerignore()
        .rules.filter((r) => r.negate)
        .map((r) => norm(r.pattern))
        .filter((p) => p !== 'server'),
    );
    const site = sorted(siteNames());
    assert.deepEqual(fromDockerfile, site, `Dockerfile COPY sources and SITE differ. ${THREE_FILES}`);
    assert.deepEqual(fromIgnore, site, `.dockerignore "!" lines and SITE differ. ${THREE_FILES}`);
  });

  test('the server itself is copied and let through, once each', () => {
    const c = copies(readDockerfile()).filter((x) => x.sources.some((s) => norm(s) === 'server'));
    assert.equal(c.length, 1);
    assert.deepEqual(c[0].sources.map(norm), ['server']);
    assert.equal(norm(c[0].dest), '/app/server');
    assert.equal(readDockerignore().rules.filter((r) => r.negate && norm(r.pattern) === 'server').length, 1);
  });

  test('no DEV_ONLY path, and no folder that holds one, is copied or let through', () => {
    const named = [
      ...copies(readDockerfile()).flatMap((c) => c.sources.map(norm)),
      ...readDockerignore().rules.filter((r) => r.negate).map((r) => norm(r.pattern)),
    ];
    for (const e of DEV_ONLY) {
      const dev = norm(e.path);
      for (const n of named) {
        assert.ok(n !== dev && !n.startsWith(`${dev}/`) && !dev.startsWith(`${n}/`), `${n} is, holds or sits under the dev-only path ${dev}. ${THREE_FILES}`);
      }
    }
  });

  test('every SITE path exists in the checkout and lists at least one file', () => {
    const files = listSiteFiles(REPO_ROOT);
    for (const e of SITE) {
      const name = norm(e.path);
      const under = files.filter((f) => f === name || f.startsWith(`${name}/`));
      assert.ok(under.length >= 1, `SITE lists ${e.path}, but the checkout has no file there`);
    }
  });

  test('destinations mirror sources: every file or folder lands at the same path under /app', () => {
    for (const c of copies(readDockerfile())) {
      for (const src of c.sources.map(norm)) {
        const isDir = src === 'server' || SITE.some((e) => norm(e.path) === src && e.kind === 'dir');
        const expected = `/app/${src}`;
        const actual = c.dest.endsWith('/') && !isDir ? `${c.dest}${path.posix.basename(src)}` : c.dest;
        assert.equal(actual, expected, `COPY on line ${c.line}: ${src} would land at ${actual}, not ${expected}`);
        if (isDir) assert.ok(!c.dest.endsWith('/'), `COPY on line ${c.line}: a folder's destination has no trailing slash`);
      }
      if (c.sources.length > 1) assert.equal(c.dest, '/app/', `COPY on line ${c.line}: several sources share one destination only for files at the root`);
    }
  });

  test('no COPY has a flag (--chown, --chmod, --from ...): the files belong to root and are never writable', () => {
    for (const c of copies(readDockerfile())) assert.deepEqual(c.flags, [], `COPY on line ${c.line} has ${c.flags.join(' ')}`);
  });
});

describe('what the image runs', () => {
  test('CMD is the last instruction: exec form, node and server/mp-server.mjs, no --dev', () => {
    const d = readDockerfile();
    const last = d[d.length - 1];
    assert.equal(last.op, 'CMD');
    assert.deepEqual(jsonForm(last.args), ['node', 'server/mp-server.mjs'], `CMD is ${last.args}`);
    assert.equal(d.filter((i) => i.op === 'CMD').length, 1);
    assert.ok(!/--dev/.test(last.args));
  });

  test('the only ENTRYPOINT is ENTRYPOINT []', () => {
    const e = readDockerfile().filter((i) => i.op === 'ENTRYPOINT');
    assert.equal(e.length, 1);
    assert.deepEqual(jsonForm(e[0].args), []);
  });

  test('no ADD, no "COPY . .", no package.json, and npm appears only in the npm-removal line', () => {
    const d = readDockerfile();
    assert.deepEqual(d.filter((i) => i.op === 'ADD'), []);
    for (const c of copies(d)) {
      for (const s of c.sources) {
        assert.ok(!['.', './', '*', '/', ''].includes(s), `COPY on line ${c.line} copies the whole context: ${s}`);
        assert.ok(!/package(-lock)?\.json/.test(s), `COPY on line ${c.line} copies ${s}`);
      }
    }
    for (const i of d) {
      if (i.op === 'RUN' && squash(i.args) === NPM_REMOVAL) continue;
      assert.ok(!/\bnpm\b|\bnpx\b|package(-lock)?\.json/i.test(i.args), `${i.op} on line ${i.line} mentions npm or package.json: ${i.args}`);
    }
    assert.deepEqual(d.filter((i) => i.op === 'HEALTHCHECK'), [], 'the compose file has the healthcheck');
  });

  test('exactly two RUN instructions, both shell form, and they are the npm removal and the hardening line, to the letter', () => {
    const d = readDockerfile();
    const runs = d.filter((i) => i.op === 'RUN');
    assert.equal(runs.length, 2, `${runs.length} RUN instructions: ${runs.map((r) => `line ${r.line}`).join(', ')}`);
    for (const r of runs) assert.equal(jsonForm(r.args), null, `RUN on line ${r.line} is exec form, which this file does not use`);
    const removal = runs.filter((r) => /\brm -rf\b/.test(r.args));
    const hardening = runs.filter((r) => /\bchmod\b/.test(r.args));
    assert.equal(removal.length, 1, 'one RUN removes npm, npx, corepack and yarn');
    assert.equal(hardening.length, 1, 'one RUN sets the modes and clears the setuid bits');
    assert.equal(squash(removal[0].args), NPM_REMOVAL);
    assert.equal(squash(hardening[0].args), HARDENING);
    const lastCopy = Math.max(...d.map((i, n) => (i.op === 'COPY' ? n : -1)));
    assert.ok(d.indexOf(hardening[0]) > lastCopy, 'the hardening RUN comes after the last COPY, so it covers every file');
  });

  test('the last USER comes after the last RUN and is 1000:1000', () => {
    const d = readDockerfile();
    const users = d.map((i, n) => [i, n]).filter(([i]) => i.op === 'USER');
    assert.ok(users.length >= 1, 'no USER instruction');
    const [lastUser, at] = users[users.length - 1];
    assert.equal(lastUser.args.trim(), '1000:1000');
    const lastRun = Math.max(...d.map((i, n) => (i.op === 'RUN' ? n : -1)));
    assert.ok(at > lastRun, 'a RUN after the last USER would run as that user, or the USER is not the last word');
  });

  test('the base is node:<x.y.z>-trixie-slim (a digest is optional) and its major is .nvmrc\'s', () => {
    const froms = readDockerfile().filter((i) => i.op === 'FROM');
    assert.equal(froms.length, 1, 'one stage');
    const m = /^node:(\d+)\.(\d+)\.(\d+)-trixie-slim(@sha256:[0-9a-f]{64})?$/.exec(froms[0].args.trim());
    assert.ok(m, `the base is ${froms[0].args}`);
    const nvm = /\d+/.exec(fs.readFileSync(path.join(REPO_ROOT, '.nvmrc'), 'utf8'));
    assert.ok(nvm, '.nvmrc holds no version');
    assert.equal(m[1], nvm[0], 'the image\'s Node major and .nvmrc must change together');
  });

  test('ENV HOST is 0.0.0.0, PORT is a number EXPOSE repeats, and no ENV or ARG is named like a secret', () => {
    const d = readDockerfile();
    const env = Object.fromEntries(d.filter((i) => i.op === 'ENV').flatMap((i) => parseEnv(i.args)).map((p) => [p.name, p.value]));
    assert.equal(env.HOST, '0.0.0.0');
    assert.match(env.PORT ?? '', /^\d+$/);
    const expose = d.filter((i) => i.op === 'EXPOSE').map((i) => i.args.trim());
    assert.deepEqual(expose, [env.PORT]);
    const names = [
      ...d.filter((i) => i.op === 'ENV').flatMap((i) => parseEnv(i.args)).map((p) => p.name),
      ...d.filter((i) => i.op === 'ARG').flatMap((i) => parseArg(i.args)).map((p) => p.name),
    ];
    for (const name of names) assert.ok(!/key|token|secret|passw|credential/i.test(name), `${name} is named like a secret`);
  });
});

describe('the build context', () => {
  test("the .dockerignore's first line is * and every rule after it is a ! line", () => {
    const { text, rules } = readDockerignore();
    assert.equal(text.split(/\r?\n/)[0], '*');
    assert.equal(rules[0].negate, false);
    assert.equal(rules[0].pattern, '*');
    for (const r of rules.slice(1)) assert.equal(r.negate, true, `line ${r.line}: ${r.pattern} is not a "!" line`);
  });

  test('an emulated context over the checkout holds exactly server/** plus listSiteFiles, and none of the private things', async () => {
    const files = await checkoutFiles();
    assert.ok(files.length > 100, `only ${files.length} files found: is this a checkout?`);
    const { rules } = readDockerignore();
    const context = sorted(contextFiles(rules, files));
    const expected = sorted([...files.filter((f) => f.startsWith('server/')), ...listSiteFiles(REPO_ROOT)]);
    assert.deepEqual(context, expected, `the context differs from server/** plus the SITE files. ${THREE_FILES}`);
    for (const f of context) {
      assert.ok(!/^(package(-lock)?\.json|tests\/|docs\/|deploy\/|\.git|\.env|\.dockerignore|tools\/|proposals\/|node_modules\/)/.test(f), `${f} is in the build context`);
    }
    for (const must of ['server/mp-server.mjs', 'index.html', 'ABOUT.md']) assert.ok(context.includes(must), must);
  });

  test('every file under server/ is a .mjs file (the image has no package.json, so nothing else would run as a module)', () => {
    const bad = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (!e.name.endsWith('.mjs')) bad.push(path.relative(REPO_ROOT, full).split(path.sep).join('/'));
      }
    };
    walk(path.join(REPO_ROOT, 'server'));
    assert.deepEqual(bad, []);
  });
});
