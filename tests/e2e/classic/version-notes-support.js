// The version notes in tests (v1.1.4, B4 and B17). Not a spec.
// `VERSION` is 1.0 until v1.1.6, and version-readmes/ holds no 1.0.md, so a test that reaches the notes routes
// **/version-readmes/<major>.<minor>.md of classic's VERSION (classicVersion()) to a short stub body, which a 404's console error
// would otherwise fail through the guard. The route answers every request for that path and records its URL.

import { classicVersion } from '../../helpers/classic-version.js';

/** The notes' file name for the current VERSION, e.g. `1.0.md`. */
export const notesFile = () => { const v = classicVersion(); return `${v.major}.${v.minor}.md`; };
/** The notes' title as the dialog shows it: the path as fetched (relative to the site root). */
export const notesPath = () => `version-readmes/${notesFile()}`;

/** Route the current version's notes to a stub body. Returns the list of URLs requested. */
export async function stubVersionNotes(page, body = '# Stub notes\n\nA short stub for the tests.') {
  const requests = [];
  await page.route(`**/version-readmes/${notesFile()}`, (route) => {
    requests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/markdown', body });
  });
  return requests;
}
