// Untrusted text and files (v1.1.3, B6, B2 and B21). Pure functions: no DOM, no storage, and no global but `URL`, so the unit
// tests load this file into a vm (tests/helpers/untrusted-vm.js). Loaded after store.js and before utils.js.
//
// A task's description is the user's text, and an import can put any text there, so it never reaches `innerHTML` as it is:
// renderDescription() builds the HTML from it, and the output holds only a, b, i, code, h1, h2, h3, blockquote, ul, li and br,
// with attributes (href, target, rel) on <a> only. A stored or imported file is untrusted too: its type is read from its bytes and
// from the type of the Blob itself, never from the labels in the file (sniffFileType, fileKind).

// ---------- Text ----------

/** `& < > " '` as entities: safe in text and in a quoted attribute value. */
function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'));
}

/**
 * May this string be the href of a link? It is an http or https URL with nothing in it that a browser would strip or turn into
 * something else (no whitespace, no control character), `new URL()` accepts it, and it has no username or password. The test is
 * on the string as typed: the link's href is that string, not `url.href`.
 */
function isSafeLinkURL(url) {
  if (typeof url !== 'string' || !/^https?:\/\/[^\s\x00-\x1f\x7f]+$/i.test(url)) return false;
  let u;
  try {
    u = new URL(url);
  } catch (err) {
    return false;
  }
  return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password;
}

/**
 * The two kinds of link, found in one left-to-right scan of the raw text: `[label](url)` (the label has no `]` and no line break,
 * the url ends at the first `)` and has no line break) and a bare `https?://` URL (it ends at whitespace, then loses trailing
 * punctuation: the owner's rule of 2026-12-07). Only a candidate that passes isSafeLinkURL becomes a link; a rejected one stays plain
 * text and nothing inside it is linked. See renderDescription.
 */
const TRAILING_PUNCTUATION = '.,;:!?\'"*';
// Placeholders for the accepted links while the text is escaped and the Markdown rules run: two private-use characters around an index
const LINK_OPEN = String.fromCharCode(0xe000);
const LINK_CLOSE = String.fromCharCode(0xe001);
const REPLACEMENT_CHAR = String.fromCharCode(0xfffd);
const PLACEHOLDER = new RegExp(LINK_OPEN + '([0-9]+)' + LINK_CLOSE, 'g');

/** The bare URL without the punctuation that ends a sentence: `.,;:!?'"*`, and a `)` while the URL holds more `)` than `(`. */
function trimBareURL(candidate) {
  let end = candidate.length;
  let open = 0;
  let close = 0;
  for (let i = 0; i < end; i++) {
    const c = candidate.charCodeAt(i);
    if (c === 40) open++;
    else if (c === 41) close++;
  }
  while (end > 0) {
    const last = candidate[end - 1];
    if (TRAILING_PUNCTUATION.includes(last)) {
      end--;
    } else if (last === ')' && close > open) {
      end--; // a `)` that closes nothing the URL opened
      close--;
    } else {
      break;
    }
  }
  return candidate.slice(0, end);
}

function linkHTML(url, text) {
  return '<a href="' + escapeHTML(url) + '" target="_blank" rel="noopener noreferrer">' + escapeHTML(text) + '</a>';
}

/**
 * The first match at or after `from` of what `find(from)` looks for, remembered: `from` only ever grows, so a search is never
 * repeated over the same text. -1 means there is none from here on.
 */
function rememberingSearch(find) {
  let found = -2;
  return (from) => {
    if (found === -1) return -1;
    if (found < from) found = find(from);
    return found;
  };
}

/**
 * The finder of links in `raw`: `bracket(from)` gives the first `[label](url)` that starts at or after `from` as
 * { start, end, label, url } (end is after the `)`), or null; `bare(from)` gives the index of the first `https?://` that is followed by a
 * non-space character, or -1. Both take time linear in the text over a whole scan, however many `[` or `(` it holds.
 */
function makeLinkFinder(raw) {
  const lineBreak = /[\r\n]/g;
  const bareStart = /https?:\/\/(?=[^\s])/gi;
  const nextOpen = rememberingSearch((from) => raw.indexOf('[', from));
  const nextClose = rememberingSearch((from) => raw.indexOf(']', from));
  const nextParen = rememberingSearch((from) => raw.indexOf(')', from));
  const nextBreakInLabel = rememberingSearch((from) => { lineBreak.lastIndex = from; const m = lineBreak.exec(raw); return m ? m.index : -1; });
  const nextBreakInURL = rememberingSearch((from) => { lineBreak.lastIndex = from; const m = lineBreak.exec(raw); return m ? m.index : -1; });
  const nextBare = rememberingSearch((from) => { bareStart.lastIndex = from; const m = bareStart.exec(raw); return m ? m.index : -1; });
  let last; // the answer of the latest bracket() search: still the first one while `from` hasn't passed its start

  function bracket(from) {
    if (last === null || (last && last.start >= from)) return last;
    last = null;
    for (let i = nextOpen(from); i >= 0; i = nextOpen(i + 1)) {
      const j = nextClose(i + 1);
      if (j < 0) return last;
      const labelBreak = nextBreakInLabel(i + 1);
      if ((labelBreak >= 0 && labelBreak < j) || raw[j + 1] !== '(') continue;
      const k = nextParen(j + 2);
      if (k < 0) return last; // no `)` anywhere after this: no later [label](url) can end
      const urlBreak = nextBreakInURL(j + 2);
      if (urlBreak >= 0 && urlBreak < k) continue;
      last = { start: i, end: k + 1, label: raw.slice(i + 1, j), url: raw.slice(j + 2, k) };
      return last;
    }
    return last;
  }

  return { bracket, bare: nextBare };
}

/**
 * The list rule of the Markdown: a line that starts with `- ` or `* ` (after any white space, line breaks included, which the rule has
 * always swallowed) becomes `<ul><li>...</li></ul>`. It is `^(\s*)(?:[-*] (.*$))?` with a replacer, and gives the same output as the older
 * `/^\s*[-*] (.*$)/gim` (v1.1.3, R8). That one tried a run of white space again from every line start inside the run, so a description
 * of n line breaks took time quadratic in n (18 s for 200,000 of them in WebKit). Here the greedy `\s*` takes a run once and the scan
 * goes on after it; backtracking never helped the older rule, since `[-*]` isn't white space.
 */
const LIST_ITEM_RULE = /^(\s*)(?:[-*] (.*$))?/gim;
function listItemReplacer(match, whiteSpace, item) {
  return item === undefined ? match : '<ul><li>' + item + '</li></ul>';
}
function markdownListItems(escaped) {
  return escaped.replace(LIST_ITEM_RULE, listItemReplacer);
}

/**
 * The HTML of a task's description. Order: (1) the text's own U+E000 and U+E001 become U+FFFD; (2) the accepted links are cut out
 * and replaced by placeholders (U+E000, an index, U+E001), so no Markdown rule can match anything inside them; (3) the rest is
 * escaped; (4) the Markdown rules run on the escaped text, in the order they always had; (5) the placeholders become the anchors,
 * in one pass with a replacer function (a replacement string would read `$&` and `` $` `` in a URL as patterns). A description that
 * isn't a string renders as ''.
 */
function renderDescription(text) {
  if (typeof text !== 'string') return '';
  const raw = text.split(LINK_OPEN).join(REPLACEMENT_CHAR).split(LINK_CLOSE).join(REPLACEMENT_CHAR);
  const finder = makeLinkFinder(raw);
  const nonSpace = /[^\s]+/y;
  const anchors = [];
  let escaped = '';
  let pos = 0; // raw text before this index is in `escaped` already
  let from = 0; // where the scan goes on
  const accept = (start, end, url, label) => {
    escaped += escapeHTML(raw.slice(pos, start)) + LINK_OPEN + anchors.length + LINK_CLOSE;
    anchors.push(linkHTML(url, label || url));
    pos = end;
  };
  for (;;) {
    const br = finder.bracket(from);
    const bare = finder.bare(from);
    if (!br && bare < 0) break;
    if (br && (bare < 0 || br.start < bare)) {
      // a rejected [label](url) is plain text as typed, and the scan goes on after its `)`
      if (isSafeLinkURL(br.url)) accept(br.start, br.end, br.url, br.label);
      from = br.end;
    } else {
      nonSpace.lastIndex = bare;
      const candidate = nonSpace.exec(raw)[0];
      const url = trimBareURL(candidate);
      if (isSafeLinkURL(url)) {
        accept(bare, bare + url.length, url, '');
        from = bare + url.length; // the trimmed characters are scanned as text
      } else {
        from = bare + candidate.length; // a rejected bare URL: nothing inside it links
      }
    }
  }
  escaped += escapeHTML(raw.slice(pos));

  const ruled = escaped
    .replace(/^### (.*$)/gim, '<h3>$1</h3>')
    .replace(/^## (.*$)/gim, '<h2>$1</h2>')
    .replace(/^# (.*$)/gim, '<h1>$1</h1>')
    .replace(/^&gt; (.*$)/gim, '<blockquote>$1</blockquote>')
    .replace(/\*\*(.*?)\*\*/gim, '<b>$1</b>')
    .replace(/\*(.*?)\*/gim, '<i>$1</i>')
    .replace(/`([^`]+)`/gim, '<code>$1</code>');
  const html = markdownListItems(ruled).replace(/\n$/gim, '<br>');
  return html.replace(PLACEHOLDER, (whole, i) => anchors[Number(i)] || '');
}

// ---------- Files ----------

/** The image types that classic shows from the file's own bytes. */
const SAFE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'];

/**
 * The type that a file's first bytes say it has: one of the SAFE_IMAGE_TYPES, 'application/pdf', or null for anything else.
 * `head` is the first 32 bytes or fewer (a Uint8Array or an array of numbers); a short or empty head is just null.
 */
function sniffFileType(head) {
  const b = head || [];
  const n = b.length;
  const ascii = (off, s) => {
    if (off + s.length > n) return false;
    for (let i = 0; i < s.length; i++) if (b[off + i] !== s.charCodeAt(i)) return false;
    return true;
  };
  if (n >= 8 && b[0] === 0x89 && ascii(1, 'PNG') && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (n >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'image/gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  if (ascii(0, '%PDF-')) return 'application/pdf';
  if (ascii(4, 'ftyp')) {
    // AVIF: the major brand (offset 8) or one of the compatible brands (from offset 16, four bytes each, inside the ftyp box)
    const isAvif = (off) => ascii(off, 'avif') || ascii(off, 'avis');
    if (isAvif(8)) return 'image/avif';
    const size = n >= 4 ? ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0 : 0;
    const limit = size === 0 ? n : Math.min(size, n);
    for (let off = 16; off + 4 <= limit; off += 4) if (isAvif(off)) return 'image/avif';
  }
  return null;
}

/**
 * What kind of file this is, for deciding how to show it. A sniffed type wins (the returned string is that type). Otherwise the
 * Blob's own type decides, lowercased and without parameters: 'text/plain', 'svg' for image/svg+xml, 'other-image' for any other
 * image/* (a label that the bytes don't back up), and 'unsafe' for the rest. The labels in the file (a record's `type`, an item's
 * `a.type`) are never read here.
 */
function fileKind(blobType, head) {
  const sniffed = sniffFileType(head);
  if (sniffed) return sniffed;
  const t = String(blobType == null ? '' : blobType).split(';')[0].trim().toLowerCase();
  if (t === 'text/plain') return 'text/plain';
  if (t === 'image/svg+xml') return 'svg';
  if (t.startsWith('image/')) return 'other-image';
  return 'unsafe';
}

/** Is this kind an image that an <img> may be given the file's own bytes for (sniffed from the bytes; the browser's decode of them is the <img>'s own business)? */
function isSafeImageKind(kind) {
  return SAFE_IMAGE_TYPES.includes(kind);
}

/** The type of the copy that a pill's href points to: the kind itself for the safe kinds, and a download for every other. */
function pillBlobType(kind) {
  if (isSafeImageKind(kind) || kind === 'application/pdf') return kind;
  if (kind === 'text/plain') return 'text/plain;charset=utf-8';
  return 'application/octet-stream';
}
