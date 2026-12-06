// Start and talk to a real mp-server process (for tests/server and tests/unit). Node only, no Playwright.
//
//   const srv = await startServer({ dev: true });          // serves this checkout, on a free port
//   const srv = await startServer({ dev: true, root });    // --root <dir>
//   const res = await request(srv, '/index.html?v=1');     // { status, headers, body (Buffer), text }
//   const raw = await rawRequest(srv, 'OPTIONS * HTTP/1.1\r\nHost: x\r\n\r\n');   // raw bytes: { raw, status, closed }
//   await srv.stop();
//
// `request` sends the path exactly as given (no normalising), so traversal and encoding cases reach the server raw.

import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SERVER_SCRIPT = path.join(REPO_ROOT, 'server', 'mp-server.mjs');

/**
 * Environment for a child server: HOST, PORT and CSP_MODE from the parent never leak in (a value in an agent's shell can't
 * change the CSP tests). Exported for tests that spawn mp-server themselves.
 */
export function childEnv(extra) {
  const env = { ...process.env, ...extra };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  if (!('HOST' in (extra ?? {}))) delete env.HOST;
  if (!('PORT' in (extra ?? {}))) delete env.PORT;
  if (!('CSP_MODE' in (extra ?? {}))) delete env.CSP_MODE;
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

/**
 * Send raw bytes to a started server over a plain socket (for request shapes node's http client refuses to build:
 * CONNECT, an absolute-form target, a raw 0xFF byte, a second Host header). `payload` is a string (latin1) or a Buffer.
 * Resolves { raw (latin1 string), status (the number in the status line, or null when nothing came back), closed
 * (true when the server ended the connection; false when we gave up after `timeout` ms) }.
 */
export function rawRequest(server, payload, { timeout = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let closed = false;
    const sock = net.connect(server.port, '127.0.0.1', () => sock.write(typeof payload === 'string' ? Buffer.from(payload, 'latin1') : payload));
    const finish = () => {
      clearTimeout(timer);
      sock.destroy();
      const raw = Buffer.concat(chunks).toString('latin1');
      const m = /^HTTP\/1\.[01] (\d{3}) /.exec(raw);
      resolve({ raw, status: m ? Number(m[1]) : null, closed });
    };
    const timer = setTimeout(finish, timeout);
    sock.on('data', (d) => chunks.push(d));
    sock.on('close', () => {
      closed = true;
      finish();
    });
    sock.on('error', (err) => {
      // A reset after the server refused the request still counts as "closed".
      if (err.code === 'ECONNRESET' || err.code === 'EPIPE') {
        closed = true;
        finish();
      } else {
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}
