// Send feedback (v1.9.1, roadmap §7): the route POST /api/feedback checks a report as Folio's feedback service would and hands
// it to that service (Folio's POST /api/feedback/mp) over a private network, with a key that only the two servers hold. There
// is no file and no timer between requests, and nothing is kept here. No side effects when imported: mp-server.mjs imports it
// and mounts it once. It must not import keys.mjs, which a copy of the server may leave out.
//
//   POST /api/feedback   { v, kind, text, steps, email, details, website, elapsed }
//     201 { ok: true, id }   Folio has the report
//     201 { ok: true }       dropped as a bot's (the hidden field filled in, or sent within 3 seconds): nothing is forwarded
//
// Refusals come in a fixed order, each { "error": "<text>" }: 405, 415, 413 (declared), 429, 413 (while read), 400 (validate's
// reason). A try is counted before its body is read, so requests that stall in their bodies can't slip past a limit, and an
// answer that leaves a body unread closes the connection. A forwarded report that Folio didn't confirm is 400, 413, 429 or 503
// as Folio said (429 and 503 with its Retry-After, when that is a sane number), 504 when it may have arrived (no answer in
// time, or a connection cut after it went out), else 503.
//
// What goes to Folio is built here from validate()'s result, and the headers from nothing: no header of the visitor's and no
// unknown field goes on, and Folio's body and headers never come back. The address is the one thing of the request that does:
// Folio's own limits go by it, and neither server writes it down. The target is the set address, so nothing a caller sends
// reaches it (no SSRF).
//
// Three lines can be logged, and nothing else: "misconfigured" once at mount, addr.mjs's count of ignored forwarding headers,
// and "not delivered", the first at once and then at most one an hour. None holds the key, the address set, a visitor's
// address or a word of a report.

import http from 'node:http';
import https from 'node:https';
import { createAddr } from './addr.mjs';
import { JSON_TYPE, answer, objectOf, readBody } from './body.mjs';
import { createLimiter } from './limiter.mjs';
import { errorLabel } from './log.mjs';
import { validate } from './report.mjs';

/** Folio's container on the shared network (deploy/README.md). */
export const DEFAULT_URL = 'http://folio:8080/api/feedback/mp';
/** The one path the address may have. Folio's own /api/feedback would take the report as Folio's. */
const FOLIO_PATH = '/api/feedback/mp';
/** The rule both servers hold the key to: no "$", "#" or quote, which the two .env files could read differently. */
const PROXY_KEY = /^[A-Za-z0-9_-]{32,256}$/;

/** The most bytes a report's body may have (Folio's own cap). */
const BODY_LIMIT = 65_536;
/** The most bytes of Folio's answer that are read. */
const ANSWER_LIMIT = 4096;
/** The whole exchange with Folio, from the connect to the answer's last byte. */
const DEADLINE_MS = 8000;
const FOLIO_ID = /^[\w-]{1,40}$/;
/** The most seconds sent on: what JSON.parse reads as 1e999 would otherwise go out as null. */
const MAX_ELAPSED = 86_400;
const MAX_RETRY_AFTER = 86_400;

const MINUTE = 60_000;
const DAY = 86_400_000;
// Folio's numbers.
const PER_ADDRESS = { max: 5, windowMs: 10 * MINUTE };
const PER_ADDRESS_A_DAY = { max: 20, windowMs: DAY };
const IN_ALL = { max: 100, windowMs: 60 * MINUTE };
const EVERYONE = 'everyone';
const LOG_EVERY_MS = 60 * MINUTE;

/** The answers Folio gives that the app is told of as they are. */
const KEPT_STATUS = new Set([400, 413, 429, 503]);
const WORDS = { 400: 'not accepted', 413: 'too large', 429: 'too many requests', 503: 'not delivered', 504: 'no answer' };

const send = (url, options) => (url.protocol === 'https:' ? https : http).request(url, options);

/** The set address as a URL, or the reason it can't be one. The reason never repeats a value. */
function parseTarget(text) {
  const notHttp = 'FEEDBACK_URL is not an http or https address';
  let url;
  try {
    url = new URL(text);
  } catch {
    return notHttp;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return notHttp;
  // href keeps a "?" or "#" with nothing behind it.
  if (url.username !== '' || url.password !== '' || /[?#]/.test(url.href)) return 'FEEDBACK_URL holds a user, password, query or fragment';
  if (url.pathname !== FOLIO_PATH) return `FEEDBACK_URL must end in ${FOLIO_PATH}`;
  return url;
}

/** The id of Folio's 201, or null. */
function idOf(bytes) {
  const id = objectOf(bytes)?.id;
  return typeof id === 'string' && FOLIO_ID.test(id) ? id : null;
}

/**
 * One POST to Folio: no retry, and no redirect is followed. Never rejects.
 *
 * Resolves { status, id, retryAfter } for an answer, or { failed, last } when there is none: `failed` is 503 when nothing
 * can have arrived (no connection) and 504 when the report may have, `last` what the log says.
 */
function post(target, headers, payload, request) {
  return new Promise((resolve) => {
    let req = null;
    let done = false;
    let connected = false;
    let responded = false;
    // The whole exchange, not the socket's silence: an answer that drips would keep a socket timeout from ever firing.
    const timer = setTimeout(() => finish({ failed: 504, last: 'timeout' }), DEADLINE_MS);
    function finish(result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req?.destroy();
      resolve(result);
    }
    const lost = (err) => finish({ failed: connected ? 504 : 503, last: errorLabel(err) });

    try {
      req = request(target, { method: 'POST', headers, agent: false });
      req.on('error', lost);
      // Without an answer and without an error: nothing else would end this but the timer.
      req.on('close', () => {
        if (!responded) lost({ code: 'closed' });
      });
      req.on('socket', (socket) => {
        // Only once this is past can the report have left: before it, a failure means that Folio doesn't have it.
        socket.once(target.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
          connected = true;
        });
      });
      req.on('response', (res) => {
        responded = true;
        if (res.statusCode !== 201) {
          finish({ status: res.statusCode, retryAfter: res.headers['retry-after'] });
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > ANSWER_LIMIT) finish({ status: 201, id: null });
          else chunks.push(chunk);
        });
        res.on('end', () => finish({ status: 201, id: idOf(Buffer.concat(chunks)) }));
        // Cut before its end: Folio kept something, and the id is lost.
        res.on('error', (err) => finish({ failed: 504, last: errorLabel(err) }));
        res.on('close', () => {
          if (!res.complete) finish({ failed: 504, last: 'closed' });
        });
      });
      req.end(payload);
    } catch (err) {
      lost(err);
    }
  });
}

/** What the app is told of a forwarded report: { status, value, headers, last }, `last` null when Folio has it. */
function outcomeOf(result) {
  const not = (status, last, headers) => ({ status, value: { error: WORDS[status] }, headers, last });
  if (result.failed) return not(result.failed, result.last);
  if (result.status === 201) {
    return result.id === null ? not(503, 'no id') : { status: 201, value: { ok: true, id: result.id }, last: null };
  }
  if (!KEPT_STATUS.has(result.status)) return not(503, result.status);
  const seconds = /^[0-9]{1,5}$/.test(result.retryAfter ?? '') ? Number(result.retryAfter) : 0;
  const retry = (result.status === 429 || result.status === 503) && seconds >= 1 && seconds <= MAX_RETRY_AFTER;
  return not(result.status, result.status, retry ? { 'Retry-After': String(seconds) } : undefined);
}

/** The handler of a route that is off or misconfigured. */
async function notOn(req, res) {
  answer(req, res, 404, { error: 'not found' });
}

/** The handler of a route that is on. */
function createHandler({ key, target, addr, now, log, request }) {
  const byAddress = createLimiter({ ...PER_ADDRESS, now });
  const byDay = createLimiter({ ...PER_ADDRESS_A_DAY, now });
  const inAll = createLimiter({ ...IN_ALL, now });
  let failures = 0;
  let loggedAt = null;

  // The seconds to wait, or 0 and the try is counted. All are asked before any records, so a refused try is counted in none.
  function count(address) {
    const wait = Math.max(byAddress.wait(address), byDay.wait(address), inAll.wait(EVERYONE));
    if (wait === 0) {
      byAddress.add(address);
      byDay.add(address);
      inAll.add(EVERYONE);
    }
    return wait;
  }

  function undelivered(last) {
    failures += 1;
    const at = now();
    // The first one, then the next one that comes an hour or more later (or after a clock set back).
    if (loggedAt !== null && at - loggedAt >= 0 && at - loggedAt < LOG_EVERY_MS) return;
    loggedAt = at;
    log(`mp-server: feedback not delivered ${failures} times (last: ${last})`);
  }

  return async function handler(req, res) {
    // First, whatever the answer will be: who() counts the forwarding headers it has to ignore.
    const address = addr.who(req);
    let bodyRead = false;
    const reply = (status, value, headers) => answer(req, res, status, value, { headers, bodyRead });
    const refuse = (status, error, headers) => reply(status, { error }, headers);

    if (req.method !== 'POST') return refuse(405, 'method not allowed', { Allow: 'POST' });
    // Another site's page can't send this type without a preflight, which gets a 405 and no CORS header.
    if (!JSON_TYPE.test(req.headers['content-type'] ?? '')) return refuse(415, 'send application/json');
    if (Number(req.headers['content-length']) > BODY_LIMIT) return refuse(413, 'too large');
    const wait = count(address);
    if (wait > 0) return refuse(429, 'too many requests', { 'Retry-After': String(wait) });

    const bytes = await readBody(req, BODY_LIMIT);
    // Nobody is left to answer.
    if (bytes === 'gone') return undefined;
    if (bytes === 'too long') return refuse(413, 'too large');
    bodyRead = true;
    const body = objectOf(bytes);
    let checked;
    try {
      checked = validate(body);
    } catch {
      // Number() of a hostile object ({"elapsed":{"toString":1}}) throws.
      checked = { error: 'not-a-report' };
    }
    if (checked.error) return refuse(400, checked.error);
    if (checked.drop) return reply(201, { ok: true });

    // Only these fields, from the checked report: nothing is copied from the body.
    const { kind, text, steps, email, details } = checked.report;
    const elapsed = Math.min(Number(body.elapsed), MAX_ELAPSED);
    const payload = Buffer.from(JSON.stringify({ v: 1, kind, text, steps, email, details, website: '', elapsed, app: 'mp' }), 'utf8');
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': payload.length,
      'X-MP-Proxy-Key': key,
      // One plain address: who()'s "a:b:c:d::/64" without its "/64".
      ...(address === 'unknown' ? {} : { 'X-MP-Client-Address': address.replace(/\/64$/, '') }),
    };
    // The visitor may leave meanwhile: the report still goes, and the answer goes nowhere.
    const outcome = outcomeOf(await post(target, headers, payload, request));
    if (outcome.last !== null) undelivered(outcome.last);
    return reply(outcome.status, outcome.value, outcome.headers);
  };
}

/**
 * Mount the feedback route. Returns { state, handler }: 'off' without FEEDBACK_PROXY_KEY (no other setting is looked at),
 * 'misconfigured' with one line for the first thing that is wrong, else 'on'. Off and misconfigured answer 404.
 *
 * @param env the environment object it is given: FEEDBACK_PROXY_KEY, FEEDBACK_URL, CLIENT_IP_HEADER, TRUSTED_PROXY_CIDRS.
 * @param options the server passes none. now: () => milliseconds. log: (line) => void. request: (url, options) => a
 *   ClientRequest, by default node:http's or node:https' by the address.
 */
export function mountFeedback(env, { now = Date.now, log = (line) => console.error(line), request = send } = {}) {
  const key = env.FEEDBACK_PROXY_KEY ?? '';
  if (key === '') return { state: 'off', handler: notOn };

  const misconfigured = (reason) => {
    log(`mp-server: feedback misconfigured: ${reason}`);
    return { state: 'misconfigured', handler: notOn };
  };
  if (!PROXY_KEY.test(key)) return misconfigured('FEEDBACK_PROXY_KEY is not 32 to 256 letters, digits, - or _');
  const target = parseTarget(env.FEEDBACK_URL || DEFAULT_URL);
  if (typeof target === 'string') return misconfigured(target);
  const addr = createAddr({ env, now, log });
  if (!addr.ok) return misconfigured(addr.reason);

  return { state: 'on', handler: createHandler({ key, target, addr, now, log, request }) };
}
