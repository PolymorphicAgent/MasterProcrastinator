// The request handler and server factory behind server/mp-server.mjs (dev grade, v1.1.0).
// Node only, no dependencies. v1.1.5 adds the production allowlist; nothing deploys this before CP-1.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { isLoopbackHost, hostHeaderAllowed } from './devguard.mjs';
import { securityHeaders, cspKindFor, cspFor } from './headers.mjs';
import { createRefStore } from './gitref.mjs';
import { rewriteCdnUrls } from './refrewrite.mjs';
import { mimeFor } from './mime.mjs';
import { parsePath, realpathOrNull, resolveFile, splitTarget, startsWithSegments } from './paths.mjs';

/** Directories that exist only with --dev. In production their files are 404, whatever the path spelling. */
const DEV_ONLY_DIRS = [['tests', 'harness']];

/** Header values are latin1: keep printable ASCII, percent-encode everything else (and "%" itself). */
export function encodeHeaderValue(value) {
  return value.replace(/[^\x20-\x7e]|%/g, (c) => encodeURIComponent(c));
}

/**
 * Build (but don't start) a server.
 *   root: the folder to serve. dev: dev-only features and guards. host: the address it will be bound to.
 *   refStore: for tests only, a stand-in for the git-backed store of /__dev/ref/ copies ({ get(name) -> { files, dirs } | null }).
 * Throws if `dev` is set and `host` isn't a loopback address.
 */
export function createMpServer({ root, dev = false, host = '127.0.0.1', refStore = null }) {
  if (dev && !isLoopbackHost(host)) {
    throw new Error(
      `--dev refuses to bind to HOST=${JSON.stringify(host)}: dev mode has dev-only features and may only listen on a ` +
        'loopback address (127.0.0.1, ::1 or localhost). Unset HOST, or drop --dev.',
    );
  }
  const rootDisplay = path.resolve(root);
  const refs = refStore ?? createRefStore(rootDisplay);
  let realRootPromise = null;
  const getRealRoot = () => (realRootPromise ??= realpathOrNull(rootDisplay));

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error('mp-server: unexpected error:', err);
      if (!res.headersSent) respond(res, 500, {}, 'Internal server error\n', req.method === 'HEAD');
      else res.destroy();
    });
  });

  const baseHeaders = () => {
    const h = { ...securityHeaders({ production: !dev }), 'Cache-Control': 'no-cache' };
    if (dev) h['X-MP-Root'] = encodeHeaderValue(rootDisplay);
    return h;
  };

  function respond(res, status, headers, body, headOnly) {
    const payload = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
    res.writeHead(status, {
      ...baseHeaders(),
      'Content-Type': 'text/plain; charset=utf-8',
      ...headers,
      'Content-Length': payload.length,
    });
    res.end(headOnly ? undefined : payload);
  }

  const text = (res, req, status, message, extra = {}) => respond(res, status, extra, `${message}\n`, req.method === 'HEAD');

  function documentHeaders(pathname, mime, { isRefCopy = false } = {}) {
    const headers = { 'Content-Type': mime };
    if (mime.startsWith('text/html')) {
      const csp = cspFor(cspKindFor(pathname, { isRefCopy }));
      if (csp) headers['Content-Security-Policy'] = csp;
    }
    return headers;
  }

  function redirect(res, req, location, query) {
    const safeQuery = query && /^[\x21-\x7e]*$/.test(query) ? `?${query}` : '';
    text(res, req, 301, 'Moved Permanently', { Location: location + safeQuery });
  }

  async function handle(req, res) {
    const headOnly = req.method === 'HEAD';

    // DNS-rebinding guard: in --dev, only the three loopback names with this server's own port are answered.
    if (dev && !hostHeaderAllowed(req.rawHeaders, server.address()?.port)) {
      return text(res, req, 403, 'Forbidden: the Host header must be localhost, 127.0.0.1 or [::1] with this server\'s port (--dev)');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return text(res, req, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    }

    // The query string is split off once, at the first literal "?" of the raw target, before any decoding.
    const { rawPath, query } = splitTarget(req.url);
    const parsed = parsePath(rawPath);
    if (!parsed.ok) return text(res, req, parsed.status, parsed.reason);
    const { segments, trailingSlash } = parsed;

    // Dev-only features: absent (404) without --dev.
    if (segments.length && segments[0].toLowerCase() === '__dev') {
      if (!dev) return text(res, req, 404, 'Not found');
      if (segments[1] === 'ref' && segments.length >= 3) {
        return serveRef(req, res, segments.slice(2), trailingSlash, query);
      }
      return text(res, req, 404, 'Not found');
    }
    if (!dev && DEV_ONLY_DIRS.some((d) => startsWithSegments(segments, d))) {
      return text(res, req, 404, 'Not found');
    }

    const realRoot = await getRealRoot();
    if (!realRoot) return text(res, req, 500, 'The root folder is missing');
    const r = await resolveFile(realRoot, segments, {
      trailingSlash,
      denyDirs: dev ? [] : DEV_ONLY_DIRS.map((d) => path.join(...d)),
    });
    if (!r.ok) return text(res, req, r.status, r.reason === 'not found' ? 'Not found' : `Refused: ${r.reason}`);
    if (r.redirect) return redirect(res, req, r.redirect, query);

    const mime = mimeFor(r.file);
    // The CSP kind follows the file that is served (its canonical, root-relative path), not how the request spelled it.
    const served = path.relative(realRoot, r.file).split(path.sep).join('/');
    res.writeHead(200, {
      ...baseHeaders(),
      ...documentHeaders(served, mime),
      'Content-Length': r.size,
      'Last-Modified': new Date(r.mtimeMs).toUTCString(),
    });
    if (headOnly) return res.end();
    // pipeline, not pipe: when the client aborts, pipe leaves the file stream (and its handle) open; pipeline destroys both.
    pipeline(fs.createReadStream(r.file), res, (err) => {
      if (err && !res.destroyed) res.destroy();
    });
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
      ...documentHeaders(target, mime, { isRefCopy: true }),
      'Content-Length': body.length,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  return { server, root: rootDisplay, dev };
}
