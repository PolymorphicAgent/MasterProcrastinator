// The response header set (roadmap §3). Defined once, used by every response mp-server sends.
//
// The CSP part is ON from v1.1.1 (classic has no inline handler and loads only local files). Dev mode sends it too, so
// every e2e test runs under the production policy. CSP_ENABLED stays as a switch: flipping it off is a deliberate edit.

export const CSP_ENABLED = true;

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
 * Which CSP a document gets: 'classic', 'newapp', or null (none).
 * `pathname` should be the path of the file that was served (the server passes the resolved file's path relative to the
 * root), not the spelling of the request: the match ignores case because Windows and macOS file systems do.
 * `isRefCopy` is a /__dev/ref/ copy of an old commit: those run as they did live, without a CSP.
 */
export function cspKindFor(pathname, { isRefCopy = false } = {}) {
  if (isRefCopy) return null;
  return /(^|\/)next\.html$/.test(String(pathname).toLowerCase()) ? 'newapp' : 'classic';
}

/** The CSP value for a kind, or undefined while CSP_ENABLED is false (or for no kind). */
export function cspFor(kind) {
  if (!CSP_ENABLED || !kind) return undefined;
  return kind === 'newapp' ? NEWAPP_CSP : CLASSIC_CSP;
}
