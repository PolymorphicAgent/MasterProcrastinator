#!/usr/bin/env node
// check-host: does a running Master Procrastinator server (or the site behind Cloudflare) serve exactly what this repository says
// it should? (roadmap section 7 v1.1.6, brief items 6; the owner runs it on the homelab before CP-1 and after every deploy.)
//
//   node tools/check-host.mjs --origin <http(s)://host[:port]> [--repo <dir>] [--json]    the server itself
//   node tools/check-host.mjs --public <https://host>          [--repo <dir>] [--json]    through Cloudflare
//
// It reads the repository's files from disk (never through git: it runs in a plain node image with the checkout mounted
// read-only) and imports <repo>/server/lib/{headers,allowlist,mime,tombstone}.mjs, so every expected value is the one that
// repository's server sends, and a rollback checkout checks itself. (Its own checkout's server/lib/swblock.mjs reads the
// worker's precache block and holds the spellings of Cloudflare's beacon.) Requests go through node:http and node:https with the
// path sent exactly as given, Accept-Encoding: identity, the User-Agent mp-check-host/1, no redirect following, a 15 s timeout,
// at most 4 in flight and no cookies. Never `fetch`: it would decode, follow redirects and hide what was delivered. TLS is
// verified (a TLS error fails the check that met it). The comparison of bytes is of the raw bytes, never normalized.
//
// OUTPUT: one line per check, "ok|FAIL|warn <id> <detail>", then a summary; --json prints [{ id, ok, detail }] (a warning is
// ok: true with warn: true). EXIT: 0 every check passed, 1 a check failed, 2 a usage error or the tool could not run.
// WHAT A DETAIL MAY HOLD: ids, statuses, the repository's own relative paths, and header values that the server sets by
// rule (Content-Type, Cache-Control, HSTS) or the edge does (cf-cache-status), cut to 100 printable characters, and the build
// (16 hex digits) of the served precache block. Never a body, a cookie, the X-MP-Root value
// (a --dev server's folder), a CSP's text (only the names of the directives that differ), or an absolute path.
//
// `switch-over` (v1.3.9) checks the two answers that protect the way back: /next.html is a 308 to /, and a missing file under /v1/
// is the server's /v1/ page. It is the last check of both lists (the 14th line of --public).
//
// `precache` (v1.7.1) is the service worker's install, judged from outside: the list in the served /sw.js against the
// repository's files, and every file on it asked for as the worker asks and compared with its sha256. `edge-cache` (v1.7.1,
// --public) asks twice for the three paths a browser must always get from the server: /sw.js, /version.json and /.
//
// `private-paths` probes the fixed private files (classic's old root `/js/app.js` and `/css/styles.css` and the retired dev page
// `/real.html` are 404s since the switch-over), the encoded spellings (which start inside an allowed directory, `/src/` and `/v1/`),
// /__dev/, then each private directory (tests/, docs/, proposals/, tools/, node_modules/) and
// each DEV_ONLY entry with a directory probe and the first file under it.
//
// Importing this file prints nothing and starts nothing.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { BEACON_FORMS, parseBlock } from '../server/lib/swblock.mjs';

export const USAGE = 'usage: node tools/check-host.mjs (--origin <http(s)://host[:port]> | --public <https://host>) [--repo <dir>] [--json]';

/** The checks of each mode, in the order they run. A test pins these lists: a check that is dropped must fail it. */
export const ORIGIN_IDS = Object.freeze(['content-type', 'cache-control', 'security-headers', 'hsts', 'csp', 'private-paths', 'sw-js', 'precache', 'bytes', 'health', 'etag', 'gzip', 'switch-over']);
export const PUBLIC_IDS = Object.freeze(['content-type', 'cache-control', 'security-headers', 'hsts', 'csp', 'private-paths', 'sw-js', 'precache', 'bytes', 'health', 'https-redirect', 'cache-as-delivered', 'edge-cache', 'switch-over']);

const USER_AGENT = 'mp-check-host/1';
const TIMEOUT_MS = 15_000;
const MAX_IN_FLIGHT = 4;
const NOT_FOUND_PATH = '/mp-check-host-404';
const ADDED_AGE = /(?:^|[\s,])(?:max-age|s-maxage)\b/i;

/** A usage error or a run that could not start: exit 2. */
export class ToolError extends Error {}

// ---------------------------------------------------------------------------------------------------------------------
// Arguments

/** Parse the command line. Throws ToolError for a usage error. `--help` returns { help: true } before anything else is read. */
export function parseArgs(argv, { cwd = process.cwd() } = {}) {
  // --help is answered before anything else is read, so a usage mistake next to it never hides the usage text.
  if (argv.includes('--help') || argv.includes('-h')) return { help: true };
  const o = { mode: null, url: null, repo: null, json: false, help: false };
  let modes = 0;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    const value = () => {
      const v = eq > 0 ? arg.slice(eq + 1) : argv[++i];
      if (v === undefined || v === '') throw new ToolError(`${flag} needs a value`);
      return v;
    };
    if (flag === '--json') o.json = true;
    else if (flag === '--origin' || flag === '--public') {
      o.mode = flag === '--origin' ? 'origin' : 'public';
      o.url = value();
      modes += 1;
    } else if (flag === '--repo') o.repo = value();
    else throw new ToolError(`unknown argument ${JSON.stringify(arg.length > 40 ? `${arg.slice(0, 40)}...` : arg)}`);
  }
  if (modes !== 1) throw new ToolError('give exactly one of --origin <url> and --public <url>');
  o.repo = path.resolve(cwd, o.repo ?? '.');
  if (o.mode === 'origin') {
    if (!/^https?:\/\/[^/?#@\s]+\/?$/.test(o.url)) throw new ToolError('--origin takes an http or https URL with no path, query, hash or credentials');
    new URL(o.url);
    o.base = new URL(o.url).origin;
  } else {
    if (!/^https:\/\/(\[[0-9a-fA-F:.]+\]|[^/?#@:[\]\s]+)\/?$/.test(o.url)) {
      throw new ToolError('--public takes an https URL that is only a host (no path, query, hash, port or credentials)');
    }
    o.base = new URL(o.url).origin;
  }
  return o;
}

/** Is this host (as in URL.hostname) an IP literal? */
export function isIpLiteral(hostname) {
  return /^\[.*\]$/.test(hostname) || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

// ---------------------------------------------------------------------------------------------------------------------
// The transport: node:http and node:https, GET only, the path exactly as given.

/**
 * transport({ base, path, headers, timeoutMs }) -> { status, headers (lower-case names), body (Buffer) }. Rejects with an
 * error that has a `code` (ETIMEDOUT, ECONNREFUSED, CERT_HAS_EXPIRED, ...). Tests pass their own transport to runChecks.
 */
export function httpTransport({ base, path: reqPath, headers, timeoutMs = TIMEOUT_MS, maxBytes = 64 * 1024 * 1024 }) {
  return new Promise((resolve, reject) => {
    const u = new URL(base);
    const mod = u.protocol === 'https:' ? https : http;
    let timer;
    const req = mod.request(
      { hostname: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || undefined, path: reqPath, method: 'GET', headers, agent: false },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > maxBytes) req.destroy(Object.assign(new Error('response too large'), { code: 'EFBIG' }));
          else chunks.push(c);
        });
        res.on('end', () => {
          clearTimeout(timer);
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
        });
        res.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      },
    );
    timer = setTimeout(() => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })), timeoutMs);
    req.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.end();
  });
}

/** A short, safe name for an error: its code, else its name. Never its message (it can hold a host or a path). */
function errLabel(err) {
  const code = err?.code;
  if (typeof code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(code)) return code;
  return typeof err?.name === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(err.name) ? err.name : 'error';
}

/** A request pool: at most `concurrency` in flight, the same request asked twice is sent once. */
function createFetcher({ transport, base, concurrency = MAX_IN_FLIGHT, timeoutMs = TIMEOUT_MS }) {
  const memo = new Map();
  const seen = []; // every response that arrived, in the order it arrived: { path, other, res } (FX-1: judged in a final pass)
  const waiting = [];
  let active = 0;
  const pump = () => {
    while (active < concurrency && waiting.length) {
      const job = waiting.shift();
      active += 1;
      job().finally(() => {
        active -= 1;
        pump();
      });
    }
  };
  const run = (job) =>
    new Promise((resolve) => {
      waiting.push(() => job().then(resolve));
      pump();
    });
  /**
   * get(path, { headers, base, again }) -> { ok: true, res } | { ok: false, error: <label> }. Never rejects. `again` sends the
   * request anew, unchanged: the memo keeps one answer per number.
   */
  function get(reqPath, { headers = {}, base: baseOverride, again = 0 } = {}) {
    const b = baseOverride ?? base;
    const key = `${b}\0${reqPath}\0${JSON.stringify(headers)}\0${again}`;
    if (!memo.has(key)) {
      memo.set(
        key,
        run(async () => {
          try {
            const res = await transport({ base: b, path: reqPath, headers: { 'accept-encoding': 'identity', 'user-agent': USER_AGENT, ...headers }, timeoutMs });
            const got = { ok: true, res: { status: res.status, headers: res.headers ?? {}, body: res.body ?? Buffer.alloc(0) } };
            seen.push({ path: reqPath.split('?')[0], other: baseOverride !== undefined && baseOverride !== base, res: got.res });
            return got;
          } catch (err) {
            return { ok: false, error: errLabel(err) };
          }
        }),
      );
    }
    return memo.get(key);
  }
  /** Every response that arrived so far (a copy). A request asked twice is one response. */
  const all = () => seen.slice();
  return { get, all };
}

// ---------------------------------------------------------------------------------------------------------------------
// Pure helpers (exported for the unit tests)

/** A header value or other short text, made safe to print: printable ASCII only, 100 characters at most. */
export function show(value) {
  return String(value ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, 100);
}

const hv = (res, name) => {
  const v = res.headers[name];
  return Array.isArray(v) ? v.join(', ') : v;
};

/** The URL path of a repo-relative file ("js/app.js" -> "/js/app.js"), percent-encoded where it has to be. */
export function urlPathOf(file) {
  return `/${encodeURI(file).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
}

/** The Cache-Control the repository's server sends for a root-relative file path (no leading slash, no query). */
export function expectedCacheControl(file, headersMod) {
  if (file === 'api/health') return headersMod.CACHE_API;
  return headersMod.isVersionedVendorPath(file) ? headersMod.CACHE_IMMUTABLE : headersMod.CACHE_DEFAULT;
}

/** The directive names of a policy string. */
const directiveNames = (csp) => new Set(String(csp).split(';').map((d) => d.trim().split(/\s+/)[0]).filter(Boolean));

/**
 * Judge the CSP headers of one response. `expected` is the value the repository's server sends for this document, or undefined
 * for a file that is not HTML (which must carry neither header). Returns null when it is right, else the failure text.
 */
export function judgeCsp({ enforced, reportOnly, expected }) {
  if (expected === undefined) {
    return enforced !== undefined || reportOnly !== undefined ? 'a Content-Security-Policy header on a file that is not HTML' : null;
  }
  if (enforced !== undefined && reportOnly !== undefined) {
    return 'a Report-Only policy the server didn\'t send (an edge feature such as Page Shield?) beside the enforced one';
  }
  if (enforced === undefined && reportOnly !== undefined) return 'CSP_MODE is set to report-only: the policy is Report-Only and nothing is enforced';
  if (enforced === undefined) return 'no Content-Security-Policy header';
  if (enforced === expected) return null;
  const got = directiveNames(enforced);
  const want = directiveNames(expected);
  const added = [...got].filter((d) => !want.has(d)).map(show);
  const removed = [...want].filter((d) => !got.has(d)).map(show);
  return `the policy differs from the repository's (directives added: ${added.join(', ') || 'none'}; removed: ${removed.join(', ') || 'none'}; or a changed value)`;
}

const countOf = (buf, needle) => {
  let n = 0;
  for (let at = buf.indexOf(needle); at !== -1; at = buf.indexOf(needle, at + needle.length)) n += 1;
  return n;
};

/**
 * The opening of the first tag that `marker` starts in the bytes the edge added, as `: <tag ...>`, cut to 120 characters with
 * control characters removed; '' when none is found. The added bytes are what lies between the common prefix and the common
 * suffix of the served bytes and the file (the search starts at the last `<` at or before the prefix's end, so a tag whose
 * first bytes equal the file's still counts). Nothing but that one tag's opening is ever returned.
 */
function addedTag(served, file, marker) {
  let prefix = 0;
  const n = Math.min(served.length, file.length);
  while (prefix < n && served[prefix] === file[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < n - prefix && served[served.length - 1 - suffix] === file[file.length - 1 - suffix]) suffix += 1;
  const from = Math.max(0, served.lastIndexOf('<', prefix));
  const to = served.length - suffix;
  for (let at = served.indexOf(marker, from); at !== -1 && at < to; at = served.indexOf(marker, at + marker.length)) {
    const rest = served.subarray(at, at + 400).toString('latin1');
    const end = rest.indexOf('>');
    const tag = (end === -1 ? rest : rest.slice(0, end + 1)).replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
    return `: ${tag.length > 120 ? `${tag.slice(0, 120)} ...` : tag}`;
  }
  return '';
}

/** Why the served bytes differ from the file's, in one phrase. Both are Buffers; `isHtml` says whether to look for injected markup. */
export function diagnoseBytes(served, file, { isHtml = false } = {}) {
  const lf = (b) => Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
  if (served.length !== file.length || !served.equals(file)) {
    if (lf(served).equals(lf(file))) return 'line endings only (CRLF against LF)';
  }
  if (isHtml) {
    for (const marker of ['<script', '<style', 'cdn-cgi']) {
      if (countOf(served, marker) > countOf(file, marker)) return `injected markup (${marker} added${addedTag(served, file, marker)})`;
    }
  }
  let i = 0;
  const n = Math.min(served.length, file.length);
  while (i < n && served[i] === file[i]) i += 1;
  return `first difference at byte ${i} (served ${served.length} bytes, the file ${file.length})`;
}

const stripHtmlComments = (html) => html.replace(/<!--[\s\S]*?-->/g, '');
const attrOf = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
};

/**
 * The URLs (path and query) that `cache-as-delivered` probes, taken from the HTML that was delivered: the first same-origin
 * script, the first same-origin stylesheet and the first script outside vendor/, in that order, without repeats. Commented-out
 * tags, links that are not stylesheets (icons) and anything on another host are ignored. `basePath` is the path the page was
 * delivered at ('/' for the root page, '/v1/' for classic's): relative URLs resolve against it, as a browser would, and
 * "outside vendor/" means outside `${basePath}vendor/`.
 */
export function probesFromHtml(html, basePath = '/') {
  const text = stripHtmlComments(String(html));
  const local = (raw) => {
    if (raw === undefined || raw === '') return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return null;
    let u;
    try {
      u = new URL(raw, `http://probe.invalid${basePath}`);
    } catch {
      return null;
    }
    return u.origin === 'http://probe.invalid' ? `${u.pathname}${u.search}` : null;
  };
  const scripts = [];
  for (const m of text.matchAll(/<script\b[^>]*>/gi)) {
    const p = local(attrOf(m[0], 'src'));
    if (p) scripts.push(p);
  }
  const sheets = [];
  for (const m of text.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attrOf(m[0], 'rel') ?? '').toLowerCase().split(/\s+/);
    if (!rel.includes('stylesheet')) continue;
    const p = local(attrOf(m[0], 'href'));
    if (p) sheets.push(p);
  }
  const picked = [scripts[0], sheets[0], scripts.find((p) => !p.startsWith(`${basePath}vendor/`))].filter(Boolean);
  return [...new Set(picked)];
}

const FIXED_PRIVATE = [
  '/package.json', '/package-lock.json', '/server/mp-server.mjs', '/deploy/.env', '/.git/HEAD', '/latest.json', '/.env',
  '/__dev/ref/live1.0/', '/__dev/fault', '/__dev/', '/real.html', '/js/app.js', '/css/styles.css',
  '/..%2fpackage.json', '/%2e%2e/package.json', '/src/..%2f..%2fpackage.json', '/src%5cmain.js', '/v1/..%2f..%2fpackage.json', '/index.html%00',
];
const FIXED_PRIVATE_DIRS = ['tests/', 'docs/', 'proposals/', 'tools/', 'node_modules/'];

/** The first regular file, in sorted order, under a directory of the repository (a path relative to `repo`, "/"-separated), or null. */
export function firstFileUnder(repo, dir, depth = 0) {
  if (depth > 8) return null;
  let entries;
  try {
    entries = fs.readdirSync(path.join(repo, ...dir.split('/')), { withFileTypes: true });
  } catch {
    return null;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (e.name.startsWith('.') || /[\\:*?"<>|#%\x00-\x1f\x7f]|[. ]$|~\d/.test(e.name) || e.isSymbolicLink()) continue;
    const rel = `${dir}/${e.name}`;
    if (e.isFile()) return rel;
    if (e.isDirectory()) {
      const found = firstFileUnder(repo, rel, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * The probes of `private-paths`: [{ path, note? }]. Fixed file and encoded probes, then each private directory (and each
 * DEV_ONLY entry) as a directory probe plus one file probe, the first regular file found under it on disk now: a directory
 * probe alone proves nothing, since the server serves no directory index. A directory with no file on disk has no file probe
 * and the directory's entry says so (`note`).
 */
export function buildPrivateProbes(repo, devOnly) {
  const probes = FIXED_PRIVATE.map((p) => ({ path: p }));
  const dirs = [...FIXED_PRIVATE_DIRS, ...devOnly.map((e) => e.path)];
  for (const dir of [...new Set(dirs)]) {
    const bare = dir.replace(/\/$/, '');
    const file = firstFileUnder(repo, bare);
    probes.push({ path: `/${dir.endsWith('/') ? dir : `${dir}/`}`, note: file ? undefined : `no file under ${dir} on disk: file probe skipped` });
    if (file) probes.push({ path: urlPathOf(file) });
  }
  return probes;
}

// ---------------------------------------------------------------------------------------------------------------------
// The checks

const pass = (id, detail) => ({ id, ok: true, detail });
const fail = (id, detail) => ({ id, ok: false, detail });

/** Turn a list of per-path problems into one result: pass, or fail naming the first three. */
function verdict(id, problems, total, passDetail) {
  if (problems.length === 0) return pass(id, passDetail);
  const shown = problems.slice(0, 3).join('; ');
  return fail(id, `${problems.length} of ${total} failed: ${shown}${problems.length > 3 ? `; and ${problems.length - 3} more` : ''}`);
}

/** The shared view of a run: what was fetched and what the repository says. */
async function makeContext({ mode, base, repo, transport, modules }) {
  const mods = modules ?? (await loadRepoModules(repo));
  const files = mods.allowlist.listSiteFiles(repo);
  if (files.length === 0) throw new ToolError('no allowlisted site file was found under --repo: is it the repository folder?');
  const f = createFetcher({ transport, base });
  return { mode, base, repo, mods, files, f };
}

const FAILED = (p, r) => `${p}: request failed (${r.error})`;

async function checkContentType({ files, f, mods }) {
  const items = [{ p: '/', expect: mods.mime.mimeFor('index.html') }, ...files.map((file) => ({ p: urlPathOf(file), expect: mods.mime.mimeFor(file) }))];
  const problems = [];
  await Promise.all(
    items.map(async ({ p, expect }) => {
      const r = await f.get(p);
      if (!r.ok) problems.push(FAILED(p, r));
      else if (r.res.status !== 200) problems.push(`${p}: status ${r.res.status}`);
      else if (hv(r.res, 'content-type') !== expect) problems.push(`${p}: Content-Type is ${show(hv(r.res, 'content-type'))}, expected ${expect}`);
    }),
  );
  return verdict('content-type', problems.sort(), items.length, `${items.length} paths have the Content-Type of server/lib/mime.mjs`);
}

async function checkCacheControl({ files, f, mods }) {
  const items = [
    { p: '/', expect: mods.headers.CACHE_DEFAULT },
    ...files.map((file) => ({ p: urlPathOf(file), expect: expectedCacheControl(file, mods.headers) })),
    { p: '/api/health', expect: expectedCacheControl('api/health', mods.headers) },
  ];
  const problems = [];
  await Promise.all(
    items.map(async ({ p, expect }) => {
      const r = await f.get(p);
      if (!r.ok) return problems.push(FAILED(p, r));
      const got = hv(r.res, 'cache-control');
      if (got === expect) return;
      const added = ADDED_AGE.test(got ?? '') && !ADDED_AGE.test(expect) ? ' (an added max-age or s-maxage)' : '';
      problems.push(`${p}: Cache-Control is ${got === undefined ? 'missing' : show(got)}, expected ${expect}${added}`);
    }),
  );
  return verdict('cache-control', problems.sort(), items.length, `${items.length} paths have exactly the server's Cache-Control`);
}

async function securityResponses({ f }) {
  return [
    ['/', await f.get('/')],
    [NOT_FOUND_PATH, await f.get(NOT_FOUND_PATH)],
    ['/sw.js', await f.get('/sw.js')],
  ];
}

async function checkSecurityHeaders(ctx) {
  const want = { ...ctx.mods.headers.securityHeaders({ production: true }) };
  delete want['Strict-Transport-Security']; // only `hsts` judges it
  const problems = [];
  for (const [p, r] of await securityResponses(ctx)) {
    if (!r.ok) {
      problems.push(FAILED(p, r));
      continue;
    }
    for (const [name, value] of Object.entries(want)) {
      const got = hv(r.res, name.toLowerCase());
      if (got === undefined) problems.push(`${p}: ${name} is missing`);
      else if (got !== value) problems.push(`${p}: ${name} differs from the server's value`);
    }
  }
  // X-MP-Root and Clear-Site-Data are judged on EVERY response the run fetched (FX-1): a browser acts on Clear-Site-Data
  // in any same-origin response, so a rule at the edge that adds it to /index.html or a script would delete every user's
  // data. This check therefore runs after all the others (runChecks), so the responses they fetched are all in `all()`.
  const every = ctx.f.all();
  for (const { path: p, other, res } of every) {
    const where = other ? `${p} (the other scheme)` : p;
    if (res.headers['x-mp-root'] !== undefined) problems.push(`${where}: X-MP-Root present (a --dev server)`);
    if (res.headers['clear-site-data'] !== undefined) problems.push(`${where}: Clear-Site-Data present (it would delete every user's data)`);
  }
  const total = every.length || 3;
  return verdict('security-headers', [...new Set(problems)], total, `the security headers are exactly the server's on a 200, a 404 and /sw.js, and X-MP-Root and Clear-Site-Data are absent from all ${every.length} responses fetched`);
}

/** Cloudflare's zone-wide HSTS (max-age 15552000, 6 months) replaces the server's header at the edge; the owner accepted it (2026-12-13). */
export const HSTS_SERVER = 'max-age=31536000';
export const HSTS_EDGE_MIN = 15552000;

/** Is a delivered Strict-Transport-Security value acceptable? Returns 'server', 'edge' or null. `strict` (origin mode) accepts only the server's own. */
export function judgeHsts(value, { strict = false } = {}) {
  if (value === HSTS_SERVER) return 'server';
  if (strict || typeof value !== 'string') return null;
  const m = /(?:^|;)\s*max-age=(\d+)\s*(?:;|$)/i.exec(value);
  return m && Number(m[1]) >= HSTS_EDGE_MIN ? 'edge' : null;
}

async function checkHsts(ctx) {
  const problems = [];
  const strict = ctx.mode === 'origin';
  const kinds = new Set();
  for (const [p, r] of await securityResponses(ctx)) {
    if (!r.ok) problems.push(FAILED(p, r));
    else {
      const got = hv(r.res, 'strict-transport-security');
      const kind = judgeHsts(got, { strict });
      if (kind) kinds.add(kind);
      else problems.push(`${p}: Strict-Transport-Security is ${got === undefined ? 'missing' : show(got)}, expected ${strict ? HSTS_SERVER : `${HSTS_SERVER} or a max-age of at least ${HSTS_EDGE_MIN}`}`);
    }
  }
  const detail = kinds.has('edge')
    ? `Strict-Transport-Security is the edge's own (max-age of at least ${HSTS_EDGE_MIN}; Cloudflare's zone-wide HSTS, accepted)`
    : `Strict-Transport-Security is the server's own ${HSTS_SERVER}`;
  return verdict('hsts', problems, 3, detail);
}

async function checkCsp({ files, f, mods }) {
  const items = [{ p: '/', file: 'index.html' }, ...files.map((file) => ({ p: urlPathOf(file), file }))];
  const problems = [];
  await Promise.all(
    items.map(async ({ p, file }) => {
      const r = await f.get(p);
      if (!r.ok) return problems.push(FAILED(p, r));
      if (r.res.status !== 200) return problems.push(`${p}: status ${r.res.status}`);
      const exp = mods.headers.cspHeaders(file, mods.mime.mimeFor(file), { cspMode: 'enforce' })['Content-Security-Policy'];
      const why = judgeCsp({ enforced: hv(r.res, 'content-security-policy'), reportOnly: hv(r.res, 'content-security-policy-report-only'), expected: exp });
      if (why) problems.push(`${p}: ${why}`);
    }),
  );
  return verdict('csp', problems.sort(), items.length, `${items.length} paths carry the policy that server/lib/headers.mjs gives (none on a file that is not HTML) and nothing is Report-Only`);
}

const isChallenge = (res) => String(hv(res, 'cf-mitigated') ?? '').toLowerCase().includes('challenge');

async function checkPrivatePaths({ mode, f, repo, mods }) {
  const probes = buildPrivateProbes(repo, mods.allowlist.DEV_ONLY);
  const problems = [];
  const notes = probes.filter((p) => p.note).map((p) => p.note);
  await Promise.all(
    probes.map(async ({ path: path_ }) => {
      const r = await f.get(path_);
      if (!r.ok) return problems.push(FAILED(path_, r));
      if (isChallenge(r.res)) return problems.push(`${path_}: challenged by the edge (cf-mitigated), which proves nothing about the path`);
      const okStatus = mode === 'origin' ? [404] : [400, 403, 404];
      if (!okStatus.includes(r.res.status)) problems.push(`${path_}: status ${r.res.status}, expected ${okStatus.join(' or ')}`);
    }),
  );
  const total = probes.length;
  const res = verdict('private-paths', problems.sort(), total, `${total} private paths answer ${mode === 'origin' ? '404' : '400, 403 or 404'}`);
  if (notes.length) res.detail += ` (${notes.join('; ')})`;
  return res;
}

async function checkSwJs({ f, repo, mods }) {
  const r = await f.get('/sw.js');
  if (!r.ok) return fail('sw-js', FAILED('/sw.js', r));
  const problems = [];
  if (r.res.status !== 200) problems.push(`status ${r.res.status}`);
  if (hv(r.res, 'content-type') !== 'text/javascript; charset=utf-8') problems.push(`Content-Type is ${show(hv(r.res, 'content-type'))}`);
  if (hv(r.res, 'cache-control') !== mods.headers.CACHE_DEFAULT) problems.push(`Cache-Control is ${show(hv(r.res, 'cache-control'))}`);
  if (hv(r.res, 'content-security-policy') !== undefined || hv(r.res, 'content-security-policy-report-only') !== undefined) problems.push('a CSP header is present');
  let want;
  let which;
  try {
    want = fs.readFileSync(path.join(repo, 'sw.js'));
    which = 'the repository\'s sw.js';
  } catch {
    want = Buffer.from(mods.tombstone.TOMBSTONE_JS, 'utf8');
    which = 'the built-in tombstone';
  }
  if (!r.res.body.equals(want)) problems.push(`the body is not ${which}`);
  return problems.length ? fail('sw-js', `/sw.js: ${problems.join('; ')}`) : pass('sw-js', `/sw.js is ${which}, no-cache, no CSP`);
}

// Cloudflare Web Analytics' automatic setup injects its beacon into every HTML page, and turning it off for one hostname is a
// paid feature. The owner accepted it on 2026-12-13 (docs/decisions.md): classic's CSP (script-src 'self') blocks the
// script, so it never loads and sends nothing; the cost is one CSP error in the console. In public mode the bytes check
// takes that one tag out of a served HTML document before comparing, and reports a warning, never a pass, when it did.
// The edge adds a line break with the tag (seen on the live hostname at the cutover: one byte more than the file once the
// tag alone was taken out), so each of three spellings is tried: the tag alone, the tag with the line break after it, and
// the line break before it with the tag. One of them must give the file byte for byte; nothing else is ever forgiven.
// The three are server/lib/swblock.mjs's: the service worker forgives the same ones (v1.7.1).
const CF_BEACON_FORMS = BEACON_FORMS.map((src) => new RegExp(src, 'g'));

/** The served HTML with every Cloudflare Web Analytics beacon tag removed (in each of the three spellings), and how many it removed. */
export function stripCfBeacon(buf) {
  const text = buf.toString('latin1');
  return CF_BEACON_FORMS.map((re) => {
    let n = 0;
    const out = text.replace(re, () => {
      n += 1;
      return '';
    });
    return { body: Buffer.from(out, 'latin1'), count: n };
  });
}

async function checkBytes({ files, f, mode }, repo) {
  const items = [{ p: '/', file: 'index.html' }, ...files.map((file) => ({ p: urlPathOf(file), file }))];
  const problems = [];
  const beaconed = [];
  await Promise.all(
    items.map(async ({ p, file }) => {
      const r = await f.get(p);
      if (!r.ok) return problems.push(FAILED(p, r));
      if (r.res.status !== 200) return problems.push(`${p}: status ${r.res.status}`);
      let disk;
      try {
        disk = fs.readFileSync(path.join(repo, ...file.split('/')));
      } catch {
        return problems.push(`${file}: cannot read the repository's file`);
      }
      const isHtml = /\.html$/i.test(file);
      let body = r.res.body;
      if (mode === 'public' && isHtml && !body.equals(disk)) {
        const forms = stripCfBeacon(body);
        const match = forms.find((x) => x.count > 0 && x.body.equals(disk));
        const first = forms.find((x) => x.count > 0);
        if (match || first) {
          beaconed.push(p);
          body = (match ?? first).body;
        }
      }
      if (!body.equals(disk)) problems.push(`${p}: ${diagnoseBytes(body, disk, { isHtml })}`);
    }),
  );
  const v = verdict('bytes', problems.sort(), items.length, `${items.length} paths are byte for byte the repository's files`);
  if (!v.ok || beaconed.length === 0) return v;
  return { id: 'bytes', ok: true, warn: true, detail: `${items.length} paths are byte for byte the repository's files once Cloudflare Web Analytics' beacon is taken out of ${beaconed.sort().join(' and ')} (accepted 2026-12-13: the CSP blocks it, one console error)` };
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * v1.7.1: would a browser's worker install what this server sends? The block of the served /sw.js (compiled as the classic
 * script it is, never run) must list exactly the repository's precacheFiles, and every entry, asked for as the worker asks
 * (`?b=<build>`), must be a 200 with the listed sha256. In public mode index.html is forgiven Cloudflare's beacon as the
 * worker forgives it, with a warning. Only the repository's own paths are asked for, never one that only the server names.
 */
async function checkPrecache({ mode, f, repo, files, mods }) {
  if (!files.includes('sw.js')) return pass('precache', 'the repository has no sw.js: nothing to check');
  const worker = await f.get('/sw.js');
  if (!worker.ok) return fail('precache', FAILED('/sw.js', worker));
  if (worker.res.status !== 200) return fail('precache', `/sw.js: status ${worker.res.status}`);
  const text = worker.res.body.toString('utf8');
  try {
    new vm.Script(text, { filename: 'sw.js' });
  } catch {
    return fail('precache', '/sw.js does not compile as a classic script');
  }
  const block = parseBlock(text);
  if (block.problem) return fail('precache', `/sw.js: ${block.problem}`);
  if (block.precache === null) return fail('precache', '/sw.js: the precache block is the placeholder (not stamped): no browser can install it');
  const { build, files: entries } = block.precache;
  if (entries.length === 0) return fail('precache', '/sw.js: the precache list is empty');
  const wanted = mods.allowlist.precacheFiles(repo);
  const listed = new Set(entries.map((e) => e.url));
  const problems = [];
  const missing = wanted.filter((file) => !listed.has(file));
  const extra = [...listed].filter((url) => !wanted.includes(url));
  if (missing.length) problems.push(`the list lacks ${missing.length} of the repository's files, the first ${missing[0]}`);
  if (extra.length) problems.push(`the list has ${extra.length} more than the repository ships`);
  if (listed.size !== entries.length) problems.push('the list names a file twice');
  let beaconed = false;
  await Promise.all(
    entries.filter((e) => wanted.includes(e.url)).map(async (entry) => {
      const p = `${urlPathOf(entry.url)}?b=${build}`;
      const r = await f.get(p);
      if (!r.ok) return problems.push(FAILED(entry.url, r));
      if (r.res.status !== 200) return problems.push(`${entry.url}: status ${r.res.status}`);
      if (sha256(r.res.body) === entry.sha256) return;
      if (mode === 'public' && entry.url === 'index.html' && stripCfBeacon(r.res.body).some((x) => x.count > 0 && sha256(x.body) === entry.sha256)) {
        beaconed = true;
        return;
      }
      problems.push(`${entry.url}: not the bytes of the list's sha256`);
    }),
  );
  const v = verdict('precache', problems.sort(), entries.length, `/sw.js lists the ${wanted.length} files of build ${build}, and each is delivered with its sha256`);
  if (!v.ok || !beaconed) return v;
  return { ...v, warn: true, detail: `${v.detail}, once Cloudflare Web Analytics' beacon is taken out of index.html (accepted 2026-12-13)` };
}

/** The path `switch-over` asks for: a file that never exists under /v1/, so the answer is the server's /v1/ page. */
export const V1_MISSING_PATH = '/v1/mp-check-host-missing';

/**
 * v1.3.9, the switch-over: the two answers that protect the way back. `/next.html` is a 308 to `/` (its query kept, no-cache so a
 * rollback to the preview shows again, no CSP of either kind), and a missing file under `/v1/` is the server's `/v1/` page
 * (`mods.v1page.V1_PAGE`, byte for byte, as the edge delivers it: in public mode the accepted Cloudflare beacon tag is taken out
 * first, as `bytes` does, and the result is a warning), with its text/html type, `no-cache` and the classic CSP, enforced.
 */
async function checkSwitchOver({ mode, f, mods }) {
  const problems = [];
  const redirect = async (p, location) => {
    const r = await f.get(p);
    if (!r.ok) return problems.push(FAILED(p, r));
    if (r.res.status !== 308) return problems.push(`${p}: status ${r.res.status}, expected 308`);
    if (hv(r.res, 'location') !== location) problems.push(`${p}: Location is ${show(hv(r.res, 'location'))}, expected ${location}`);
    if (hv(r.res, 'cache-control') !== mods.headers.CACHE_DEFAULT) problems.push(`${p}: Cache-Control is ${show(hv(r.res, 'cache-control'))}, expected ${mods.headers.CACHE_DEFAULT}`);
    if (hv(r.res, 'content-security-policy') !== undefined || hv(r.res, 'content-security-policy-report-only') !== undefined) problems.push(`${p}: a CSP header is present on the redirect`);
  };
  await redirect('/next.html', '/');
  await redirect('/next.html?v2', '/?v2');
  let beaconed = false;
  const r = await f.get(V1_MISSING_PATH);
  if (!r.ok) problems.push(FAILED(V1_MISSING_PATH, r));
  else {
    const p = V1_MISSING_PATH;
    if (r.res.status !== 404) problems.push(`${p}: status ${r.res.status}, expected 404`);
    if (!String(hv(r.res, 'content-type') ?? '').startsWith('text/html')) problems.push(`${p}: Content-Type is ${show(hv(r.res, 'content-type'))}, expected text/html`);
    if (hv(r.res, 'cache-control') !== mods.headers.CACHE_DEFAULT) problems.push(`${p}: Cache-Control is ${show(hv(r.res, 'cache-control'))}, expected ${mods.headers.CACHE_DEFAULT}`);
    const expected = mods.headers.cspHeaders('v1/index.html', 'text/html; charset=utf-8', { cspMode: 'enforce' })['Content-Security-Policy'];
    const why = judgeCsp({ enforced: hv(r.res, 'content-security-policy'), reportOnly: hv(r.res, 'content-security-policy-report-only'), expected });
    if (why) problems.push(`${p}: ${why}`);
    const want = Buffer.from(mods.v1page.V1_PAGE, 'utf8');
    let body = r.res.body;
    if (mode === 'public' && !body.equals(want)) {
      const forms = stripCfBeacon(body);
      const match = forms.find((x) => x.count > 0 && x.body.equals(want));
      if (match) {
        body = match.body;
        beaconed = true;
      }
    }
    if (!body.equals(want)) problems.push(`${p}: the body is not the server's /v1/ page (${diagnoseBytes(body, want, { isHtml: true })})`);
  }
  const v = verdict('switch-over', problems, 3, '/next.html answers 308 to / (query kept, no-cache, no CSP) and a missing file under /v1/ answers 404 with the server\'s /v1/ page, no-cache and the classic CSP');
  if (!v.ok || !beaconed) return v;
  return { ...v, warn: true, detail: `${v.detail}, once Cloudflare Web Analytics' beacon is taken out of the page (accepted 2026-12-13)` };
}

async function checkHealth({ f }) {
  const r = await f.get('/api/health');
  if (!r.ok) return fail('health', FAILED('/api/health', r));
  if (r.res.status !== 200) return fail('health', `/api/health: status ${r.res.status}`);
  if (!String(hv(r.res, 'content-type') ?? '').startsWith('application/json')) return fail('health', '/api/health: the Content-Type is not JSON');
  let body;
  try {
    body = JSON.parse(r.res.body.toString('utf8'));
  } catch {
    return fail('health', '/api/health: the body is not JSON');
  }
  if (body === null || typeof body !== 'object' || body.ok !== true) return fail('health', '/api/health: "ok" is not true');
  if (body.reminders === 'misconfigured') return fail('health', 'reminders: misconfigured (read the container\'s log for the missing setting)');
  if (body.reminders !== 'off' && body.reminders !== 'on') return fail('health', 'reminders: unexpected value');
  // Feedback (v1.9.1): the server names it only while it isn't off.
  if (body.feedback === 'misconfigured') return fail('health', 'feedback: misconfigured (read the container\'s log for the missing setting)');
  if (body.feedback !== undefined && body.feedback !== 'on') return fail('health', 'feedback: unexpected value');
  return pass('health', `ok, reminders ${body.reminders}${body.feedback === 'on' ? ', feedback on' : ''}`);
}

async function checkEtag({ files, f, mods }) {
  const vendor = files.find((file) => mods.headers.isVersionedVendorPath(file));
  const targets = ['/index.html', ...(vendor ? [urlPathOf(vendor)] : [])];
  const problems = [];
  for (const p of targets) {
    const first = await f.get(p);
    if (!first.ok) {
      problems.push(FAILED(p, first));
      continue;
    }
    const etag = hv(first.res, 'etag');
    if (!etag) {
      problems.push(`${p}: no ETag`);
      continue;
    }
    const second = await f.get(p, { headers: { 'if-none-match': etag } });
    if (!second.ok) problems.push(FAILED(p, second));
    else if (second.res.status !== 304) problems.push(`${p}: If-None-Match gave ${second.res.status}, expected 304`);
    else if (hv(second.res, 'cache-control') !== hv(first.res, 'cache-control')) problems.push(`${p}: the 304 has another Cache-Control`);
  }
  return verdict('etag', problems, targets.length, `${targets.length} paths have an ETag and answer 304 with the same Cache-Control`);
}

async function checkGzip({ files, f }) {
  const COMPRESSIBLE = /^(text\/(html|css|javascript|markdown)|application\/json|image\/svg\+xml)/;
  const seen = new Set();
  const picks = [];
  for (const file of ['index.html', ...files]) {
    const ext = path.extname(file).toLowerCase();
    if (seen.has(ext)) continue;
    const r = await f.get(urlPathOf(file));
    // Chosen by the Content-Type as served, so a wrong type is `content-type`'s finding alone, never also `gzip`'s.
    if (r.ok && r.res.status === 200 && r.res.body.length >= 1024 && COMPRESSIBLE.test(hv(r.res, 'content-type') ?? '')) {
      seen.add(ext);
      picks.push({ p: urlPathOf(file), identity: r.res.body });
    }
  }
  if (picks.length === 0) return fail('gzip', 'no compressible file of at least 1 KiB was found to test');
  const problems = [];
  for (const { p, identity } of picks) {
    const r = await f.get(p, { headers: { 'accept-encoding': 'gzip' } });
    if (!r.ok) problems.push(FAILED(p, r));
    else if (hv(r.res, 'content-encoding') !== 'gzip') problems.push(`${p}: no Content-Encoding: gzip`);
    else if (!/accept-encoding/i.test(hv(r.res, 'vary') ?? '')) problems.push(`${p}: no Vary: Accept-Encoding`);
    else {
      let plain;
      try {
        plain = zlib.gunzipSync(r.res.body);
      } catch {
        problems.push(`${p}: the gzip body does not decompress`);
        continue;
      }
      if (!plain.equals(identity)) problems.push(`${p}: the gunzipped body differs from the identity body`);
    }
  }
  return verdict('gzip', problems, picks.length, `${picks.length} files are served gzipped, with Vary, and decode to the identity body`);
}

async function checkHttpsRedirect({ base, f }) {
  const host = new URL(base).hostname;
  const httpBase = `http://${host}`;
  const problems = [];
  for (const p of ['/', '/index.html?x=1']) {
    const r = await f.get(p, { base: httpBase });
    if (!r.ok) problems.push(FAILED(`http ${p}`, r));
    else if (r.res.status !== 301) problems.push(`http ${p}: status ${r.res.status}, expected 301`);
    else if (hv(r.res, 'location') !== `https://${host}${p}`) problems.push(`http ${p}: the 301 does not go to the same host over https with the path and query kept`);
  }
  return verdict('https-redirect', problems, 2, 'http answers 301 to the same host over https, path and query kept');
}

async function checkCacheAsDelivered({ f, mods }) {
  const home = await f.get('/');
  if (!home.ok) return fail('cache-as-delivered', FAILED('/', home));
  const probes = ['/', '/index.html', ...probesFromHtml(home.res.body.toString('utf8'))];
  if (probes.length === 2) return fail('cache-as-delivered', 'no script or stylesheet was found in the delivered HTML to probe');
  const problems = [];
  // v1.3.9 (the switch-over): classic lives at /v1/ now, so its page and what it names (resolved against /v1/) are probed too,
  // without repeats; a /v1/ that can't be fetched, or that doesn't answer 200, is a problem.
  const v1 = await f.get('/v1/');
  if (!v1.ok) problems.push(FAILED('/v1/', v1));
  else if (v1.res.status !== 200) problems.push(`/v1/: status ${v1.res.status}, expected 200`);
  else for (const p of ['/v1/', ...probesFromHtml(v1.res.body.toString('utf8'), '/v1/')]) if (!probes.includes(p)) probes.push(p);
  const edge = new Set();
  for (const p of probes) {
    const r = await f.get(p);
    if (!r.ok) {
      problems.push(FAILED(p, r));
      continue;
    }
    const cf = hv(r.res, 'cf-cache-status');
    if (cf !== undefined) edge.add(show(cf));
    const pathname = p.split('?')[0];
    const expect = pathname === '/' ? mods.headers.CACHE_DEFAULT : expectedCacheControl(pathname.slice(1), mods.headers);
    const got = hv(r.res, 'cache-control');
    if (got !== expect) {
      const added = ADDED_AGE.test(got ?? '') && !ADDED_AGE.test(expect) ? ' (an added max-age or s-maxage)' : '';
      problems.push(`${p}: delivered Cache-Control is ${got === undefined ? 'missing' : show(got)}, expected ${expect}${added}`);
    }
  }
  const cf = edge.size ? `; cf-cache-status: ${[...edge].join(', ')}` : '';
  return verdict('cache-as-delivered', problems, probes.length, `${probes.length} paths are delivered with the server's Cache-Control${cf}`);
}

// What Cloudflare says it did (cf-cache-status): these answered from its copy, and these passed the request on without
// keeping anything. MISS, EXPIRED and REVALIDATED asked the server, but the edge keeps the path.
const EDGE_PATHS = ['/sw.js', '/version.json', '/'];
const EDGE_ANSWERED = new Set(['HIT', 'STALE', 'UPDATING']);
const EDGE_KEPT = new Set(['MISS', 'EXPIRED', 'REVALIDATED']);
const EDGE_PASSED = new Set(['BYPASS', 'DYNAMIC']);

/**
 * v1.7.1: an edge that answers /sw.js, /version.json or the page from its own copy holds every browser on an old build. Each
 * is asked for twice (the first request is what would fill the copy), at its own URL with nothing added.
 */
async function checkEdgeCache({ f, mods }) {
  const problems = new Set();
  const kept = new Map(); // path -> the status that says the edge keeps it
  const odd = new Map(); // path -> a status this check does not know
  for (const p of EDGE_PATHS) {
    for (const again of [1, 2]) {
      const r = await f.get(p, { again });
      if (!r.ok) {
        problems.add(FAILED(p, r));
        continue;
      }
      if (r.res.status !== 200) problems.add(`${p}: status ${r.res.status}`);
      const got = hv(r.res, 'cache-control');
      if (got !== mods.headers.CACHE_DEFAULT) problems.add(`${p}: Cache-Control is ${got === undefined ? 'missing' : show(got)}, expected ${mods.headers.CACHE_DEFAULT}`);
      const cf = hv(r.res, 'cf-cache-status');
      if (cf === undefined) continue;
      const word = String(cf).trim().toUpperCase();
      if (EDGE_ANSWERED.has(word)) problems.add(`${p}: cf-cache-status is ${show(word)}: the edge answered from its copy`);
      else if (EDGE_KEPT.has(word)) kept.set(p, show(word));
      else if (!EDGE_PASSED.has(word)) odd.set(p, show(word));
    }
  }
  const rule = 'the Cache Rule that bypasses the edge cache for HTML, sw.js and version.json';
  if (problems.size) return fail('edge-cache', `${[...problems].slice(0, 3).join('; ')}${problems.size > 3 ? `; and ${problems.size - 3} more` : ''} (see ${rule})`);
  const listOf = (m) => [...m].map(([p, word]) => `${p} (${word})`).join(', ');
  if (kept.size) return { id: 'edge-cache', ok: true, warn: true, detail: `the edge stores ${listOf(kept)}: ${rule} does not match ${kept.size === 1 ? 'it' : 'them'}` };
  if (odd.size) return { id: 'edge-cache', ok: true, warn: true, detail: `an unknown cf-cache-status for ${listOf(odd)}: check ${rule}` };
  return pass('edge-cache', `${EDGE_PATHS.join(', ')} come from the server: no edge copy, Cache-Control ${mods.headers.CACHE_DEFAULT}`);
}

const CHECKS = {
  'content-type': checkContentType,
  'cache-control': checkCacheControl,
  'security-headers': checkSecurityHeaders,
  hsts: checkHsts,
  csp: checkCsp,
  'private-paths': checkPrivatePaths,
  'sw-js': checkSwJs,
  precache: checkPrecache,
  bytes: (ctx) => checkBytes(ctx, ctx.repo),
  'switch-over': checkSwitchOver,
  health: checkHealth,
  etag: checkEtag,
  gzip: checkGzip,
  'https-redirect': checkHttpsRedirect,
  'cache-as-delivered': checkCacheAsDelivered,
  'edge-cache': checkEdgeCache,
};

/** Import the repository's own server modules by file URL (never printing the absolute path of a failure). */
export async function loadRepoModules(repo) {
  const out = {};
  for (const name of ['headers', 'allowlist', 'mime', 'tombstone', 'v1page']) {
    const rel = `server/lib/${name}.mjs`;
    try {
      out[name] = await import(pathToFileURL(path.join(repo, rel)).href);
    } catch (err) {
      throw new ToolError(`cannot load ${rel} of the repository given by --repo (${errLabel(err)}): is it the repository folder?`);
    }
  }
  return out;
}

/**
 * Run every check of a mode. `mode` is 'origin' or 'public'; `base` is the origin of the URL (`https://host` or
 * `http://127.0.0.1:port`); `transport` defaults to node:http(s); `ids` (tests only) replaces the mode's list of checks. Returns [{ id, ok, detail }]. In public mode a Cloudflare
 * challenge page (403 text/html on `/`, or cf-mitigated: challenge) is the one failure `challenge`, and no other check runs; a request
 * for `/` that fails (TLS, DNS, refused, timed out) is the one failure `reachable`, with its error code, and no other check runs.
 */
export async function runChecks({ mode, base, repo, transport = httpTransport, modules, ids: only = null }) {
  const ctx = await makeContext({ mode, base, repo, transport, modules });
  const results = [];
  if (mode === 'public') {
    const host = new URL(base).hostname;
    if (isIpLiteral(host)) results.push({ id: 'public-host', ok: true, warn: true, detail: 'an IP literal: the certificate and the edge are not what a hostname gets; use the hostname' });
    const home = await ctx.f.get('/');
    // A request that failed (TLS, DNS, refused, timed out) is not a challenge: it is its own id, `reachable`, and the run stops,
    // since every other check would meet the same error (FX-5). Only a response that looks like a challenge is `challenge`.
    if (!home.ok) return [...results, fail('reachable', FAILED('/', home))];
    const type = String(hv(home.res, 'content-type') ?? '');
    if (isChallenge(home.res) || (home.res.status === 403 && type.startsWith('text/html'))) {
      return [...results, fail('challenge', 'challenged by the edge: a bot or WAF challenge answers the check, so nothing else was judged')];
    }
  }
  // `security-headers` judges Clear-Site-Data and X-MP-Root on every response fetched, so it runs last; it keeps its place in the list.
  // `only` (the unit tests' way to run a check that is registered but not yet in a mode's list: v1.3.9's `switch-over`) names the checks to run.
  const ids = only ?? (mode === 'origin' ? ORIGIN_IDS : PUBLIC_IDS);
  for (const id of ids) if (!Object.hasOwn(CHECKS, id)) throw new ToolError(`unknown check ${show(id)}`);
  const byId = new Map();
  for (const id of ids) if (id !== 'security-headers') byId.set(id, await CHECKS[id](ctx));
  byId.set('security-headers', await CHECKS['security-headers'](ctx));
  for (const id of ids) results.push(byId.get(id));
  return results;
}

// ---------------------------------------------------------------------------------------------------------------------
// The command line

export function formatResult(r) {
  return `${r.ok ? (r.warn ? 'warn' : 'ok') : 'FAIL'} ${r.id} ${r.detail}`;
}

/** Run the tool. Returns the exit code. `deps`: { out(line), err(line), transport, cwd }. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? ((line) => process.stdout.write(`${line}\n`));
  const err = deps.err ?? ((line) => process.stderr.write(`${line}\n`));
  try {
    const o = parseArgs(argv, { cwd: deps.cwd ?? process.cwd() });
    if (o.help) {
      out(USAGE);
      out('  --origin  check the server itself (an http or https URL with no path); --public  check the site through Cloudflare (https, host only)');
      out('  --repo    the repository folder to compare with (default: the current folder); --json  print [{ id, ok, detail }]');
      out('  exit: 0 every check passed, 1 a check failed, 2 a usage error or the tool could not run');
      return 0;
    }
    const results = await runChecks({ mode: o.mode, base: o.base, repo: o.repo, transport: deps.transport });
    const failed = results.filter((r) => !r.ok).length;
    const warned = results.filter((r) => r.ok && r.warn).length;
    if (o.json) out(JSON.stringify(results.map(({ id, ok, detail, warn }) => ({ id, ok, detail, ...(warn ? { warn: true } : {}) }))));
    else {
      for (const r of results) out(formatResult(r));
      out(`check-host ${o.mode} ${o.base}: ${results.length} checks, ${failed} failed, ${warned} warnings`);
    }
    return failed ? 1 : 0;
  } catch (e) {
    if (e instanceof ToolError) {
      err(`check-host: ${e.message}`);
      err(USAGE);
      return 2;
    }
    err(`check-host: could not run (${errLabel(e)})`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
