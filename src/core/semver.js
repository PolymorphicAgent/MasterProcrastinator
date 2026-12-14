// src/core/semver.js (v1.2.1, roadmap §2.7): numeric version comparison by SemVer 2.0.0.
//
// What it is: `parseVersion` (a string to a frozen { major, minor, patch, prerelease, build }, or null), `isVersion`,
// and `compareVersions` (-1, 0, 1 by SemVer precedence; a string that isn't a version is a TypeError). Strict: no `v`
// prefix, no spaces, no leading zeros in a number. `prerelease` and `build` are frozen arrays of identifiers (a numeric
// prerelease identifier is a number; both are empty arrays when absent); the build is kept and ignored. Every number,
// the numeric prerelease identifiers included, must be a safe integer, else the text is not a version.
//
// What it must never do: compare numbers as strings (1.10.0 is above 1.9.4), read classic's { major, minor, ver }
// (the switch-over's), touch the DOM or storage, log.

const ID = '(?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*)';
const VERSION_RE = new RegExp(
  '^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)' +
  `(?:-(${ID}(?:\\.${ID})*))?` +
  '(?:\\+([0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*))?$',
);

/** The version in `text`, or null for anything that isn't a SemVer 2.0.0 version string. */
export function parseVersion(text) {
  if (typeof text !== 'string') return null;
  const m = VERSION_RE.exec(text);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (![major, minor, patch].every(Number.isSafeInteger)) return null;
  const prerelease = [];
  if (m[4] !== undefined) {
    for (const part of m[4].split('.')) {
      if (/^\d+$/.test(part)) {
        const n = Number(part);
        if (!Number.isSafeInteger(n)) return null;
        prerelease.push(n);
      } else {
        prerelease.push(part);
      }
    }
  }
  const build = m[5] === undefined ? [] : m[5].split('.');
  return Object.freeze({ major, minor, patch, prerelease: Object.freeze(prerelease), build: Object.freeze(build) });
}

export function isVersion(text) {
  return parseVersion(text) !== null;
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function comparePrerelease(a, b) {
  // a version with no prerelease is above the same version with one
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    const xn = typeof x === 'number';
    const yn = typeof y === 'number';
    if (xn && yn) return cmp(x, y);
    if (xn) return -1; // numeric below alphanumeric
    if (yn) return 1;
    return cmp(x, y); // alphanumeric by code unit
  }
  return cmp(a.length, b.length); // a longer list is higher when the rest are equal
}

/** -1, 0 or 1 by SemVer precedence (the build is ignored). A string that isn't a version is a TypeError. */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  if (x === null) throw new TypeError('compareVersions: a is not a version');
  const y = parseVersion(b);
  if (y === null) throw new TypeError('compareVersions: b is not a version');
  return cmp(x.major, y.major) || cmp(x.minor, y.minor) || cmp(x.patch, y.patch) || comparePrerelease(x.prerelease, y.prerelease);
}
