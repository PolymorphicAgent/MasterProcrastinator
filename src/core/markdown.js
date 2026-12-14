// The new app's description parser (v1.2.0, items 7 to 10): text in, a token tree out, never HTML. Pure: it imports nothing,
// touches no DOM, storage or network, and its only global is `URL`. It serves the user's own text (descriptions, imported or
// typed); the project's own Markdown files go through `marked` (roadmap section 3).
//
// The tree (plain JSON data, the kinds with exactly these keys, in this order):
//   { type: 'text', text }                        a non-empty string, exactly as typed
//   { type: 'break' }                             one line break (CR LF, LF or a lone CR); at the root only
//   { type: 'link', href, title, text, source }   an accepted link (below)
//   { type: 'code', children }                    text and link tokens
//   { type: 'bold', children }                    text, link, code and italic tokens
//   { type: 'italic', children }                  text, link, code and bold tokens
//   { type: 'list', children }                    at the root only; item tokens only
//   { type: 'item', marker, children }            in a list only; the line's typed marker (white space, a hyphen, a space)
//
// Links are found first, on the whole text, by a port of classic's scan (js/untrusted.js: rememberingSearch, makeLinkFinder,
// trimBareURL, isSafeLinkURL and the link loop of renderDescription), so both apps link the same text alike. Nothing inside a link
// is matched again. Then the text is split at line breaks and each line is matched alone, as a sequence of units (one UTF-16 code
// unit, or one link token): the list marker first, then code, then bold, then italic. Every search moves forward only, so the
// parser takes time linear in the text. It never throws: a value that is not a string gives an empty tree.

/** The punctuation that ends a sentence and not a bare URL: `.,;:!?'"*` (and a `)` the URL didn't open: trimBareURL). */
export const TRAILING_PUNCTUATION = '.,;:!?\'"*';

/** The longest shown text of a link that shows its URL, in code points (R3). */
export const LINK_DISPLAY_MAX = 40;

const ELLIPSIS = '\u2026';
const REPLACEMENT_CHAR = '\ufffd';
// Control, format and separator characters: they would reorder, hide or break the text a link shows (R3, B37)
const UNSAFE_SHOWN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

// ---------- Links: classic's scan ----------

/**
 * May this string be the href of a link? An http or https URL with nothing in it that a browser would strip or turn into something
 * else (no whitespace, no control character), that `new URL()` accepts, with no username or password. Classic's function.
 */
export function isSafeLinkURL(url) {
  if (typeof url !== 'string' || !/^https?:\/\/[^\s\x00-\x1f\x7f]+$/i.test(url)) return false;
  let u;
  try {
    u = new URL(url);
  } catch (err) {
    return false;
  }
  return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password;
}

/** The bare URL without the punctuation that ends a sentence, and a `)` while the URL holds more `)` than `(`. Classic's function. */
export function trimBareURL(candidate) {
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

/** The number of code points of `s`, counted up to `cap + 1` (a longer string says only "more than cap"). */
function codePointCount(s, cap) {
  let count = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    if (++count > cap) return count;
  }
  return count;
}

/** The first `n` code points of `s`, never splitting a surrogate pair. */
function firstCodePoints(s, n) {
  let i = 0;
  for (let count = 0; count < n && i < s.length; count++) {
    const c = s.charCodeAt(i);
    i += c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00 ? 2 : 1;
  }
  return s.slice(0, i);
}

/** The shown text of a URL that passed isSafeLinkURL (R3): see linkDisplayText. */
function shownTextOf(url) {
  if (codePointCount(url, LINK_DISPLAY_MAX) <= LINK_DISPLAY_MAX) return url.replace(UNSAFE_SHOWN, REPLACEMENT_CHAR);
  const parsed = new URL(url);
  const host = parsed.host;
  let rest = parsed.pathname + parsed.search + parsed.hash;
  if (rest === '/') rest = '';
  if (rest !== '') {
    try {
      rest = decodeURI(rest);
    } catch (err) {
      // a bad escape: the encoded form stays
    }
    rest = rest.replace(UNSAFE_SHOWN, REPLACEMENT_CHAR);
  }
  if (rest === '') return host;
  const hostLength = codePointCount(host, LINK_DISPLAY_MAX);
  if (hostLength + codePointCount(rest, LINK_DISPLAY_MAX) <= LINK_DISPLAY_MAX) return host + rest;
  const room = LINK_DISPLAY_MAX - 1 - hostLength;
  if (room < 1) return host + ELLIPSIS;
  // a cut escape (a `%` or `%X` at the end) is dropped; the hostname is never cut
  return host + firstCodePoints(rest, room).replace(/%[0-9A-Fa-f]?$/, '') + ELLIPSIS;
}

/**
 * What a link shows when its label is empty or is its URL (R3): the URL as typed when it has at most LINK_DISPLAY_MAX code points,
 * else the hostname (as the URL parser reads it: lower case, punycode) and the start of the decoded path, cut with an ellipsis,
 * never inside the hostname. Control, format and separator characters become U+FFFD. '' for a string isSafeLinkURL refuses.
 */
export function linkDisplayText(url) {
  return isSafeLinkURL(url) ? shownTextOf(url) : '';
}

/** `rememberingSearch` of classic: the first match at or after `from` of what `find(from)` looks for, remembered (-1: none). */
function rememberingSearch(find) {
  let found = -2;
  return (from) => {
    if (found === -1) return -1;
    if (found < from) found = find(from);
    return found;
  };
}

/** `makeLinkFinder` of classic: `bracket(from)` gives the first `[label](url)` at or after `from`, `bare(from)` the first `https?://`. */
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

/** The link token of an accepted link: `typed` passed isSafeLinkURL, `label` is '' for a bare URL. */
function linkToken(typed, label, source) {
  const href = new URL(typed).href;
  return { type: 'link', href, title: href, text: label !== '' && label !== typed ? label : shownTextOf(typed), source };
}

/** The accepted links of `raw` in order, as { start, end, token } (end is after the link's last character). */
function scanLinks(raw) {
  const finder = makeLinkFinder(raw);
  const nonSpace = /[^\s]+/y;
  const links = [];
  let from = 0; // where the scan goes on
  for (;;) {
    const br = finder.bracket(from);
    const bare = finder.bare(from);
    if (!br && bare < 0) break;
    if (br && (bare < 0 || br.start < bare)) {
      // a rejected [label](url) is text as typed, and the scan goes on after its `)`
      if (isSafeLinkURL(br.url)) links.push({ start: br.start, end: br.end, token: linkToken(br.url, br.label, raw.slice(br.start, br.end)) });
      from = br.end;
    } else {
      nonSpace.lastIndex = bare;
      const candidate = nonSpace.exec(raw)[0];
      const url = trimBareURL(candidate);
      if (isSafeLinkURL(url)) {
        links.push({ start: bare, end: bare + url.length, token: linkToken(url, '', url) });
        from = bare + url.length; // the trimmed characters are scanned as text
      } else {
        from = bare + candidate.length; // a rejected bare URL: nothing inside it links
      }
    }
  }
  return links;
}

// ---------- Lines: code, bold, italic ----------
// A line is an array of units: a one-character string, or a token that an earlier step made (a link, a code or a bold token).

/** `next(from)`: the first index at or after `from` where `matches(units, index)` holds, or -1. `from` must only grow, so it is linear. */
function forwardSearch(units, matches) {
  const n = units.length;
  let p = 0;
  return (from) => {
    if (p < from) p = from;
    while (p < n && !matches(units, p)) p++;
    return p < n ? p : -1;
  };
}

const isTick = (units, i) => units[i] === '`';
const isStar = (units, i) => units[i] === '*';
const isStarPair = (units, i) => units[i] === '*' && units[i + 1] === '*';

/** Code spans: a `` ` `` with a later one on the line (not the very next unit) holds what lies between them. */
function codePass(units) {
  const n = units.length;
  const nextTick = forwardSearch(units, isTick);
  const out = [];
  let i = 0;
  while (i < n) {
    if (units[i] === '`') {
      const j = nextTick(i + 1);
      if (j < 0) break; // no closing tick for this one or for any later one: the rest has no code
      if (j === i + 1) {
        out.push('`'); // two ticks in a row are text, and the scan goes on at the second
        i = j;
      } else {
        out.push({ type: 'code', children: units.slice(i + 1, j) });
        i = j + 1;
      }
    } else {
      out.push(units[i++]);
    }
  }
  while (i < n) out.push(units[i++]);
  return out;
}

/** Bold: a `**` opens and the first `**` that starts at least three units later closes (at least one unit lies between). */
function boldPass(units) {
  const n = units.length;
  const nextPair = forwardSearch(units, isStarPair);
  const out = [];
  let i = 0;
  while (i < n) {
    if (isStarPair(units, i)) {
      const j = nextPair(i + 3);
      if (j < 0) break; // no closer: neither this opener nor a later one can close
      out.push({ type: 'bold', children: units.slice(i + 2, j) });
      i = j + 2;
    } else {
      out.push(units[i++]);
    }
  }
  while (i < n) out.push(units[i++]);
  return out;
}

/** The italic pass of a bold token's children, when `unit` is a bold token. */
function deepen(unit) {
  if (typeof unit === 'object' && unit.type === 'bold') unit.children = italicPass(unit.children);
  return unit;
}

/** Italic: a `*` opens and the first `*` at least two units later closes. Bold tokens are units; their children get their own pass. */
function italicPass(units) {
  const n = units.length;
  const nextStar = forwardSearch(units, isStar);
  const out = [];
  let i = 0;
  while (i < n) {
    if (units[i] === '*') {
      const j = nextStar(i + 2);
      if (j < 0) break;
      out.push({ type: 'italic', children: units.slice(i + 1, j).map(deepen) });
      i = j + 1;
    } else {
      out.push(deepen(units[i++]));
    }
  }
  while (i < n) out.push(deepen(units[i++]));
  return out;
}

/** The tokens of a line's units: adjacent characters become one text token, and the children of a container are finished too. */
function finish(units) {
  const out = [];
  let text = '';
  for (const unit of units) {
    if (typeof unit === 'string') {
      text += unit;
      continue;
    }
    if (text !== '') {
      out.push({ type: 'text', text });
      text = '';
    }
    if (unit.children) unit.children = finish(unit.children);
    out.push(unit);
  }
  if (text !== '') out.push({ type: 'text', text });
  return out;
}

// ---------- The tree ----------

const LINE_BREAK = /\r\n|\n|\r/g;
const LIST_MARKER = /[ \t]*- /y; // sticky: tested at one line's start, never searched for

/** The token tree of a description. A value that is not a string, and '', give []. */
export function parseMarkdown(text) {
  if (typeof text !== 'string' || text === '') return [];
  const links = scanLinks(text);
  const root = [];
  let linkIndex = 0;
  let pos = 0; // the start of the line
  let list = null; // the open list: the previous line was an item
  let breakPending = false; // a line break lies between the previous line and this one
  for (;;) {
    LINE_BREAK.lastIndex = pos;
    const m = LINE_BREAK.exec(text);
    const end = m ? m.index : text.length;

    LIST_MARKER.lastIndex = pos;
    const mm = LIST_MARKER.exec(text);
    const isItem = mm !== null && pos + mm[0].length < end; // at least one unit follows the marker
    const start = isItem ? pos + mm[0].length : pos;

    const units = [];
    let k = start;
    while (linkIndex < links.length && links[linkIndex].start < end) {
      for (; k < links[linkIndex].start; k++) units.push(text[k]);
      units.push(links[linkIndex].token);
      k = links[linkIndex].end;
      linkIndex++;
    }
    for (; k < end; k++) units.push(text[k]);
    const tokens = finish(italicPass(boldPass(codePass(units))));

    if (isItem) {
      const item = { type: 'item', marker: text.slice(pos, start), children: tokens };
      if (list) {
        list.children.push(item); // the line break between two items belongs to the list
      } else {
        if (breakPending) root.push({ type: 'break' });
        list = { type: 'list', children: [item] };
        root.push(list);
      }
    } else {
      if (breakPending) root.push({ type: 'break' });
      list = null;
      for (const token of tokens) root.push(token);
    }

    if (!m) break;
    breakPending = true;
    pos = m.index + m[0].length;
  }
  return root;
}
