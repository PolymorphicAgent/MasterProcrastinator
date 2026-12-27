// deploy/docker-compose.mp.yml and deploy/.env.example (v1.1.6, brief items 3 and 4). The compose file has exactly the keys
// the brief lists, so an added `privileged`, `network_mode`, `group_add`, `cap_add`, `command` ... fails by name; the port is
// published on loopback only (cloudflared runs on the host network, 2026-12-13); the container is unprivileged and read-only with the data folder as
// its only writable mount; HOST and PORT are literals. From v1.9.1 the file makes the internal network mp-feedback for Folio's
// feedback service, and the service is on it and on the default network. No Docker here: tests/helpers/deploy-parse.js reads the file and
// refuses any YAML construct it does not know.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import { DEADLINE_MS } from '../../server/lib/lifecycle.mjs';
import { parseDotenv, parseEnv, readCompose, readDockerfile } from '../helpers/deploy-parse.js';
import { childEnv } from '../helpers/mpserver.js';
import { REPO_ROOT } from '../helpers/paths.js';

// Item 3's set, in the owner's key order.
const SERVICE_KEYS = [
  'build', 'image', 'pull_policy', 'container_name', 'user', 'restart', 'environment', 'read_only', 'tmpfs', 'cap_drop',
  'volumes', 'ports', 'networks', 'stop_grace_period', 'healthcheck', 'logging',
];

const service = () => {
  const { doc } = readCompose();
  assert.ok(doc && typeof doc === 'object' && doc.services && doc.services.mp, 'the parser read no service "mp"');
  return doc.services.mp;
};

/** Every string in a parsed document (keys excluded), with the path that leads to it. */
function strings(value, trail = []) {
  if (typeof value === 'string') return [[trail.join('.'), value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => strings(v, [...trail, i]));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, [...trail, k]));
  return [];
}

// The reminder settings (v1.8.3): each is interpolated in the compose file and shown, commented out, in .env.example.
// Reminders' nine and (v1.9.1) feedback's two.
const SETTINGS = [
  'MP_KEYS', 'CLIENT_IP_HEADER', 'TRUSTED_PROXY_CIDRS', 'NTFY_SERVER', 'NTFY_TOKEN', 'NTFY_DAILY_BUDGET', 'KEY_DAILY_BUDGET',
  'DEVICE_DAILY_BUDGET', 'PUBLIC_URL', 'FEEDBACK_PROXY_KEY', 'FEEDBACK_URL',
];
// The names of the compose file's environment that the server's settings scan does not read.
const NOT_SETTINGS = ['HOST', 'PORT', 'CSP_MODE'];

/** The names the server reads from its environment: `env.NAME` in its files, and the scheduler's three budgets. */
function namesTheServerReads() {
  const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
  const names = new Set();
  for (const rel of ['server/routes/reminders.mjs', 'server/lib/addr.mjs', 'server/lib/ntfy.mjs', 'server/lib/scheduler.mjs', 'server/lib/feedback-proxy.mjs']) {
    for (const m of read(rel).matchAll(/\benv(?:\??\.|\[['"])([A-Z][A-Z0-9_]*)/g)) names.add(m[1]);
  }
  // scheduler.mjs reads its budgets as env[setting], from its table of [name, setting, default].
  const budgets = [...read('server/lib/scheduler.mjs').matchAll(/^\s*\['[a-z]+', '([A-Z][A-Z0-9_]*)', \d+\],$/gm)];
  assert.ok(budgets.length >= 3, 'the scan read no budget table in scheduler.mjs');
  for (const m of budgets) names.add(m[1]);
  return [...names].sort();
}

function envFile() {
  const text = fs.readFileSync(path.join(REPO_ROOT, 'deploy', '.env.example'), 'utf8');
  return { text, assigned: parseDotenv(text) };
}

const dockerfilePort = () => {
  const env = Object.fromEntries(readDockerfile().filter((i) => i.op === 'ENV').flatMap((i) => parseEnv(i.args)).map((p) => [p.name, p.value]));
  assert.match(env.PORT ?? '', /^\d+$/, 'the Dockerfile sets no numeric PORT');
  return env.PORT;
};

describe('the top level and the service', () => {
  test('the parser reads the file: a project name and a service', () => {
    const { doc } = readCompose();
    assert.equal(typeof doc.name, 'string');
    assert.ok(Object.keys(doc.services).length >= 1);
  });

  test('the top level is exactly name, services and networks, and the name is mp', () => {
    const { doc } = readCompose();
    assert.deepEqual(Object.keys(doc).sort(), ['name', 'networks', 'services']);
    assert.equal(doc.name, 'mp');
  });

  test('there is one service, mp', () => {
    assert.deepEqual(Object.keys(readCompose().doc.services), ['mp']);
  });

  test("the service's keys are exactly item 3's set (anything else fails and is named)", () => {
    const keys = Object.keys(service());
    const extra = keys.filter((k) => !SERVICE_KEYS.includes(k));
    const missing = SERVICE_KEYS.filter((k) => !keys.includes(k));
    assert.deepEqual(extra, [], `keys that item 3 does not list (privileged, network_mode, pid, ipc, userns_mode, group_add, sysctls, devices, cap_add, env_file, command, entrypoint ... are all refused): ${extra.join(', ')}`);
    assert.deepEqual(missing, [], `keys that item 3 lists and the file lacks: ${missing.join(', ')}`);
  });

  test("the keys follow the owner's order", () => {
    assert.deepEqual(Object.keys(service()), SERVICE_KEYS);
  });

  test('the build: this checkout as the context, deploy/Dockerfile, and the context holds the .dockerignore', () => {
    const s = service();
    assert.deepEqual(Object.keys(s.build).sort(), ['context', 'dockerfile']);
    const context = path.resolve(REPO_ROOT, 'deploy', s.build.context); // relative paths start from the compose file's folder
    assert.equal(context, REPO_ROOT, 'the build context is the repository root');
    assert.ok(fs.existsSync(path.join(context, '.dockerignore')), 'the build context has no .dockerignore');
    assert.ok(fs.existsSync(path.join(context, s.build.dockerfile)), `the build's dockerfile ${s.build.dockerfile} does not exist under the context`);
    assert.equal(s.build.dockerfile, 'deploy/Dockerfile');
  });

  test('the image is only built: image mp:local, pull_policy build, container mp', () => {
    const s = service();
    assert.equal(s.image, 'mp:local');
    assert.equal(s.pull_policy, 'build');
    assert.equal(s.container_name, 'mp');
  });

  test('node is PID 1 directly: no init, no command, no entrypoint', () => {
    const s = service();
    assert.ok(!('init' in s), 'node is PID 1 and handles its own signals; the server spawns no child');
    assert.ok(!('command' in s) && !('entrypoint' in s));
  });

  test('restart: unless-stopped', () => {
    assert.equal(service().restart, 'unless-stopped');
  });
});

describe('the container is unprivileged and read-only', () => {
  test('user "1000:1000" as a string', () => {
    assert.strictEqual(service().user, '1000:1000');
  });

  test('read_only is true and /tmp is a tmpfs (and no tmpfs sits under /app)', () => {
    const s = service();
    assert.strictEqual(s.read_only, true);
    assert.ok(Array.isArray(s.tmpfs) && s.tmpfs.length >= 1);
    const paths = s.tmpfs.map((t) => String(t).split(':')[0]);
    assert.ok(paths.includes('/tmp'), 'no tmpfs for /tmp');
    for (const p of paths) assert.ok(p !== '/app' && !p.startsWith('/app/'), `a tmpfs under /app: ${p}`);
  });

  test('cap_drop is exactly [ALL], and there is no security_opt (no-new-privileges stops the homelab\'s Docker from exec-ing, 2026-12-13)', () => {
    const s = service();
    assert.deepEqual(s.cap_drop, ['ALL']);
    assert.ok(!('security_opt' in s), 'security_opt is back: on the homelab no-new-privileges makes `exec /usr/local/bin/node` fail');
  });

  test('no Docker socket and no host path of the docker daemon anywhere in the file', () => {
    const { text } = readCompose();
    assert.ok(!/docker\.sock/i.test(text), 'docker.sock is named');
    for (const [where, value] of strings(readCompose().doc)) assert.ok(!/docker\.sock|^\/var\/run\b/.test(value), `${where}: ${value}`);
  });

  test('the data mount is the only mount: a long-form bind with create_host_path: false, at /data, never under /app', () => {
    const s = service();
    assert.ok(Array.isArray(s.volumes) && s.volumes.length === 1, 'exactly one volume entry');
    const v = s.volumes[0];
    assert.equal(typeof v, 'object', 'long form (an object), not a "src:dst" string');
    assert.deepEqual(Object.keys(v).sort(), ['bind', 'source', 'target', 'type']);
    assert.equal(v.type, 'bind');
    assert.equal(v.target, '/data');
    assert.deepEqual(v.bind, { create_host_path: false });
    assert.equal(typeof v.source, 'string');
    assert.ok(!(v.target === '/app' || v.target.startsWith('/app/')), 'a mount under /app');
    assert.strictEqual(v.read_only, undefined);
  });

  test('DATA_DIR in the environment is the mount target', () => {
    assert.equal(service().environment.DATA_DIR, service().volumes[0].target);
  });
});

describe('the published port: loopback only', () => {
  test('one short-syntax string, 127.0.0.1:8385 (or a bracketed ::1) to the Dockerfile\'s PORT, never every interface', () => {
    const s = service();
    assert.ok(Array.isArray(s.ports) && s.ports.length === 1, 'exactly one published port');
    assert.equal(typeof s.ports[0], 'string', 'short syntax (a string)');
    const m = /^(\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-fA-F:.]+\]):(\d{1,5}):(\d{1,5})$/.exec(s.ports[0]);
    assert.ok(m, `the port ${s.ports[0]} has no host address literal (host-address:host-port:container-port)`);
    const [, host, hostPort, containerPort] = m;
    assert.ok(host === '127.0.0.1' || host === '[::1]', `the port is published beyond loopback: ${host}`);
    assert.equal(s.ports[0], '127.0.0.1:8385:' + dockerfilePort(), 'the owner chose 127.0.0.1:8385 for the host side');
    assert.equal(hostPort, '8385');
    assert.equal(containerPort, dockerfilePort(), "the container side is the Dockerfile's PORT");
  });

  test('no expose or network_mode (cloudflared reaches the loopback port)', () => {
    const s = service();
    for (const k of ['expose', 'network_mode']) assert.ok(!(k in s), `${k} is set on the service`);
  });
});

// v1.9.1: Folio's feedback service is reached over a network of its own, which this file makes and Folio joins.
describe('the networks', () => {
  test('the service is on the default network and on feedback: without default it would lose the port and ntfy', () => {
    assert.deepEqual(service().networks, ['default', 'feedback']);
  });

  test('the top level declares only feedback, as mp-feedback and internal (no gateway), and never external', () => {
    const { networks } = readCompose().doc;
    assert.deepEqual(Object.keys(networks), ['feedback']);
    assert.deepEqual(networks.feedback, { name: 'mp-feedback', internal: true });
  });

  test('a comment beside the port says that Folio reaches the server over it too', () => {
    const { text } = readCompose();
    const at = text.indexOf('\n    ports:');
    assert.match(text.slice(at - 600, at), /mp-feedback.*\n?.*no other service may join/s);
  });
});

describe('the environment, the shutdown and the healthcheck', () => {
  test('the environment is exactly the fifteen names: HOST, PORT, DATA_DIR, CSP_MODE, nine reminder and two feedback settings', () => {
    assert.deepEqual(Object.keys(service().environment).sort(), ['CSP_MODE', 'DATA_DIR', 'HOST', 'PORT', ...SETTINGS].sort());
  });

  test('HOST, PORT and DATA_DIR are literals (never ${...}), and PORT is the Dockerfile\'s', () => {
    const env = service().environment;
    assert.strictEqual(env.HOST, '0.0.0.0');
    assert.equal(String(env.PORT), dockerfilePort());
    for (const k of ['HOST', 'PORT', 'DATA_DIR']) assert.ok(!String(env[k]).includes('$'), `${k} is interpolated: ${env[k]}`);
  });

  test('every other value is exactly ${NAME:-} of its own name, and only CLIENT_IP_HEADER has a default', () => {
    const env = service().environment;
    for (const name of ['CSP_MODE', ...SETTINGS]) {
      const fallback = name === 'CLIENT_IP_HEADER' ? 'cf-connecting-ip' : '';
      assert.equal(env[name], `\${${name}:-${fallback}}`, name);
    }
  });

  test('the names the server reads are the compose file\'s, and childEnv strips every name of the compose file from a test server', () => {
    const names = Object.keys(service().environment);
    assert.deepEqual(namesTheServerReads(), names.filter((n) => !NOT_SETTINGS.includes(n)).sort());

    const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
    let kept;
    try {
      for (const n of names) process.env[n] = 'from-the-shell';
      const env = childEnv();
      kept = names.filter((n) => n in env);
    } finally {
      for (const [n, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      }
    }
    assert.deepEqual(kept, [], 'childEnv lets these through from the shell');
  });

  test("stop_grace_period exceeds v1.1.5's DEADLINE_MS by at least one second", () => {
    const m = /^(\d+)s$/.exec(service().stop_grace_period);
    assert.ok(m, `stop_grace_period is ${service().stop_grace_period}: write whole seconds, like 10s`);
    assert.ok(Number(m[1]) * 1000 >= DEADLINE_MS + 1000, `${m[1]} s does not leave the ${DEADLINE_MS} ms shutdown deadline a second to finish`);
  });

  test('the healthcheck is exec form (CMD, no shell) with node -e fetching /api/health on the container\'s own port', () => {
    const h = service().healthcheck;
    assert.ok(Array.isArray(h.test), 'test is an array');
    assert.deepEqual(h.test.slice(0, 3), ['CMD', 'node', '-e']);
    assert.equal(h.test.length, 4);
    assert.ok(h.test[3].includes(`http://127.0.0.1:${dockerfilePort()}/api/health`), h.test[3]);
    assert.ok(!h.test[3].includes('$'), 'a "$" in the check would be interpolated by Compose');
    assert.doesNotThrow(() => new vm.Script(h.test[3]), 'the check is not valid JavaScript (tests/server/deploy-image.test.js runs it against a real server)');
  });

  test('the logging block: json-file, 10m, 3 files', () => {
    assert.deepEqual(service().logging, { driver: 'json-file', options: { 'max-size': '10m', 'max-file': '3' } });
  });
});

describe('deploy/.env.example and .gitignore', () => {
  test('every ${VAR in the compose file is named in .env.example', () => {
    const { text } = envFile();
    const vars = new Set();
    for (const [, value] of strings(readCompose().doc)) for (const m of value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)/g)) vars.add(m[1]);
    assert.ok(vars.has('MP_DATA_DIR') && vars.has('CSP_MODE'), `the file interpolates ${[...vars].join(', ')}`);
    for (const v of vars) assert.ok(new RegExp(`\\b${v}\\b`).test(text), `${v} is not in deploy/.env.example`);
  });

  test('.env.example assigns MP_DATA_DIR only, as an absolute path, so a copied example is a deploy with reminders and feedback off', () => {
    const { assigned } = envFile();
    assert.deepEqual(Object.keys(assigned), ['MP_DATA_DIR']);
    assert.ok(path.posix.isAbsolute(assigned.MP_DATA_DIR), `MP_DATA_DIR is ${assigned.MP_DATA_DIR}`);
  });

  test('.env.example shows each of the eleven settings in one commented line, and every placeholder has a space in it', () => {
    const lines = envFile().text.split('\n');
    const commented = lines.filter((l) => /^# [A-Z][A-Z0-9_]*=/.test(l));
    assert.deepEqual(commented.map((l) => l.slice(2, l.indexOf('='))).sort(), ['CSP_MODE', ...SETTINGS].sort());
    assert.ok(commented.includes('# CLIENT_IP_HEADER=cf-connecting-ip'), 'CLIENT_IP_HEADER does not show its value');
    for (const name of SETTINGS.filter((n) => n !== 'CLIENT_IP_HEADER')) {
      const line = commented.find((l) => l.startsWith(`# ${name}=`));
      const placeholders = line.match(/<[^<>]*>/g) ?? [];
      assert.ok(placeholders.length >= 1, `${name} has no <...> placeholder`);
      // The space is what makes the server refuse a placeholder that was left in place.
      for (const p of placeholders) assert.ok(p.includes(' '), `${name}: the placeholder ${p} has no space`);
    }
  });

  test('the comment above FEEDBACK_URL names the path it must end in and warns of http: outside the network', () => {
    const lines = envFile().text.split('\n');
    const at = lines.findIndex((l) => l.startsWith('# FEEDBACK_URL='));
    assert.ok(at > 0, 'no FEEDBACK_URL line');
    let from = at;
    while (from > 0 && lines[from - 1].startsWith('#') && !/^# [A-Z][A-Z0-9_]*=/.test(lines[from - 1])) from -= 1;
    const comment = lines.slice(from, at).join('\n');
    assert.match(comment, /\/api\/feedback\/mp/);
    assert.match(comment, /Never an http: address outside that network/);
    assert.match(comment, /Leave this unset when both run on one host/);
  });

  test('the comment above NTFY_TOKEN says where the token goes: it names NTFY_SERVER and warns of http:', () => {
    const lines = envFile().text.split('\n');
    const at = lines.findIndex((l) => l.startsWith('# NTFY_TOKEN='));
    assert.ok(at > 0, 'no NTFY_TOKEN line');
    let from = at;
    while (from > 0 && lines[from - 1].startsWith('#') && !/^# [A-Z][A-Z0-9_]*=/.test(lines[from - 1])) from -= 1;
    const comment = lines.slice(from, at).join('\n');
    assert.match(comment, /\bNTFY_SERVER\b/);
    assert.match(comment, /\bhttp:/);
  });

  test('.env.example shows the emergency switch commented out, with the fixed HOST and PORT noted', () => {
    const { text } = envFile();
    assert.match(text, /^# CSP_MODE=report-only$/m);
    assert.match(text, /HOST and PORT are fixed in the compose file/);
    assert.match(text, /check-host/);
  });

  const ignored = async (file) => {
    try {
      await promisify(execFile)('git', ['-C', REPO_ROOT, 'check-ignore', '-q', '--no-index', '--', file], { env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' } });
      return true;
    } catch (err) {
      if (err.code === 1) return false;
      return assert.fail(`git check-ignore could not run (${err.code ?? err.name}); this test needs git and a repository this user owns`);
    }
  };

  test('git ignores deploy/.env and deploy/data/x, and not deploy/.env.example', async () => {
    assert.equal(await ignored('deploy/.env'), true, 'deploy/.env must be ignored');
    assert.equal(await ignored('deploy/data/x'), true, 'deploy/data/ must be ignored');
    assert.equal(await ignored('deploy/.env.example'), false, 'deploy/.env.example must be tracked');
  });

  test('git ignores reminders.json, its temporary file and a dated copy, and not the source file of that name', async () => {
    for (const file of ['reminders.json', 'reminders.json.tmp', 'reminders-2026-01-01.json', 'deploy/reminders.json']) {
      assert.equal(await ignored(file), true, `${file} must be ignored`);
    }
    assert.equal(await ignored('src/core/reminders.js'), false, 'src/core/reminders.js must be tracked');
  });

  // Keys, key hashes and tokens are 43 base64url characters or 64 hex digits. The files git ignores (.env, data/) are the
  // owner's own and are not read. A failure names the place, never the text.
  test('no file of deploy/ holds 64 hex digits or 43 or more base64url characters in a row', () => {
    const folder = path.join(REPO_ROOT, 'deploy');
    const own = (name) => name === 'data' || name === '.env' || (name.startsWith('.env.') && name !== '.env.example');
    const files = fs.readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath, e.name))
      .filter((file) => !path.relative(folder, file).split(path.sep).some(own));
    const names = files.map((file) => path.relative(folder, file));
    for (const name of ['.env.example', 'Dockerfile', 'README.md', 'docker-compose.mp.yml']) assert.ok(names.includes(name), `${name} was not read`);
    const found = [];
    for (const file of files) {
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/[0-9a-fA-F]{64}|[A-Za-z0-9_-]{43}/.test(line)) found.push(`${path.relative(folder, file)}:${i + 1}`);
      });
    }
    assert.deepEqual(found, []);
  });
});
