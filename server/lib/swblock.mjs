// The generated block of sw.js (v1.7.1): its two marker lines, its rendering and reading, and the spellings of Cloudflare's
// beacon tag. Pure, no I/O, no side effects when imported. It lives in server/ because tools/check-container.mjs reads the
// image's own server/ and the image holds no tools/.
//
// The block is what tools/stamp.mjs writes; everything else of sw.js is hand-written. The marker lines are whole lines; a
// missing or repeated marker is a refusal everywhere. The block is read as text and JSON.parse, never evaluated.

export const BLOCK_START = '// <mp-precache>';
export const BLOCK_END = '// </mp-precache>';

/**
 * The block's text, from the start marker to the end marker, without a final line break. `precache` is null (the
 * placeholder) or { version, build, cache, files: [{ url, sha256 }] }, written with one file a line.
 */
export function renderBlock(precache) {
  let statement = 'var PRECACHE = null;';
  if (precache !== null) {
    const { version, build, cache, files } = precache;
    const lines = files.map(({ url, sha256 }) => JSON.stringify({ url, sha256 })).join(',\n');
    statement = `var PRECACHE = {"version":${JSON.stringify(version)},"build":${JSON.stringify(build)},"cache":${JSON.stringify(cache)},"files":[\n${lines}\n]};`;
  }
  return `${BLOCK_START}\n${statement}\n${BLOCK_END}`;
}

/** The block of a sw.js that nothing has stamped yet, and the form in which the block enters `build`. */
export const PLACEHOLDER_BLOCK = renderBlock(null);

const markerLines = (marker) => new RegExp(`^${marker.replace(/\//g, '\\/')}(?=\\r?$)`, 'gm');

/** Where the block lies in `text`: { start, end } (end is after the end marker, before its line break), or { problem }. */
export function findBlock(text) {
  const starts = [...text.matchAll(markerLines(BLOCK_START))];
  const ends = [...text.matchAll(markerLines(BLOCK_END))];
  if (starts.length !== 1 || ends.length !== 1 || ends[0].index < starts[0].index) {
    return { problem: 'the precache markers are missing or repeated' };
  }
  return { start: starts[0].index, end: ends[0].index + BLOCK_END.length };
}

const isPrecache = (p) =>
  p !== null && typeof p === 'object' && typeof p.version === 'string' && /^\d+\.\d+\.\d+$/.test(p.version) &&
  typeof p.build === 'string' && /^[0-9a-f]{16}$/.test(p.build) && typeof p.cache === 'string' && Array.isArray(p.files) &&
  p.files.every((f) => f !== null && typeof f === 'object' && typeof f.url === 'string' && typeof f.sha256 === 'string' && /^[0-9a-f]{64}$/.test(f.sha256));

/** The block of a sw.js: { start, end, precache } (precache is null for the placeholder), or { problem }. */
export function parseBlock(text) {
  const found = findBlock(text);
  if (found.problem) return found;
  const bad = { problem: 'the precache block is not in its format' };
  const inner = text.slice(found.start + BLOCK_START.length, found.end - BLOCK_END.length).trim();
  const m = /^var PRECACHE = ([\s\S]*);$/.exec(inner);
  if (!m) return bad;
  let precache;
  try {
    precache = JSON.parse(m[1]);
  } catch {
    return bad;
  }
  if (precache !== null && !isPrecache(precache)) return bad;
  return { ...found, precache };
}

// The tag Cloudflare Web Analytics injects into every HTML page (accepted by the owner on 2026-12-13, docs/decisions.md), as a
// regular expression's source, and the three spellings in which the edge adds it: alone, with the line break after it, and with
// the line break before it. sw.js holds the same three (it can import nothing), and tools/check-host.mjs judges with these.
export const BEACON_TAG = String.raw`<script\b[^>]*\ssrc=(["'])https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js[^"']*\1[^>]*>\s*<\/script>`;
export const BEACON_FORMS = Object.freeze([BEACON_TAG, `${BEACON_TAG}\\r?\\n`, `\\r?\\n${BEACON_TAG}`]);
