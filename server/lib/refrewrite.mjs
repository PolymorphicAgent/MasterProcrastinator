// The CDN-to-vendored rewrite of /__dev/ref/<name>/ copies (roadmap §6, v1.1.1).
//
// An old commit (live1.0 is classic 1.0) loads three.js, marked and the Google Fonts CSS from the network. The e2e guard
// allows no request to another origin, so a ref document is served with those URLs pointing at the vendored files of
// the same versions under vendor/, by absolute path (a ref copy lives under /__dev/ref/<name>/, so a relative path
// would not reach them).
//
// The match is exact and narrow:
//   - only an HTML document is touched, and only the `src` of a <script> tag and the `href` of a <link> tag;
//   - the attribute's whole value must equal one of the known URLs below, character for character, and be quoted
//     (a prefix, a longer URL, another version, another host, or a changed query is left alone);
//   - every other byte of the document, and every other file of the copy, is served as git has it.
// What it is not: an HTML parser. It is a tag-shaped textual match over the raw document, so it does not know comments,
// script text or which attribute a `src=` or `href=` belongs to. A CDN tag inside a comment or a script string, or a known
// URL written as `href="…"` inside another attribute's value of a script or link tag, is rewritten too; an unquoted value
// or an upper-cased URL is not (tests/server/ref-rewrite.test.js pins each). That is harmless: all it ever does is turn one
// of three known CDN URLs into its vendored same-origin path, and the input is a fixed git ref, never the request.
// The tags are found with a linear scan, so a long run of unterminated tags costs no more than its length.
// To teach it a URL, add a row to CDN_REWRITES with the vendored file of the same version (its sha256 is in
// vendor/MANIFEST.json). Ref documents are still served without a CSP, so classic 1.0's inline onload handler runs.

/** CDN URL (exactly as an old commit's HTML writes it) -> the vendored file, as an absolute path. */
export const CDN_REWRITES = Object.freeze({
  'https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js': '/vendor/three/0.149.0/build/three.min.js',
  // Unpinned in classic 1.0: the CDN served 15.0.12 when this was checked on 2026-12-04, which is what is vendored.
  'https://cdn.jsdelivr.net/npm/marked/marked.min.js': '/vendor/marked/15.0.12/marked.min.js',
  // Classic 1.0's Google Fonts CSS; vendor/fonts/2026-12-05/fonts.css reproduces the saved copy of it rule for rule.
  'https://fonts.googleapis.com/css2?family=Share+Tech+Mono&family=Inter:wght@400;600;800&display=swap': '/vendor/fonts/2026-12-05/fonts.css',
});

const TAGS = [
  { name: 'script', attr: 'src' },
  { name: 'link', attr: 'href' },
].map(({ name, attr }) => ({ open: `<${name}`, attr: new RegExp(`(\\s${attr}\\s*=\\s*)(["'])([^"']*)\\2`, 'i') }));

const isWordChar = (code) => (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || code === 95 || (code >= 97 && code <= 122);

/**
 * `source` with `change(tagText)` applied to every `<name ...>` tag: `<name` (any case) not followed by a word character,
 * up to the first `>`. A linear scan (`indexOf`), not a regex: `/<script\b[^>]*>/gi` re-scans to the end of the document for
 * every `<script` of a long run of unterminated tags. The scan stops at the first tag with no `>` after it, because no later
 * tag can have one either, and leaves the rest as it is.
 */
function mapTags(source, lower, open, change) {
  let out = '';
  let copied = 0;
  let from = 0;
  for (;;) {
    const start = lower.indexOf(open, from);
    if (start === -1) break;
    const after = start + open.length;
    if (isWordChar(lower.charCodeAt(after))) {
      from = after; // `<scripts`, `<link2`: another tag name
      continue;
    }
    const end = source.indexOf('>', after);
    if (end === -1) break;
    out += source.slice(copied, start) + change(source.slice(start, end + 1));
    copied = from = end + 1;
  }
  return copied === 0 ? source : out + source.slice(copied);
}

/** `html` (a Buffer) with the known CDN URLs of script and link tags replaced. Returns the same Buffer if nothing matched. */
export function rewriteCdnUrls(html) {
  const source = html.toString('latin1'); // one char per byte: the replacements are ASCII, every other byte survives as it was
  let changed = false;
  let out = source;
  for (const { open, attr } of TAGS) {
    out = mapTags(out, out.toLowerCase(), open, (whole) =>
      whole.replace(attr, (attrText, head, quote, value) => {
        const target = Object.hasOwn(CDN_REWRITES, value) ? CDN_REWRITES[value] : null;
        if (!target) return attrText;
        changed = true;
        return `${head}${quote}${target}${quote}`;
      }),
    );
  }
  return changed ? Buffer.from(out, 'latin1') : html;
}
