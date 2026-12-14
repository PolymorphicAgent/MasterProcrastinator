// Parity of the link scan (v1.2.0, item 8): for one input, the links of src/core/markdown.js and the anchors of classic's
// renderDescription (js/untrusted.js, loaded into a vm) correspond one to one, in order, each pair with the same typed URL
// (token.href is new URL(typed).href, classic's href is the typed string) and the shown text item 9 gives (the shortened URL where
// classic shows the URL itself). Both apps link the same text alike: that is what Q2 (the owner's rule of 2026-12-07) and section 7
// of the roadmap ask of v2.
//
// Lists change no link in either app: classic cuts its links out before its Markdown rules run, and v2 finds them before it splits
// lines, so the inputs include list markers (`* ` and `\s*` are classic's list rule, `- ` v2's).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CORPUS } from '../helpers/desc-corpus.js';
import { MD_CORPUS_EXTRA } from '../helpers/md-corpus.js';
import { classicLinks, drawStrings } from '../helpers/md-check.js';
import { loadUntrusted } from '../helpers/untrusted-vm.js';
import { isSafeLinkURL, linkDisplayText, parseMarkdown, trimBareURL } from '../../src/core/markdown.js';

const classic = loadUntrusted();
const E000 = String.fromCharCode(0xe000);
const E001 = String.fromCharCode(0xe001);
const FFFD = String.fromCharCode(0xfffd);
const NBSP = String.fromCharCode(0xa0);

/** The link tokens of a tree in text order (depth first, through lists and items as through bold, italic and code). */
function linksOf(tokens, out = []) {
  for (const t of tokens) {
    if (t.type === 'link') out.push(t);
    else if (t.children) linksOf(t.children, out);
  }
  return out;
}

/** Both apps see the input with U+E000 and U+E001 as U+FFFD (classic does it itself, as it uses them as placeholders). */
const seen = (input) => input.split(E000).join(FFFD).split(E001).join(FFFD);

/** Compares one input; returns the number of links. Throws an Error that names the input. */
function compare(input) {
  const text = seen(input);
  const theirs = classicLinks(classic.renderDescription(text));
  const ours = linksOf(parseMarkdown(text));
  assert.equal(ours.length, theirs.length, `${JSON.stringify(input)}: ${ours.length} links, classic ${theirs.length}`);
  ours.forEach((token, i) => {
    const c = theirs[i];
    assert.equal(token.href, new URL(c.href).href, `${JSON.stringify(input)}: link ${i}`);
    assert.equal(token.text, c.text === c.href ? linkDisplayText(c.href) : c.text, `${JSON.stringify(input)}: link ${i}'s text`);
  });
  return ours.length;
}

// The inputs of the link suites of untrusted.test.js, copied as a list
const SUITE_INPUTS = [
  'https://example.com/page', 'Read https://example.com/page now, **bold** and *slanted*', 'http://example.com', 'HTTPS://EXAMPLE.COM/Path', 'https://bücher.example/x',
  'https://example.net/two?x=1&y=2', '- item', 'line1\n\nline2\n', 'See [Example site](https://example.com/docs) for details', '[](https://a.com/x)', '[**b** `c`](https://a.com/x)',
  '[a & <b>](https://a.com/x)', 'http://example.com/one\nhttps://example.net/two?x=1&y=2', 'see https://example.org/short.', 'see https://example.org/short,', 'see https://example.org/short;',
  'see https://example.org/short:', 'see https://example.org/short!', 'see https://example.org/short?', "see https://example.org/short'", 'see https://example.org/short"', 'see https://example.org/short*',
  'https://x.com/a).', 'https://x.com/a?!.,;:', 'https://x.com/a"\').', '(https://a.com/x)', 'https://en.wikipedia.org/wiki/Foo_(bar)', '(see https://en.wikipedia.org/wiki/Foo_(bar))',
  'https://en.wikipedia.org/wiki/Foo_(bar).', 'https://a.com/((x)', '*see https://x.com*', '[a](https://x.com/y.)', '[a](https://x.com/y))', 'https://.', 'see https://. and https://a.com/x',
  'https://', 'https://[x](https://ok.com)', 'https://a.com/[a](b)', '[see https://inner.com/x here](https://outer.com/y)',
  '[see https://inner.com/x](javascript:alert(1)) then https://after.com/z', '[a](b) https://c.com', 'https://a.com/x.https://b.com', 'https://a.com/x. https://b.com/y.',
  '[a](javascript:alert(1))', '[a](JaVaScRiPt:alert(1))', '[a](data:text/html,<script>alert(1)</script>)', '[a](vbscript:msgbox(1))', '[a](mailto:a@b.c)', '[a](b)', '[a](/rel)', '[a](../up)',
  '[a](//host/x)', '[a](#frag)', '[a]()', '[a](&#106;avascript:alert(1))', '[a](&#x6A;avascript:alert(1))', '[a](jav&#x09;ascript:alert(1))', '[a](java\tscript:alert(1))',
  '[a](  javascript:alert(1))', '[a](\u0001javascript:alert(1))', '[a](https://a.com/ x)', '[a](https://user:pw@a.com/)', '[a](https:example.com)', 'https://a.com\t&#106;avascript:x',
  'https://user:pw@a.com/x', 'https://user@a.com/x', 'https://a.com/\u0001x', 'https://a.com/x y', 'https://a.com/x' + NBSP + 'y', '[a\nb](https://x.com)', '[a\rb](https://x.com)',
  '[a\r\nb](https://x.com)', '[a](https://ok.com/\nfoo)', '[a](https://ok.com/\rfoo)', '[a](https://ok.com/\r\nfoo)', '[a\nb](https://x.com)\n[c](https://y.com)', 'HTTPS://A.COM/X', 'Http://a.com',
  'www.example.com and example.com and ftp://a.com', 'https://a.com/"onmouseover="alert(1)', "https://a.com/'onmouseover='alert(1)'", '[x](https://a.com/"><script>alert(1)</script>)',
  '`https://a.com/x`', '`see https://a.com/x ` after', 'https://a.com/*x*y', '$` $\' $& $$ https://b.com/$`', '[x](https://a.com/"q") $` $\' $& $$ https://b.com/$`',
  'https://a.com/first then https://b.com/p$&q', '[one](https://a.com/first) then [two $`](https://b.com/p$\'q)', `${E000}0${E001} https://a.com/x`, `https://a.com/x ${E000}0${E001} https://b.com/y`,
  `https://a.com/x${E000}y`, `[l${E001}l](https://a.com/x)`, '# h1\n## h2\n> quote\n**b** *i* `code`\n- item\n[l](https://a.com) https://b.com\n\n',
];

describe('both apps link the same text alike', () => {
  test('the XSS corpus, the extra corpus and the link suites of untrusted.test.js', () => {
    let links = 0;
    for (const input of [...CORPUS, ...MD_CORPUS_EXTRA, ...SUITE_INPUTS]) links += compare(input);
    assert.ok(links > 100, `${links} links in the corpora`);
  });

  test('20,000 drawn strings: the same links in the same order, with the same typed URL and shown text', () => {
    const pieces = ['https://', 'http://', 'HTTPS://', 'a.com', 'b.org/x', '/', '[', ']', '(', ')', '](', '.', ',', ';', ':', '!', '?', "'", '"', '*', '`', ' ', '\t', '\n', '\r', '- ', '\n- ', '\n* ',
      'x', 'é', '@', 'user:pw@', 'javascript:', '%', '#', '?', '\\', '[::1]'];
    const inputs = drawStrings({ seed: 0x11a9e, count: 20000, pieces, maxLength: 40 });
    let links = 0;
    let withCandidates = 0;
    let rejected = 0;
    for (const input of inputs) {
      const n = compare(input);
      links += n;
      const candidates = (input.match(/https?:\/\/(?=[^\s])/gi) || []).length + (input.match(/\]\(/g) || []).length;
      if (candidates > 0) withCandidates++;
      if (candidates > 0 && n === 0) rejected++;
    }
    // measured when written (Node 24): 7,983 links, 14,561 inputs with a candidate, 7,908 of them with no link at all; the bounds are about half
    assert.ok(links > 4000, `${links} links`);
    assert.ok(withCandidates > 7000, `${withCandidates} inputs with a candidate`);
    assert.ok(rejected > 3900, `${rejected} inputs whose candidates were all rejected`);
  });

  test('isSafeLinkURL and trimBareURL equal classic\'s on 20,000 drawn candidates and on every URL of the corpora', () => {
    const pieces = ['https://', 'http://', 'HTTPS://', 'a.com', '/', '(', ')', '.', ',', ';', ':', '!', '?', "'", '"', '*', '`', '@', 'user:pw@', '[', ']', '%', '#', '\\', ' ', '\t', NBSP, '\u0001', '\u007f', 'x', 'é', '[::1]', ':8080'];
    const candidates = drawStrings({ seed: 0xc0ffee, count: 20000, pieces, maxLength: 16 });
    for (const text of [...CORPUS, ...MD_CORPUS_EXTRA, ...SUITE_INPUTS]) {
      for (const m of text.matchAll(/https?:\/\/[^\s]*/gi)) candidates.push(m[0]);
      for (const m of text.matchAll(/\]\(([^)]*)\)/g)) candidates.push(m[1]);
    }
    let safe = 0;
    for (const c of candidates) {
      assert.equal(isSafeLinkURL(c), classic.isSafeLinkURL(c), JSON.stringify(c));
      assert.equal(trimBareURL(c), classic.trimBareURL(c), JSON.stringify(c));
      if (isSafeLinkURL(c)) safe++;
    }
    assert.ok(safe > 200, `${safe} safe candidates`);
  });
});
