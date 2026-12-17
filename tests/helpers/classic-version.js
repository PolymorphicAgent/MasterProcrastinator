// Classic's VERSION (js/globals.js), for seeds that mean "a known user, no version notes". A literal {major: 1, minor: 0, ver: 1}
// would open the notes dialog in every test as soon as a release bumps VERSION (v1.1.6 does).
//
//   await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: classicVersion() } });
//   await seed(page, { local: { ...KNOWN_USER } });                 // the same two keys
//   const fx = withCurrentVersion(JSON.parse(fs.readFileSync(...)));    // a fixture's `lastLoadedVersion` marks a known user
//
// Tests of the notes logic itself (look-about.spec.js) seed explicit versions instead.

import fs from 'node:fs';
import { CLASSIC_DIR, classicPathIn } from './paths.js';

// One cached VERSION per classic folder (CLASSIC_DIRS): a single cache would give every later call the first folder's value.
const cache = new Map();

/** The VERSION object of the js/globals.js of classic's folder `dir` (CLASSIC_DIR by default), e.g. { major: 1, minor: 0, ver: 1 } (a fresh copy each call). */
export function classicVersion(dir = CLASSIC_DIR) {
  if (!cache.has(dir)) {
    const src = fs.readFileSync(classicPathIn(dir, 'js', 'globals.js'), 'utf8');
    const m = /\bconst\s+VERSION\s*=\s*(\{[^}]*\})/.exec(src);
    if (!m) throw new Error('classic-version: no `const VERSION = {...}` in js/globals.js');
    cache.set(dir, JSON.parse(JSON.stringify(new Function(`return (${m[0].slice(m[0].indexOf('{'))});`)())));
  }
  return { ...cache.get(dir) };
}

/** `local` entries of a known user at classic's current version: no About dialog, no version notes. */
export function knownUser(extra = {}) {
  return { noFirstVisit: 'true', lastLoadedVersion: classicVersion(), ...extra };
}

/**
 * A fixture ({ local, files, ... }) whose `local.lastLoadedVersion` was written as "known user" when VERSION was 1.0: the
 * same fixture with the current VERSION in its place. A fixture without that key (a first visit, a legacy user with no
 * `lastLoadedVersion`) is returned as it is.
 */
export function withCurrentVersion(fx) {
  if (!fx || typeof fx !== 'object' || !fx.local || !('lastLoadedVersion' in fx.local)) return fx;
  return { ...fx, local: { ...fx.local, lastLoadedVersion: classicVersion() } };
}
