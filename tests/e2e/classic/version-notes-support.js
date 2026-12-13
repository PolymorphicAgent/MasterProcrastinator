// The version notes in tests (v1.1.4, B4 and B17; v1.1.6 ships the real file). Not a spec.
// Classic's VERSION is 1.1 and `version-readmes/1.1.md` exists, so a test that reaches the notes fetches the real file. It
// watches the request instead of answering it: `watchVersionNotes` records every request for `version-readmes/<major>.<minor>.md`
// of classic's VERSION (classicVersion()) and lets it through. A test of the notes' error path routes its own failure
// (look-about.spec.js does); none of the tests here does.

import { classicVersion } from '../../helpers/classic-version.js';

/** The notes' file name for the current VERSION, e.g. `1.1.md`. */
export const notesFile = () => { const v = classicVersion(); return `${v.major}.${v.minor}.md`; };
/** The notes' title as the dialog shows it: the path as fetched (relative to the site root). */
export const notesPath = () => `version-readmes/${notesFile()}`;
/** The first heading of the shipped notes, as the dialog renders it (`# Version 1.1`). */
export const notesHeading = () => { const v = classicVersion(); return `Version ${v.major}.${v.minor}`; };

/** Record the requests for the current version's notes and let them through. Returns the list of URLs requested. */
export async function watchVersionNotes(page) {
  const requests = [];
  await page.route(`**/version-readmes/${notesFile()}`, (route) => {
    requests.push(route.request().url());
    return route.continue();
  });
  return requests;
}
