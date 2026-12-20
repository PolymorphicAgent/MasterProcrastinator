// Unit tests of src/ui/md-dom.js (v1.3.6, item 4): a description as DOM nodes, built with createElement, createTextNode and append only, over a small
// fake document whose elements record every property set and every setAttribute.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): `rel` without `noreferrer`, the
// second gate (an href that is not http or https) removed, `href` set with setAttribute, and a text token put in with an HTML-looking sink
// (an element made of the text).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseMarkdown } from '../../src/core/markdown.js';
import { descriptionNodes, tokenNodes } from '../../src/ui/md-dom.js';

class FakeText {
  constructor(data) { this.nodeType = 3; this.data = data; }
}

class FakeNode {
  constructor(tag) {
    this.nodeType = 1;
    this.tag = tag;
    this.nodes = [];
    this.sets = []; // [name, value] of every property set
    this.attrSets = []; // [name, value] of every setAttribute
  }
  append(...items) { this.nodes.push(...items); }
  setAttribute(name, value) { this.attrSets.push([name, String(value)]); }
}
for (const name of ['href', 'title', 'target', 'rel', 'className', 'textContent', 'innerHTML', 'outerHTML']) {
  Object.defineProperty(FakeNode.prototype, name, {
    get() { return this[`_${name}`]; },
    set(v) { this.sets.push([name, v]); this[`_${name}`] = v; },
  });
}

class FakeFragment {
  constructor() { this.nodeType = 11; this.nodes = []; }
  append(...items) { this.nodes.push(...items); }
}

function fakeDoc() {
  const made = [];
  return {
    made,
    createElement: (tag) => { const el = new FakeNode(tag); made.push(el); return el; },
    createTextNode: (text) => new FakeText(text),
    createDocumentFragment: () => new FakeFragment(),
  };
}

/** A compact print: `a|b` for text nodes, `<tag>...</tag>` for elements (`<a href=...>` shows the property), `<br>` for a break. */
function show(node) {
  if (node.nodeType === 3) return node.data;
  if (node.nodeType === 11) return node.nodes.map(show).join('');
  if (node.tag === 'br') return '<br>';
  const attrs = node.tag === 'a' ? ` href=${node.href}` : '';
  return `<${node.tag}${attrs}>${node.nodes.map(show).join('')}</${node.tag}>`;
}

const draw = (text) => show(descriptionNodes(fakeDoc(), text));

describe('descriptionNodes: each token kind', () => {
  test('plain text is one text node, and a break is a <br>', () => {
    const doc = fakeDoc();
    const f = descriptionNodes(doc, 'one\ntwo');
    assert.deepEqual(f.nodes.map((n) => (n.nodeType === 3 ? n.data : n.tag)), ['one', 'br', 'two']);
    assert.equal(doc.made.length, 1, 'only the <br> is an element');
  });

  test('code, bold and italic', () => {
    assert.equal(draw('a `b` c'), 'a <code>b</code> c');
    assert.equal(draw('a **b** c'), 'a <strong>b</strong> c');
    assert.equal(draw('a *b* c'), 'a <em>b</em> c');
    assert.equal(draw('**a *b* c**'), '<strong>a <em>b</em> c</strong>');
  });

  test('a list is a <ul> of <li>, the marker not shown, and lines around it are kept', () => {
    assert.equal(draw('- a\n- b'), '<ul><li>a</li><li>b</li></ul>');
    assert.equal(draw('x\n- a **b**\ny'), 'x<br><ul><li>a <strong>b</strong></li></ul><br>y');
  });

  test('a link is an <a> with the href by the property, title, target and rel exact, and its text as a text node', () => {
    const doc = fakeDoc();
    const f = descriptionNodes(doc, '[docs](https://example.com/a?b=1) end');
    const a = doc.made[0];
    assert.equal(a.tag, 'a');
    assert.equal(a.href, 'https://example.com/a?b=1');
    assert.equal(a.title, 'https://example.com/a?b=1');
    assert.equal(a.target, '_blank');
    assert.equal(a.rel, 'noopener noreferrer');
    assert.deepEqual(a.nodes.map((n) => n.data), ['docs']);
    assert.deepEqual(a.attrSets, [], 'no setAttribute at all on a link');
    assert.deepEqual(a.sets.map((s) => s[0]).sort(), ['href', 'rel', 'target', 'title']);
    assert.equal(show(f), '<a href=https://example.com/a?b=1>docs</a> end');
  });

  test('a bare URL is a link too, with its shown text', () => {
    const doc = fakeDoc();
    descriptionNodes(doc, 'see https://example.com/x.');
    const a = doc.made[0];
    assert.equal(a.href, 'https://example.com/x');
    assert.deepEqual(a.nodes.map((n) => n.data), ['https://example.com/x'], 'a URL of at most 40 code points shows as typed');
  });

  test('every element the module makes is one of the nine tags', () => {
    const doc = fakeDoc();
    descriptionNodes(doc, '**b** *i* `c`\n- l [x](https://e.com) https://f.com');
    for (const el of doc.made) assert.ok(['a', 'br', 'code', 'strong', 'em', 'ul', 'li'].includes(el.tag), el.tag);
  });

  test('no setAttribute of href, style, class or src, and no property but href, title, target and rel is set, in a mixed description', () => {
    const doc = fakeDoc();
    descriptionNodes(doc, '[a](https://e.com) **b** `c`\n- d https://f.com\n<img src=x onerror=alert(1)>');
    for (const el of doc.made) {
      assert.deepEqual(el.attrSets, []);
      for (const [name] of el.sets) assert.ok(['href', 'title', 'target', 'rel'].includes(name), name);
    }
  });
});

describe('descriptionNodes: empty and non-string text', () => {
  test('a text that is not a string, and the empty string, give an empty fragment', () => {
    for (const bad of [undefined, null, 5, {}, [], '']) {
      const f = descriptionNodes(fakeDoc(), bad);
      assert.equal(f.nodeType, 11);
      assert.deepEqual(f.nodes, [], String(bad));
    }
  });

  test('a doc that is not a document is a TypeError naming the function', () => {
    for (const bad of [null, undefined, {}, 'doc']) {
      assert.throws(() => descriptionNodes(bad, 'x'), (e) => e instanceof TypeError && /^descriptionNodes: doc/.test(e.message));
      assert.throws(() => tokenNodes(bad, []), (e) => e instanceof TypeError && /^tokenNodes: doc/.test(e.message));
    }
  });
});

describe('the second gate and hostile text', () => {
  test('a planted link token whose href is not http or https is drawn as its source text, never an <a>', () => {
    for (const href of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', 'ftp://example.com/', '//example.com/', 'not a url', '', 5, null, undefined]) {
      const doc = fakeDoc();
      const f = tokenNodes(doc, [{ type: 'link', href, title: String(href), text: 'click', source: '[click](x)' }]);
      assert.equal(doc.made.length, 0, `no element for ${String(href)}`);
      assert.deepEqual(f.nodes.map((n) => n.data), ['[click](x)'], String(href));
    }
  });

  test('a planted http link token passes the gate; one with no source and a bad href is left out', () => {
    const doc = fakeDoc();
    tokenNodes(doc, [{ type: 'link', href: 'http://example.com/', title: 't', text: 'x', source: 's' }]);
    assert.equal(doc.made[0].href, 'http://example.com/');
    const f = tokenNodes(fakeDoc(), [{ type: 'link', href: 'javascript:1', title: 't', text: 'x' }]);
    assert.deepEqual(f.nodes, []);
  });

  test('a token of an unknown kind, a non-object token and children that are not an array are left out without a throw', () => {
    const f = tokenNodes(fakeDoc(), [{ type: 'script', text: 'x' }, null, 5, { type: 'bold' }, { type: 'text', text: 7 }, { type: 'code', children: 'x' }]);
    assert.deepEqual(f.nodes.map((n) => n.tag), ['strong', 'code']);
  });

  test('hostile markup stays one text node: <img onerror>, </a>, <script>, an attribute breaker', () => {
    for (const text of ['<img src=x onerror=alert(1)>', '</a><b id="x">', '<script>alert(1)</script>', '" onmouseover="x', "'><svg onload=x>"]) {
      const doc = fakeDoc();
      const f = descriptionNodes(doc, text);
      assert.equal(f.nodes.length, 1, text);
      assert.equal(f.nodes[0].nodeType, 3);
      assert.equal(f.nodes[0].data, text);
      assert.equal(doc.made.length, 0, `no element for ${text}`);
    }
  });

  test('hostile text inside a code span, bold, a list item and a link label stays text', () => {
    const doc = fakeDoc();
    descriptionNodes(doc, '`<img onerror=x>` **</strong><i>** - <b>\n- <u>x</u> [<i>y</i>](https://e.com)');
    for (const el of doc.made) assert.ok(['code', 'strong', 'br', 'ul', 'li', 'a'].includes(el.tag), el.tag);
    for (const el of doc.made) assert.deepEqual(el.sets.filter(([n]) => n === 'innerHTML' || n === 'outerHTML' || n === 'textContent'), []);
  });

  test('a quote in a link host is kept as the parser gives it, set by the property', () => {
    const typed = 'https://a"b.example/p';
    const tree = parseMarkdown(`[x](${typed})`);
    const doc = fakeDoc();
    descriptionNodes(doc, `[x](${typed})`);
    if (tree.some((t) => t.type === 'link')) {
      const link = tree.find((t) => t.type === 'link');
      assert.equal(doc.made[0].href, link.href);
      assert.equal(doc.made[0].attrSets.length, 0);
    } else {
      assert.equal(doc.made.length, 0, 'not a link: plain text');
    }
  });

  test('a list item holding a link and code keeps both as elements inside the <li>', () => {
    assert.equal(draw('- go [here](https://e.com) `x`'), '<ul><li>go <a href=https://e.com/>here</a> <code>x</code></li></ul>');
  });
});
