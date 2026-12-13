// What must not be in a tracked file (v1.1.6, item 11): a machine path, a user name, an e-mail address. The repository is
// pushed to GitHub. Every pattern is built from pieces, so this file (and the test that uses it) holds none of what it looks
// for and passes its own scan.
//
//   findings(text) -> [{ kind, text, index, line }]     the matches of one file's text, in order
//
// Kinds: home (a Unix home folder with a real name), windows-user (a drive path through the users folder), app-data (the
// Windows application-data folder and the percent variables that name it or the user profile), email.

const U = 'Us' + 'ers';
const HOME = 'ho' + 'me';
const APP = 'App' + 'Data';

/**
 * `/<home>/<name>` or `/<U>/<name>`, with or without a slash after the name (FX-7): a name that is no placeholder (`<you>`,
 * `$USER`, `{name}`, `%x%`) and no empty segment, and that ends where a name ends (end of text, a slash, a space, a quote,
 * a backtick, punctuation), so `cd /<home>/alice`, `HOME=/<home>/alice` and `"/<home>/alice"` are all found.
 */
const HOME_FOLDER = new RegExp(`/(?:${HOME}|${U})/(?![<$%{.])[A-Za-z0-9_][A-Za-z0-9._-]*(?![A-Za-z0-9._-])`, 'g');

/** A drive letter, a colon, one or two backslashes or a slash, and the users folder. */
const WINDOWS_USER = new RegExp(`(?<![A-Za-z0-9])[A-Za-z]:(?:\\\\{1,2}|/)${U}(?![A-Za-z0-9])`, 'gi');

/** The application-data folder by name (so it covers the environment variable for local data too), and the percent variables for local and roaming data and the user profile. */
const APP_DATA = new RegExp(`${APP}|%(?:LOCAL${APP}|${APP}|${U.slice(0, 4).toUpperCase()}PROFILE)%`, 'gi');

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

/** Is this address at a reserved example host (never a real person)? */
export function isExampleHost(host) {
  const h = host.toLowerCase();
  return h === 'example.com' || h.endsWith('.example.com') || h.endsWith('.example') || h.endsWith('.test');
}

/** Is the match the user-and-password part of a URL (`scheme://user:secret@host`)? `before` is the line's text before it. */
export function isUrlUserinfo(before) {
  return /:\/\/[^\s/@]*$/.test(before);
}

const lineStarts = (text) => {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
};

/** Every machine path, application-data spelling and e-mail address in `text`. */
export function findings(text) {
  const out = [];
  const starts = lineStarts(text);
  const lineOf = (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const add = (kind, re) => {
    for (const m of text.matchAll(re)) out.push({ kind, text: m[0], index: m.index, line: lineOf(m.index) });
  };
  add('home', HOME_FOLDER);
  add('windows-user', WINDOWS_USER);
  // `c:/<U>/name` is one Windows user path: its tail also fits HOME_FOLDER now that no trailing slash is needed (FX-7).
  const winSpans = [...text.matchAll(WINDOWS_USER)].map((m) => [m.index, m.index + m[0].length]);
  for (let i = out.length - 1; i >= 0; i--) if (out[i].kind === 'home' && winSpans.some(([a, b]) => out[i].index >= a && out[i].index < b)) out.splice(i, 1);
  add('app-data', APP_DATA);
  for (const m of text.matchAll(EMAIL)) {
    const host = m[0].slice(m[0].lastIndexOf('@') + 1);
    const before = text.slice(text.lastIndexOf('\n', m.index) + 1, m.index);
    if (isExampleHost(host) || isUrlUserinfo(before)) continue;
    out.push({ kind: 'email', text: m[0], index: m.index, line: lineOf(m.index) });
  }
  return out.sort((a, b) => a.index - b.index);
}
