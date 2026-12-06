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
  { tag: /<script\b[^>]*>/gi, attr: 'src' },
  { tag: /<link\b[^>]*>/gi, attr: 'href' },
];

/** `html` (a Buffer) with the known CDN URLs of script and link tags replaced. Returns the same Buffer if nothing matched. */
export function rewriteCdnUrls(html) {
  const source = html.toString('latin1'); // one char per byte: the replacements are ASCII, every other byte survives as it was
  let changed = false;
  let out = source;
  for (const { tag, attr } of TAGS) {
    out = out.replace(tag, (whole) =>
      whole.replace(new RegExp(`(\\s${attr}\\s*=\\s*)(["'])([^"']*)\\2`, 'i'), (attrText, head, quote, value) => {
        const target = Object.hasOwn(CDN_REWRITES, value) ? CDN_REWRITES[value] : null;
        if (!target) return attrText;
        changed = true;
        return `${head}${quote}${target}${quote}`;
      }),
    );
  }
  return changed ? Buffer.from(out, 'latin1') : html;
}
