// Entry URLs. Every `page.goto` in a spec takes its URL from here (a unit test greps for violations), so that the
// switch-over to the new app only edits this file (roadmap §6). Later versions add V1_URL, CHARACTERIZATION_URLS,
// PREVIEW_URL and REAL_URL.

/** Classic: the root until the switch-over. */
export const CLASSIC_URL = '/';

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
