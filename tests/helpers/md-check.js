// Test code for src/core/markdown.js (v1.2.0), shared by the unit tests and the browser spec:
//
//   checkTree(tokens)         throws when a token tree breaks a rule of the brief's item 7 (the eight kinds and their keys, what each may
//                             hold, no empty text or children, no adjacent texts, the depth rule, the list rules, the link rules)
//   rebuild(tokens)           the text a tree stands for: text as is, break as a line feed, a link as its source, code, bold and italic
//                             with their delimiters, an item as its marker and children, a list as its items joined by line feeds
//   drawStrings({ ... })      strings joined from `pieces` with mulberry32 and a fixed seed
//   classicLinks(html)        the anchors of classic's renderDescription output, in order, as { href, text } (entity-decoded)
//   PERF_SHAPES               the pathological inputs of the 200 ms test: [{ name, text }], each 100,000 UTF-16 code units
//
// Data and checks only: no DOM, no storage. The unit tests test each of these on planted inputs, so none can pass everything.

const KEYS = {
  text: ['type', 'text'],
  break: ['type'],
  link: ['type', 'href', 'title', 'text', 'source'],
  code: ['type', 'children'],
  bold: ['type', 'children'],
  italic: ['type', 'children'],
  list: ['type', 'children'],
  item: ['type', 'marker', 'children'],
};

/** The kinds each container may hold. */
const ALLOWED_CHILDREN = {
  root: ['text', 'break', 'link', 'code', 'bold', 'italic', 'list'],
  code: ['text', 'link'],
  bold: ['text', 'link', 'code', 'italic'],
  italic: ['text', 'link', 'code', 'bold'],
  list: ['item'],
  item: ['text', 'link', 'code', 'bold', 'italic'],
};

/** Throws on a tree that is not well-formed. `path` names the position in the message. */
export function checkTree(tokens) {
  const fail = (path, message) => { throw new Error(`${path}: ${message}`); };

  function checkLink(t, path) {
    for (const key of ['href', 'title', 'text', 'source']) if (typeof t[key] !== 'string') fail(path, `link.${key} is not a string`);
    if (t.text === '' || t.source === '') fail(path, 'a link with an empty text or source');
    let u;
    try {
      u = new URL(t.href);
    } catch (err) {
      fail(path, `href ${JSON.stringify(t.href)} is refused by new URL()`);
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') fail(path, `protocol ${u.protocol}`);
    if (u.username || u.password) fail(path, 'a link with credentials');
    // White space, < , > and control characters are forbidden everywhere in the href. A double quote is allowed in the host part only:
    // new URL() keeps one there (and decodes %22 in a host), classic links the same strings, and a renderer sets href through the DOM.
    if (/[<>\s\x00-\x1f\x7f]/.test(t.href)) fail(path, 'href holds a bracket, white space or a control character');
    const hostEnd = u.protocol.length + 2 + u.host.length;
    if (!t.href.startsWith(u.protocol + '//' + u.host)) fail(path, 'href does not start with its protocol and host');
    if (t.href.slice(hostEnd).includes('"')) fail(path, 'href holds a double quote outside its host');
    if (t.href !== u.href) fail(path, `href ${JSON.stringify(t.href)} is not new URL(href).href`);
    if (t.title !== t.href) fail(path, 'title differs from href');
  }

  /**
   * `parent` is 'root', a container kind, 'list' or 'item'; `formatting` is the bold and italic ancestors below the nearest root,
   * list or item (the level count of the depth rule: code, list and item are not levels).
   */
  function checkArray(array, parent, path, formatting) {
    if (!Array.isArray(array)) fail(path, 'not an array');
    if (parent !== 'root' && array.length === 0) fail(path, `empty children of ${parent}`);
    const allowed = ALLOWED_CHILDREN[parent];
    array.forEach((t, i) => {
      const here = `${path}[${i}]`;
      if (t === null || typeof t !== 'object' || Array.isArray(t)) fail(here, 'not a token object');
      const keys = KEYS[t.type];
      if (!keys) fail(here, `the kind ${JSON.stringify(t.type)}`);
      if (JSON.stringify(Object.keys(t)) !== JSON.stringify(keys)) fail(here, `keys ${JSON.stringify(Object.keys(t))} for ${t.type}`);
      if (!allowed.includes(t.type)) fail(here, `a ${t.type} inside ${parent}`);
      if (t.type === 'text') {
        if (typeof t.text !== 'string' || t.text === '') fail(here, 'a text that is empty or not a string');
        if (i > 0 && array[i - 1].type === 'text') fail(here, 'two adjacent text tokens');
      } else if (t.type === 'link') {
        checkLink(t, here);
      } else if (t.type === 'item') {
        if (typeof t.marker !== 'string' || !/^[ \t]*- $/.test(t.marker)) fail(here, `the marker ${JSON.stringify(t.marker)}`);
        checkArray(t.children, 'item', `${here}.children`, []);
      } else if (t.type === 'list') {
        const next = array[i + 1];
        const before = array[i - 1];
        if ((before && before.type !== 'break') || (next && next.type !== 'break')) fail(here, 'a list next to something other than a break');
        checkArray(t.children, 'list', `${here}.children`, []);
      } else if (t.type === 'bold' || t.type === 'italic') {
        const levels = [...formatting, t.type];
        if (levels.length > 3) fail(here, `${levels.join(' > ')}: more than three levels`);
        if (levels.filter((k) => k === 'bold').length > 1) fail(here, 'a bold below a bold');
        if (levels.filter((k) => k === 'italic').length > 2) fail(here, 'an italic below two italics');
        checkArray(t.children, t.type, `${here}.children`, levels);
      } else if (t.type === 'code') {
        checkArray(t.children, 'code', `${here}.children`, formatting);
      }
    });
  }

  checkArray(tokens, 'root', 'tree', []);
}

/** The text that a tree stands for (the input, with every line break a line feed). */
export function rebuild(tokens) {
  return tokens.map((t) => {
    switch (t.type) {
      case 'text': return t.text;
      case 'break': return '\n';
      case 'link': return t.source;
      case 'code': return '`' + rebuild(t.children) + '`';
      case 'bold': return '**' + rebuild(t.children) + '**';
      case 'italic': return '*' + rebuild(t.children) + '*';
      case 'item': return t.marker + rebuild(t.children);
      case 'list': return t.children.map((item) => rebuild([item])).join('\n');
      default: throw new Error(`rebuild: the kind ${t.type}`);
    }
  }).join('');
}

/** mulberry32: a number generator with a seed, as the other tests draw their strings. */
function mulberry32(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `count` strings of 0 to `maxLength` pieces each, the pieces drawn from `pieces` (a fixed seed gives the same strings). */
export function drawStrings({ seed, count, pieces, maxLength }) {
  const next = mulberry32(seed);
  const out = [];
  for (let n = 0; n < count; n++) {
    const length = Math.floor(next() * (maxLength + 1));
    let s = '';
    for (let i = 0; i < length; i++) s += pieces[Math.floor(next() * pieces.length)];
    out.push(s);
  }
  return out;
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decodeEntities = (s) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);

/**
 * The anchors of classic's renderDescription output, in order, as { href, text } with both parts entity-decoded. An anchor is read
 * in its one fixed form; the count of `<a ` in the HTML must equal the count read, so an anchor of another shape throws.
 */
export function classicLinks(html) {
  const anchor = /<a href="([^"]*)" target="_blank" rel="noopener noreferrer">([^<]*)<\/a>/g;
  const links = [];
  let m;
  while ((m = anchor.exec(html)) !== null) links.push({ href: decodeEntities(m[1]), text: decodeEntities(m[2]) });
  const count = html.split('<a ').length - 1;
  if (count !== links.length) throw new Error(`classicLinks: ${count} anchors in the HTML, ${links.length} of the fixed shape`);
  return links;
}

// ---------- The pathological inputs of the 200 ms test ----------

const SIZE = 100000;
const CJK = String.fromCharCode(0x4e00); // a two-byte character: a one-byte string is searched at memchr speed, a two-byte one is not
const repeat = (unit) => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE);

/** 100,000 code units drawn from the delimiter alphabet with a fixed seed. */
function drawnShape() {
  const alphabet = ['*', '**', '`', '[', ']', '(', ')', '](', 'https://', 'a.com', '/', '.', ' ', '\t', '- ', '\n- ', '\n', '\r', 'x', 'é'];
  const next = mulberry32(0x1a2b3c4d);
  let s = '';
  while (s.length < SIZE) s += alphabet[Math.floor(next() * alphabet.length)];
  return s.slice(0, SIZE);
}

/** [{ name, text }]: each 100,000 UTF-16 code units. */
export const PERF_SHAPES = [
  ...['*', '**a', '*a', '`', '`a', '[', '[a](', '](', '[a]', '[]'].map((unit) => ({ name: unit, text: repeat(unit) })),
  { name: '[a]一', text: repeat('[a]' + CJK) },
  { name: '[]一', text: repeat('[]' + CJK) },
  { name: 'https://', text: repeat('https://') },
  { name: 'https:// + a x 100000', text: ('https://' + 'a'.repeat(SIZE)).slice(0, SIZE) },
  ...['(', ')', '.'].map((c) => ({ name: 'https://a.com/ + ' + c, text: ('https://a.com/' + c.repeat(SIZE)).slice(0, SIZE) })),
  ...['\n', '\r\n', '\r'].map((unit) => ({ name: JSON.stringify(unit), text: repeat(unit) })),
  { name: 'http://a.b ', text: repeat('http://a.b ') },
  { name: '(https://x.y/z) ', text: repeat('(https://x.y/z) ') },
  ...['*`', '**`', '[**', '[`', '*a **b'].map((unit) => ({ name: unit, text: repeat(unit) })),
  ...['- a\n', '- \n', ' \n', '\t- ', '- *a\n', '- **a\n', '- [a](\n'].map((unit) => ({ name: JSON.stringify(unit), text: repeat(unit) })),
  { name: '一\\n', text: repeat(CJK + '\n') },
  { name: 'drawn from the delimiters', text: drawnShape() },
];
