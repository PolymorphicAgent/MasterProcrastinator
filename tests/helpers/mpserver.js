// Start and talk to a real mp-server process (for tests/server and tests/unit). Node only, no Playwright.
//
//   const srv = await startServer({ dev: true });          // serves this checkout, on a free port
//   const srv = await startServer({ dev: true, root });    // --root <dir>
//   const res = await request(srv, '/index.html?v=1');     // { status, headers, body (Buffer), text }
//   await srv.stop();
//
// `request` sends the path exactly as given (no normalising), so traversal and encoding cases reach the server raw.

import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SERVER_SCRIPT = path.join(REPO_ROOT, 'server', 'mp-server.mjs');

/** Environment for a child server: HOST and PORT from the parent never leak in. Exported for tests that spawn mp-server themselves. */
export function childEnv(extra) {
  const env = { ...process.env, ...extra };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  if (!('HOST' in (extra ?? {}))) delete env.HOST;
  if (!('PORT' in (extra ?? {}))) delete env.PORT;
  return env;
}

/** Run mp-server to completion (for failures at start-up). Resolves { code, stdout, stderr }. */
export function runServer({ args = [], env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER_SCRIPT, ...args], { env: childEnv(env), windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`mp-server did not exit within 10 s\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, 10_000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** Start mp-server and wait until it has printed its root and port. */
export function startServer({ dev = false, root, args = [], env, port = 0 } = {}) {
  const argv = [SERVER_SCRIPT, ...(dev ? ['--dev'] : []), '--port', String(port), ...(root ? ['--root', root] : []), ...args];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, argv, { env: childEnv(env), windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const fail = (message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      reject(new Error(`${message}\nstdout: ${stdout}\nstderr: ${stderr}`));
    };
    const timer = setTimeout(() => fail('mp-server did not start within 10 s'), 10_000);
    child.stderr.on('data', (d) => (stderr += d));
    child.stdout.on('data', (d) => {
      stdout += d;
      const rootMatch = /^root: (.*)\r?$/m.exec(stdout);
      const portMatch = /^port: (\d+)\r?$/m.exec(stdout);
      if (settled || !rootMatch || !portMatch) return;
      settled = true;
      clearTimeout(timer);
      const server = {
        child,
        dev,
        root: rootMatch[1],
        port: Number(portMatch[1]),
        url: `http://127.0.0.1:${portMatch[1]}`,
        output: () => stdout,
        stop: () =>
          new Promise((done) => {
            if (child.exitCode !== null) return done();
            child.once('exit', () => done());
            child.kill();
          }),
      };
      resolve(server);
    });
    child.on('exit', (code) => fail(`mp-server exited with code ${code} before it was ready`));
  });
}

/** One request to a started server. `headers` can override Host. Resolves { status, headers, body, text }. */
export function request(server, rawPath, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: server.port, path: rawPath, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks);
          resolve({ status: res.statusCode, headers: res.headers, body, text: body.toString('utf8') });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}
