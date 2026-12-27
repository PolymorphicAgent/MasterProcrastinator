// The request handler and server factory behind server/mp-server.mjs (dev grade, v1.1.0).
// Node only, no dependencies. Nothing deploys this before CP-1 (v1.1.6).
//
// Node's own answers come first. A request that never reaches handle() (a header block over 16 KB: 431, a malformed request
// line: 400, a stall in the headers: 408) ends in the 'clientError' event, answered by client-errors.mjs with the base header
// set. Node's own 400 for an HTTP/1.1 request without Host is off (requireHostHeader: false): step 0 gives it. Node's own bare
// 417 for an Expect header other than 100-continue (which Node checks before it looks for Host once that option is off) ends in
// the 'checkExpectation' event: steps 0 and 1, then a 417 with the same headers and Connection: close.
//
// The rule for X-MP-Root (dev): an answer given before the Host check has passed never carries it (step 0, step 1 and the
// clientError answers), so a page that reached the server under a foreign name learns nothing about this checkout.
//
// Request order (v1.1.5, brief item 3). Later parts of v1.1.5 slot into the numbered places; do not reorder:
//   0. Before anything can answer: a request whose path is under /api/ is marked, so that every answer to it (refusals
//      included) is no-store; then an HTTP/1.1 request without a Host header is 400 (Connection: close).
//   1. --dev only: the Host check (403).
//   2. Split the query at the first literal "?" and decode the path into clean segments (400 if it can't be decoded,
//      404 for the segment refusals of paths.mjs).
//   3. --dev only: /__dev/fault (fault.mjs; POST with X-MP-Dev: 1, so it runs before the method check).
//   4. The optional module (/api/reminders...) and the feedback route (exactly /api/feedback, v1.9.1), any method, each only
//      while its state is 'on' (else 404).
//   5. The method check: anything but GET and HEAD is 405 with Allow.
//   6. /api/health.
//   6b. --dev only, while the `v1-missing` fault is on (v1.3.9): a request under /v1/ is answered as a missing file (404), so
//      it becomes the /v1/ page (below); `/v1` without its slash included. A POST was refused at step 5.
//   7. --dev only: /__dev/ref/<name>/...; any other /__dev/... is 404. In production no /__dev/ route exists: such a path
//      falls through to the static files like any other path (GET 404, POST 405).
//   8. /sw.js: a 404 while the `sw-404` fault is on (dev), else the first active fault worker (dev), else the live stamped sw.js
//      (dev, live.mjs), else the root's own sw.js when it is a regular file whose real path is <real root>/sw.js, else the
//      built-in tombstone (tombstone.mjs). sw.js is on the allowlist too (v1.7.1); this route answers it first. Any other
//      spelling of it (/SW.js) is a 404, on Windows and macOS as well, whose file systems ignore case.
//   8b. /next.html (v1.3.9): 308 to / (the query kept when printable), in both modes, whether or not the file exists.
//   9. The static files: the first allowlist check, path resolution, the second check (on the real path), then the file. In
//      dev the file that passed may be answered otherwise: by a fault (precache-fail, precache-mixed, beacon), or, for
//      version.json and src/version.js, by the live stamped text.
//
// A refused request gets the same fixed body as a missing file ("Not found") for everything that decodes, so nothing
// tells a probe what exists.
//
// The /v1/ page (v1.3.9, v1page.mjs): a request whose raw target is under /v1/ (isV1Target, decided before any decoding, as
// step 0 does for /api/) is marked, and respond() answers its 404 or 5xx (a missing file, a read error that outlived its
// retry: 503, a root that never resolved: 500) with the fixed page under the classic CSP, so a broken classic always offers
// the way back to the new version. The status, the base headers and the caller's extra headers (Retry-After) are kept; a 400,
// a 403, a 405 and a 301 under /v1/ are not changed. The /__dev/ref/ copies (first segment __dev) never get the page.
//
// Logging (brief item 12): no access log. The only lines this file prints are errors, "mp-server: " + a fixed message +
// at most the error's code or name (log.mjs), never a message, a URL, a header or an address; a client that left prints
// nothing.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { isAllowed } from './allowlist.mjs';
import { isLoopbackHost, hostHeaderAllowed } from './devguard.mjs';
import { MIXED_LINE, createFaultState, handleFault, hasBuildQuery, withBeacon } from './fault.mjs';
import { CACHE_API, CACHE_DEFAULT, cspHeaders, parseCspMode, securityHeaders } from './headers.mjs';
import { handleClientError } from './client-errors.mjs';
import { LIVE_FILES } from './live.mjs';
import { errorLabel, isClientGone } from './log.mjs';
import { readState } from './modules.mjs';
import { createRefStore } from './gitref.mjs';
import { rewriteCdnUrls } from './refrewrite.mjs';
import { mimeFor } from './mime.mjs';
import { isNotFoundError, parsePath, realpathOrNull, resolveFile, splitTarget, withFsRetry } from './paths.mjs';
import { createStatic } from './static.mjs';
import { TOMBSTONE_JS } from './tombstone.mjs';
import { V1_PAGE } from './v1page.mjs';

/** The server's timeouts (as Folio's), in milliseconds. Node looks at them only every connectionsCheckingInterval. */
export const TIMEOUTS = Object.freeze({ requestTimeout: 15_000, headersTimeout: 10_000, keepAliveTimeout: 5_000, connectionsCheckingInterval: 1_000 });

// Windows and macOS file systems ignore case: a file named SW.js is the sw.js of the root there.
const CASE_INSENSITIVE_FS = process.platform === 'win32' || process.platform === 'darwin';

/**
 * The first non-empty segment of a raw request target's path (a "." segment is dropped too, as in parsePath), percent-decoded
 * as far as it will go; '' for a path with none. Lenient on purpose: this runs before any refusal, so a path that parsePath
 * will reject (a NUL byte, a bad escape, a dotfile) still has a first segment.
 */
function firstSegmentOf(rawTarget) {
  const { rawPath } = splitTarget(rawTarget);
  // Every run of valid escapes is decoded alone, so one bad "%zz" leaves the rest of the path readable.
  const decoded = rawPath.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
  for (const segment of decoded.split('/')) {
    if (segment === '' || segment === '.') continue;
    return segment;
  }
  return '';
}

/** Is this raw request target under /api/? Its first segment is exactly "api" (case-sensitive, as the routing is). */
export function isApiTarget(rawTarget) {
  return firstSegmentOf(rawTarget) === 'api';
}

/**
 * Is this raw request target under /v1/ (the classic snapshot)? Its first segment is exactly "v1" (case-sensitive, as
 * /sw.js is): "/v1", "/v1/", "/v1/x", "/%76%31/x", "/v1/.gitattributes" and "/v1/../package.json" are, "/v10/", "/v1x",
 * "/api/v1/" and "/V1/x" are not.
 */
export function isV1Target(rawTarget) {
  return firstSegmentOf(rawTarget) === 'v1';
}

/** Header values are latin1: keep printable ASCII, percent-encode everything else (and "%" itself). */
export function encodeHeaderValue(value) {
  return value.replace(/[^\x20-\x7e]|%/g, (c) => encodeURIComponent(c));
}

/**
 * Build (but don't start) a server.
 *   root: the folder to serve. dev: dev-only features and guards. host: the address it will be bound to.
 *   cspMode: 'enforce' (also unset or '') sends the Content-Security-Policy header; 'report-only' sends the same policy as
 *     Content-Security-Policy-Report-Only instead (the emergency switch, CSP_MODE in the environment).
 *   reminders: the optional module as mounted (modules.mjs): { state, handler, close }, { state: 'misconfigured' } when it
 *     failed to load, or null/undefined for none. Its routes (/api/reminders...) reach handler(req, res) only while its state
 *     is 'on'; /api/health reports the state. Closing it is the caller's business (lifecycle.mjs).
 *   feedback: the feedback route as mounted (feedback-proxy.mjs): { state, handler }, or null for none. POST /api/feedback
 *     reaches handler(req, res) only while its state is 'on'; /api/health reports the state only while it isn't 'off'.
 *   live: in dev only, the live stamped files (live.mjs's createLive), or null to serve the disk's.
 *   refStore: for tests only, a stand-in for the git-backed store of /__dev/ref/ copies ({ get(name) -> { files, dirs } | null }).
 * With `dev` the result also holds `faults`, the in-memory state of /__dev/fault (fault.mjs), for in-process tests.
 * Throws if `dev` is set and `host` isn't a loopback address, or if `cspMode` is not one of the valid values.
 */
export function createMpServer({ root, dev = false, host = '127.0.0.1', refStore = null, cspMode: cspModeOption = undefined, reminders = null, feedback = null, live = null }) {
  const cspParsed = parseCspMode(cspModeOption);
  if (!cspParsed.ok) throw new Error(cspParsed.usage);
  const cspMode = cspParsed.mode;
  if (dev && !isLoopbackHost(host)) {
    throw new Error(
      `--dev refuses to bind to HOST=${JSON.stringify(host)}: dev mode has dev-only features and may only listen on a ` +
        'loopback address (127.0.0.1, ::1 or localhost). Unset HOST, or drop --dev.',
    );
  }
  const rootDisplay = path.resolve(root);
  const refs = refStore ?? createRefStore(rootDisplay);
  // The canonical root, found once it exists. A miss or an error is never kept: the next request asks again.
  let realRoot = null;
  const getRealRoot = async () => (realRoot ??= await realpathOrNull(rootDisplay));

  // The /__dev/fault switches: dev only, per server, in memory.
  const faults = dev ? createFaultState() : null;
  const liveFiles = dev ? live : null;

  // Every response under /api/ that the server itself sends carries CACHE_API (brief item 10).
  const apiResponses = new WeakSet();
  // Every response to a request under /v1/ whose 404 or 5xx becomes the /v1/ page (v1page.mjs).
  const v1Responses = new WeakSet();

  // requireHostHeader is off: Node's own 400 for an HTTP/1.1 request without Host would carry no headers (step 0 answers it).
  const server = http.createServer({ ...TIMEOUTS, requireHostHeader: false }, (req, res) => {
    handle(req, res).catch((err) => {
      // This callback must not throw: an exception here would be an unhandled rejection, which stops Node 24.
      try {
        if (!isClientGone(err, res)) console.error(`mp-server: unexpected error (${errorLabel(err)})`);
        if (!res.headersSent) respond(res, 500, {}, 'Internal server error\n', req.method === 'HEAD');
        else res.destroy();
      } catch {
        try {
          res.destroy();
        } catch {
          // nothing more can be done for this socket
        }
      }
    });
  });
  server.on('clientError', (err, socket) => handleClientError(err, socket, publicHeaders));
  // An HTTP/1.1 request with an Expect header other than 100-continue never reaches handle(): Node answers a bare 417 (no
  // headers, connection kept open) unless something listens here. With requireHostHeader off, Node checks Expect before Host,
  // so this is also where a request with neither a Host nor an acceptable Expect gets its 400.
  server.on('checkExpectation', (req, res) => {
    try {
      if (answeredEarly(req, res)) return;
      respond(res, 417, { Connection: 'close' }, '', false, { early: true });
    } catch {
      try {
        res.destroy();
      } catch {
        // nothing more can be done for this socket
      }
    }
  });

  /** The headers of every answer: the security headers and CACHE_DEFAULT. No X-MP-Root: see the rule in the header comment. */
  function publicHeaders() {
    return { ...securityHeaders({ production: !dev }), 'Cache-Control': CACHE_DEFAULT };
  }

  /** publicHeaders and, in dev, X-MP-Root: for answers given after the Host check has passed. */
  function baseHeaders() {
    const h = publicHeaders();
    if (dev) h['X-MP-Root'] = encodeHeaderValue(rootDisplay);
    return h;
  }

  /** `early`: an answer given before the Host check has passed, so without X-MP-Root. */
  function respond(res, status, headers, body, headOnly, { early = false } = {}) {
    if (v1Responses.has(res) && (status === 404 || status >= 500)) return respondV1Page(res, status, headers, headOnly, early);
    const payload = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
    // The standard reason phrase, always: a handler (or a module) may have left an invalid or odd res.statusMessage.
    res.writeHead(status, http.STATUS_CODES[status], {
      ...(early ? publicHeaders() : baseHeaders()),
      ...(apiResponses.has(res) ? { 'Cache-Control': CACHE_API } : {}),
      'Content-Type': 'text/plain; charset=utf-8',
      ...headers,
      'Content-Length': payload.length,
    });
    res.end(headOnly ? undefined : payload);
  }

  /**
   * The /v1/ page in place of a plain 404 or 5xx: the same status; the headers in this order, so a later one wins: the base set
   * (security headers, no-cache, X-MP-Root in dev), the caller's own (Retry-After), then Content-Type, the classic CSP (as
   * Report-Only under CSP_MODE=report-only) and Content-Length. No ETag; no body for HEAD.
   */
  function respondV1Page(res, status, headers, headOnly, early) {
    const payload = Buffer.from(V1_PAGE, 'utf8');
    const type = 'text/html; charset=utf-8';
    res.writeHead(status, http.STATUS_CODES[status], {
      ...(early ? publicHeaders() : baseHeaders()),
      ...headers,
      'Content-Type': type,
      ...cspHeaders('v1/index.html', type, { cspMode }),
      'Content-Length': payload.length,
    });
    res.end(headOnly ? undefined : payload);
  }

  const text = (res, req, status, message, extra = {}) => respond(res, status, extra, `${message}\n`, req.method === 'HEAD');
  const notFound = (res, req) => text(res, req, 404, 'Not found');

  /** A file-system error that outlived its retry (paths.mjs's withFsRetry): 503, and one line that names the code, never the path. */
  function unavailable(res, req, err) {
    console.error(`mp-server: file read failed (${errorLabel(err)})`);
    if (res.headersSent) return res.destroy();
    return text(res, req, 503, 'Service unavailable', { 'Retry-After': '1' });
  }

  const files = createStatic({ baseHeaders, csp: (pathname, mime) => cspHeaders(pathname, mime, { cspMode }) });

  function redirect(res, req, location, query, status = 301) {
    const safeQuery = query && /^[\x21-\x7e]*$/.test(query) ? `?${query}` : '';
    text(res, req, status, status === 308 ? 'Permanent Redirect' : 'Moved Permanently', { Location: location + safeQuery });
  }

  /**
   * Steps 0 and 1 of handle(): the answers that come before anything else. Returns true when it has answered.
   * 0. A request whose path is under /api/ is marked first (from the raw target, so that a refusal of step 2 or the Host check's
   *    403 is no-store as well); then an HTTP/1.1 request with no Host header at all is 400 (what Node's own check, turned off in
   *    createServer, would say), in both modes and before the dev Host check.
   * 1. DNS-rebinding guard: in --dev, only the three loopback names with this server's own port are answered. The refusal is an
   *    early answer: no X-MP-Root (see the rule in the header comment).
   * 'checkExpectation' runs the same two steps, so a request with an Expect header Node won't pass on is answered by the same rules.
   */
  function answeredEarly(req, res) {
    if (isApiTarget(req.url)) apiResponses.add(res);
    if (isV1Target(req.url)) v1Responses.add(res);
    if (req.httpVersionMajor === 1 && req.httpVersionMinor === 1 && req.headers.host === undefined) {
      respond(res, 400, { Connection: 'close' }, '', false, { early: true });
      return true;
    }
    if (dev && !hostHeaderAllowed(req.rawHeaders, server.address()?.port)) {
      const message = "Forbidden: the Host header must be localhost, 127.0.0.1 or [::1] with this server's port (--dev)\n";
      respond(res, 403, {}, message, req.method === 'HEAD', { early: true });
      return true;
    }
    return false;
  }

  async function handle(req, res) {
    // 0 and 1: see answeredEarly.
    if (answeredEarly(req, res)) return;

    // 2. The query string is split off once, at the first literal "?" of the raw target, before any decoding.
    const { rawPath, query } = splitTarget(req.url);
    const parsed = parsePath(rawPath);
    if (!parsed.ok) return parsed.status === 400 ? text(res, req, 400, 'Bad request') : notFound(res, req);
    const { segments, trailingSlash } = parsed;

    // 3. /__dev/fault (dev only): exactly /__dev/fault, whatever the method (the route answers POST, and says 405 itself for
    // the rest). The /__dev/ prefix keeps its case-insensitive match; the name does not. In production this is no route.
    if (dev && segments.length === 2 && !trailingSlash && segments[0].toLowerCase() === '__dev' && segments[1] === 'fault') {
      return serveFault(req, res);
    }

    // 4. The optional module: any method, matched on the clean segments (case-sensitive; step 2's refusals came first). The
    // handler gets req unchanged (the raw req.url, query included) and handles its own methods, bodies and errors. It is
    // reached only while its state is 'on', read now; in any other state its routes are 404 for every method.
    if (segments[0] === 'api' && segments[1] === 'reminders') {
      if (readState(reminders) !== 'on' || typeof reminders.handler !== 'function') return notFound(res, req);
      return callModule(req, res, reminders.handler, 'reminders');
    }
    // The feedback route: exactly this path (another spelling is no route), for every method while it is on.
    if (segments.length === 2 && !trailingSlash && segments[0] === 'api' && segments[1] === 'feedback') {
      if (readState(feedback) !== 'on' || typeof feedback.handler !== 'function') return notFound(res, req);
      return callModule(req, res, feedback.handler, 'feedback');
    }

    // 5. Only GET and HEAD.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return text(res, req, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    }

    // 6. /api/health: GET and HEAD only (the method check above), exactly this path (no trailing slash, case-sensitive).
    if (segments.length === 2 && segments[0] === 'api' && segments[1] === 'health') {
      if (trailingSlash) return notFound(res, req);
      return health(req, res);
    }

    // 6b. The v1-missing fault (dev only, per server): anything under /v1/ is a missing file, before the allowlist is asked, so
    // it is answered as the /v1/ page. The raw target decided "under /v1/" (step 0), so /v1 without its slash is included.
    if (faults?.isOn('v1-missing') && v1Responses.has(res)) return notFound(res, req);

    // 7. Dev-only routes. In production /__dev/ is no route: it falls through to step 9 and is 404 there, like any path
    // the allowlist doesn't list. The match is case-insensitive (v1.1.0), after decoding.
    if (dev && segments.length && segments[0].toLowerCase() === '__dev') {
      if (segments[1] === 'ref' && segments.length >= 3) {
        return serveRef(req, res, segments.slice(2), trailingSlash, query);
      }
      return notFound(res, req);
    }

    // 8. /sw.js, exactly and case-sensitively (a trailing slash or another case is no route: step 9 says 404).
    if (segments.length === 1 && segments[0] === 'sw.js' && !trailingSlash) return serveWorker(req, res);
    // Step 9 would find the file under another spelling where names ignore case (the allowlist does there too).
    if (segments.length === 1 && segments[0].toLowerCase() === 'sw.js') return notFound(res, req);

    // 8b. /next.html (v1.3.9): the preview's old address answers 308 to the root and keeps a printable query (an old bookmark's
    // ?v2 survives). Exactly this path, case-sensitive, no trailing slash, as /sw.js: any other spelling falls to step 9 (404).
    // It answers whether or not a next.html exists on disk. The base headers (Cache-Control: no-cache, so a rollback that serves
    // /next.html again is not hidden by a cached 308) and no CSP.
    if (segments.length === 1 && segments[0] === 'next.html' && !trailingSlash) return redirect(res, req, '/', query, 308);

    // 9. The static files. First check: the decoded segments, before the file system is touched, so a private directory
    // gets no redirect that would reveal it exists. The second check runs inside resolveFile on every canonical real
    // path, before a redirect is decided, so a link inside an allowed folder can't reach a private one.
    const allow = (relPath) => isAllowed(relPath, { dev });
    if (!allow(segments.join('/'))) return notFound(res, req);
    let resolved;
    try {
      resolved = await withFsRetry(async () => {
        const root = await getRealRoot();
        if (!root) return { rootMissing: true };
        return { root, r: await resolveFile(root, segments, { trailingSlash, allow }) };
      });
    } catch (err) {
      return unavailable(res, req, err);
    }
    if (resolved.rootMissing) return text(res, req, 500, 'Internal server error');
    const { root: realRootNow, r } = resolved;
    if (!r.ok) return notFound(res, req);
    if (r.redirect) return redirect(res, req, r.redirect, query);

    // The CSP kind and the Cache-Control rule follow the file that is served (its canonical, root-relative path) as well as
    // the request's own path, never only how the request spelled it (static.mjs).
    const served = path.relative(realRootNow, r.file).split(path.sep).join('/');
    try {
      if (faults?.isOn('precache-fail') && served === 'ABOUT.md' && hasBuildQuery(query)) {
        return text(res, req, 503, 'Service unavailable');
      }
      // Dev only: other bytes for the file that was allowed and found, sent as the file itself would be.
      const body = dev ? await otherBody(served, query, r.file) : null;
      if (body !== null) {
        const mime = mimeFor(r.file);
        return await files.serveBody(req, res, { body, mime, headers: cspHeaders(served, mime, { cspMode }) });
      }
      await files.serveFile(req, res, {
        file: r.file,
        size: r.size,
        mtimeMs: r.mtimeMs,
        requestPath: segments.join('/'),
        servedPath: served,
        mime: mimeFor(r.file),
      });
    } catch (err) {
      // Raised before any header was sent: the file went away (404), or a file-system error outlived its retry (503).
      if (res.headersSent) return res.destroy();
      return isNotFoundError(err) ? notFound(res, req) : unavailable(res, req, err);
    }
  }

  /** In dev, the bytes that replace a file's (a fault's, then the live stamped text), or null for the file itself. */
  async function otherBody(served, query, file) {
    if (served === 'ABOUT.md' && faults.isOn('precache-mixed') && hasBuildQuery(query)) {
      return Buffer.concat([await fs.promises.readFile(file), Buffer.from(MIXED_LINE, 'utf8')]);
    }
    if (served === 'index.html' && faults.isOn('beacon')) return Buffer.from(withBeacon(await fs.promises.readFile(file, 'utf8')), 'utf8');
    if (!LIVE_FILES.includes(served)) return null;
    return liveFiles?.current()?.files.get(served) ?? null;
  }

  /** POST /__dev/fault (fault.mjs): 204, or the fixed text of 400, 403 or 405. No Access-Control-* header is ever sent. */
  async function serveFault(req, res) {
    const answer = await handleFault(req, faults);
    if (answer.status !== 204) return text(res, req, answer.status, answer.message, answer.headers);
    res.writeHead(204, baseHeaders());
    res.end();
  }

  /**
   * GET /sw.js: in dev, a 404 while `sw-404` is on, else the worker of the first active fault mode that has one, else the
   * live stamped sw.js; else the root's own sw.js, when it is a
   * regular file whose real path is <real root>/sw.js (a link elsewhere, a directory or a missing file does not count), served
   * like any static file; else the built-in tombstone. Each goes through the static responder (content-hash ETag, 304, gzip
   * and Vary, no-cache). No CSP: it is not HTML.
   */
  async function serveWorker(req, res) {
    const mime = mimeFor('sw.js');
    if (faults?.isOn('sw-404')) return notFound(res, req);
    const faultWorker = faults?.swScript() ?? null;
    if (faultWorker !== null) return files.serveBody(req, res, { body: faultWorker, mime });
    const liveWorker = liveFiles?.current()?.files.get('sw.js') ?? null;
    if (liveWorker !== null) return files.serveBody(req, res, { body: liveWorker, mime });
    const allow = (relPath) => (CASE_INSENSITIVE_FS ? relPath.toLowerCase() : relPath) === 'sw.js';
    try {
      const resolved = await withFsRetry(async () => {
        const root = await getRealRoot();
        return root ? await resolveFile(root, ['sw.js'], { allow }) : null;
      });
      if (resolved?.ok && resolved.file) {
        return await files.serveFile(req, res, { file: resolved.file, size: resolved.size, mtimeMs: resolved.mtimeMs, requestPath: 'sw.js', servedPath: 'sw.js', mime });
      }
    } catch (err) {
      // The file went away between the check and the read: there is none, so the tombstone answers.
      if (res.headersSent) return res.destroy();
      if (!isNotFoundError(err)) return unavailable(res, req, err);
    }
    return files.serveBody(req, res, { body: TOMBSTONE_JS, mime });
  }

  /**
   * /api/health: the bytes of {"ok":true,"reminders":"<state>"}, with "feedback":"on" or "misconfigured" after it only while
   * the feedback route isn't off (so a server without it sends the same bytes as before). check-host fails on "misconfigured".
   */
  function health(req, res) {
    const feedbackState = readState(feedback);
    const body = JSON.stringify({ ok: true, reminders: readState(reminders), ...(feedbackState === 'off' ? {} : { feedback: feedbackState }) });
    respond(res, 200, { 'Content-Type': 'application/json; charset=utf-8' }, body, req.method === 'HEAD');
  }

  /**
   * Hand a request to the optional module or the feedback route; `what` is what its log line calls it. The base headers are
   * set on `res` first (the security headers, no-store and, in dev, X-MP-Root), so the module's own writeHead merges with
   * them and may override Cache-Control. The handler may return a promise. If it throws before it sent headers the answer is
   * 500, after that the connection is destroyed; either way one line, unless the client was the one that left.
   */
  async function callModule(req, res, handler, what) {
    for (const [name, value] of Object.entries({ ...baseHeaders(), 'Cache-Control': CACHE_API })) res.setHeader(name, value);
    try {
      await handler(req, res);
    } catch (err) {
      if (!isClientGone(err, res)) console.error(`mp-server: ${what} handler failed (${errorLabel(err, 'Error')})`);
      if (res.headersSent) return res.destroy();
      // Whatever the module set before it failed must not leak into the 500 (its Content-Length, its cookies, a reason phrase).
      for (const name of res.getHeaderNames()) res.removeHeader(name);
      res.statusMessage = undefined;
      respond(res, 500, {}, 'Internal server error\n', req.method === 'HEAD');
    }
  }

  async function serveRef(req, res, segments, trailingSlash, query) {
    const [name, ...rest] = segments;
    const copy = await refs.get(name); // null for an unknown name, a missing tag, or a git failure
    if (!copy) return text(res, req, 404, 'Not found');
    const rel = rest.join('/');
    let file = copy.files.get(rel);
    if (file === undefined && (rel === '' || copy.dirs.has(rel))) {
      if (rel !== '' && !trailingSlash) return redirect(res, req, `/__dev/ref/${name}/${rest.map(encodeURIComponent).join('/')}/`, query);
      if (rel === '' && !trailingSlash) return redirect(res, req, `/__dev/ref/${name}/`, query);
      file = copy.files.get(rel ? `${rel}/index.html` : 'index.html');
    }
    if (file === undefined) return text(res, req, 404, 'Not found');
    const target = rel && copy.files.has(rel) ? rel : rel ? `${rel}/index.html` : 'index.html';
    const mime = mimeFor(target);
    // An HTML document of a copy gets the CDN-to-vendored rewrite (server/lib/refrewrite.mjs); everything else is served as git has it.
    const body = mime.startsWith('text/html') ? rewriteCdnUrls(file) : file;
    res.writeHead(200, {
      ...baseHeaders(),
      'Content-Type': mime,
      ...cspHeaders(target, mime, { isRefCopy: true, cspMode }),
      'Content-Length': body.length,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  return { server, root: rootDisplay, dev, faults };
}
