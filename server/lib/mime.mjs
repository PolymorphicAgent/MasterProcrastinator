// MIME types by file extension: exactly the fixed list of roadmap §7 v1.1.5 (brief item 5), nothing else. Text types carry an
// explicit charset. Anything else (.htm, .txt, .gif, .jpeg, .woff, .ttf, .otf, .map, a name without an extension such as
// LICENSE) is application/octet-stream; with X-Content-Type-Options: nosniff on every response a browser then won't run or
// render it. No file of the allowlist uses a dropped type today. A version that serves a new type adds it here.
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

/**
 * `filePath` is a path without a query string. The extension is the last "." of the final path segment, lower-cased
 * (a dot in a folder name is not an extension).
 */
export function mimeFor(filePath) {
  const name = filePath.slice(Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) + 1);
  const dot = name.lastIndexOf('.');
  const ext = dot === -1 ? '' : name.slice(dot).toLowerCase();
  return Object.hasOwn(TYPES, ext) ? TYPES[ext] : 'application/octet-stream';
}
