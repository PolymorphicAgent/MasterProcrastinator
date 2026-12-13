// Sending files: caching, validators and compression (roadmap §7 v1.1.5, brief item 6). Split out of create-server.mjs.
//
//   Cache-Control   CACHE_DEFAULT on every response (errors and redirects too: create-server's base headers). Only a 200, or
//                   a 304 that revalidates it, for a regular file whose request path AND canonical real path are both under
//                   a versioned vendor/ folder (headers.mjs's isVersionedVendorPath) gets CACHE_IMMUTABLE. It is chosen here,
//                   after the file is resolved, never in the shared base headers: a year-long cached 404 for a file the app
//                   needs could never be recalled.
//   ETag            on every file response, from the bytes actually sent: "<base64url sha-256 of the file>", and for the gzip
//                   body the same with -gzip inside the quotes. No Last-Modified, no Accept-Ranges, no range requests.
//                   A file too big for memory is streamed with the weak tag W/"<size>-<mtime ms>" and never compressed.
//   304             If-None-Match is a list, "*" matches, each entry is compared weakly (a W/ prefix is ignored, since
//                   Cloudflare weakens tags) against both tags of the current file. A 304 has no body and repeats ETag,
//                   Cache-Control, Vary, the CSP and the security headers. If-Modified-Since is ignored.
//   gzip            for the compressible types, when the body is at least 1 KiB and Accept-Encoding allows gzip (q-values
//                   honoured). Vary: Accept-Encoding is on every response for a compressible type, gzipped or not, 304 and
//                   HEAD included. HEAD sends the headers GET would send, Content-Length included.
//   memory          a file of at most MEMORY_FILE_LIMIT is read whole and kept with its ETag and gzip body (level 9), keyed by
//                   its real path and checked against its size and mtime on every request. The cache holds at most
//                   MEMORY_CACHE_LIMIT bytes, oldest first out.
//
// This file reaches the file system only through the default `node:fs` import, at call time (fs.createReadStream,
// fs.promises.readFile), never through a named or destructured import, so in-process tests can patch `fs`. A file-system
// error that is not a not-found code is retried once (paths.mjs's withFsRetry); what is still failing is thrown to the caller
// (create-server), before any header is sent, and it answers 404 or 503. An error after the headers are sent destroys the
// connection. No logging here.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { CACHE_DEFAULT, CACHE_IMMUTABLE, isVersionedVendorPath } from './headers.mjs';
import { withFsRetry } from './paths.mjs';

const gzipAsync = promisify(zlib.gzip);

/** A file of at most this many bytes is read whole and kept in memory; a bigger one is streamed (never compressed). */
export const MEMORY_FILE_LIMIT = 8 * 1024 * 1024;
/** The memory cache holds at most this many bytes (bodies and gzip bodies), oldest first out. */
export const MEMORY_CACHE_LIMIT = 64 * 1024 * 1024;
/** The smallest body that is compressed. */
export const GZIP_MIN_BYTES = 1024;

const COMPRESSIBLE = new Set([
  'text/html',
  'text/css',
  'text/javascript',
  'text/markdown',
  'application/json',
  'application/manifest+json',
  'image/svg+xml',
]);

/** Is this Content-Type (parameters ignored) one of the compressible types (HTML, CSS, JavaScript, Markdown, JSON, manifest, SVG)? */
export function isCompressible(mime) {
  return COMPRESSIBLE.has(String(mime).split(';')[0].trim().toLowerCase());
}

/**
 * Does this Accept-Encoding header allow gzip? q-values are honoured: "gzip;q=0" refuses it, "*" allows it unless gzip is
 * named (and then the named q decides), an unreadable q counts as 0. Absent or empty: no.
 */
export function acceptsGzip(header) {
  if (typeof header !== 'string' || header.trim() === '') return false;
  let star = null;
  let named = null;
  for (const item of header.split(',')) {
    const [codingRaw, ...params] = item.split(';');
    const coding = codingRaw.trim().toLowerCase();
    if (coding !== 'gzip' && coding !== '*') continue;
    let q = 1;
    for (const param of params) {
      // Split at the first "=" and trim each side: linear, where a regex with a lazy value and a trailing \s* is quadratic
      // on a long run of spaces (one 16 KiB header stalled the event loop for about 300 ms).
      const eq = param.indexOf('=');
      if (eq === -1 || param.slice(0, eq).trim().toLowerCase() !== 'q') continue;
      const value = param.slice(eq + 1).trim();
      q = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(value) ? Number(value) : 0;
    }
    if (coding === '*') star = Math.max(star ?? 0, q);
    else named = Math.max(named ?? 0, q);
  }
  return (named ?? star ?? 0) > 0;
}

/** The entity tags of an If-None-Match header, weak prefix removed ("*" stays "*"); [] when there is none or none is readable. */
export function parseIfNoneMatch(header) {
  if (typeof header !== 'string') return [];
  return [...header.matchAll(/(?:W\/)?"([^"]*)"|\*/g)].map((m) => (m[1] === undefined ? '*' : `"${m[1]}"`));
}

/** Does an If-None-Match header match one of these tags (each given with its quotes, a W/ prefix ignored)? */
export function ifNoneMatchMatches(header, tags) {
  const wanted = tags.map((t) => t.replace(/^W\//, ''));
  return parseIfNoneMatch(header).some((entry) => entry === '*' || wanted.includes(entry));
}

/** The strong ETag of some bytes: "<base64url sha-256>", and the gzip body's with -gzip inside the quotes. */
export function etagOf(body, { gzip = false } = {}) {
  return `"${createHash('sha256').update(body).digest('base64url')}${gzip ? '-gzip' : ''}"`;
}

/** Which Cache-Control a 200 (or the 304 that revalidates it) for this file gets: see the header of this file. */
export function cacheControlFor(requestPath, servedPath) {
  return isVersionedVendorPath(requestPath) && isVersionedVendorPath(servedPath) ? CACHE_IMMUTABLE : CACHE_DEFAULT;
}

/**
 * Bytes ready to be sent: the body, its ETag and, for a compressible body of at least GZIP_MIN_BYTES, the gzip body and its tag.
 * The gzip body decodes to the exact bytes of the file.
 */
async function prepare(body, mime) {
  const entry = { body, etag: etagOf(body), gzip: null, gzipEtag: null };
  if (isCompressible(mime) && body.length >= GZIP_MIN_BYTES) {
    entry.gzip = await gzipAsync(body, { level: 9 });
    entry.gzipEtag = entry.etag.replace(/"$/, '-gzip"');
  }
  return entry;
}

const bytesOf = (entry) => entry.body.length + (entry.gzip ? entry.gzip.length : 0);

/** Open a read stream and wait until it is open, so an open failure is known before a header is sent. */
function openStream(file) {
  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file);
    const cleanup = () => {
      stream.off('open', onOpen);
      stream.off('error', onError);
      stream.off('close', onClose);
    };
    const onOpen = () => {
      cleanup();
      resolve(stream);
    };
    const onError = (err) => {
      cleanup();
      stream.destroy();
      reject(err);
    };
    const onClose = () => onError(Object.assign(new Error('stream closed before it opened'), { code: 'ERR_STREAM_PREMATURE_CLOSE' }));
    stream.once('open', onOpen);
    stream.once('error', onError);
    stream.once('close', onClose);
  });
}

/**
 * The file responder of one server.
 *   baseHeaders(): the headers of every response (security headers, Cache-Control: CACHE_DEFAULT, X-MP-Root in dev).
 *   csp(servedPath, mime): the CSP header(s) of a document, as an object ({} for none).
 *   memoryFileLimit, memoryCacheLimit: for tests of this file only; the defaults are the exported constants.
 * Returns { serveFile, serveBody, cacheStats }.
 */
export function createStatic({ baseHeaders, csp = () => ({}), memoryFileLimit = MEMORY_FILE_LIMIT, memoryCacheLimit = MEMORY_CACHE_LIMIT }) {
  // real path -> { size, mtimeMs, entry }, in insertion order (oldest first out).
  const cache = new Map();
  let cacheBytes = 0;
  // constant bodies sent by serveBody (at most a few: the tombstone and the fault workers) -> their prepared entries.
  const bodies = new Map();
  // real path + size + mtime -> the read in progress, so concurrent requests for a cold file read and compress it once.
  const loading = new Map();

  function remember(file, size, mtimeMs, entry) {
    const old = cache.get(file);
    if (old) cacheBytes -= bytesOf(old.entry);
    cache.delete(file);
    cache.set(file, { size, mtimeMs, entry });
    cacheBytes += bytesOf(entry);
    for (const [key, held] of cache) {
      if (cacheBytes <= memoryCacheLimit) break;
      cache.delete(key);
      cacheBytes -= bytesOf(held.entry);
    }
  }

  async function load(file, size, mtimeMs, mime) {
    const held = cache.get(file);
    if (held && held.size === size && held.mtimeMs === mtimeMs) return held.entry;
    const key = `${file}\0${size}\0${mtimeMs}`;
    let pending = loading.get(key);
    if (!pending) {
      pending = (async () => {
        const body = await withFsRetry(() => fs.promises.readFile(file));
        const entry = await prepare(body, mime);
        remember(file, size, mtimeMs, entry);
        return entry;
      })();
      loading.set(key, pending);
      const done = () => loading.delete(key);
      pending.then(done, done);
    }
    return pending;
  }

  /** Send prepared bytes: 304 on a matching If-None-Match, else 200 (gzip if allowed and the entry has it). HEAD: no body. */
  function sendEntry(req, res, entry, { mime, cacheControl, extraHeaders = {}, documentHeaders = {} }) {
    const compressible = isCompressible(mime);
    const useGzip = entry.gzip !== null && acceptsGzip(req.headers['accept-encoding']);
    const headers = {
      ...baseHeaders(),
      ...documentHeaders,
      ...extraHeaders,
      'Cache-Control': cacheControl,
      ETag: useGzip ? entry.gzipEtag : entry.etag,
    };
    if (compressible) headers.Vary = 'Accept-Encoding';
    const tags = entry.gzip ? [entry.etag, entry.gzipEtag] : [entry.etag];
    if (ifNoneMatchMatches(req.headers['if-none-match'], tags)) {
      res.writeHead(304, headers);
      return res.end();
    }
    const body = useGzip ? entry.gzip : entry.body;
    headers['Content-Type'] = mime;
    headers['Content-Length'] = body.length;
    if (useGzip) headers['Content-Encoding'] = 'gzip';
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  /**
   * Send a file. `file` is its canonical absolute path and `size` and `mtimeMs` come from the stat that resolved it
   * (paths.mjs's resolveFile); `requestPath` and `servedPath` are the root-relative paths of the request and of the file's
   * real location, "/"-separated (the Cache-Control rule and the CSP kind use them); `mime` is its Content-Type.
   * Resolves once the response has been started (a streamed body may still be going out); rejects, before any header is
   * sent, with the file-system error that outlived its retry (a not-found code means the file went away: the caller's 404).
   */
  async function serveFile(req, res, { file, size, mtimeMs, requestPath, servedPath, mime }) {
    const cacheControl = cacheControlFor(requestPath, servedPath);
    const documentHeaders = csp(servedPath, mime);
    if (size <= memoryFileLimit) {
      const entry = await load(file, size, mtimeMs, mime);
      if (res.destroyed) return;
      return sendEntry(req, res, entry, { mime, cacheControl, documentHeaders });
    }

    // Too big for memory: streamed, never compressed, with a weak tag made of what the stat said.
    const etag = `W/"${size}-${Math.trunc(mtimeMs)}"`;
    const headers = { ...baseHeaders(), ...documentHeaders, 'Cache-Control': cacheControl, ETag: etag };
    if (isCompressible(mime)) headers.Vary = 'Accept-Encoding';
    if (ifNoneMatchMatches(req.headers['if-none-match'], [etag])) {
      res.writeHead(304, headers);
      return res.end();
    }
    headers['Content-Type'] = mime;
    headers['Content-Length'] = size;
    if (req.method === 'HEAD') {
      res.writeHead(200, headers);
      return res.end();
    }
    const stream = await withFsRetry(() => openStream(file));
    if (res.destroyed) return stream.destroy();
    res.writeHead(200, headers);
    // pipeline, not pipe: when the client aborts, pipe leaves the file stream (and its handle) open; pipeline destroys both.
    pipeline(stream, res, (err) => {
      if (err && !res.destroyed) res.destroy();
    });
  }

  /**
   * Send bytes that are not a file on disk (the tombstone, a dev fault worker) through the same response path as a static
   * file: ETag, 304, gzip when it is at least 1 KiB and accepted, Vary for a compressible type. `cacheControl` defaults to
   * CACHE_DEFAULT; `headers` are added to the base headers.
   */
  async function serveBody(req, res, { body, mime, cacheControl = CACHE_DEFAULT, headers = {} }) {
    // A string is a constant of the server (the tombstone, a fault worker): its gzip body is made once, not on every request.
    const key = typeof body === 'string' ? `${mime}\u0000${body}` : null;
    let entry = key === null ? undefined : bodies.get(key);
    if (entry === undefined) {
      entry = await prepare(typeof body === 'string' ? Buffer.from(body, 'utf8') : body, mime);
      if (key !== null && bodies.size < 16) bodies.set(key, entry);
    }
    if (res.destroyed) return;
    return sendEntry(req, res, entry, { mime, cacheControl, extraHeaders: headers });
  }

  return { serveFile, serveBody, cacheStats: () => ({ entries: cache.size, bytes: cacheBytes }) };
}
