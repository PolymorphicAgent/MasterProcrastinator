// Entry URLs. Every `page.goto` in a spec takes its URL from here (a unit test greps for violations), so that the
// switch-over to the new app only edits this file (roadmap §6). v1.3.0 added V1_URL and CHARACTERIZATION_URLS; v1.3.1 adds
// PREVIEW_URL and REAL_URL. A characterized spec gets its base (an entry of CHARACTERIZATION_URLS) from `characterize()`
// (characterize.js), not from this file.

/** Classic: the root until the switch-over. */
export const CLASSIC_URL = '/';

/** Classic's snapshot, from v1.3.0; the switch-over makes `CLASSIC_URL` equal to it. */
export const V1_URL = '/v1/';

/** The URLs the characterization run covers, one run each; the switch-over makes it `[V1_URL]`. */
export const CHARACTERIZATION_URLS = Object.freeze([CLASSIC_URL, V1_URL]);

/**
 * A URL inside classic's folder, for a test that requests classic's files over HTTP: classicUrl('js/app.js'), classicUrl('css/').
 * `base` is CLASSIC_URL (the default, so it moves to /v1/ at the switch-over together with it) or V1_URL:
 * classicUrl('js/app.js', V1_URL) is '/v1/js/app.js'. Any other base is a TypeError.
 */
export function classicUrl(rel = '', base = CLASSIC_URL) {
  if (base !== CLASSIC_URL && base !== V1_URL) throw new TypeError('classicUrl: base must be CLASSIC_URL or V1_URL');
  return `${base.replace(/\/?$/, '/')}${String(rel).replace(/^\//, '')}`;
}

/** The new app in preview mode (v1.3.1 until the switch-over, which retires it). */
export const PREVIEW_URL = '/next.html';

/** The new app in real mode, dev-only (v1.3.1); the switch-over makes it `'/'`. */
export const REAL_URL = '/real.html';

/** A blank same-origin page that `seed()` (seed.js) serves through page.route, so storage can be seeded before the app boots. */
export const SEED_URL = '/__mp_seed__';

/** Add a query to an entry URL: withQuery(CLASSIC_URL, { a: 1 }) or withQuery(CLASSIC_URL, 'a=1'). */
export function withQuery(url, query) {
  const q = typeof query === 'string' ? query.replace(/^\?/, '') : new URLSearchParams(query).toString();
  if (!q) return url;
  const hash = url.indexOf('#');
  const base = hash === -1 ? url : url.slice(0, hash);
  const tail = hash === -1 ? '' : url.slice(hash);
  return `${base}${base.includes('?') ? '&' : '?'}${q}${tail}`;
}

/** Add a hash to an entry URL. */
export function withHash(url, hash) {
  return `${url.split('#')[0]}#${String(hash).replace(/^#/, '')}`;
}
