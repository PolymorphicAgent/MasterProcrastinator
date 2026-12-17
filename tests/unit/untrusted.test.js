// Unit tests of js/untrusted.js (v1.1.3, brief items 9, 10 and 12): renderDescription (B6, B2), isSafeLinkURL, escapeHTML, and the
// file-type helpers sniffFileType and fileKind (B21). The file is pure and runs in a vm (tests/helpers/untrusted-vm.js).
//
// Every output of the corpus goes through `scan`, a tokenizer that reads HTML the way a browser does (whitespace and `/` separate
// attributes, unquoted values count) and throws on anything outside the allowed elements and attributes, on a `<` (or a stray `>`
// or quote) that survives in text, on an entity that escapeHTML doesn't make, and on an href that isSafeLinkURL refuses.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CORPUS } from '../helpers/desc-corpus.js';
import { MD_CORPUS_EXTRA } from '../helpers/md-corpus.js';
import { CLASSIC_DIRS } from '../helpers/paths.js';
import { loadUntrusted } from '../helpers/untrusted-vm.js';

const u = loadUntrusted();
const render = (text) => u.renderDescription(text);

const ELEMENTS = new Set(['a', 'b', 'i', 'code', 'h1', 'h2', 'h3', 'blockquote', 'ul', 'li', 'br']);
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decodeEntities = (s) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);

/**
 * Tokenize `html` like a browser and check it. Returns { text, links, tags } (text: the decoded text of the whole output, links:
 * [{ href, text }] in order, tags: every start tag name in order). Throws on anything the brief forbids.
 */
function scanWith(u, html) {
  let text = '';
  const links = [];
  const tags = [];
  let current = null; // the open <a>, collecting its text
  let i = 0;
  const fail = (message) => { throw new Error(`${message} at ${i} of ${JSON.stringify(html)}`); };
  const addText = (raw) => {
    if (/[<>"']/.test(raw)) fail(`a raw ${raw.match(/[<>"']/)[0]} in text`);
    const stray = raw.replace(/&(?:amp|lt|gt|quot|#39);/g, '');
    if (stray.includes('&')) fail('an entity that escapeHTML does not make');
    const decoded = decodeEntities(raw);
    text += decoded;
    if (current) current.text += decoded;
  };
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { addText(html.slice(i)); break; }
    addText(html.slice(i, lt));
    i = lt + 1;
    const closing = html[i] === '/';
    if (closing) i++;
    const nameMatch = /^[a-zA-Z][a-zA-Z0-9]*/.exec(html.slice(i));
    if (!nameMatch) fail('a < that starts no tag');
    const name = nameMatch[0];
    if (name !== name.toLowerCase() || !ELEMENTS.has(name)) fail(`the element ${name}`);
    i += name.length;
    const attrs = {};
    for (;;) {
      while (i < html.length && (/\s/.test(html[i]) || html[i] === '/')) i++;
      if (i >= html.length) fail('an unterminated tag');
      if (html[i] === '>') { i++; break; }
      const attr = /^[^\s/>=]+/.exec(html.slice(i));
      if (!attr) fail('an attribute with no name');
      i += attr[0].length;
      let value = '';
      while (i < html.length && /\s/.test(html[i])) i++;
      if (html[i] === '=') {
        i++;
        while (i < html.length && /\s/.test(html[i])) i++;
        if (html[i] === '"' || html[i] === "'") {
          const q = html[i];
          const end = html.indexOf(q, i + 1);
          if (end < 0) fail('an unterminated attribute value');
          value = html.slice(i + 1, end);
          i = end + 1;
        } else {
          const bare = /^[^\s>]*/.exec(html.slice(i))[0];
          value = bare;
          i += bare.length;
        }
      }
      if (closing) fail('an attribute on an end tag');
      if (attr[0] in attrs) fail(`${attr[0]} twice`);
      attrs[attr[0]] = value;
    }
    if (closing) {
      if (name === 'a') { links.push(current); current = null; }
      continue;
    }
    tags.push(name);
    if (name === 'a') {
      if (JSON.stringify(Object.keys(attrs).sort()) !== JSON.stringify(['href', 'rel', 'target'])) fail(`an <a> with the attributes ${Object.keys(attrs)}`);
      if (attrs.target !== '_blank' || attrs.rel !== 'noopener noreferrer') fail('an <a> with the wrong target or rel');
      const href = decodeEntities(attrs.href);
      if (!u.isSafeLinkURL(href)) fail(`an href that isSafeLinkURL refuses: ${href}`);
      if (/&(?!(?:amp|lt|gt|quot|#39);)/.test(attrs.href)) fail('an unescaped & in an href');
      current = { href, text: '' };
    } else if (Object.keys(attrs).length) {
      fail(`attributes on <${name}>`);
    }
  }
  if (current) fail('an unclosed <a>');
  return { text, links, tags };
}

const scan = (html) => scanWith(u, html);
const anchor = (href, text, hrefAttr) => `<a href="${hrefAttr ?? href}" target="_blank" rel="noopener noreferrer">${text ?? href}</a>`;

describe('escapeHTML', () => {
  test('turns & < > " \' into entities, and nothing else', () => {
    assert.equal(u.escapeHTML('& < > " \''), '&amp; &lt; &gt; &quot; &#39;');
    assert.equal(u.escapeHTML('plain text 123 é ✓'), 'plain text 123 é ✓');
    assert.equal(u.escapeHTML('&amp;'), '&amp;amp;');
    assert.equal(u.escapeHTML(''), '');
  });
});

describe('isSafeLinkURL', () => {
  test('accepts http and https URLs as typed', () => {
    for (const url of ['https://example.com', 'http://example.com/one', 'https://example.net/two?x=1&y=2', 'HTTPS://EXAMPLE.COM/A', 'https://a.com:8080/x#y',
      'https://[::1]/x', 'https://a.com/%20x', 'https://.', 'https://a.com/(x)', 'https://a.com/"q"']) {
      assert.equal(u.isSafeLinkURL(url), true, url);
    }
  });

  test('refuses other schemes, relative links, credentials, whitespace, control characters and non-strings', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'mailto:a@b.c', 'ftp://a.com', 'file:///etc/passwd', 'b', '/path', '//a.com',
      'https:example.com', 'http:example.com', 'https://', 'https://user@example.com', 'https://user:pw@example.com', 'https://:pw@example.com',
      'https://a.com/ x', ' https://a.com', 'https://a.com ', 'https://a.com\n', 'https://a.com\tb', 'https://a.com/\u0000', 'https://a.com/\u001f', 'https://a.com/\u007f',
      'https://a.com/\u00a0x', 'https://a.com/\u2003x', 'https://[x]', 'https://exa%20mple.com/', 'java\nscript:alert(1)', 'jav&#x09;ascript:alert(1)', '', ' ']) {
      assert.equal(u.isSafeLinkURL(url), false, JSON.stringify(url));
    }
    for (const v of [null, undefined, 0, {}, ['https://a.com'], true]) assert.equal(u.isSafeLinkURL(v), false);
  });
});

describe('renderDescription: the link pins as strings', () => {
  test('a bare URL is one link whose href and text are the typed string', () => {
    assert.equal(render('https://example.com/page'), anchor('https://example.com/page'));
    assert.equal(render('Read https://example.com/page now, **bold** and *slanted*'),
      'Read ' + anchor('https://example.com/page') + ' now, <b>bold</b> and <i>slanted</i>');
  });

  test('the href is the original string, never url.href: no trailing slash, no lowercasing, no punycode', () => {
    assert.equal(render('http://example.com'), anchor('http://example.com'));
    assert.equal(render('HTTPS://EXAMPLE.COM/Path'), anchor('HTTPS://EXAMPLE.COM/Path'));
    assert.equal(render('https://bücher.example/x'), anchor('https://bücher.example/x'));
  });

  test('& in a URL is escaped in the href and in the text, and the attribute decodes to the typed string', () => {
    assert.equal(render('https://example.net/two?x=1&y=2'), anchor('https://example.net/two?x=1&y=2', 'https://example.net/two?x=1&amp;y=2', 'https://example.net/two?x=1&amp;y=2'));
    assert.deepEqual(scan(render('https://example.net/two?x=1&y=2')).links, [{ href: 'https://example.net/two?x=1&y=2', text: 'https://example.net/two?x=1&y=2' }]);
  });

  test('Markdown that has no link in it: bold, italic, code, headings, quotes, lists', () => {
    assert.equal(render('**bold**'), '<b>bold</b>');
    assert.equal(render('*i*'), '<i>i</i>');
    assert.equal(render('`code`'), '<code>code</code>');
    assert.equal(render('# one\n## two\n### three'), '<h1>one</h1>\n<h2>two</h2>\n<h3>three</h3>');
    assert.equal(render('> quoted'), '<blockquote>quoted</blockquote>');
    assert.equal(render('- item'), '<ul><li>item</li></ul>');
  });

  test('line breaks: a blank line gives <br> as it always did (the rule is \\n$ with the m flag)', () => {
    assert.equal(render('line1\n\nline2\n'), 'line1<br>\nline2<br>');
    assert.equal(render('a\nb'), 'a\nb');
  });

  test('B2: [label](url) is one link and the URL inside it is not linked again', () => {
    const html = render('See [Example site](https://example.com/docs) for details');
    assert.equal(html, 'See ' + anchor('https://example.com/docs', 'Example site') + ' for details');
    assert.deepEqual(scan(html).links, [{ href: 'https://example.com/docs', text: 'Example site' }]);
    assert.equal(scan(html).text, 'See Example site for details');
  });

  test('an empty label shows the URL, and the label has no Markdown in it', () => {
    assert.equal(render('[](https://a.com/x)'), anchor('https://a.com/x'));
    assert.equal(render('[**b** `c`](https://a.com/x)'), anchor('https://a.com/x', '**b** `c`'));
    assert.equal(render('[a & <b>](https://a.com/x)'), anchor('https://a.com/x', 'a &amp; &lt;b&gt;'));
  });

  test('two links on two lines', () => {
    const html = render('http://example.com/one\nhttps://example.net/two?x=1&y=2');
    assert.deepEqual(scan(html).links.map((l) => l.href), ['http://example.com/one', 'https://example.net/two?x=1&y=2']);
  });

  test('a description that is not a string renders as empty', () => {
    for (const v of [undefined, null, 0, 12, {}, ['x'], true]) assert.equal(render(v), '');
    assert.equal(render(''), '');
  });
});

describe('renderDescription: a bare link ends before trailing punctuation (the owner, 2026-12-07)', () => {
  test('each trimmed character stays as text after the link', () => {
    for (const c of ['.', ',', ';', ':', '!', '?', "'", '"', '*']) {
      const html = render(`see https://example.org/short${c}`);
      const link = anchor('https://example.org/short');
      if (c === '*') assert.equal(html, 'see ' + link + '*', c);
      else assert.equal(html, 'see ' + link + escapedChar(c), c);
    }
  });

  test('the full stop of the old pin: https://example.org/short. links https://example.org/short with the . after it', () => {
    assert.equal(render('https://example.org/short.'), anchor('https://example.org/short') + '.');
    assert.deepEqual(scan(render('see https://example.org/short.')).links, [{ href: 'https://example.org/short', text: 'https://example.org/short' }]);
  });

  test('several in a row', () => {
    assert.equal(render('https://x.com/a).'), anchor('https://x.com/a') + ').');
    assert.equal(render('https://x.com/a?!.,;:'), anchor('https://x.com/a') + '?!.,;:');
    assert.equal(render('https://x.com/a"\').'), anchor('https://x.com/a') + '&quot;&#39;).');
  });

  test('a ) is trimmed only when the URL holds more ) than (', () => {
    assert.equal(render('(https://a.com/x)'), '(' + anchor('https://a.com/x') + ')');
    assert.equal(render('https://en.wikipedia.org/wiki/Foo_(bar)'), anchor('https://en.wikipedia.org/wiki/Foo_(bar)'));
    assert.equal(render('(see https://en.wikipedia.org/wiki/Foo_(bar))'), '(see ' + anchor('https://en.wikipedia.org/wiki/Foo_(bar)') + ')');
    assert.equal(render('https://en.wikipedia.org/wiki/Foo_(bar).'), anchor('https://en.wikipedia.org/wiki/Foo_(bar)') + '.');
    assert.equal(render('https://a.com/((x)'), anchor('https://a.com/((x)'));
  });

  test('a trailing * is the italic closing: *see https://x.com* is an italic "see" and its link', () => {
    assert.equal(render('*see https://x.com*'), '<i>see ' + anchor('https://x.com') + '</i>');
  });

  test('[label](url) is not trimmed', () => {
    assert.equal(render('[a](https://x.com/y.)'), anchor('https://x.com/y.', 'a'));
    assert.equal(render('[a](https://x.com/y))'), anchor('https://x.com/y', 'a') + ')');
  });

  test('https://. trims down to https:// and is plain text, with its . inside the candidate', () => {
    assert.equal(render('https://.'), 'https://.');
    assert.equal(render('see https://. and https://a.com/x'), 'see https://. and ' + anchor('https://a.com/x'));
    assert.equal(render('https://'), 'https://');
  });

  test('https://[x](https://ok.com) is one bare candidate that new URL() refuses: plain text as a whole', () => {
    const html = render('https://[x](https://ok.com)');
    assert.equal(html, 'https://[x](https://ok.com)');
    assert.deepEqual(scan(html).links, []);
  });

  test('a [a](b) inside a bare URL stays part of that URL', () => {
    assert.equal(render('https://a.com/[a](b)'), anchor('https://a.com/[a](b)'));
  });

  test('a bare URL inside the label of an accepted [a](b) is text, not a link', () => {
    const html = render('[see https://inner.com/x here](https://outer.com/y)');
    assert.deepEqual(scan(html).links, [{ href: 'https://outer.com/y', text: 'see https://inner.com/x here' }]);
  });

  test('a rejected [a](b) is plain text as a whole, nothing inside it links, and the scan resumes after its )', () => {
    const html = render('[see https://inner.com/x](javascript:alert(1)) then https://after.com/z');
    assert.deepEqual(scan(html).links, [{ href: 'https://after.com/z', text: 'https://after.com/z' }]);
    assert.equal(scan(html).text, '[see https://inner.com/x](javascript:alert(1)) then https://after.com/z');
    // the ) that closes the rejected construct is the first one: the second belongs to the text after it
    assert.equal(render('[a](b) https://c.com'), '[a](b) ' + anchor('https://c.com'));
  });

  test('the scan after an accepted bare URL starts at its trimmed end, so trimmed text is scanned as text', () => {
    assert.equal(render('https://a.com/x.https://b.com'), anchor('https://a.com/x.https://b.com'));
    assert.equal(render('https://a.com/x. https://b.com/y.'), anchor('https://a.com/x') + '. ' + anchor('https://b.com/y') + '.');
  });
});

function escapedChar(c) {
  return u.escapeHTML(c);
}

describe('renderDescription: what never becomes a link', () => {
  test('[a](b) with javascript:, data:, vbscript:, mailto: and relative targets is plain text as typed (escaped)', () => {
    for (const target of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', 'mailto:a@b.c', 'b', '/rel', '../up', '//host/x', '#frag', '']) {
      const typed = `[a](${target})`;
      const html = render(typed);
      const scanned = scan(html);
      assert.deepEqual(scanned.links, [], target);
      assert.equal(scanned.text, typed.replace(/\n/g, ''), target);
      assert.equal(html, u.escapeHTML(typed), target);
    }
  });

  test('entity-encoded and obfuscated schemes are plain text', () => {
    for (const typed of ['[a](&#106;avascript:alert(1))', '[a](&#x6A;avascript:alert(1))', '[a](jav&#x09;ascript:alert(1))', '[a](java\tscript:alert(1))',
      '[a](  javascript:alert(1))', '[a](\u0001javascript:alert(1))', '[a](https://a.com/ x)', '[a](https://user:pw@a.com/)', '[a](https:example.com)']) {
      const html = render(typed);
      assert.deepEqual(scan(html).links, [], typed);
      assert.equal(scan(html).text, typed, typed);
    }
    // a tab ends a bare URL, and a [a](b) with a tab inside its url isn't a link either
    assert.equal(render('https://a.com\t&#106;avascript:x'), anchor('https://a.com') + '\t&amp;#106;avascript:x');
  });

  test('credentials, control characters and spaces refuse a bare URL, or end it', () => {
    assert.equal(render('https://user:pw@a.com/x'), 'https://user:pw@a.com/x');
    assert.equal(render('https://user@a.com/x'), 'https://user@a.com/x');
    assert.equal(render('https://a.com/\u0001x'), 'https://a.com/\u0001x'); // a control character: the candidate is refused whole
    assert.equal(render('https://a.com/x y'), anchor('https://a.com/x') + ' y');
    assert.equal(render('https://a.com/x\u00a0y'), anchor('https://a.com/x') + '\u00a0y', 'a no-break space ends the candidate');
  });

  // v1.1.3, R9 (LNK-2): a line break ends a [label](url) candidate, in the label and in the url. The older `.` also stopped at U+2028 and
  // U+2029; the scan here stops only at \r and \n, so those two stay inside a label or a url. That is harmless (a label is text, and
  // a url with one in it is refused by isSafeLinkURL) and is not pinned.
  test('a line break in the label ends the candidate: the brackets are text around the bare link', () => {
    assert.equal(render('[a\nb](https://x.com)'), '[a\nb](' + anchor('https://x.com') + ')');
    assert.equal(render('[a\rb](https://x.com)'), '[a\rb](' + anchor('https://x.com') + ')');
    assert.equal(render('[a\r\nb](https://x.com)'), '[a\r\nb](' + anchor('https://x.com') + ')');
  });

  test('a line break in the url ends the candidate: the link is the bare URL before it, and the rest is text', () => {
    assert.equal(render('[a](https://ok.com/\nfoo)'), '[a](' + anchor('https://ok.com/') + '\nfoo)');
    assert.equal(render('[a](https://ok.com/\rfoo)'), '[a](' + anchor('https://ok.com/') + '\rfoo)');
    assert.equal(render('[a](https://ok.com/\r\nfoo)'), '[a](' + anchor('https://ok.com/') + '\r\nfoo)');
  });

  test('a line break does not stop a later [label](url) on the next line from linking', () => {
    assert.equal(render('[a\nb](https://x.com)\n[c](https://y.com)'), '[a\nb](' + anchor('https://x.com') + ')\n' + anchor('https://y.com', 'c'));
  });

  test('uppercase schemes link as typed; other schemes and www. do not link', () => {
    assert.equal(render('HTTPS://A.COM/X'), anchor('HTTPS://A.COM/X'));
    assert.equal(render('Http://a.com'), anchor('Http://a.com'));
    assert.equal(render('www.example.com and example.com and ftp://a.com'), 'www.example.com and example.com and ftp://a.com');
  });

  test('parentheses and quotes in a URL cannot break out of the attribute', () => {
    const html = render('https://a.com/"onmouseover="alert(1)');
    assert.deepEqual(scan(html).links, [{ href: 'https://a.com/"onmouseover="alert(1)', text: 'https://a.com/"onmouseover="alert(1)' }]);
    assert.ok(html.includes('href="https://a.com/&quot;onmouseover=&quot;alert(1)"'));
    const html2 = render("https://a.com/'onmouseover='alert(1)'");
    assert.deepEqual(scan(html2).links.map((l) => l.href), ["https://a.com/'onmouseover='alert(1)"]);
    // a [label](url) ends at the first ): the rest is text. The quote and the < of the URL are in the href, escaped
    const html3 = render('[x](https://a.com/"><script>alert(1)</script>)');
    assert.deepEqual(scan(html3).links, [{ href: 'https://a.com/"><script>alert(1', text: 'x' }]);
    assert.equal(scan(html3).text, 'x</script>)');
    assert.deepEqual(scan(html3).tags, ['a']);
  });

  test('backticks around a URL: the link is cut out first, so the code rule cannot swallow the anchor', () => {
    // a backtick is not trailing punctuation, so the closing one is part of the candidate; what matters is that the anchor is whole
    const html = render('`https://a.com/x`');
    assert.equal(html, '`' + anchor('https://a.com/x`'));
    assert.deepEqual(scan(html).tags, ['a']);
  });

  test('a URL inside `code` markers with a space after it keeps the link outside the code rule', () => {
    const html = render('`see https://a.com/x ` after');
    assert.deepEqual(scan(html).links.map((l) => l.href), ['https://a.com/x']);
    assert.ok(scan(html).tags.includes('code'));
  });

  test('* inside a URL is not italic: Markdown never runs inside a link', () => {
    const html = render('https://a.com/*x*y');
    assert.equal(html, anchor('https://a.com/*x*y'));
    assert.equal(scan(html).tags.join(), 'a');
  });
});

describe('renderDescription: U+E000 and U+E001 in the text', () => {
  const OPEN = String.fromCharCode(0xe000);
  const CLOSE = String.fromCharCode(0xe001);
  const FFFD = String.fromCharCode(0xfffd);

  test('the raw characters become U+FFFD and cannot pose as a placeholder', () => {
    assert.equal(render(`a${OPEN}b${CLOSE}c`), `a${FFFD}b${FFFD}c`);
    assert.equal(render(`${OPEN}0${CLOSE} https://a.com/x`), `${FFFD}0${FFFD} ` + anchor('https://a.com/x'));
  });

  test('a placeholder-shaped text before any link does not pull an anchor in, and an index with no anchor never reaches the output', () => {
    for (const typed of [`${OPEN}0${CLOSE}`, `${OPEN}5${CLOSE}`, `${OPEN}${CLOSE}`, `https://a.com/x ${OPEN}0${CLOSE} https://b.com/y`, `${OPEN}999${CLOSE} [a](https://c.com/z)`]) {
      const html = render(typed);
      assert.equal(html.includes(OPEN) || html.includes(CLOSE), false, JSON.stringify(typed));
      scan(html);
    }
    assert.deepEqual(scan(render(`https://a.com/x ${OPEN}0${CLOSE} https://b.com/y`)).links.map((l) => l.href), ['https://a.com/x', 'https://b.com/y']);
    assert.equal(render(`https://a.com/x ${OPEN}0${CLOSE} https://b.com/y`), anchor('https://a.com/x') + ` ${FFFD}0${FFFD} ` + anchor('https://b.com/y'));
  });

  test('the characters inside a link and in a label become U+FFFD too', () => {
    assert.equal(render(`https://a.com/x${OPEN}y`), anchor(`https://a.com/x${FFFD}y`));
    assert.equal(render(`[l${CLOSE}l](https://a.com/x)`), anchor('https://a.com/x', `l${FFFD}l`));
  });
});

describe('renderDescription: $-patterns never reach a replacement string', () => {
  const dollars = ['$&', '$`', "$'", '$$', '$1', '$0', '$<x>', '$&$`$\'$$'];

  test('in a bare URL after an earlier link on the same line, each href equals the typed string', () => {
    for (const d of dollars) {
      const url = `https://b.com/p${d}q`;
      const html = render(`https://a.com/first then ${url}`);
      const links = scan(html).links;
      assert.deepEqual(links.map((l) => l.href), ['https://a.com/first', url], d);
      assert.deepEqual(links.map((l) => l.text), ['https://a.com/first', url], d);
    }
  });

  test('in a [label](url), and in the label, each after an earlier link on the same line', () => {
    for (const d of dollars) {
      const url = `https://b.com/p${d}q`;
      const html = render(`[one](https://a.com/first) then [two ${d}](${url})`);
      const links = scan(html).links;
      assert.deepEqual(links.map((l) => l.href), ['https://a.com/first', url], d);
      assert.deepEqual(links.map((l) => l.text), ['one', `two ${d}`], d);
    }
  });

  test('in plain text around links, and a $` in a URL does not paste an earlier anchor (or its quotes) into a later href', () => {
    const html = render('[x](https://a.com/"q") $` $\' $& $$ https://b.com/$`');
    const scanned = scan(html);
    assert.deepEqual(scanned.links.map((l) => l.href), ['https://a.com/"q"', 'https://b.com/$`']);
    assert.equal(scanned.tags.filter((t) => t === 'a').length, 2);
  });
});

for (const dir of CLASSIC_DIRS) {
  describe(`classic in ${dir}: renderDescription: the XSS corpus (OWASP filter evasion and more)`, () => {
    // each folder's own js/untrusted.js (v1.3.0, CLASSIC_DIRS), scanned with its own isSafeLinkURL
    const ud = loadUntrusted(dir);
    const render = (text) => ud.renderDescription(text);
    const scan = (html) => scanWith(ud, html);

    const corpus = [...CORPUS, ...MD_CORPUS_EXTRA]; // v1.2.0: the new app's extra strings go through classic's scanner too

    test('every output passes the scanner: only the allowed elements and attributes, no < from the input, only safe hrefs', () => {
      for (const typed of corpus) {
        const html = render(typed);
        try {
          scan(html);
        } catch (err) {
          assert.fail(`${JSON.stringify(typed)} gave ${JSON.stringify(html)}: ${err.message}`);
        }
      }
    });

    test('text that is no link or Markdown shows as typed: the decoded text of the output equals the input', () => {
      for (const typed of ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '&lt;b&gt; &amp; &#106;', '"><b>x</b>', "it's 5 > 3 & 2 < 4", '<a href="javascript:alert(1)">click</a>']) {
        assert.equal(scan(render(typed)).text, typed);
        assert.deepEqual(scan(render(typed)).tags, []);
      }
    });

    test('the output of the pinned B6 description has no b or img element and shows its markup as text', () => {
      const typed = 'before <b id="b06-injected">bold</b> <img id="b06-img" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onload="window.__b06 = 1"> after';
      const scanned = scan(render(typed));
      assert.deepEqual(scanned.tags, []);
      assert.equal(scanned.text, typed);
    });

    test('the allowed elements come out of Markdown only, and with no attributes except on <a>', () => {
      const typed = '# h1\n## h2\n### h3\n> quote\n**b** *i* `code`\n- item\n[l](https://a.com) https://b.com\n\n';
      const scanned = scan(render(typed));
      assert.deepEqual([...new Set(scanned.tags)].sort(), ['a', 'b', 'blockquote', 'br', 'code', 'h1', 'h2', 'h3', 'i', 'li', 'ul']);
    });

    test('a long run of unmatched markup stays linear', () => {
      const start = Date.now();
      render('[' .repeat(20000) + '](' + 'https://a.com/'.repeat(2000));
      render('*'.repeat(20000));
      render('https://' + 'a'.repeat(200000));
      assert.ok(Date.now() - start < 3000, 'took too long');
    });
  });
}

describe('the list rule takes linear time and gives the older rule\'s output (v1.1.3, R8: LNK-1, OPS-1)', () => {
  const OLD_RULE = (s) => s.replace(/^\s*[-*] (.*$)/gim, '<ul><li>$1</li></ul>');
  const LS = String.fromCharCode(0x2028); // built in code: R16's scan fails on the character itself in a file

  test('200,000 of a line break, a CR LF, a space and a line break, a line separator or a space render in under 500 ms each', () => {
    for (const [name, unit] of [['\\n', '\n'], ['\\r\\n', '\r\n'], ['space + \\n', ' \n'], ['U+2028', LS], ['space', ' ']]) {
      const typed = unit.repeat(200000);
      const start = Date.now();
      render(typed);
      const took = Date.now() - start;
      assert.ok(took < 500, `${name}: ${took} ms`);
    }
  });

  test('a long run of white space before an item is one list item, not a scan per line', () => {
    const start = Date.now();
    assert.equal(render('\n'.repeat(100000) + '- a'), '<ul><li>a</li></ul>');
    assert.ok(Date.now() - start < 500, 'took too long');
  });

  test('literal pins: a blank line before an item, an item after CR LF CR LF, an indented item, -a, "- " at the end, "* b"', () => {
    const rule = u.markdownListItems;
    assert.equal(rule('x\n\n- a'), 'x\n<ul><li>a</li></ul>');
    assert.equal(rule('x\r\n\r\n- a'), 'x\r<ul><li>a</li></ul>');
    assert.equal(rule('  - a'), '<ul><li>a</li></ul>');
    assert.equal(rule('-a'), '-a');
    assert.equal(rule('- '), '<ul><li></li></ul>');
    assert.equal(rule('* b'), '<ul><li>b</li></ul>');
    assert.equal(rule('a\n  \n * b\n- c'), 'a\n<ul><li>b</li></ul>\n<ul><li>c</li></ul>');
  });

  test('the named step gives the older regex\'s output on 30,000 short strings over line breaks, white space, - * a # (a fixed seed)', () => {
    const alphabet = ['\n', ' ', '\t', '\r', '-', '*', 'a', LS, ' ', '#'];
    let seed = 0x2f6e2b1; // mulberry32
    const next = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let n = 0; n < 30000; n++) {
      let typed = '';
      const length = Math.floor(next() * 15);
      for (let i = 0; i < length; i++) typed += alphabet[Math.floor(next() * alphabet.length)];
      assert.equal(u.markdownListItems(typed), OLD_RULE(typed), JSON.stringify(typed));
    }
  });

  test('renderDescription uses that step: a list item comes out of it', () => {
    assert.equal(render('a\n\n* b'), 'a\n<ul><li>b</li></ul>');
  });
});

describe('sniffFileType', () => {
  const bytes = (...parts) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
  const pad = (b, n = 32) => (b.length >= n ? b : Uint8Array.from([...b, ...new Array(n - b.length).fill(0)]));

  test('each magic', () => {
    assert.equal(u.sniffFileType(pad(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a]))), 'image/png');
    assert.equal(u.sniffFileType(pad(bytes([0xff, 0xd8, 0xff, 0xe0]))), 'image/jpeg');
    assert.equal(u.sniffFileType(pad(bytes('GIF87a'))), 'image/gif');
    assert.equal(u.sniffFileType(pad(bytes('GIF89a'))), 'image/gif');
    assert.equal(u.sniffFileType(pad(bytes('RIFF', [0, 0, 0, 0], 'WEBP'))), 'image/webp');
    assert.equal(u.sniffFileType(pad(bytes('%PDF-1.7\n'))), 'application/pdf');
  });

  test('exact lengths: the shortest head that still holds the magic', () => {
    assert.equal(u.sniffFileType(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
    assert.equal(u.sniffFileType(bytes([0xff, 0xd8, 0xff])), 'image/jpeg');
    assert.equal(u.sniffFileType(bytes('GIF89a')), 'image/gif');
    assert.equal(u.sniffFileType(bytes('RIFF', [1, 2, 3, 4], 'WEBP')), 'image/webp');
    assert.equal(u.sniffFileType(bytes('%PDF-')), 'application/pdf');
  });

  test('a magic that is cut short, wrong or in the wrong place is null', () => {
    assert.equal(u.sniffFileType(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a])), null);
    assert.equal(u.sniffFileType(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0b])), null);
    assert.equal(u.sniffFileType(bytes([0xff, 0xd8])), null);
    assert.equal(u.sniffFileType(bytes('GIF88a')), null);
    assert.equal(u.sniffFileType(bytes('GIF89')), null);
    assert.equal(u.sniffFileType(bytes('RIFF', [0, 0, 0, 0], 'WAVE')), null);
    assert.equal(u.sniffFileType(bytes('RIFF', [0, 0, 0, 0], 'WEB')), null);
    assert.equal(u.sniffFileType(bytes(' %PDF-')), null);
    assert.equal(u.sniffFileType(bytes('%PDF')), null);
    assert.equal(u.sniffFileType(pad(bytes('<!doctype html><script>'))), null);
    assert.equal(u.sniffFileType(pad(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))), null);
  });

  test('short and empty input', () => {
    assert.equal(u.sniffFileType(new Uint8Array(0)), null);
    assert.equal(u.sniffFileType(bytes([0x89])), null);
    assert.equal(u.sniffFileType(bytes([0x89], 'P')), null);
    assert.equal(u.sniffFileType([]), null);
    assert.equal(u.sniffFileType(undefined), null);
    assert.equal(u.sniffFileType(null), null);
  });

  test('an array of numbers works like a Uint8Array', () => {
    assert.equal(u.sniffFileType([0xff, 0xd8, 0xff, 0xdb]), 'image/jpeg');
  });

  describe('AVIF: ftyp at offset 4, avif or avis as the major brand (offset 8) or among the compatible brands (from offset 16)', () => {
    const ftyp = (size, major, ...compat) => pad(bytes([0, 0, 0, size], 'ftyp', major, [0, 0, 0, 0], ...compat), 32);

    test('the major brand', () => {
      assert.equal(u.sniffFileType(ftyp(24, 'avif', 'mif1', 'miaf')), 'image/avif');
      assert.equal(u.sniffFileType(ftyp(24, 'avis', 'mif1', 'miaf')), 'image/avif');
      assert.equal(u.sniffFileType(bytes([0, 0, 0, 12], 'ftyp', 'avif')), 'image/avif');
    });

    test('each compatible-brand position (16, 20, 24, 28) inside the box', () => {
      assert.equal(u.sniffFileType(ftyp(20, 'mif1', 'avif')), 'image/avif'); // offset 16
      assert.equal(u.sniffFileType(ftyp(24, 'mif1', 'miaf', 'avis')), 'image/avif'); // offset 20
      assert.equal(u.sniffFileType(ftyp(28, 'mif1', 'miaf', 'heic', 'avif')), 'image/avif'); // offset 24
      assert.equal(u.sniffFileType(ftyp(32, 'mif1', 'miaf', 'heic', 'heix', 'avis')), 'image/avif'); // offset 28
    });

    test('a brand beyond the ftyp box, or no avif brand, is not AVIF', () => {
      assert.equal(u.sniffFileType(ftyp(20, 'mif1', 'miaf', 'avif')), null); // the box ends at 20: the brand at 20 is outside it
      assert.equal(u.sniffFileType(ftyp(24, 'heic', 'mif1', 'heix')), null);
      assert.equal(u.sniffFileType(bytes([0, 0, 0, 12], 'ftyp', 'isom')), null); // an MP4 (video) is not an image
      assert.equal(u.sniffFileType(bytes([0, 0, 0, 12], 'ftxp', 'avif')), null);
      assert.equal(u.sniffFileType(bytes([0, 0, 0, 12], 'avif', 'ftyp')), null);
    });

    test('a head cut short inside the box reads what it has', () => {
      assert.equal(u.sniffFileType(bytes([0, 0, 0, 32], 'ftyp', 'mif1', [0, 0, 0, 0], 'av')), null);
      assert.equal(u.sniffFileType(bytes([0, 0, 0, 20], 'ftyp', 'mif1', [0, 0, 0, 0], 'avif')), 'image/avif');
    });
  });
});

describe('fileKind', () => {
  const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0);
  const html = Uint8Array.from([...'<!doctype html><script>alert(1)</script>'].map((c) => c.charCodeAt(0)));
  const none = new Uint8Array(0);

  test('a sniffed type wins over the Blob type, whatever the Blob says', () => {
    for (const t of ['image/png', 'text/html', 'application/octet-stream', '', 'image/svg+xml', 'text/plain']) assert.equal(u.fileKind(t, png), 'image/png', t);
  });

  test('without a sniffed type the Blob type decides: text/plain, svg, other-image, unsafe', () => {
    assert.equal(u.fileKind('text/plain', html), 'text/plain');
    assert.equal(u.fileKind('image/svg+xml', html), 'svg');
    assert.equal(u.fileKind('image/png', html), 'other-image'); // an image type over HTML bytes
    assert.equal(u.fileKind('image/bmp', none), 'other-image');
    assert.equal(u.fileKind('image/x-icon', none), 'other-image');
    assert.equal(u.fileKind('text/html', html), 'unsafe');
    assert.equal(u.fileKind('application/pdf', html), 'unsafe'); // a PDF is recognized by its bytes only
    assert.equal(u.fileKind('application/xhtml+xml', html), 'unsafe');
    assert.equal(u.fileKind('application/javascript', html), 'unsafe');
  });

  test('type parameters and case', () => {
    assert.equal(u.fileKind('text/plain;charset=utf-8', none), 'text/plain');
    assert.equal(u.fileKind('TEXT/PLAIN; charset=UTF-8', none), 'text/plain');
    assert.equal(u.fileKind('  text/plain ;x=y', none), 'text/plain');
    assert.equal(u.fileKind('IMAGE/SVG+XML;charset=utf-8', none), 'svg');
    assert.equal(u.fileKind('Image/Png', none), 'other-image');
    assert.equal(u.fileKind('text/html;charset=utf-8', none), 'unsafe');
  });

  test("'' and the octet-stream default are unsafe, and a non-string type is read as ''", () => {
    assert.equal(u.fileKind('', none), 'unsafe');
    assert.equal(u.fileKind('application/octet-stream', html), 'unsafe');
    assert.equal(u.fileKind(undefined, none), 'unsafe');
    assert.equal(u.fileKind(null, none), 'unsafe');
  });

  test('short and empty input falls back to the type', () => {
    assert.equal(u.fileKind('image/png', Uint8Array.of(0x89, 0x50)), 'other-image');
    assert.equal(u.fileKind('text/plain', undefined), 'text/plain');
  });

  test('the kinds that an <img> may be given the file for, and the type of a pill\'s copy', () => {
    for (const k of ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']) {
      assert.equal(u.isSafeImageKind(k), true, k);
      assert.equal(u.pillBlobType(k), k);
    }
    for (const k of ['svg', 'other-image', 'unsafe', 'text/plain', 'application/pdf', 'image/svg+xml', 'image/bmp', '', undefined]) assert.equal(u.isSafeImageKind(k), false, String(k));
    assert.equal(u.pillBlobType('application/pdf'), 'application/pdf');
    assert.equal(u.pillBlobType('text/plain'), 'text/plain;charset=utf-8');
    for (const k of ['svg', 'other-image', 'unsafe', 'text/html', '']) assert.equal(u.pillBlobType(k), 'application/octet-stream', k);
  });
});
