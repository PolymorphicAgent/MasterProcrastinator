// deploy/docker-compose.mp.yml and deploy/.env.example (v1.1.6, brief items 3 and 4). The compose file has exactly the keys
// the brief lists, so an added `privileged`, `network_mode`, `group_add`, `cap_add`, `command` ... fails by name; the port is
// published on loopback only (cloudflared runs on the host network, 2026-12-13); the container is unprivileged and read-only with the data folder as
// its only writable mount; HOST and PORT are literals. No Docker here: tests/helpers/deploy-parse.js reads the file and
// refuses any YAML construct it does not know.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import { DEADLINE_MS } from '../../server/lib/lifecycle.mjs';
import { parseEnv, readCompose, readDockerfile } from '../helpers/deploy-parse.js';
import { REPO_ROOT } from '../helpers/paths.js';

// Item 3's set, in the owner's key order.
const SERVICE_KEYS = [
  'build', 'image', 'pull_policy', 'container_name', 'user', 'restart', 'environment', 'read_only', 'tmpfs', 'cap_drop',
  'volumes', 'ports', 'stop_grace_period', 'healthcheck', 'logging',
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

function envFile() {
  const text = fs.readFileSync(path.join(REPO_ROOT, 'deploy', '.env.example'), 'utf8');
  const assigned = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (m) assigned[m[1]] = m[2].trim();
  }
  return { text, assigned };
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

  test('the top level is exactly name and services, and the name is mp', () => {
    const { doc } = readCompose();
    assert.deepEqual(Object.keys(doc).sort(), ['name', 'services']);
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

  test('no networks, expose or network_mode anywhere (the default network; cloudflared reaches the loopback port)', () => {
    const s = service();
    for (const k of ['networks', 'expose', 'network_mode']) assert.ok(!(k in s), `${k} is set on the service`);
    assert.ok(!('networks' in readCompose().doc), 'a top-level networks entry');
  });
});

describe('the environment, the shutdown and the healthcheck', () => {
  test('HOST and PORT are literals (never ${...}), PORT is the Dockerfile\'s, and CSP_MODE is the only interpolated server setting', () => {
    const env = service().environment;
    assert.deepEqual(Object.keys(env).sort(), ['CSP_MODE', 'DATA_DIR', 'HOST', 'PORT']);
    assert.strictEqual(env.HOST, '0.0.0.0');
    assert.equal(String(env.PORT), dockerfilePort());
    assert.equal(env.CSP_MODE, '${CSP_MODE:-}');
    for (const [k, v] of Object.entries(env)) if (k !== 'CSP_MODE') assert.ok(!String(v).includes('$'), `${k} is interpolated: ${v}`);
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

  test('.env.example assigns no HOST, PORT or CSP_MODE, assigns MP_DATA_DIR as an absolute path, and assigns nothing the compose file does not read', () => {
    const { assigned } = envFile();
    for (const k of ['HOST', 'PORT', 'CSP_MODE']) assert.ok(!(k in assigned), `${k} is assigned in .env.example`);
    assert.ok(path.posix.isAbsolute(assigned.MP_DATA_DIR ?? ''), `MP_DATA_DIR is ${assigned.MP_DATA_DIR}`);
    const read = new Set();
    for (const [, value] of strings(readCompose().doc)) for (const m of value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)/g)) read.add(m[1]);
    for (const k of Object.keys(assigned)) assert.ok(read.has(k), `${k} is assigned in .env.example but nothing reads it`);
  });

  test('.env.example shows the emergency switch commented out, with the fixed HOST and PORT noted', () => {
    const { text } = envFile();
    assert.match(text, /^# CSP_MODE=report-only$/m);
    assert.match(text, /HOST and PORT are fixed in the compose file/);
    assert.match(text, /check-host/);
  });

  test('git ignores deploy/.env and deploy/data/x, and not deploy/.env.example', async () => {
    const ignored = async (file) => {
      try {
        await promisify(execFile)('git', ['-C', REPO_ROOT, 'check-ignore', '-q', '--no-index', '--', file], { env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' } });
        return true;
      } catch (err) {
        if (err.code === 1) return false;
        return assert.fail(`git check-ignore could not run (${err.code ?? err.name}); this test needs git and a repository this user owns`);
      }
    };
    assert.equal(await ignored('deploy/.env'), true, 'deploy/.env must be ignored');
    assert.equal(await ignored('deploy/data/x'), true, 'deploy/data/ must be ignored');
    assert.equal(await ignored('deploy/.env.example'), false, 'deploy/.env.example must be tracked');
  });
});
