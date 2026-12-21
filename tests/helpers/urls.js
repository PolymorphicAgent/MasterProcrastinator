// Entry URLs. Every `page.goto` in a spec takes its URL from here (a unit test greps for violations), so that a move of the
// pages only edits this file (roadmap §6). v1.3.0 added V1_URL and CHARACTERIZATION_URLS; v1.3.1 added the preview's entry URL and REAL_URL;
// the switch-over (v1.3.9) made classic `/v1/`, the new app `/` and retired the preview's. A characterized spec gets its base
// (an entry of CHARACTERIZATION_URLS) from `characterize()` (characterize.js), not from this file.

/** Classic: it lives at `/v1/` since the switch-over (v1.3.9). */
export const CLASSIC_URL = '/v1/';

/** Classic's folder, the same page as `CLASSIC_URL` (kept as its own name for the specs that name the snapshot). */
export const V1_URL = '/v1/';

/** The URLs the characterization run covers, one run each: classic at `/v1/` only. */
export const CHARACTERIZATION_URLS = Object.freeze([V1_URL]);

/**
 * A URL inside classic's folder, for a test that requests classic's files over HTTP: classicUrl('js/app.js'), classicUrl('css/').
 * `base` is CLASSIC_URL (the default) or V1_URL, the same value:
 * classicUrl('js/app.js') is '/v1/js/app.js'. Any other base is a TypeError.
 */
export function classicUrl(rel = '', base = CLASSIC_URL) {
  if (base !== CLASSIC_URL && base !== V1_URL) throw new TypeError('classicUrl: base must be CLASSIC_URL or V1_URL');
  return `${base.replace(/\/?$/, '/')}${String(rel).replace(/^\//, '')}`;
}

/** The new app, in real mode: the root page since the switch-over (v1.3.9). */
export const REAL_URL = '/';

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
