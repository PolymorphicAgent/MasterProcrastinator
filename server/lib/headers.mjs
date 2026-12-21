// The response header set (roadmap §3). Defined once, used by every response mp-server sends.
//
// The CSP part is ON from v1.1.1 (classic has no inline handler and loads only local files). Dev mode sends it too, so
// every e2e test runs under the production policy. CSP_ENABLED stays as a switch: flipping it off is a deliberate edit.
//
// Everything here is pure (no I/O, no state), so v1.1.6's check-host compares the same text the server sends.

export const CSP_ENABLED = true;

/** Cache-Control of every response, errors and redirects included, unless a rule below says otherwise. */
export const CACHE_DEFAULT = 'no-cache';
/** Cache-Control of a versioned vendor/ file: see isVersionedVendorPath and static.mjs. */
export const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';
/** Cache-Control of the server's own answers under /api/. */
export const CACHE_API = 'no-store';

const VERSION_SEGMENT = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]*)?$/;
const DATED_SEGMENT = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Is this root-relative path (separators "/", no query) a file under a versioned vendor/ folder, so that a changed file
 * always gets a new path? True for vendor/<name>/<x.y.z...>/<something> and vendor/@<scope>/<name>/<x.y.z...>/<something>
 * (a semver, with a prerelease or build suffix allowed), and for vendor/fonts/<YYYY-MM-DD>/<something>. Not for the folders
 * themselves, vendor/MANIFEST.json, an unversioned package folder, or any other spelling of vendor (the match is exact and
 * case-sensitive: an odd case just gets CACHE_DEFAULT). The query never reaches this function: classic's "?v=1.0" changes
 * the browser's cache key, not the server's answer.
 */
export function isVersionedVendorPath(relPath) {
  if (typeof relPath !== 'string') return false;
  const parts = relPath.split('/');
  if (parts[0] !== 'vendor' || parts.some((p) => p === '')) return false;
  if (parts[1]?.startsWith('@')) return parts.length >= 5 && VERSION_SEGMENT.test(parts[3]);
  if (parts.length < 4) return false;
  return VERSION_SEGMENT.test(parts[2]) || (parts[1] === 'fonts' && DATED_SEGMENT.test(parts[2]));
}

/** CSP_MODE: the Content-Security-Policy header (the default), or the same policy as Report-Only (the emergency switch). */
export const CSP_MODES = Object.freeze(['enforce', 'report-only']);

/**
 * Read a CSP_MODE value. Unset (absent or empty, as compose interpolation and .env files give) means 'enforce'; any other
 * value that is not in CSP_MODES (case-sensitive) is refused. Returns { ok: true, mode } or { ok: false, usage }.
 */
export function parseCspMode(value) {
  if (value === undefined || value === null || value === '') return { ok: true, mode: 'enforce' };
  if (CSP_MODES.includes(value)) return { ok: true, mode: value };
  return { ok: false, usage: `invalid CSP_MODE ${JSON.stringify(String(value))}: the valid values are ${CSP_MODES.join(' and ')} (or leave it unset)` };
}

const COMMON = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

/** Classic documents (the root until the switch-over, and /v1/). */
export const CLASSIC_CSP = COMMON;

/** New-app documents. */
export const NEWAPP_CSP = `${COMMON}; worker-src 'self'; manifest-src 'self'; require-trusted-types-for 'script'; trusted-types mp-md mp-sw`;

export const PERMISSIONS_POLICY = [
  'accelerometer', 'autoplay', 'bluetooth', 'camera', 'display-capture', 'geolocation', 'gyroscope', 'hid',
  'magnetometer', 'microphone', 'midi', 'payment', 'serial', 'usb', 'xr-spatial-tracking',
].map((f) => `${f}=()`).join(', ');

/** Headers for every response. `production` is true unless the server runs with --dev. */
export function securityHeaders({ production }) {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': PERMISSIONS_POLICY,
  };
  if (production) h['Strict-Transport-Security'] = 'max-age=31536000';
  // Never send Clear-Site-Data with "storage", "cookies" or "*": it would delete everyone's tasks.
  return h;
}

/**
 * Which CSP a document gets: 'classic', 'newapp', or null (none). The new app's one document is the root page: the served
 * path, lower-cased and with one leading "/" dropped, equals `index.html` (v1.3.9; the match ignores case because Windows and
 * macOS file systems do). Every other HTML file is classic's: `v1/index.html`, `sub/index.html`, `next.html` and `real.html`
 * at any depth. There is no `(^|/)` prefix on purpose: it would give /v1/ the Trusted Types policy and break classic's
 * `innerHTML` sinks.
 * `pathname` should be the path of the file that was served (the server passes the resolved file's path relative to the
 * root), not the spelling of the request.
 * `isRefCopy` is a /__dev/ref/ copy of an old commit: those run as they did live, without a CSP.
 */
export function cspKindFor(pathname, { isRefCopy = false } = {}) {
  if (isRefCopy) return null;
  return String(pathname).toLowerCase().replace(/^\//, '') === 'index.html' ? 'newapp' : 'classic';
}

/** The CSP value for a kind, or undefined while CSP_ENABLED is false (or for no kind). */
export function cspFor(kind) {
  if (!CSP_ENABLED || !kind) return undefined;
  return kind === 'newapp' ? NEWAPP_CSP : CLASSIC_CSP;
}

/**
 * The CSP header of a document, as an object to spread into a response's headers ({} when there is none): only a text/html
 * `mime` gets one, chosen from `pathname` (the served file's canonical path, see cspKindFor). `cspMode` 'report-only' sends
 * the same policy string in Content-Security-Policy-Report-Only and no enforced header; there is no report-uri or
 * report-to (no endpoint, and connect-src is 'self').
 */
export function cspHeaders(pathname, mime, { isRefCopy = false, cspMode = 'enforce' } = {}) {
  if (!String(mime).startsWith('text/html')) return {};
  const csp = cspFor(cspKindFor(pathname, { isRefCopy }));
  if (!csp) return {};
  return { [cspMode === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy']: csp };
}
