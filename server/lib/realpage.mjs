// /real.html's page (roadmap §6 "Dev-only server features", v1.3.1): next.html with its storage mode switched to real.
//
// Pure: no I/O on import, no I/O at all. next.html declares its mode with one exact marker, <meta name="mp-mode"
// content="preview">; the dev server answers /real.html with the same bytes and that one marker replaced by
// <meta name="mp-mode" content="real">. The match is exact (case, spacing and quotes), so a page whose marker was edited
// is not turned into a real-mode page by accident: realPageOf answers null and the server says 500.

/** The mode marker of next.html, as the bytes it holds. */
export const PREVIEW_MARKER = '<meta name="mp-mode" content="preview">';

/** What /real.html holds in its place. */
export const REAL_MARKER = '<meta name="mp-mode" content="real">';

const PREVIEW_BYTES = Buffer.from(PREVIEW_MARKER, 'utf8');
const REAL_BYTES = Buffer.from(REAL_MARKER, 'utf8');

/**
 * `bytes` (a Buffer: the bytes of next.html) with its one PREVIEW_MARKER replaced by REAL_MARKER, as a new Buffer; null
 * when the marker occurs zero times or more than once. Nothing else changes, byte for byte (a CRLF file keeps its CRs, bytes
 * that are not UTF-8 stay). A string is a caller's mistake: TypeError.
 */
export function realPageOf(bytes) {
  if (!Buffer.isBuffer(bytes)) throw new TypeError('realPageOf: bytes must be a Buffer');
  const first = bytes.indexOf(PREVIEW_BYTES);
  if (first === -1) return null;
  if (bytes.indexOf(PREVIEW_BYTES, first + 1) !== -1) return null;
  return Buffer.concat([bytes.subarray(0, first), REAL_BYTES, bytes.subarray(first + PREVIEW_BYTES.length)]);
}
