// src/ui/md-dom.js (v1.3.6, item 4; roadmap section 3): the user's description as DOM nodes. `parseMarkdown` (src/core/markdown.js) gives a token
// tree, never HTML; this module turns the tree into a DocumentFragment with `createElement`, `createTextNode` and `append` and nothing else.
//
//   descriptionNodes(doc, text)  ->  DocumentFragment
//
//   text  -> a text node         break -> <br>            code   -> <code>            bold -> <strong>      italic -> <em>
//   list  -> <ul>                item  -> <li> (the marker is not shown)               link   -> <a> (below)
//
// A link's `href` is set BY THE PROPERTY from the token (`new URL()`'s href), with its `title`, `target="_blank"`, `rel="noopener noreferrer"` and the
// token's `text` as text. A second gate, cheap: a link whose href does not parse with `new URL()` to `http:` or `https:` is drawn as its `source` text,
// never as an `<a>`. Children are built recursively (code, bold and italic hold text, links and each other; a list holds items; an item holds a line).
//
// It must never: use an HTML sink (`innerHTML`, `insertAdjacentHTML`, `outerHTML`), set a `style`, call `setAttribute` for `href`, log, or throw for any text
// (a `text` that is not a string gives an empty fragment, as `parseMarkdown` gives `[]`; a token of a kind it doesn't know is left out).

import { parseMarkdown } from '../core/markdown.js';

/** Is `href` an `http:` or `https:` URL that `new URL()` accepts? */
function isWebURL(href) {
  if (typeof href !== 'string') return false;
  try {
    const protocol = new URL(href).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function buildChildren(doc, parent, children) {
  if (!Array.isArray(children)) return;
  for (const child of children) {
    const node = buildToken(doc, child);
    if (node !== null) parent.append(node);
  }
}

function buildToken(doc, token) {
  if (token === null || typeof token !== 'object') return null;
  switch (token.type) {
    case 'text':
      return typeof token.text === 'string' ? doc.createTextNode(token.text) : null;
    case 'break':
      return doc.createElement('br');
    case 'link': {
      if (!isWebURL(token.href)) return typeof token.source === 'string' ? doc.createTextNode(token.source) : null;
      const a = doc.createElement('a');
      a.href = token.href;
      if (typeof token.title === 'string') a.title = token.title;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.append(doc.createTextNode(typeof token.text === 'string' ? token.text : ''));
      return a;
    }
    case 'code':
    case 'bold':
    case 'italic':
    case 'list':
    case 'item': {
      const tag = { code: 'code', bold: 'strong', italic: 'em', list: 'ul', item: 'li' }[token.type];
      const el = doc.createElement(tag);
      buildChildren(doc, el, token.children);
      return el;
    }
    default:
      return null;
  }
}

function checkDoc(fn, doc) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createDocumentFragment !== 'function') {
    throw new TypeError(`${fn}: doc must be a document`);
  }
}

/** The nodes of a token tree (as `parseMarkdown` gives it) in a DocumentFragment. `descriptionNodes` is this over `parseMarkdown(text)`; tests hand it planted trees. */
export function tokenNodes(doc, tokens) {
  checkDoc('tokenNodes', doc);
  const fragment = doc.createDocumentFragment();
  buildChildren(doc, fragment, tokens);
  return fragment;
}

/** The nodes of a description: a DocumentFragment of `parseMarkdown(text)`'s tree. A `text` that is not a string gives an empty fragment. */
export function descriptionNodes(doc, text) {
  checkDoc('descriptionNodes', doc);
  return tokenNodes(doc, parseMarkdown(text));
}
