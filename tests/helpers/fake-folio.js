// A stand-in for Folio's feedback service (v1.9.1): a server on 127.0.0.1, port 0, for the tests of the route that forwards
// reports to it. No test reads or runs Folio's own code.
//
//   const folio = await startFakeFolio({ key });   t.after(folio.stop);
//   FEEDBACK_URL: folio.url                        // http://127.0.0.1:<port>/api/feedback/mp
//
// It keeps every request as { method, path, rawHeaders, headers, body (text), socket } in folio.requests (and
// folio.received() resolves with the next one). By default it answers as Folio's route does, with this repository's
// validate(): 404 for another path, 405, 403 for a wrong key (only when a `key` was given), 400, 201 { ok: true } for a
// bot's report, else 201 { ok: true, id: 'fake-<n>' } and the report in folio.reports.
//
// folio.behaviour makes it answer otherwise (null: as Folio does), once the request's body has been read:
//   { status, headers, body }  that answer (an object is sent as JSON)
//   { noId: true }             201 { ok: true }
//   { redirect: location }     302 there
//   { long: n }                201 with a good id and a body of n bytes
//   { drip: ms }               201, then a space every ms, for ever (folio.drips counts them)
//   { silent: true }           no answer
//   { cut: true }              the connection is closed without an answer; { cut: 'answer' }: in the middle of one
//   { hold: promise }          as Folio does, once the promise has resolved

import http from 'node:http';
import { validate } from './folio-validate.js';

const PATH = '/api/feedback/mp';

export async function startFakeFolio({ key = null } = {}) {
  const waiting = [];
  const timers = new Set();
  const fake = {
    behaviour: null,
    requests: [],
    reports: [],
    drips: 0,
    received: () => new Promise((resolve) => waiting.push(resolve)),
  };

  const answer = (res, status, value, headers = {}) => {
    const payload = typeof value === 'string' ? value : JSON.stringify(value);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload), ...headers });
    res.end(payload);
  };

  /** What Folio's route answers. */
  function asFolio(req, res, text) {
    if (req.url !== PATH) return answer(res, 404, 'Not found.');
    if (req.method !== 'POST') return answer(res, 405, { error: 'method' }, { Allow: 'POST' });
    if (key !== null && req.headers['x-mp-proxy-key'] !== key) return answer(res, 403, { error: 'key' });
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return answer(res, 400, { error: 'bad-json' });
    }
    const checked = validate(body);
    if (checked.drop) return answer(res, 201, { ok: true });
    if (checked.error) return answer(res, 400, { error: checked.error });
    const id = `fake-${fake.reports.length + 1}`;
    fake.reports.push({ id, app: 'mp', ...checked.report });
    return answer(res, 201, { ok: true, id });
  }

  async function behave(req, res, text) {
    const how = fake.behaviour;
    if (how === null) return asFolio(req, res, text);
    if (how.hold) {
      await how.hold;
      return asFolio(req, res, text);
    }
    if (how.silent) return undefined;
    if (how.cut === true) return req.socket.destroy();
    if (how.cut === 'answer') {
      res.writeHead(201, { 'Content-Type': 'application/json', 'Content-Length': '100' });
      return res.write('{"ok":true,', () => req.socket.destroy());
    }
    if (how.drip) {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      const timer = setInterval(() => {
        fake.drips += 1;
        res.write(' ');
      }, how.drip);
      timers.add(timer);
      return res.on('close', () => clearInterval(timer));
    }
    if (how.noId) return answer(res, 201, { ok: true });
    if (how.redirect) return answer(res, 302, {}, { Location: how.redirect });
    if (how.long) {
      const start = '{"ok":true,"id":"fake-long","pad":"';
      return answer(res, 201, `${start}${'x'.repeat(Math.max(0, how.long - start.length - 2))}"}`);
    }
    return answer(res, how.status, how.body ?? { error: 'fake' }, how.headers);
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('error', () => {});
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const seen = { method: req.method, path: req.url, rawHeaders: req.rawHeaders, headers: req.headers, body, socket: req.socket };
      fake.requests.push(seen);
      for (const resolve of waiting.splice(0)) resolve(seen);
      behave(req, res, body);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  fake.port = server.address().port;
  fake.origin = `http://127.0.0.1:${fake.port}`;
  fake.url = `${fake.origin}${PATH}`;
  fake.stop = () => {
    for (const timer of timers) clearInterval(timer);
    server.closeAllConnections();
    return new Promise((resolve) => server.close(() => resolve()));
  };
  return fake;
}
