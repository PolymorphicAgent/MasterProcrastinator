// What a document says to run must exist (v1.1.6, items 12 and 16): its `npm run <name>` is a package.json script, and the
// repository files it names are there. Pure functions over text, used by tests/unit/docs-commands.test.js.
//
//   npmRunNames(text)     -> ['doctor', 'test:unit', ...]      every `npm run <name>` (and `npm.cmd run <name>`)
//   repoPathsIn(text)     -> ['tools/doctor.mjs', ...]         the file or folder paths it names under a repository folder
//   staleMarkers(text)    -> [matched strings]                 "from v1.1.5", "(From v1.1.6)", "until it exists", ...

/** The top-level folders whose files a document may name. */
const FOLDERS = ['tools', 'tests', 'docs', 'deploy', 'server', 'vendor', 'version-readmes', 'proposals', 'js', 'css', 'img'];

/** A version marker that goes stale the day that version merges: "from v1.1.5", "(From v1.1.6)", "until v1.1.5", "until it exists". */
const MARKER = /\b(?:from|until) v1\.1\.[56]\b|until it exists/gi;

export function staleMarkers(text) {
  return [...text.matchAll(MARKER)].map((m) => m[0]);
}

export function npmRunNames(text) {
  return [...text.matchAll(/\bnpm(?:\.cmd)? run ([A-Za-z0-9:_-]+)/g)].map((m) => m[1]);
}

/**
 * Paths such as `tools/doctor.mjs` or `docs/agents/new-machine.md` (a name with an extension, or a folder ending in a slash),
 * wherever they appear. A path with a placeholder or a wildcard (`<dir>`, `*`, `{x}`, `$`) and a URL's path are left out.
 */
export function repoPathsIn(text) {
  const re = new RegExp(`(?<![A-Za-z0-9_@./:<-])((?:${FOLDERS.join('|')})/[A-Za-z0-9_@.~-]+(?:/[A-Za-z0-9_@.~-]+)*(?:\\.[A-Za-z0-9]+|/))(?![A-Za-z0-9_@/<*{$])`, 'g');
  const seen = new Set();
  for (const m of text.matchAll(re)) {
    // `docs/machine-move` has no extension and no slash: a branch name, not a path; the pattern needs one or the other.
    seen.add(m[1]);
  }
  return [...seen];
}

/**
 * The problems of one document: [{ what, detail }]. `scripts` is package.json's `scripts` object, `exists(path)` says whether a
 * repository path is there (git's list, or the file system).
 */
export function commandProblems(text, { scripts, exists }) {
  const problems = [];
  for (const name of new Set(npmRunNames(text))) {
    if (!Object.hasOwn(scripts, name)) problems.push({ what: 'npm run', detail: `${name} is not a package.json script` });
  }
  for (const p of repoPathsIn(text)) {
    if (!exists(p)) problems.push({ what: 'path', detail: `${p} does not exist` });
  }
  for (const marker of staleMarkers(text)) problems.push({ what: 'marker', detail: marker });
  return problems;
}
