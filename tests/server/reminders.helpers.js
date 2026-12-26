// Shared by tests/server/reminders-*.test.js (v1.8.0). Not a test file itself.
//
//   const app = await mountApp({ MP_KEYS: makeKey().entry }, { now });  t.after(app.close);
//   const res = await unlock(app, key, { ip: '198.51.100.7' });
//   const open = await openRequest(app, { method: 'POST', path: '/api/reminders/unlock', headers });
//   open.send(body); const answer = await open.response();
//
// Nothing here waits by the clock: a test injects `now`, and openRequest waits for the server's own "100 Continue".

import net from 'node:net';
import { createDevices } from '../../server/lib/devices.mjs';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { newSecret, sha256Hex } from '../../server/lib/keys.mjs';
import { mountReminders } from '../../server/routes/reminders.mjs';
import { REPO_ROOT, request } from '../helpers/mpserver.js';

export const TOPIC = 'topic-0123456789abcdef';

/** Every setting a reminder server reads, or will read. */
const SETTINGS = [
  'MP_KEYS',
  'CLIENT_IP_HEADER',
  'TRUSTED_PROXY_CIDRS',
  'DATA_DIR',
  'PUBLIC_URL',
  'NTFY_SERVER',
  'NTFY_TOKEN',
  'NTFY_DAILY_BUDGET',
  'KEY_DAILY_BUDGET',
  'DEVICE_DAILY_BUDGET',
];

/** For startServer and runServer: `extra`, with none of a shell's reminder settings (childEnv lets them through). */
export function cleanEnv(extra = {}) {
  return { ...Object.fromEntries(SETTINGS.map((name) => [name, undefined])), ...extra };
}

/** A new key and its MP_KEYS entry. */
export function makeKey(label = 'phone') {
  const key = newSecret();
  const hash = sha256Hex(key);
  return { label, key, hash, entry: `${label}:${hash}` };
}

/** POST /api/reminders/unlock. `ip` goes into CF-Connecting-IP (for a server that trusts it). */
export function unlock(srv, key, { topic = TOPIC, ip, headers = {} } = {}) {
  return request(srv, '/api/reminders/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ip ? { 'CF-Connecting-IP': ip } : {}), ...headers },
    body: JSON.stringify({ key, topic }),
  });
}

/**
 * The real module behind the real server, in this process, on a free port. Returns { server, port, lines, devices, calls,
 * close }: `lines` is what the module logged, `devices` its device store (undefined unless it is on), and `calls` one
 * { req, res, done } per request that reached the handler, `done` being the handler's promise.
 */
export async function mountApp(env, { now } = {}) {
  const lines = [];
  const calls = [];
  const app = { lines, calls };
  const mounted = await mountReminders(env, {
    now,
    log: (line) => lines.push(line),
    makeDevices: (options) => (app.devices = createDevices(options)),
  });
  const handler = (req, res) => {
    const done = mounted.handler(req, res);
    calls.push({ req, res, done });
    return done;
  };
  const { server } = createMpServer({ root: REPO_ROOT, reminders: { ...mounted, handler } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  app.server = server;
  app.port = server.address().port;
  app.close = async () => {
    await mounted.close();
    const closed = new Promise((resolve) => server.close(resolve));
    // A stalled body would hold the close otherwise.
    server.closeAllConnections();
    await closed;
  };
  return app;
}

const CONTINUE = 'HTTP/1.1 100 Continue\r\n\r\n';

/** { status, headers, text } of the first complete response in `bytes`, or null while it is not complete. */
function parseResponse(bytes) {
  const raw = bytes.toString('latin1');
  const end = raw.indexOf('\r\n\r\n');
  if (end === -1) return null;
  const [statusLine, ...fields] = raw.slice(0, end).split('\r\n');
  const status = Number(statusLine.split(' ')[1]);
  const headers = Object.fromEntries(fields.map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]));
  const length = status === 204 ? 0 : Number(headers['content-length']);
  const body = bytes.subarray(end + 4);
  if (body.length < length) return null;
  return { status, headers, text: body.subarray(0, length).toString('utf8') };
}

/**
 * Send a request's headers with "Expect: 100-continue" and resolve when the server says 100 Continue. Node writes that
 * line and then runs the handler up to its first await, so auth, the limit and the start of the body read are done by
 * then. Resolves { send(bytes), response(), destroy() }; response() resolves with { status, headers, text }, or with
 * { status: null } if the connection ended without one. `headers` must announce the body (Content-Length).
 */
export function openRequest(srv, { method = 'POST', path, headers = {} }) {
  return new Promise((resolve, reject) => {
    let bytes = Buffer.alloc(0);
    let continued = false;
    let answered;
    const response = new Promise((done) => (answered = done));
    const sock = net.connect(srv.port, '127.0.0.1', () => {
      const head = [`${method} ${path} HTTP/1.1`, `Host: 127.0.0.1:${srv.port}`, 'Expect: 100-continue'];
      for (const [name, value] of Object.entries(headers)) head.push(`${name}: ${value}`);
      sock.write(`${head.join('\r\n')}\r\n\r\n`);
    });
    const handle = { send: (data) => sock.write(data), response: () => response, destroy: () => sock.destroy() };
    sock.on('data', (data) => {
      bytes = Buffer.concat([bytes, data]);
      if (!continued) {
        if (bytes.length < CONTINUE.length) return;
        if (bytes.subarray(0, CONTINUE.length).toString('latin1') !== CONTINUE) {
          reject(new Error(`no 100 Continue: ${bytes.toString('latin1')}`));
          sock.destroy();
          return;
        }
        continued = true;
        bytes = bytes.subarray(CONTINUE.length);
        resolve(handle);
      }
      const parsed = parseResponse(bytes);
      if (parsed) answered(parsed);
    });
    // A reset is an end like any other: 'close' follows.
    sock.on('error', () => {});
    sock.on('close', () => {
      answered({ status: null, headers: {}, text: '' });
      reject(new Error('the connection closed before 100 Continue'));
    });
  });
}
