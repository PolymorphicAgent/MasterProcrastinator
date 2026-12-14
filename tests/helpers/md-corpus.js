// Extra strings for the description parsers (v1.2.0, item 11): the links of the new app's core/markdown.js and of classic's
// renderDescription must treat them alike. Data only: strings that go into the unit tests and into the browser under test, never
// run. Every hidden or invisible character is built with String.fromCharCode, so no file holds one (hidden-chars.test.js).
//
// A separate export from CORPUS (desc-corpus.js), which also feeds a classic e2e spec that stays as it is. Used by
// tests/unit/markdown.test.js, markdown-parity.test.js, tests/unit/untrusted.test.js (classic's own scanner runs these too: a
// string that fails there is a classic bug) and the browser spec of v1.2.0.

const ch = (code) => String.fromCharCode(code);
const RLO = ch(0x202e); // right-to-left override
const LRI = ch(0x2066); // left-to-right isolate
const ZWSP = ch(0x200b); // zero-width space
const SHY = ch(0x00ad); // soft hyphen
const LS = ch(0x2028); // line separator
const NUL = ch(0);
const CYR_A = ch(0x0430); // Cyrillic a, which looks like the Latin one
const FW_COLON = ch(0xff1a);
const FW_SLASH = ch(0xff0f);

export const MD_CORPUS_EXTRA = [
  // hosts
  'https://bücher.example/x',
  'see https://p' + CYR_A + 'ypal.com/login now',
  'https://xn--bcher-kva.example/x',
  'http://2130706433/',
  'http://0x7f.0x0.0x0.0x1/x',
  'https://[::1]:8080/x).',
  'HTTPS://EXAMPLE.COM:443/Path',
  'http://a.com:80/x and http://a.com:8080/y',
  // a double quote in a host: new URL() keeps it there, and both apps link these alike
  'http://a.b"c',
  'http://a.b%22c',
  '[x](http://a.b"c)',
  'https://a.com"onmouseover="alert(1)',
  // authority tricks
  'https://@a.com/x',
  'https://:@a.com',
  'https://user@a.com',
  'https://a.com\\@evil.com',
  'https:///a.com',
  'https:/a.com',
  'https:a.com',
  'https' + FW_COLON + FW_SLASH + FW_SLASH + 'a.com',
  'ht' + ZWSP + 'tps://a.com/x',
  // display tricks
  'https://x.com/' + RLO + 'fdp.exe',
  'https://x.com/a' + LRI + 'b',
  '[click ' + RLO + 'here](https://ok.com/)',
  '[' + LRI + 'x](https://ok.com)',
  'https://a.com/x' + ZWSP + 'y',
  'https://a.com/x' + SHY + 'y',
  'https://a.com/' + 'x'.repeat(2000),
  Array.from({ length: 50 }, (_, i) => 'https://a' + i + '.com/x').join(' '),
  // Markdown around links
  '**https://a.com/x**',
  '*see https://x.com*',
  '`[a](https://b.com)`',
  '[[a](https://x.com)](https://y.com)',
  '[x](https://a.com "title")',
  '**[a](https://x.com)\nb** and **[c](https://y.com)**',
  '[javascript:alert(1)](https://ok.com)',
  '[https://ok.com](javascript:alert(1))',
  // schemes
  'javascript&colon;alert(1)',
  '[x](java\tscript:alert(1))',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1) data:text/html;base64,PHNjcmlwdD4=',
  'HtTpS://a.com/x',
  'https://a.com/x' + NUL + 'y',
  'https%3A//a.com',
  // line breaks
  '[a\r\nb](https://x.com)',
  '[a\rb](https://x.com)',
  '[a' + LS + 'b](https://x.com)',
  'https://a.com/' + LS + 'x',
  'https://a.com/x\r\nhttps://b.com/y\rhttps://c.com/z',
  // list lines around links
  '- [a](https://x.com)\n- https://y.com.',
  '* see https://a.com/x',
  '- a\n\nhttps://b.com',
  '- https://a.com/x).',
  '- [- a](https://x.com)',
];
