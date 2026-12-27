// deploy/README.md against the repository (v1.1.6 brief item 9, "Tests > Deploy"). Written after the tools, because the README's
// /repo/tools/... and /t/... paths exist only then and its commands are parsed by the tools' own parseArgs.
//
//   - every repo path in a code block exists (a /repo/<path>, a mount's /t/<name> mapped back to its source, a "$PWD"/<path>, and
//     the deploy/ and tools/ paths of the commands), and every -v host path is absolute or starts with "$PWD" (a relative one
//     would be resolved from deploy/ and Docker would create an empty folder there);
//   - every check-host and check-container command parses with the tool's exported parseArgs;
//   - the phrases the owner relies on are there, and the rollback section holds its own;
//   - (v1.8.3) "Reminders (v1.8)" against the server: the settings, their defaults, the key command, every log line;
//   - (v1.9.1) "Feedback (v1.9.1)" against the server, and the sentences and rows about Folio's network.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { DEFAULT_URL } from '../../server/lib/feedback-proxy.mjs';
import { DEFAULT_SERVER } from '../../server/lib/ntfy.mjs';
import { parseBudgets } from '../../server/lib/scheduler.mjs';
import { checkReminders, parseArgs as parseCheckContainer } from '../../tools/check-container.mjs';
import { parseArgs as parseCheckHost } from '../../tools/check-host.mjs';
import { REPO_ROOT } from '../helpers/paths.js';

const README = fs.readFileSync(path.join(REPO_ROOT, 'deploy', 'README.md'), 'utf8');

/** The text of every ``` fence, with a backslash-newline continuation joined. */
function codeBlocks(md) {
  return [...md.matchAll(/^[ \t]*```[a-z]*\n([\s\S]*?)^[ \t]*```$/gm)].map((m) => m[1].replace(/\\\n\s*/g, ' '));
}

/** Split a command line the way a shell would for these simple commands: whitespace outside quotes, quotes removed. */
function tokenize(line) {
  const tokens = [];
  let cur = '';
  let quote = null;
  let started = false;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || cur) tokens.push(cur);
      cur = '';
      started = false;
    } else cur += ch;
  }
  if (started || cur) tokens.push(cur);
  return tokens;
}

const commands = codeBlocks(README).flatMap((b) => b.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
const tokensOf = commands.map((c) => ({ line: c, tokens: tokenize(c) }));

/** The section of the README under a "## <title>" heading, up to the next "## " heading ('' when there is none). */
function section(title) {
  const m = new RegExp(`^## ${title}\\s*$`, 'm').exec(README);
  if (!m) return '';
  const rest = README.slice(m.index + m[0].length);
  const next = rest.search(/^## /m);
  return next === -1 ? rest : rest.slice(0, next);
}

const exists = (rel) => fs.existsSync(path.join(REPO_ROOT, ...rel.split('/')));

describe('the README\'s commands', () => {
  test('it has code blocks with commands in them (a parser that reads nothing must fail)', () => {
    assert.ok(commands.length >= 10, `${commands.length} commands`);
    assert.ok(tokensOf.some((t) => t.tokens.includes('docker')));
  });

  test('every -v host path is absolute or starts with "$PWD"', () => {
    const seen = [];
    for (const { line, tokens } of tokensOf) {
      tokens.forEach((t, i) => {
        if (t !== '-v' && t !== '--volume') return;
        const host = tokens[i + 1].split(':')[0];
        seen.push(host);
        assert.ok(host.startsWith('/') || host === '$PWD' || host.startsWith('$PWD/'), `a relative -v host path in: ${line}`);
      });
    }
    assert.ok(seen.length >= 3, 'the README mounts the checkout at least three times');
    assert.ok(seen.some((h) => h === '$PWD/tools/check-container.mjs'), 'the check-container mount is by "$PWD"');
  });

  test('every repo path in a code block exists: /repo/..., a /t/... mount mapped back to its source, "$PWD"/... and the deploy/ and tools/ paths', () => {
    const checked = new Set();
    for (const { line, tokens } of tokensOf) {
      const mounts = new Map(); // container path -> repo-relative source
      tokens.forEach((t, i) => {
        if (t !== '-v') return;
        const [host, target] = tokens[i + 1].split(':');
        if (host.startsWith('$PWD/')) mounts.set(target, host.slice('$PWD/'.length));
      });
      for (const [target, source] of mounts) {
        assert.ok(exists(source), `the mount source ${source} exists (${line})`);
        checked.add(source);
        assert.ok(target.startsWith('/t/'), `a mounted file lands under /t/ (${target})`);
      }
      for (const t of tokens) {
        const container = /^\/(repo|t)\/(.+)$/.exec(t);
        if (container && container[1] === 'repo') {
          assert.ok(exists(container[2]), `/repo/${container[2]} exists in the repository (${line})`);
          checked.add(container[2]);
        } else if (container) {
          assert.ok(mounts.has(t), `${t} is a mount target of its own command (${line})`);
        }
      }
      // paths named relative to the repo root: -f deploy/docker-compose.mp.yml, cp deploy/.env.example ...
      const cp = tokens[0] === 'cp' ? tokens.slice(1, -1) : null;
      for (const t of cp ?? tokens) {
        // deploy/.env is the owner's own copy: git ignores it (deploy-compose.test.js), so it is never in the repository.
        if (t === 'deploy/.env') continue;
        if (/^(deploy|tools|server)\/[\w./-]+$/.test(t) && !(t.startsWith('-') || mounts.has(t))) {
          assert.ok(exists(t), `${t} exists (${line})`);
          checked.add(t);
        }
      }
    }
    for (const must of ['tools/check-host.mjs', 'tools/check-container.mjs', 'deploy/docker-compose.mp.yml', 'deploy/.env.example']) {
      assert.ok(checked.has(must), `the README's commands name ${must}`);
    }
  });

  test('every check-host command parses with check-host\'s own parseArgs, and every check-container command with its', () => {
    let hosts = 0;
    let containers = 0;
    for (const { line, tokens } of tokensOf) {
      const h = tokens.findIndex((t) => t.endsWith('check-host.mjs'));
      if (h !== -1) {
        const o = parseCheckHost(tokens.slice(h + 1), { cwd: '/work' });
        assert.ok(o.mode === 'origin' || o.mode === 'public', line);
        // parseArgs resolves --repo against cwd with the platform's path module, so on Windows /repo becomes C:\repo (a
        // drive-relative root); the command itself runs in a Linux container, so compare with what resolve gives here.
        assert.equal(o.repo, path.resolve('/work', '/repo'), `the container's checkout is /repo: ${line}`);
        hosts += 1;
      }
      const c = tokens.findIndex((t) => t.endsWith('check-container.mjs') && !t.includes(':'));
      if (c !== -1) {
        const o = parseCheckContainer(tokens.slice(c + 1), { env: {} });
        assert.equal(o.help, false, line);
        containers += 1;
      }
    }
    assert.ok(hosts >= 3, `${hosts} check-host commands (the pre-check, the temporary hostname and the live hostname)`);
    assert.ok(containers >= 1, `${containers} check-container commands`);
  });
});

describe('the README\'s phrases', () => {
  test('the phrases the owner relies on are there', () => {
    for (const phrase of ['mp-server: stopped', '--public', 'Always Use HTTPS', 'Rocket Loader', 'Cloudflare Fonts', 'Page Shield', 'exec -T mp', '/mnt/sata512/mp/data', 'git clean -x']) {
      assert.ok(README.includes(phrase), `the README says ${phrase}`);
    }
  });

  test('the loopback port, the PID 1 text and the Cloudflare rules (2026-12-13)', () => {
    const flat = README.replace(/\s+/g, ' ');
    assert.ok(!/172\.18\.|docker-init|init: true/.test(flat.replace(/the compose file has no `init`: Docker's init failed/, '')), 'no old address, port or init');
    assert.ok(flat.includes('--network host') && flat.includes('--origin http://127.0.0.1:8385'), 'the origin pre-check runs on the host network against the loopback port');
    assert.ok(!flat.includes('--network tunnel') && !flat.includes('http://mp:8080') && !/0\.0\.0\.0:\d/.test(flat), 'no tunnel network, no container name, no port on every interface');
    assert.match(flat, /It must print `node server\/mp-server\.mjs`/);
    assert.match(flat, /service of the tunnel's public hostname .* to `http:\/\/127.0.0.1:8385`/);
    assert.match(flat, /Single Redirect/);
    assert.match(flat, /15552000/);
    assert.ok(!flat.includes("Cloudflare's own HSTS setting stays off"));
    const compose = fs.readFileSync(path.join(REPO_ROOT, 'deploy', 'docker-compose.mp.yml'), 'utf8');
    assert.ok(/container_name: mp\b/.test(compose), 'the README\'s mp is the container name');
  });

  test('there is a rollback heading, and the rollback section holds the purge, Export raw data, B6, B8, B19-B24 and the seal-broken sentence', () => {
    const rollback = section('Rollback');
    assert.ok(rollback.length > 500, 'a Rollback section with content');
    for (const phrase of ['Purge Everything', 'Export raw data']) assert.ok(rollback.includes(phrase), `the rollback section says ${phrase}`);
    for (const b of ['B6', 'B8', 'B19', 'B20', 'B21', 'B22', 'B23', 'B24']) assert.match(rollback, new RegExp(`\\b${b}\\b`), `the rollback section names ${b}`);
    assert.match(rollback.replace(/\s+/g, ' '), /the first 1\.1 load after the fallback shows the seal-broken notice and deletes no file for 24 h/);
    assert.match(rollback.replace(/\s+/g, ' '), /required on a rollback, before any tab is reloaded/);
  });

  // v1.3.9 (item 9): the switch-over's runbook text.
  test('"Back to classic (rollback of the switch-over)": deploy eb736a3 as it is, and what comes back, the data, the backups, mp.classic, the 308 and the preview copy', () => {
    const back = section('Back to classic \\(rollback of the switch-over\\)').replace(/\s+/g, ' ');
    assert.ok(back.length > 1000, 'the section has content');
    for (const phrase of [
      'deploy `eb736a3` as it is',
      'classic 1.1 at the root, the preview at `/next.html`',
      'Classic 1.1 is at `/` again and the preview is at `/next.html` again',
      'read and edited by classic 1.1 without loss',
      'stay in IndexedDB',
      'classic never lists them',
      '`mp.protectedFiles`',
      "classic 1.1's deferred deletion keeps a file",
      '`mp.classic`',
      'takes effect again when the switch-over is redeployed',
      '`Cache-Control: no-cache`',
      'a browser asks again',
      'made again, from the real data, on the first open of `/next.html`',
      '`preview.deleteAfter`',
      'deleted on schedule',
      'The preview copy has two cases',
      'If the switch-over had not yet deleted the copy, it is still there',
      'If the switch-over had deleted it, a copy is made again',
      'with no date',
      'Pressing "Reset from real data" in the restored preview replaces the copy and gives it no date either',
      'Purge Everything',
    ]) assert.ok(back.includes(phrase), `the section says: ${phrase}`);
    assert.ok(README.indexOf('## Back to classic (rollback of the switch-over)') > README.indexOf('## Rollback\n'), 'it follows the Rollback section');
    assert.ok(README.indexOf('## Back to classic (rollback of the switch-over)') < README.indexOf('## Redeploying'), 'and comes before Redeploying, which it points to');
    assert.ok(back.includes('"Redeploying" below'));
  });

  test('the beacon sentence names both CSPs, the new app\'s at / and classic\'s under /v1/ (fix1, R9-1)', () => {
    const flat = README.replace(/\s+/g, ' ');
    assert.ok(flat.includes("the site's CSP (the new app's at `/`, classic's under `/v1/`) blocks it"));
    assert.ok(!flat.includes("classic's CSP blocks it"));
  });

  test('the check-host paragraphs name the switch-over check and /v1/\'s probes, and the troubleshooting table has the switch-over rows', () => {
    const flat = README.replace(/\s+/g, ' ');
    const pre = section('The pre-checks \\(before the cutover\\)').replace(/\s+/g, ' ');
    assert.match(pre, /Its `switch-over` check asks for `\/next\.html` \(it must answer `308` to `\/`.*`Location: \/\?v2`\).*under `\/v1\/`.*the server's own `\/v1\/` page byte for byte/);
    const cf = section('The Cloudflare check on a temporary hostname').replace(/\s+/g, ' ');
    assert.match(cf, /the `switch-over` check included/);
    assert.match(cf, /then on classic's page `\/v1\/` \(it must answer 200\) and the three files it names.*resolved against `\/v1\/`/);
    assert.ok(!cf.includes('/next.html'), 'the temporary-hostname paragraph no longer probes /next.html');
    assert.ok(flat.includes("| `check-host`'s `switch-over` fails on `/next.html` |"));
    assert.ok(flat.includes("| `check-host`'s `switch-over` fails on `/v1/mp-check-host-missing` |"));
  });

  // v1.7.1 (the service worker, brief item 8): what the owner needs to know about the worker at a deploy and a rollback.
  test('the two new checks, the three paths of cf-cache-status, --kill-sw, report-only, the three restored files and the rollback with a worker', () => {
    const flat = README.replace(/\s+/g, ' ');
    const pre = section('The pre-checks \\(before the cutover\\)').replace(/\s+/g, ' ');
    assert.match(pre, /Its `precache` check is the service worker's install.*asks for every file on it the way a browser's worker does.*Its `precache` check compares the list of `sw\.js` with the image's own files/);
    const cf = section('The Cloudflare check on a temporary hostname').replace(/\s+/g, ' ');
    assert.match(cf, /`cf-cache-status` is judged for three paths, by the `edge-cache` check: `\/sw\.js`, `\/version\.json` and `\/` are asked twice each/);
    assert.match(cf, /`HIT`, `STALE` or `UPDATING`.*`MISS`, `EXPIRED` and `REVALIDATED` only warn.*`BYPASS`, `DYNAMIC` or no header is right/);
    assert.ok(!flat.includes('`cf-cache-status` is printed, never failed'), 'the old sentence is gone');
    const worker = section('The service worker \\(v1\\.7\\.1\\)').replace(/\s+/g, ' ');
    assert.match(worker, /`npm run stamp -- <X\.Y\.Z> --kill-sw` adds `"killSW": true` to `version\.json`/);
    assert.match(worker, /Use it when the worker itself is at fault/);
    assert.match(worker, /While `CSP_MODE=report-only` is on, no browser installs a worker and a served page keeps its enforced policy\. The way out of a policy that breaks the app is a build with the corrected policy, deployed with the switch off, or `--kill-sw`\./);
    assert.match(worker, /restores three files, not two: `git restore src\/version\.js version\.json sw\.js`/);
    const rollback = section('Rollback').replace(/\s+/g, ' ');
    assert.ok(rollback.includes("a browser with a worker opens the kept new app once more**, drops the worker at that page's first check without a message, and gets classic 1.0 at the next load. So after the purge, open the site, wait a few seconds and reload, once in each browser, before you judge or use it."), 'the Oracle host');
    assert.ok(rollback.includes('To a checkpoint that has its own `sw.js`: a browser with a worker moves when Reload is pressed or all its tabs were closed, never by a refresh.'), 'a checkpoint with a worker');
    // Review W22-1: a target without sw.js moves the browser by itself (the built-in /sw.js).
    assert.ok(rollback.includes("**To a target without `sw.js`** (v1.3 and `eb736a3` among them) the server's built-in `/sw.js` retires installed workers, and that moves a browser by itself"), 'a target without one');
    // Review O22-1: the kept page leaves for /v1/ before anything checks (e2e W8c).
    assert.ok(rollback.includes('**A browser with "Always open classic" on** goes to `/v1/` instead, which that host answers with a 404, and it keeps its worker: open `/?v2` there once, wait a few seconds, then open `/`. `--kill-sw` does not reach such a browser either'), 'always classic on the Oracle host');
    const back = section('Back to classic \\(rollback of the switch-over\\)').replace(/\s+/g, ' ');
    assert.ok(back.includes('`eb736a3` has no `sw.js`, so a browser with a service worker moves by itself'), 'the switch-over rollback');
    assert.ok(!back.includes('never by a refresh'));
    for (const row of ["| `check-host`'s `precache` fails:", "| `check-host --public`'s `edge-cache` fails", "| `check-container`'s `precache` fails |"]) assert.ok(flat.includes(row), row);
  });

  // v1.7.2 (brief item 7): a retired tab goes back by itself, so the advice to close tabs first is gone.
  test('the rollback to a target without sw.js: what each kind of tab does, and what a page that did not start needs', () => {
    const rollback = section('Rollback').replace(/\s+/g, ' ');
    assert.ok(rollback.includes("**A page that didn't start asks nobody by itself: refresh it once, or press its Reload link.** It then reloads by itself, at once or after about 10 s; keep it in front meanwhile."), 'the page that did not start');
    assert.ok(rollback.includes('A running tab with a worker goes back by itself at its next check, once its saves, imports, restores and exports are done and its open dialogs are closed.'), 'the running tab');
    assert.ok(rollback.includes('A tab that no worker controls yet (its first visit since the worker came) offers Reload at that check, as above.'), 'the first-visit tab');
    assert.ok(rollback.includes("A tab that shows 'An older tab replaced your tasks' offers the new version and waits for Reload; an offline one waits too, and says why. A suspended tab moves when it wakes. `/v1/` tabs are left alone."), 'the tabs that wait');
    assert.ok(rollback.includes('For these targets nothing has to be closed first; the Oracle host below is different.'));
    assert.ok(rollback.includes('Read this section before the checkout, or on `main`: the older commit has its own, older README.'));
    assert.ok(rollback.includes("From v1.7.2 a page that doesn't start also takes the next build by itself, but rollback stays the documented and tested way."));
    for (const gone of ['Until v1.7.2', 'save and close every other tab', 'close its open dialogs']) assert.ok(!README.replace(/\s+/g, ' ').includes(gone), `the old advice is gone: ${gone}`);
    assert.ok(rollback.includes('closing every other tab first stays required'), 'the Oracle host keeps its advice');
  });

  test('a refresh takes a new build only for a page that did not start, said wherever "a refresh never" is', () => {
    const worker = section('The service worker \\(v1\\.7\\.1\\)').replace(/\s+/g, ' ');
    assert.ok(worker.includes("A refresh never does: it shows the kept build and offers Reload. Only a page that didn't start takes the new build by itself, after a refresh."));
    const rollback = section('Rollback').replace(/\s+/g, ' ');
    assert.ok(rollback.includes("never by a refresh. Only a page that didn't start takes the new build by itself, after a refresh."));
    const back = section('Back to classic \\(rollback of the switch-over\\)').replace(/\s+/g, ' ');
    assert.ok(back.includes("a running tab goes back once its saves are done and its dialogs are closed, a tab on its first visit since the worker came offers Reload, and a page that didn't start needs one refresh. Nothing has to be closed first."), 'the switch-over rollback, in short');
  });

  test('the healthy-after claim names both engine cases and the compose file\'s own interval and start period (FX-6)', () => {
    const compose = fs.readFileSync(path.join(REPO_ROOT, 'deploy', 'docker-compose.mp.yml'), 'utf8');
    const interval = /^\s+interval:\s*(\d+)s\s*$/m.exec(compose)?.[1];
    const startPeriod = /^\s+start_period:\s*(\d+)s\s*$/m.exec(compose)?.[1];
    assert.ok(interval && startPeriod, 'the compose healthcheck has an interval and a start_period in seconds');
    const setup = section('Setup').replace(/\s+/g, ' ');
    assert.ok(!/after a few seconds/.test(setup), 'the old claim is gone');
    assert.match(setup, new RegExp(`every ${interval} seconds, with a ${startPeriod}-second start period`));
    assert.match(setup, /Docker Engine 25 or later/);
    assert.match(setup, /start_interval/);
    assert.match(setup, new RegExp(`older engine[^.]*one interval after start[^.]*after about ${interval} seconds`));
  });

  test('Purge Everything is also at the cutover, as a separate step', () => {
    assert.ok(section('The cutover').includes('Purge Everything'));
  });
});

// v1.8.3 (brief item 3): the reminders runbook, checked against the server files it describes.
const SETTINGS = ['MP_KEYS', 'CLIENT_IP_HEADER', 'TRUSTED_PROXY_CIDRS', 'NTFY_SERVER', 'NTFY_TOKEN', 'NTFY_DAILY_BUDGET', 'KEY_DAILY_BUDGET', 'DEVICE_DAILY_BUDGET', 'PUBLIC_URL'];
const flatten = (md) => md.replace(/\s+/g, ' ');

/** The log lines a server file prints, as their text after "mp-server: " with each ${...} as "<>". Comment lines don't count. */
function linesPrinted(rel, only = () => true) {
  const code = fs
    .readFileSync(path.join(REPO_ROOT, ...rel.split('/')), 'utf8')
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
  return [...code.matchAll(/[`'"]mp-server: ((?:\$\{[^}]*\}|[^`'"])*)/g)]
    .map((m) => m[1].replace(/\\n$/, '').replace(/\$\{[^}]*\}/g, '<>'))
    .flatMap((line) => expandHandler(code, line))
    .filter(only);
}

/** create-server.mjs prints one line for every handler it serves, named by the call: "reminders handler failed (<>)". */
function expandHandler(code, line) {
  if (!line.startsWith('<> handler failed')) return [line];
  const names = [...code.matchAll(/callModule\(req, res, [\w.]+, '(\w+)'\)/g)].map((m) => m[1]);
  assert.ok(names.length >= 2, `the calls name ${names.length} handlers`);
  return names.map((name) => line.replace('<>', name));
}

describe('the README\'s "Reminders (v1.8)"', () => {
  const reminders = section('Reminders \\(v1\\.8\\)');
  const flat = flatten(reminders);

  test('it stands between "The service worker" and "Feedback"', () => {
    const headings = [...README.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    const at = headings.indexOf('Reminders (v1.8)');
    assert.ok(at > 0, 'there is a Reminders heading');
    assert.equal(headings[at - 1], 'The service worker (v1.7.1)');
    assert.equal(headings[at + 1], 'Feedback (v1.9.1)');
  });

  test('it names the nine settings and the phrases the owner relies on', () => {
    for (const name of SETTINGS) assert.ok(reminders.includes(`\`${name}`), `it names ${name}`);
    for (const phrase of ['--pull never', '--log-driver none', 'chmod 600 deploy/.env', 'reminders on', 'reminders.json is valid', '00:00 UTC']) {
      assert.ok(flat.includes(phrase), `it says: ${phrase}`);
    }
  });

  test('the settings table gives the server\'s own defaults and the compose file\'s header', () => {
    const rows = new Map(reminders.split('\n').filter((l) => /^\| `[A-Z_]+` \|/.test(l)).map((l) => {
      const cells = l.split('|').map((c) => c.trim());
      return [cells[1].replace(/`/g, ''), cells[3]];
    }));
    assert.deepEqual([...rows.keys()].sort(), [...SETTINGS].sort(), 'one row for each of the nine');
    const { budgets } = parseBudgets({}, new Map());
    assert.equal(rows.get('NTFY_DAILY_BUDGET'), String(budgets.total));
    assert.equal(rows.get('KEY_DAILY_BUDGET'), String(budgets.key));
    assert.equal(rows.get('DEVICE_DAILY_BUDGET'), String(budgets.device));
    assert.equal(rows.get('NTFY_SERVER'), `\`${DEFAULT_SERVER}\``);
    const compose = fs.readFileSync(path.join(REPO_ROOT, 'deploy', 'docker-compose.mp.yml'), 'utf8');
    const header = /CLIENT_IP_HEADER: \$\{CLIENT_IP_HEADER:-([\w-]+)\}/.exec(compose)?.[1];
    assert.ok(rows.get('CLIENT_IP_HEADER').startsWith(`\`${header}\``), `the header's default is ${header}`);
  });

  test('the key is made by the image built here, with no log: build first, then that one command', () => {
    const build = commands.indexOf('docker compose -f deploy/docker-compose.mp.yml build mp');
    const make = commands.indexOf('docker run --rm --pull never --network none --log-driver none mp:local node server/mp-server.mjs --new-key owner');
    assert.ok(build !== -1 && make > build, `build ${build}, make ${make}`);
    assert.equal(commands.filter((c) => c.includes('--new-key')).length, 1, 'no other command makes a key');
  });

  test('a leaked topic needs a new topic, and the Rollback section says that the old schedules resume', () => {
    assert.match(flat, /A topic, `reminders\.json` or a backup of it: a new access key alone changes nothing.*Give every device in the file a new topic/);
    assert.match(flatten(section('Rollback')), /Deploying forward again resumes the old schedules.*move the file to a private folder or delete it before deploying forward/);
  });

  test('a restore brings an old topic back, and the backups made before a topic change go', () => {
    assert.match(flat, /restoring one would send to the old topic again/);
    assert.match(flat, /It also brings back each device's old topic: if a topic was changed since because it leaked, give that device a new topic again right after the restore/);
  });

  test('check-container\'s two ok details and check-host\'s line are quoted as the tools print them', async () => {
    const enoent = { lstatSync: () => { throw Object.assign(new Error('none'), { code: 'ENOENT' }); } };
    const absent = await checkReminders({ data: '/data', app: '/app', fsx: enoent });
    assert.ok(flat.includes(`\`${absent.detail.split(':')[0]}\``), `it quotes: ${absent.detail}`);
    assert.ok(flat.includes('`ok reminders reminders.json is valid, mode 0600`'));
    assert.ok(flat.includes('`ok, reminders on`') && flat.includes('`ok, reminders off` passes too'));
  });

  const PRINTED = [
    ['server/routes/reminders.mjs', 1],
    ['server/lib/addr.mjs', 1],
    ['server/lib/scheduler.mjs', 3],
    ['server/lib/modules.mjs', 1],
    ['server/lib/create-server.mjs', 1, (l) => l.includes('reminders')],
    ['server/lib/lifecycle.mjs', 1, (l) => l.includes('module close failed')],
  ];
  const holes = (text) => text.replace(/<[^<>\n]+>/g, '<>');

  test('every line of the log table is one that those files print', () => {
    const table = section('Reminders \\(v1\\.8\\)').split('### What the log says')[1] ?? '';
    const rows = table.split('\n').filter((l) => l.startsWith('| `')).map((l) => holes(l.split('`')[1]));
    assert.ok(rows.length >= 8, `the table has ${rows.length} lines`);
    const printed = PRINTED.flatMap(([file, , only]) => linesPrinted(file, only));
    for (const row of rows) assert.ok(printed.includes(row), `no server file prints: ${row}`);
  });

  test('every log line the reminder files print is in the README, word for word', () => {
    const said = holes(README);
    for (const [file, least, only] of PRINTED) {
      const lines = linesPrinted(file, only);
      assert.ok(lines.length >= least, `${file}: ${lines.length} lines found, at least ${least} expected`);
      for (const line of lines) assert.ok(said.includes(`\`${line}\``), `the README lacks ${file}'s line: ${line}`);
    }
  });

  test('"compose restart" appears only with its "not", and no network is written out', () => {
    const all = flatten(README);
    const uses = [...all.matchAll(/compose restart/g)];
    assert.ok(uses.length >= 1, 'it is named');
    for (const { index } of uses) assert.match(all.slice(Math.max(0, index - 16), index), /[Nn]ot `?docker $/, all.slice(index - 40, index + 20));
    assert.ok(!/\b\d{1,3}(\.\d{1,3}){3}\/\d{1,2}\b/.test(README), 'no IPv4 network');
  });

  test('the rest of the README follows: Setup\'s chmod, check-container\'s paragraph, Redeploying, Cloudflare and Troubleshooting', () => {
    assert.ok(commands.filter((c) => c === 'chmod 600 deploy/.env').length >= 2, 'in Setup and in the reminder steps');
    assert.ok(flatten(section('Setup')).includes('chmod 600 deploy/.env'));
    assert.ok(!flatten(README).includes('nothing uses before v1.8'));
    assert.match(flatten(section('The pre-checks \\(before the cutover\\)')), /Its `reminders` check.*`no reminders\.json yet`.*read for `is valid`.*`check-host`'s `health` does/);
    assert.match(flatten(section('Redeploying')), /With reminders on, `mp-server: stopped` also says that the last changes are in `reminders\.json`; with `module close failed`/);
    assert.match(flatten(section('Cloudflare settings for this hostname')), /removes visitor addresses from requests off for this hostname.*`CF-Connecting-IP`/);
    const trouble = section('Troubleshooting');
    for (const row of ["| `check-container` fails `reminders` |", "| `check-container`'s `reminders` says `no reminders.json yet` after an unlock |"]) {
      assert.ok(trouble.includes(row), row);
    }
    assert.match(trouble, /\| `reminders: misconfigured` in .*"Reminders \(v1\.8\)"/);
  });
});

// v1.9.1 (brief item 3): the feedback runbook, checked against the server files it describes.
describe('the README\'s "Feedback (v1.9.1)"', () => {
  const feedback = section('Feedback \\(v1\\.9\\.1\\)');
  const flat = flatten(feedback);

  test('it stands between "Reminders" and "Rollback", and has its content', () => {
    const headings = [...README.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    const at = headings.indexOf('Feedback (v1.9.1)');
    assert.ok(at > 0, 'there is a Feedback heading');
    assert.equal(headings[at - 1], 'Reminders (v1.8)');
    assert.equal(headings[at + 1], 'Rollback');
    assert.ok(feedback.length > 2000, 'the section has content');
  });

  test('the key, the order, recreate, TRUSTED_PROXY_CIDRS, the health line, a test report, the key change and turning off', () => {
    assert.ok(commands.includes('openssl rand -hex 32'), 'the key command');
    for (const phrase of [
      'never committed',
      'Deploy this site first',
      'Never make it by hand',
      'uncomment its two `mp-feedback` places',
      '`PANEL_KEY` must be set there: this site\'s container can reach the panel\'s port over the network',
      '**Needed even with reminders off**, else all visitors share one report limit. It **never** holds the `mp-feedback` network',
      '**Not `docker compose restart`**: it keeps the old settings',
      'its `health` line must end in `feedback on`',
      '**One test report.**',
      'press **Send**',
      'A new key** goes into both `.env` files, then both containers are recreated',
      '**Off:** remove `FEEDBACK_PROXY_KEY` from `deploy/.env` and recreate',
      '`docker inspect mp` and `docker compose config` show the key',
    ]) assert.ok(flat.includes(phrase), `the section says: ${phrase}`);
    // The order: the network first, then Folio's lines and key, then the key here.
    const order = ['**Deploy this site first**', '**Folio**, following its README', '**The lines in `deploy/.env`**'].map((t) => flat.indexOf(t));
    assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), `the steps in order: ${order}`);
  });

  test('once Folio has joined it needs the network: stop and up -d, not down, and the way out', () => {
    assert.match(flat, /\*\*Once Folio has joined, it needs `mp-feedback` to start\.\*\* Here use `stop` and `up -d`, not `down`/);
    assert.match(flat, /with Folio running, `down` can't remove `mp-feedback` and says so \(harmless\); with Folio stopped it does, as a network prune does, and Folio's next `up` fails/);
    assert.match(flat, /The way out: `up -d` here first, which makes it again, then `up -d` for Folio \(add `--force-recreate` if it still says so\); or comment Folio's two places out again, the only way after a rollback of this site to before v1\.9\.1\. Never make the network by hand/);
    assert.match(flatten(section('Rollback')), /To a commit before v1\.9\.1 Send is gone, and its compose file makes no `mp-feedback`.*comment Folio's two places out again/);
  });

  test('the settings table gives the server\'s default address and says that it must end in /api/feedback/mp', () => {
    const rows = new Map(feedback.split('\n').filter((l) => /^\| `[A-Z_]+` \|/.test(l)).map((l) => {
      const cells = l.split('|').map((c) => c.trim());
      return [cells[1].replace(/`/g, ''), cells];
    }));
    assert.deepEqual([...rows.keys()].sort(), ['FEEDBACK_PROXY_KEY', 'FEEDBACK_URL']);
    assert.equal(rows.get('FEEDBACK_URL')[3], `\`${DEFAULT_URL}\``);
    assert.match(rows.get('FEEDBACK_URL')[2], /must end in `\/api\/feedback\/mp`/);
    assert.match(flat, /\*\*never an `http:` address outside the shared network\*\*: the key, the reports and the visitors' addresses would be readable on the way/);
    assert.match(flat, /\*\*Leave `FEEDBACK_URL` unset on one host\.\*\*/);
  });

  const PRINTED = [
    ['server/lib/feedback-proxy.mjs', 2],
    ['server/lib/addr.mjs', 1],
    ['server/lib/create-server.mjs', 1, (l) => l.includes('feedback')],
  ];
  const holes = (text) => text.replace(/<[^<>\n]+>/g, '<>');

  test('every line of the log table is one that those files print', () => {
    const table = feedback.split('### What the log says')[1] ?? '';
    const rows = table.split('\n').filter((l) => l.startsWith('| `')).map((l) => holes(l.split('`')[1]));
    assert.equal(rows.length, 4, `the table has ${rows.length} lines`);
    const printed = PRINTED.flatMap(([file, , only]) => linesPrinted(file, only));
    for (const row of rows) assert.ok(printed.includes(row), `no server file prints: ${row}`);
  });

  test('every log line the feedback files print is in the section, word for word', () => {
    const said = holes(feedback);
    for (const [file, least, only] of PRINTED) {
      const lines = linesPrinted(file, only);
      assert.ok(lines.length >= least, `${file}: ${lines.length} lines found, at least ${least} expected`);
      for (const line of lines) assert.ok(said.includes(`\`${line}\``), `the section lacks ${file}'s line: ${line}`);
    }
  });

  test('the Troubleshooting rows: misconfigured, health not naming it, and "not delivered" by its last value', () => {
    const trouble = section('Troubleshooting');
    for (const row of [
      "| `feedback: misconfigured` in `check-host`'s `health` (from v1.9.1) |",
      "| `check-host`'s `health` doesn't name feedback after you turned it on |",
      '| `feedback not delivered` with `(last: 403)` | The two keys differ |',
      '| `feedback not delivered` with `(last: 404)` | Folio is older than its route for these reports, or has no valid key |',
      "| `feedback not delivered` with `(last: ENOTFOUND)`, `(last: EAI_AGAIN)`, `(last: ECONNREFUSED)` or `(last: EHOSTUNREACH)` | Folio isn't on the `mp-feedback` network, or isn't running |",
      "| Folio's `up` says that the network `mp-feedback` (or a network id) was not found (from v1.9.1) | This site's `down` or a network prune removed it | `up -d` here first, then `up -d` Folio (add `--force-recreate` if it still says so), or comment Folio's two places out |",
      '| `feedback not delivered` with `(last: timeout)` |',
      '| `feedback not delivered` with `(last: no id)` |',
    ]) assert.ok(trouble.includes(row), row);
  });

  test('the log table says what the sender was told, and the last row what Folio\'s statuses mean', () => {
    assert.match(flat, /The sender was told that it couldn't be delivered or that it isn't certain it arrived; when Folio itself refused it, that the server didn't accept it \(`400`, `413`\) or that there were too many reports \(`429`\)/);
    const trouble = section('Troubleshooting');
    assert.ok(trouble.includes("| Folio refused the report (`400`, `413`; `429` for one network's limit; `503` for its hourly limit or a full store), couldn't write it (`500`: check Folio's disk and data folder; its log says `a report couldn't be kept`), or the connection broke (`ECONNRESET`, `closed`) |"));
  });

  test('the rest of the README follows: the pre-check, Cloudflare\'s addresses and the shared limit of the log table', () => {
    const cloudflare = flatten(section('Cloudflare settings for this hostname'));
    assert.match(cloudflare, /With reminders or feedback on, the unlock limit and the report limit are counted per address and need `CF-Connecting-IP`/);
    const reminders = flatten(section('Reminders \\(v1\\.8\\)'));
    assert.match(reminders, /everybody shares one limit, for unlocking and for reports\. Requests about reminders and feedback reports can cause it/);
    assert.match(reminders, /there is no line and everybody shares one limit, for unlocking and for reports\./);
    assert.ok(!README.includes('Only requests about reminders can cause it'), 'the old sentence is gone');
  });
});
