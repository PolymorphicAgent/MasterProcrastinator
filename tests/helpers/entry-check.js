// The entry check's pure part (v1.3.0): given the URLs a test's pages navigated to, which classic entry document did it
// load, and was it its own base? `characterize.js` (e2e, Playwright) collects the navigations and calls `entryProblems`;
// this file has no Playwright import, so `tests/unit/entry-check.test.js` loads it. A forgotten `base` in a navigation helper
// would run the root twice and let the /v1/ run prove nothing: this is what fails that test, by name.
// A message names a pathname only: never a query, a hash or page content.

import { CLASSIC_DIR, V1_DIR } from './paths.js';
import { CLASSIC_URL, V1_URL } from './urls.js';

/** The pathnames that are a classic entry document: `u` and `u + 'index.html'` for each `u` of `urls` (a Set). */
export function classicEntries(urls) {
  const out = new Set();
  for (const u of urls) {
    out.add(u);
    out.add(`${u}index.html`);
  }
  return out;
}

/** The folder (relative to the repository) of the classic at `base`: V1_DIR for V1_URL, CLASSIC_DIR for CLASSIC_URL. */
export function classicDirOf(base) {
  if (base === V1_URL) return V1_DIR; // first: after the switch-over both URLs are '/v1/' and both give 'v1'
  if (base === CLASSIC_URL) return CLASSIC_DIR;
  throw new TypeError('classicDirOf: base must be CLASSIC_URL or V1_URL');
}

/**
 * The problems of one test's navigations (absolute URL strings), as an array of strings (empty: fine).
 * A URL that is not http(s), or is of another origin than `origin`, is ignored. Of the others, those whose pathname is a
 * classic entry document (`urls`' entries, with and without index.html) are judged: one that is not `base` or
 * `base + 'index.html'` is a problem, and if none is at `base` the test never loaded classic there.
 */
export function entryProblems(navigations, base, origin, urls = [CLASSIC_URL, V1_URL]) {
  const entries = classicEntries(urls);
  const own = new Set([base, `${base}index.html`]);
  const problems = [];
  let atBase = false;
  for (const raw of navigations) {
    let url;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== origin) continue;
    if (!entries.has(url.pathname)) continue;
    if (own.has(url.pathname)) atBase = true;
    else problems.push(`loaded classic at ${url.pathname}, not at ${base}`);
  }
  if (!atBase) problems.push(`never loaded classic at ${base}`);
  return problems;
}
