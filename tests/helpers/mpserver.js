// Start and talk to a real mp-server process (for tests/server and tests/unit). Node only, no Playwright.
//
//   const srv = await startServer({ dev: true });          // serves this checkout, on a free port
//   const srv = await startServer({ dev: true, root });    // --root <dir>
//   const res = await request(srv, '/index.html?v=1');     // { status, headers, body (Buffer), text }
//   const raw = await rawRequest(srv, 'OPTIONS * HTTP/1.1\r\nHost: x\r\n\r\n');   // raw bytes: { raw, status, closed }
//   await srv.stop();
//
// Options: `script` runs another mp-server.mjs (a copy of server/, an older commit's); `srv.stderr()` is what the child
// wrote on stderr; `request(srv, path, { method, body })` sends a body. `copyServer(dest)` makes a production-shaped folder:
// server/ and the files of the allowlist (listSiteFiles), nothing else.
//
// `request` sends the path exactly as given (no normalising), so traversal and encoding cases reach the server raw.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSiteFiles } from '../../server/lib/allowlist.mjs';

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
  // The reminder (v1.8) and feedback (v1.9.1) settings of the shell that runs the tests never reach a server; a test that
  // needs one passes it.
  for (const k of ['MP_KEYS', 'CLIENT_IP_HEADER', 'TRUSTED_PROXY_CIDRS', 'DATA_DIR', 'PUBLIC_URL', 'NTFY_SERVER', 'NTFY_TOKEN', 'NTFY_DAILY_BUDGET', 'KEY_DAILY_BUDGET', 'DEVICE_DAILY_BUDGET', 'FEEDBACK_PROXY_KEY', 'FEEDBACK_URL']) {
    if (!(k in (extra ?? {}))) delete env[k];
  }
  return env;
}

/**
 * Run mp-server to completion (for failures at start-up). Resolves { code, stdout, stderr }. The default wait is 30 s, like
 * startServer's: another suite on this machine can stall a child process start for several seconds.
 */
export function runServer({ args = [], env, script = SERVER_SCRIPT, timeout = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { env: childEnv(env), windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`mp-server did not exit within ${timeout / 1000} s\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, timeout);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** Start mp-server and wait until it has printed its root and port. */
export function startServer({ dev = false, root, args = [], env, port = 0, script = SERVER_SCRIPT } = {}) {
  const argv = [script, ...(dev ? ['--dev'] : []), '--port', String(port), ...(root ? ['--root', root] : []), ...args];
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
    const timer = setTimeout(() => fail('mp-server did not start within 30 s'), 30_000); // generous: another suite on this machine can stall a start for seconds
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
        stderr: () => stderr,
        /** Resolve once the child's stdout matches `pattern` (startServer resolves at the root and port lines; later lines follow). */
        until: async (pattern, ms = 30_000) => {
          const end = Date.now() + ms;
          while (!pattern.test(stdout)) {
            if (Date.now() > end) throw new Error(`stdout never matched ${pattern}\nstdout: ${stdout}`);
            await new Promise((r) => setTimeout(r, 20));
          }
        },
        stop: () =>
          new Promise((done) => {
            // An ended child has an exitCode or, ended by a signal (Windows: always), a signalCode.
            if (child.exitCode !== null || child.signalCode !== null) return done();
            child.once('exit', () => done());
            child.kill();
          }),
      };
      resolve(server);
    });
    // 'close', not 'exit': the child's last stderr line ("cannot listen ... EADDRINUSE") is read before the message is made.
    child.on('close', (code) => fail(`mp-server exited with code ${code} before it was ready`));
  });
}

/** One request to a started server. `headers` can override Host. Resolves { status, headers, body, text }. */
export function request(server, rawPath, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      // An explicit Content-Length: node's client sends a DELETE body without any length otherwise.
      { host: '127.0.0.1', port: server.port, path: rawPath, method, headers: body === undefined ? headers : { 'Content-Length': String(Buffer.byteLength(body)), ...headers }, agent: false },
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
    req.end(body);
  });
}

/**
 * A production-shaped copy of the server in `dest` (created if needed): server/ and the files of the allowlist
 * (listSiteFiles), nothing else (no package.json, node_modules/ or tests/), as v1.1.6's image has it. The optional module files
 * (server/routes/ and server/lib/keys.mjs, which v1.8 adds) are never copied, so a test of "no module" or of a fake one keeps
 * meaning that once v1.8 has real ones; a test that wants them passes them in `extra`.
 * Returns the path of the copy's mp-server.mjs, for the `script` option of startServer and runServer. `extra` adds files:
 * { 'server/routes/reminders.mjs': 'source text' } (root-relative path to text).
 */
export function copyServer(dest, { extra = {} } = {}) {
  const copy = (rel) => {
    fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, rel), path.join(dest, rel));
  };
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(REPO_ROOT, rel), { withFileTypes: true })) {
      const child = `${rel}/${e.name}`;
      if (child === 'server/routes' || child === 'server/lib/keys.mjs') continue;
      if (e.isDirectory()) walk(child);
      else if (e.isFile()) copy(child);
    }
  };
  walk('server');
  for (const rel of listSiteFiles(REPO_ROOT)) copy(rel);
  for (const [rel, text] of Object.entries(extra)) {
    fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
    fs.writeFileSync(path.join(dest, rel), text);
  }
  return path.join(dest, 'server', 'mp-server.mjs');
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
