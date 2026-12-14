// Unit tests of src/core/markdown.js (v1.2.0, items 7 to 10 and the corpus of 11): the token tree, the link scan, the shown text of a
// link (R3), the list, code, bold and italic rules, and the shapes the tree always has. The test helpers (checkTree, rebuild,
// classicLinks, drawStrings) are tested on planted input first, so none can pass everything.
//
// Parity with classic's link scan is markdown-parity.test.js; the 200 ms budget is markdown-perf.test.js.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CORPUS } from '../helpers/desc-corpus.js';
import { MD_CORPUS_EXTRA } from '../helpers/md-corpus.js';
import { checkTree, classicLinks, drawStrings, rebuild } from '../helpers/md-check.js';
import * as md from '../../src/core/markdown.js';
import { LINK_DISPLAY_MAX, isSafeLinkURL, linkDisplayText, parseMarkdown, trimBareURL } from '../../src/core/markdown.js';

const ch = (code) => String.fromCharCode(code);
const RLO = ch(0x202e);
const LRI = ch(0x2066);
const PDI = ch(0x2069);
const ZWSP = ch(0x200b);
const LRM = ch(0x200e);
const ZWJ = ch(0x200d);
const SHY = ch(0x00ad);
const NEL = ch(0x0085);
const LS = ch(0x2028);
const PS = ch(0x2029);
const E000 = ch(0xe000);
const E001 = ch(0xe001);
const FFFD = ch(0xfffd);
const ELL = ch(0x2026);

// ---------- shorthand for expected trees ----------
const T = (text) => ({ type: 'text', text });
const BR = { type: 'break' };
const B = (...children) => ({ type: 'bold', children });
const I = (...children) => ({ type: 'italic', children });
const C = (...children) => ({ type: 'code', children });
const L = (...items) => ({ type: 'list', children: items });
const It = (marker, ...children) => ({ type: 'item', marker, children });
const LINK = (href, text, source, title = href) => ({ type: 'link', href, title, text, source });

const parse = (s) => parseMarkdown(s);

/** Every link token, depth first, through lists, items, bold, italic and code. */
function linksOf(tokens, out = []) {
  for (const t of tokens) {
    if (t.type === 'link') out.push(t);
    else if (t.children) linksOf(t.children, out);
  }
  return out;
}

const withLF = (s) => s.replace(/\r\n|\r/g, '\n');

describe('the test helpers fail on planted input', () => {
  const good = [T('a '), B(T('b'), I(C(T('c')))), BR, L(It('- ', T('x')), It('  - ', T('y')))];

  test('checkTree accepts a good tree and refuses each planted fault', () => {
    checkTree(good);
    checkTree([]);
    const bad = {
      'a kind outside the eight': [{ type: 'heading', text: 'x' }],
      'a key outside the list': [{ type: 'text', text: 'x', extra: 1 }],
      'keys in another order': [{ text: 'x', type: 'text' }],
      'a non-string text': [{ type: 'text', text: 5 }],
      'an empty text': [T('')],
      'empty children': [B()],
      'adjacent texts': [T('a'), T('b')],
      'a break below the root': [B(T('a'), BR, T('b'))],
      'a list below the root': [B(L(It('- ', T('a'))))],
      'an item outside a list': [It('- ', T('a'))],
      'a list holding a text': [{ type: 'list', children: [T('a')] }],
      'an item marker with no space': [L(It('-', T('a')))],
      'an item marker with a star': [L(It('* ', T('a')))],
      'a list next to a text': [T('a'), L(It('- ', T('b')))],
      'a list next to a list': [L(It('- ', T('a'))), L(It('- ', T('b')))],
      'a code inside a code': [C(C(T('a')))],
      'a bold inside code': [C(B(T('a')))],
      'a break inside an item': [L(It('- ', T('a'), BR))],
      'a list inside an item': [L(It('- ', L(It('- ', T('a')))))],
      'a bold below a bold': [B(I(B(T('a'))))],
      'a bold directly below a bold': [B(B(T('a')))],
      'an italic below two italics': [I(I(I(T('a'))))],
      'four levels': [I(B(I(I(T('a')))))],
      'a text child that is a string': [B('a')],
      'a null token': [null],
    };
    for (const [name, tree] of Object.entries(bad)) assert.throws(() => checkTree(tree), Error, name);
    assert.throws(() => checkTree('x'), Error, 'a root that is no array');
  });

  test('checkTree refuses each planted fault of a link', () => {
    const ok = LINK('https://a.com/x', 'a.com/x', 'https://a.com/x');
    checkTree([ok]);
    const bad = {
      'an href that new URL refuses': { ...ok, href: 'https://', title: 'https://' },
      'a protocol that is not http': { ...ok, href: 'ftp://a.com/', title: 'ftp://a.com/' },
      'credentials': { ...ok, href: 'https://u:p@a.com/', title: 'https://u:p@a.com/' },
      'an href that is not new URL(href).href': { ...ok, href: 'https://A.com/x', title: 'https://A.com/x' },
      'a title that differs': { ...ok, title: 'https://a.com/y' },
      'a quote in the href': { ...ok, href: 'https://a.com/"', title: 'https://a.com/"' },
      'a quote in the href\'s query': { ...ok, href: 'https://a.com/x?a="', title: 'https://a.com/x?a="' },
      'a quote in the href\'s hash': { ...ok, href: 'https://a.com/x#"', title: 'https://a.com/x#"' },
      'a bracket in the host': { ...ok, href: 'https://a<b.com/x', title: 'https://a<b.com/x' },
      'an empty text': { ...ok, text: '' },
      'a source that is no string': { ...ok, source: 5 },
    };
    for (const [name, link] of Object.entries(bad)) assert.throws(() => checkTree([link]), Error, name);
    // A quote in the path, the query or the hash is refused for the quote itself (not only because new URL() would write it as %22).
    for (const rest of ['/"', '/x?a="', '/x#"']) {
      const href = 'https://a.com' + rest;
      assert.throws(() => checkTree([{ ...ok, href, title: href }]), /double quote outside its host/, rest);
    }
  });

  test('checkTree accepts a double quote in the href\'s host, as new URL() keeps it there', () => {
    const href = 'http://a.b"c/';
    assert.equal(new URL('http://a.b%22c').href, href, 'the premise: new URL() keeps the quote in the host');
    checkTree([LINK(href, 'a', '[a](http://a.b"c)')]);
    checkTree([LINK('https://a.com"onmouseover="alert(1)/', 'a', 'https://a.com"onmouseover="alert(1)')]);
  });

  test('checkTree accepts the deepest paths', () => {
    checkTree([L(It('- ', I(T('a '), B(T('b '), I(C(T('c')), LINK('https://a.com/', 'a.com', 'https://a.com')), T(' d')), T(' e'))))]);
  });

  test('rebuild gives the text of a tree, and refuses a kind it does not know', () => {
    assert.equal(rebuild(good), 'a **b*`c`***\n- x\n  - y');
    assert.equal(rebuild([T('a'), BR, L(It('- ', T('b')), It('- ', T('c'))), BR, T('d')]), 'a\n- b\n- c\nd');
    assert.equal(rebuild([LINK('https://a.com/', 'a.com', '[a.com](https://a.com)')]), '[a.com](https://a.com)');
    assert.throws(() => rebuild([{ type: 'heading' }]), Error);
  });

  test('drawStrings gives the same strings for one seed, other strings for another, within the length', () => {
    const args = { seed: 7, count: 200, pieces: ['a', 'bc', '*'], maxLength: 10 };
    const one = drawStrings(args);
    assert.deepEqual(one, drawStrings(args));
    assert.notDeepEqual(one, drawStrings({ ...args, seed: 8 }));
    assert.equal(one.length, 200);
    assert.ok(one.some((s) => s === ''), 'the empty string is drawn');
    assert.ok(one.every((s) => /^[abc*]*$/.test(s) && s.length <= 20));
  });

  test('classicLinks reads classic\'s anchors, decodes them, and throws on an anchor of another shape', () => {
    const a = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    assert.deepEqual(classicLinks('x ' + a('https://a.com/?a=1&amp;b=2', 'a &amp; &lt;b&gt;') + ' y ' + a('https://b.com/', 'b')), [
      { href: 'https://a.com/?a=1&b=2', text: 'a & <b>' },
      { href: 'https://b.com/', text: 'b' },
    ]);
    assert.deepEqual(classicLinks('no links <b>x</b>'), []);
    assert.throws(() => classicLinks('<a href="https://a.com/">x</a>'), /anchors/);
    assert.throws(() => classicLinks(a('https://a.com/', 'x') + '<a class="x" href="https://b.com/">y</a>'), /anchors/);
  });
});

describe('the module: its exports, and non-strings', () => {
  test('exports exactly the six names, and no default', () => {
    assert.deepEqual(Object.keys(md).sort(), ['LINK_DISPLAY_MAX', 'TRAILING_PUNCTUATION', 'isSafeLinkURL', 'linkDisplayText', 'parseMarkdown', 'trimBareURL']);
    assert.equal(md.TRAILING_PUNCTUATION, '.,;:!?\'"*');
    assert.equal(LINK_DISPLAY_MAX, 40);
  });

  test('a non-string and the empty string give []', () => {
    for (const v of [undefined, null, 0, 12, NaN, {}, [], ['a'], true, Symbol('x'), 5n, () => 'a', new String('abc')]) assert.deepEqual(parse(v), [], String(typeof v));
    assert.deepEqual(parse(''), []);
  });

  test('the tree is JSON data', () => {
    for (const s of ['a **b** `c` [d](https://e.com) - f\n- g', 'x\r\ny']) {
      const tree = parse(s);
      assert.deepEqual(JSON.parse(JSON.stringify(tree)), tree);
    }
  });
});

describe('text, line breaks and characters', () => {
  test('plain text is one token, exactly as typed: HTML, entities and every character', () => {
    assert.deepEqual(parse('hello'), [T('hello')]);
    for (const s of ['<b>x</b>', '&amp; &lt; &#106;', '<script>alert(1)</script>', 'a < b > c "q" \'r\'', '# h', '> q', '* i', '+ p', '1. n', 'é 😀']) {
      assert.deepEqual(parse(s), [T(s)], s);
    }
    assert.deepEqual(parse('<b>x</b>'), [T('<b>x</b>')]);
  });

  test('a line break is one token: LF, CR LF and a lone CR', () => {
    assert.deepEqual(parse('a\nb'), [T('a'), BR, T('b')]);
    assert.deepEqual(parse('a\r\nb'), [T('a'), BR, T('b')]);
    assert.deepEqual(parse('a\rb'), [T('a'), BR, T('b')]);
    assert.deepEqual(parse('\n\n'), [BR, BR]);
    assert.deepEqual(parse('\r\n\r\n'), [BR, BR]);
    assert.deepEqual(parse('\n\r'), [BR, BR]);
    assert.deepEqual(parse('a\n'), [T('a'), BR]);
    assert.deepEqual(parse('\na'), [BR, T('a')]);
    assert.deepEqual(parse('a\n\nb'), [T('a'), BR, BR, T('b')]);
  });

  test('U+2028, U+2029, U+E000 and U+E001 are text like any other character', () => {
    for (const c of [LS, PS, E000, E001]) {
      assert.deepEqual(parse('a' + c + 'b'), [T('a' + c + 'b')]);
      assert.deepEqual(parse(c), [T(c)]);
    }
    assert.deepEqual(parse(`${E000}0${E001} https://a.com/x`), [T(`${E000}0${E001} `), LINK('https://a.com/x', 'https://a.com/x', 'https://a.com/x')]);
    assert.deepEqual(parse('[l' + E001 + 'l](https://a.com/x)'), [LINK('https://a.com/x', 'l' + E001 + 'l', '[l' + E001 + 'l](https://a.com/x)')]);
  });
});

describe('item 10: the pinned results', () => {
  const pins = [
    ['**a*', [I(T('*a'))]],
    ['***a***', [B(T('*a')), T('*')]],
    ['2 * 3 * 4', [T('2 '), I(T(' 3 ')), T(' 4')]],
    ['*a **b** c*', [I(T('a '), B(T('b')), T(' c'))]],
    ['`**x**`', [C(T('**x**'))]],
    ['**a `b** c`', [T('**a '), C(T('b** c'))]],
    ['``', [T('``')]],
    ['``x`', [T('`'), C(T('x'))]],
    ['**a\nb**', [T('**a'), BR, T('b**')]],
    ['# h', [T('# h')]],
    ['> q', [T('> q')]],
    ['* i', [T('* i')]],
    ['- i', [L(It('- ', T('i')))]],
    ['- a\n- b\nc', [L(It('- ', T('a')), It('- ', T('b'))), BR, T('c')]],
    ['x\n- a', [T('x'), BR, L(It('- ', T('a')))]],
    ['- a\n\n- b', [L(It('- ', T('a'))), BR, BR, L(It('- ', T('b')))]],
    [' \t- a', [L(It(' \t- ', T('a')))]],
    ['- - a', [L(It('- ', T('- a')))]],
    ['-a', [T('-a')]],
    ['- ', [T('- ')]],
    ['--- ', [T('--- ')]],
    ['-\ta', [T('-\ta')]],
    ['a - b', [T('a - b')]],
    ['- **a\n- b**', [L(It('- ', T('**a')), It('- ', T('b**')))]],
    ['- `a\n- b', [L(It('- ', T('`a')), It('- ', T('b')))]],
    ['- *x*', [L(It('- ', I(T('x'))))]],
    ['- a\r\n- b', [L(It('- ', T('a')), It('- ', T('b')))]],
    ['- a\r- b', [L(It('- ', T('a')), It('- ', T('b')))]],
    ['  - b after\n- a', [L(It('  - ', T('b after')), It('- ', T('a')))]],
    ['- a\n  - b', [L(It('- ', T('a')), It('  - ', T('b')))]],
    ['- a\n* b', [L(It('- ', T('a'))), BR, T('* b')]],
    ['+ a\n1. b', [T('+ a'), BR, T('1. b')]],
    ['****', [I(T('*')), T('*')]],
    ['**', [T('**')]],
    ['*', [T('*')]],
    ['* *', [I(T(' '))]],
    ['**a**', [B(T('a'))]],
    ['a *b* c', [T('a '), I(T('b')), T(' c')]],
    ['*a\nb*', [T('*a'), BR, T('b*')]],
    ['`a\nb`', [T('`a'), BR, T('b`')]],
    ['`a*b*c`', [C(T('a*b*c'))]],
    ['*a `b* c`', [T('*a '), C(T('b* c'))]],
  ];
  for (const [input, expected] of pins) {
    test(JSON.stringify(input), () => {
      const tree = parse(input);
      assert.deepEqual(tree, expected);
      checkTree(tree);
      assert.equal(rebuild(tree), withLF(input));
    });
  }

  test('a non-breaking space or another white-space character before the hyphen is not a marker', () => {
    for (const w of [ch(0xa0), ch(0x2003), ch(0x3000), ch(0x0b), ch(0x0c)]) {
      const s = w + '- a';
      assert.deepEqual(parse(s), [T(s)], JSON.stringify(s));
    }
  });

  test('an item inside a link line: the link is a unit, and a label that starts with "- " is no marker', () => {
    const tree = parse('- [a](https://x.com)\n- https://y.com.');
    assert.deepEqual(tree, [L(
      It('- ', LINK('https://x.com/', 'a', '[a](https://x.com)')),
      It('- ', LINK('https://y.com/', 'https://y.com', 'https://y.com'), T('.')),
    )]);
    assert.deepEqual(parse('- https://a.com.'), [L(It('- ', LINK('https://a.com/', 'https://a.com', 'https://a.com'), T('.')))]);
    assert.deepEqual(parse('[- a](https://x.com)'), [LINK('https://x.com/', '- a', '[- a](https://x.com)')]);
  });

  test('the deepest trees', () => {
    const deep = parse('*a **b *`c`* d** e*');
    assert.deepEqual(deep, [I(T('a '), B(T('b '), I(C(T('c'))), T(' d')), T(' e'))]);
    checkTree(deep);
    const inList = parse('- *a **b *`c`* d** e*');
    assert.deepEqual(inList, [L(It('- ', I(T('a '), B(T('b '), I(C(T('c'))), T(' d')), T(' e'))))]);
    checkTree(inList);
    // a link is a leaf anywhere below
    const withLink = parse('*a **b *`c https://a.com/x`* d** e*');
    checkTree(withLink);
    assert.equal(linksOf(withLink).length, 1);
  });

  test('a code span holds text and links only, and a link inside it stays a link', () => {
    assert.deepEqual(parse('`see https://a.com/x ` after'), [C(T('see '), LINK('https://a.com/x', 'https://a.com/x', 'https://a.com/x'), T(' ')), T(' after')]);
    assert.deepEqual(parse('`[a](https://b.com)`'), [C(LINK('https://b.com/', 'a', '[a](https://b.com)'))]);
  });
});

describe('links (items 8 and 9)', () => {
  test('B2: [label](url) is one link, the label shown, and the url inside it is not linked again', () => {
    const tree = parse('See [Example site](https://example.com/docs) for details');
    assert.deepEqual(tree, [T('See '), LINK('https://example.com/docs', 'Example site', '[Example site](https://example.com/docs)'), T(' for details')]);
    assert.deepEqual(parse('[see https://inner.com/x here](https://outer.com/y)').length, 1);
  });

  test('a double quote in the host stays in the href, as new URL() keeps it there; a quote after the host is encoded (FX0-1)', () => {
    // Classic links the same strings (parity), so the new app links them too. A renderer sets href through the DOM, never as HTML text.
    assert.deepEqual(parse('http://a.b"c'), [LINK('http://a.b"c/', 'http://a.b"c', 'http://a.b"c')]);
    assert.equal(parse('http://a.b%22c')[0].href, 'http://a.b"c/');
    assert.equal(parse('[x](http://a.b"c)')[0].href, 'http://a.b"c/');
    assert.equal(parse('https://a.com"onmouseover="alert(1)')[0].href, 'https://a.com"onmouseover="alert(1)/');
    assert.equal(parse('https://a.com/p"q?r="s#t"x')[0].href, 'https://a.com/p%22q?r=%22s#t%22x');
  });

  test('a bare URL is one link whose source is the typed URL, and whose text is the URL while it is short', () => {
    assert.deepEqual(parse('Read https://example.com/page now'), [T('Read '), LINK('https://example.com/page', 'https://example.com/page', 'https://example.com/page'), T(' now')]);
  });

  test('an empty label shows the shortened URL; a label that is the URL does too; any other label shows as typed, Markdown and all', () => {
    assert.equal(parse('[](https://a.com/x)')[0].text, 'https://a.com/x');
    assert.equal(parse('[https://a.com/x](https://a.com/x)')[0].text, 'https://a.com/x');
    const t = parse('[**b** `c`](https://a.com/x)');
    assert.deepEqual(t, [LINK('https://a.com/x', '**b** `c`', '[**b** `c`](https://a.com/x)')]);
    assert.equal(parse('[a & <b>](https://a.com/x)')[0].text, 'a & <b>');
  });

  test('links inside bold, italic and code, and nothing inside a link is matched again', () => {
    assert.deepEqual(parse('**see https://a.com/x ok**'), [B(T('see '), LINK('https://a.com/x', 'https://a.com/x', 'https://a.com/x'), T(' ok'))]);
    assert.deepEqual(parse('*[a](https://a.com/x)*'), [I(LINK('https://a.com/x', 'a', '[a](https://a.com/x)'))]);
    // the ** after the URL is trimmed from the bare URL (the link's source ends before it), so the bold pass sees a link unit between two **
    assert.deepEqual(parse('**https://a.com/x**'), [B(LINK('https://a.com/x', 'https://a.com/x', 'https://a.com/x'))]);
    assert.equal(rebuild(parse('**https://a.com/x**')), '**https://a.com/x**');
    assert.deepEqual(parse('https://a.com/*x*y'), [LINK('https://a.com/*x*y', 'https://a.com/*x*y', 'https://a.com/*x*y')]);
    assert.deepEqual(parse('*see https://x.com*'), [I(T('see '), LINK('https://x.com/', 'https://x.com', 'https://x.com'))]);
  });

  test('href is new URL(typed).href, title equals it, and source is the typed construct', () => {
    const cases = [
      ['http://example.com', 'http://example.com/'],
      ['HTTPS://EXAMPLE.COM/Path', 'https://example.com/Path'],
      ['https://bücher.example/x', 'https://xn--bcher-kva.example/x'],
      ['https://a.com:443/x', 'https://a.com/x'],
      ['https://a.com/a b'.replace(' ', '%20'), 'https://a.com/a%20b'],
    ];
    for (const [typed, href] of cases) {
      const [token] = parse(typed);
      assert.equal(token.type, 'link', typed);
      assert.equal(token.href, href);
      assert.equal(token.title, href);
      assert.equal(token.source, typed);
      assert.equal(new URL(typed).href, href);
    }
    const [bracket] = parse('[x](HTTP://A.COM)');
    assert.equal(bracket.href, 'http://a.com/');
    assert.equal(bracket.source, '[x](HTTP://A.COM)');
  });

  test('a bare link ends before trailing punctuation: each character stays text after the link', () => {
    for (const c of ['.', ',', ';', ':', '!', '?', "'", '"', '*']) {
      const tree = parse(`see https://example.org/short${c}`);
      assert.deepEqual(tree, [T('see '), LINK('https://example.org/short', 'https://example.org/short', 'https://example.org/short'), T(c)], c);
    }
    const spans = (s) => linksOf(parse(s)).map((l) => l.source);
    assert.deepEqual(spans('https://x.com/a).'), ['https://x.com/a']);
    assert.deepEqual(spans('https://x.com/a?!.,;:'), ['https://x.com/a']);
    assert.deepEqual(spans('https://x.com/a"\').'), ['https://x.com/a']);
    assert.equal(rebuild(parse('https://x.com/a"\').')), 'https://x.com/a"\').');
    assert.deepEqual(spans('(https://a.com/x)'), ['https://a.com/x']);
    assert.deepEqual(spans('https://en.wikipedia.org/wiki/Foo_(bar)'), ['https://en.wikipedia.org/wiki/Foo_(bar)']);
    assert.deepEqual(spans('(see https://en.wikipedia.org/wiki/Foo_(bar))'), ['https://en.wikipedia.org/wiki/Foo_(bar)']);
    assert.deepEqual(spans('https://en.wikipedia.org/wiki/Foo_(bar).'), ['https://en.wikipedia.org/wiki/Foo_(bar)']);
    assert.deepEqual(spans('https://a.com/((x)'), ['https://a.com/((x)']);
    assert.deepEqual(spans('[a](https://x.com/y.)'), ['[a](https://x.com/y.)']);
    assert.deepEqual(spans('[a](https://x.com/y))'), ['[a](https://x.com/y)']);
    assert.deepEqual(spans('https://a.com/x.https://b.com'), ['https://a.com/x.https://b.com']);
    assert.deepEqual(spans('https://a.com/x. https://b.com/y.'), ['https://a.com/x', 'https://b.com/y']);
  });

  test('what never becomes a link: javascript:, data:, relative, credentials, a space in the URL, a rejected candidate is text whole', () => {
    for (const s of ['[a](javascript:alert(1))', '[a](JaVaScRiPt:alert(1))', '[a](data:text/html,<script>alert(1)</script>)', '[a](vbscript:msgbox(1))', '[a](mailto:a@b.c)', '[a](b)',
      '[a](/rel)', '[a](//host/x)', '[a](#frag)', '[a]()', '[a](&#106;avascript:alert(1))', '[a](java\tscript:alert(1))', '[a](  javascript:alert(1))', '[a](https://a.com/ x)',
      '[a](https://user:pw@a.com/)', '[a](https:example.com)', 'https://user:pw@a.com/x', 'https://user@a.com/x', 'https://', 'https://.', 'https://[x](https://ok.com)',
      'www.example.com and example.com and ftp://a.com', 'https://a.com/' + ch(1) + 'x']) {
      assert.deepEqual(linksOf(parse(s)), [], s);
      assert.equal(rebuild(parse(s)), s);
    }
    assert.deepEqual(parse('[see https://inner.com/x](javascript:alert(1)) then https://after.com/z').filter((t) => t.type === 'link').map((l) => l.href), ['https://after.com/z']);
    assert.deepEqual(parse('[a](b) https://c.com'), [T('[a](b) '), LINK('https://c.com/', 'https://c.com', 'https://c.com')]);
    assert.deepEqual(parse('https://a.com/x y'), [LINK('https://a.com/x', 'https://a.com/x', 'https://a.com/x'), T(' y')]);
    assert.deepEqual(parse('https://a.com/x' + ch(0xa0) + 'y'), [LINK('https://a.com/x', 'https://a.com/x', 'https://a.com/x'), T(ch(0xa0) + 'y')]);
  });

  test('a line break ends a [label](url): the brackets are text around the bare link', () => {
    assert.deepEqual(parse('[a\nb](https://x.com)'), [T('[a'), BR, T('b]('), LINK('https://x.com/', 'https://x.com', 'https://x.com'), T(')')]);
    assert.deepEqual(parse('[a](https://ok.com/\nfoo)'), [T('[a]('), LINK('https://ok.com/', 'https://ok.com/', 'https://ok.com/'), BR, T('foo)')]);
    assert.equal(linksOf(parse('[a\r\nb](https://x.com)\n[c](https://y.com)')).length, 2);
  });

  test('classic\'s quirks follow: https://@a.com/x and https:///a.com link, and a backtick is not trailing punctuation', () => {
    assert.equal(linksOf(parse('https://@a.com/x')).length, 1);
    assert.equal(linksOf(parse('https:///a.com')).length, 1);
    assert.deepEqual(linksOf(parse('`https://a.com/x`')).map((l) => l.source), ['https://a.com/x`']);
  });

  test('the corpora: every output is a well-formed tree that rebuilds the input, and every link is safe', () => {
    for (const s of [...CORPUS, ...MD_CORPUS_EXTRA]) {
      const tree = parse(s);
      try {
        checkTree(tree);
      } catch (err) {
        assert.fail(`${JSON.stringify(s)}: ${err.message}`);
      }
      assert.equal(rebuild(tree), withLF(s), JSON.stringify(s));
      assert.deepEqual(JSON.parse(JSON.stringify(tree)), tree);
      for (const l of linksOf(tree)) assert.ok(isSafeLinkURL(l.source.startsWith('[') ? l.source.slice(l.source.indexOf('](') + 2, -1) : l.source), JSON.stringify(s));
    }
  });
});

describe('isSafeLinkURL and trimBareURL', () => {
  test('isSafeLinkURL accepts http and https as typed, and refuses the rest', () => {
    for (const url of ['https://example.com', 'http://example.com/one', 'HTTPS://EXAMPLE.COM/A', 'https://a.com:8080/x#y', 'https://[::1]/x', 'https://.', 'https://a.com/(x)', 'https://a.com/"q"']) assert.equal(isSafeLinkURL(url), true, url);
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'mailto:a@b.c', 'ftp://a.com', '/path', '//a.com', 'https:example.com', 'https://', 'https://user@example.com', 'https://:pw@example.com',
      'https://a.com/ x', ' https://a.com', 'https://a.com\n', 'https://a.com/' + ch(0), 'https://a.com/' + ch(0x7f), 'https://a.com/' + ch(0xa0) + 'x', 'https://[x]', 'https://exa%20mple.com/', '']) assert.equal(isSafeLinkURL(url), false, JSON.stringify(url));
    for (const v of [null, undefined, 0, {}, ['https://a.com'], true]) assert.equal(isSafeLinkURL(v), false);
  });

  test('trimBareURL: the punctuation and a ) the URL did not open', () => {
    assert.equal(trimBareURL('https://a.com/x.,;:!?\'"*'), 'https://a.com/x');
    assert.equal(trimBareURL('https://a.com/x)'), 'https://a.com/x');
    assert.equal(trimBareURL('https://a.com/(x)'), 'https://a.com/(x)');
    assert.equal(trimBareURL('https://a.com/(x))).'), 'https://a.com/(x)');
    assert.equal(trimBareURL('https://a.com/`'), 'https://a.com/`');
    assert.equal(trimBareURL(''), '');
  });
});

describe('R3: the shown text of a link', () => {
  const x = (n) => 'x'.repeat(n);

  test('a URL of 40 code points shows as typed, a longer one shows its host and path: the scheme is dropped', () => {
    const u40 = 'https://a.com/' + x(26);
    assert.equal([...u40].length, 40);
    assert.equal(linkDisplayText(u40), u40);
    assert.equal(parse(u40)[0].text, u40);
    const u41 = 'https://a.com/' + x(27);
    assert.equal([...u41].length, 41);
    assert.equal(linkDisplayText(u41), 'a.com/' + x(27));
    assert.equal(parse(u41)[0].text, 'a.com/' + x(27));
    assert.equal(parse(u41)[0].href, u41);
  });

  test('a path that does not fit is cut after 40 - 1 - length(host) code points, with U+2026: the result is 40 code points', () => {
    const shown = linkDisplayText('https://a.com/' + x(60));
    assert.equal(shown, 'a.com/' + x(33) + ELL);
    assert.equal([...shown].length, 40);
  });

  test('F3\'s long URL shows its host and the start of its path', () => {
    const f3 = 'https://www.example-university.edu/courses/fall-2026/chemistry-101/lecture-notes/week-12/thermodynamics-and-entropy-review-sheet-final-version-v3.pdf?utm_source=newsletter&session=abcdefghijklmnopqrstuvwxyz0123456789';
    assert.equal(linkDisplayText(f3), 'www.example-university.edu/courses/fall' + ELL);
    assert.equal(parse(f3 + ' x')[0].text, 'www.example-university.edu/courses/fall' + ELL);
  });

  test('the hostname is never cut: a host of 60 characters with a path is the host and U+2026, with no path the host alone', () => {
    const host = 'a'.repeat(52) + '.example';
    assert.equal(host.length, 60);
    assert.equal(linkDisplayText('https://' + host + '/x'), host + ELL);
    assert.equal(linkDisplayText('https://' + host + '/' + x(80)), host + ELL);
    assert.equal(linkDisplayText('https://' + host), host);
    assert.equal(linkDisplayText('https://' + host + '/'), host);
  });

  test('a cut never splits a surrogate pair, and never leaves a % or %E at the end', () => {
    const emoji = String.fromCodePoint(0x1f600);
    const cut = linkDisplayText('https://a.com/' + x(32) + emoji + x(40));
    assert.equal(cut, 'a.com/' + x(32) + emoji + ELL);
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(cut), 'no lone surrogate');
    // a bad escape keeps the encoded form, so the cut can fall inside one
    assert.equal(linkDisplayText('https://a.com/' + x(32) + '%E0%A4%A' + x(40)), 'a.com/' + x(32) + ELL);
    assert.equal(linkDisplayText('https://a.com/' + x(31) + '%E0%A4%A' + x(40)), 'a.com/' + x(31) + ELL);
    assert.equal(linkDisplayText('https://a.com/' + x(30) + '%E0%A4%A' + x(40)), 'a.com/' + x(30) + '%E0' + ELL);
  });

  test('decodeURI shows %C3%A9 as the letter, a bad escape keeps the encoded form, the port is kept (the default one dropped), the host is lower case', () => {
    assert.equal(linkDisplayText('https://a.com/caf%C3%A9/' + x(60)), 'a.com/café/' + x(28) + ELL);
    assert.equal(linkDisplayText('https://a.com/%E0%A4%A/' + x(60)), 'a.com/%E0%A4%A/' + x(24) + ELL);
    assert.equal(linkDisplayText('HTTPS://EXAMPLE.COM:8080/' + x(60)), 'example.com:8080/' + x(22) + ELL);
    assert.equal(linkDisplayText('https://EXAMPLE.com:443/' + x(60)), 'example.com/' + x(27) + ELL);
    assert.equal(linkDisplayText('http://a.com:80/' + x(60)), 'a.com/' + x(33) + ELL);
  });

  test('control, format and separator characters in a URL become U+FFFD, in a short and in a long URL, while href keeps the address', () => {
    for (const c of [RLO, LRI, PDI, ZWSP, LRM, ZWJ, SHY, NEL]) {
      const short = 'https://a.com/x' + c + 'y';
      assert.equal(isSafeLinkURL(short), true, `U+${c.charCodeAt(0).toString(16)} passes isSafeLinkURL`);
      assert.equal(linkDisplayText(short), 'https://a.com/x' + FFFD + 'y');
      const longURL = 'https://a.com/x' + c + 'y' + x(60);
      assert.equal(linkDisplayText(longURL), 'a.com/x' + FFFD + 'y' + x(30) + ELL);
      const [token] = parse(short);
      assert.equal(token.text, 'https://a.com/x' + FFFD + 'y');
      assert.equal(token.href, new URL(short).href);
      assert.ok(!/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(token.href), 'href holds none of them raw');
      assert.equal(token.source, short);
    }
  });

  test('in a long URL the escapes %0A, %00, %C2%85 and %E2%80%A8 show as U+FFFD, never as a line feed, NUL, U+0085 or U+2028', () => {
    const shown = linkDisplayText('https://a.com/a%0Ab%00c%C2%85d%E2%80%A8e' + x(60));
    assert.equal(shown, 'a.com/a' + FFFD + 'b' + FFFD + 'c' + FFFD + 'd' + FFFD + 'e' + x(24) + ELL);
    assert.ok(!/[\n\r\u0000\u0085\u2028\u2029]/.test(shown));
    // and when the whole rest fits
    assert.equal(linkDisplayText('https://abc.com/a%0Ab%00c%C2%85d%E2%80%A8e'), 'abc.com/a' + FFFD + 'b' + FFFD + 'c' + FFFD + 'd' + FFFD + 'e');
  });

  test('an IDN host: a short URL shows it as typed, a long one as the parser reads it (punycode), side by side', () => {
    assert.equal(linkDisplayText('https://bücher.example/x'), 'https://bücher.example/x');
    assert.equal(linkDisplayText('https://bücher.example/' + x(60)), 'xn--bcher-kva.example/' + x(17) + ELL);
    // a Cyrillic look-alike of paypal.com
    const fake = 'https://p' + ch(0x430) + 'ypal.com/' + x(60);
    assert.ok(linkDisplayText(fake).startsWith('xn--'));
  });

  test('a label equal to its URL is shortened, and any other label is not', () => {
    const url = 'https://a.com/' + x(60);
    assert.equal(parse(`[${url}](${url})`)[0].text, 'a.com/' + x(33) + ELL);
    assert.equal(parse(`[](${url})`)[0].text, 'a.com/' + x(33) + ELL);
    const label = 'y'.repeat(100);
    assert.equal(parse(`[${label}](${url})`)[0].text, label);
    assert.equal(parse(`[${url} ](${url})`)[0].text, url + ' ');
    // a label is the user's own words: as typed, even with a character that a URL's text would lose
    assert.equal(parse(`[a${RLO}b](${url})`)[0].text, `a${RLO}b`);
  });

  test('linkDisplayText of a refused or non-string URL is the empty string', () => {
    for (const v of ['javascript:alert(1)', 'https://', 'https://u@a.com/', '', 'b', 'https://a.com/ x', null, undefined, 5, {}, ['https://a.com']]) assert.equal(linkDisplayText(v), '', String(v));
  });
});

describe('the rebuild invariant: nothing is lost, duplicated or reordered', () => {
  test('every pinned case of this file, the corpora and 20,000 drawn strings rebuild the input (line breaks as a line feed) and are well-formed', () => {
    const pieces = ['*', '**', '`', '[', ']', '(', ')', '"', 'https://', 'a.com', '/', '.', ' ', '\t', '-', '- ', '\n- ', '\n', '\r', 'x', 'é', String.fromCodePoint(0x1f600)];
    const drawn = drawStrings({ seed: 0x5eed, count: 20000, pieces, maxLength: 24 });
    let tokens = 0;
    for (const s of [...CORPUS, ...MD_CORPUS_EXTRA, ...drawn]) {
      const tree = parse(s);
      tokens += tree.length;
      try {
        checkTree(tree);
        assert.equal(rebuild(tree), withLF(s));
      } catch (err) {
        assert.fail(`${JSON.stringify(s)}: ${err.message}`);
      }
    }
    assert.ok(tokens > 20000, 'the generator makes real trees');
    assert.ok(drawn.some((s) => linksOf(parse(s)).length > 0), 'and links');
    assert.ok(drawn.some((s) => parse(s).some((t) => t.type === 'list')), 'and lists');
    assert.ok(drawn.some((s) => JSON.stringify(parse(s)).includes('"bold"')), 'and bold');
  });
});
