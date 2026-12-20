// tests/helpers/fake-ui-dom.js (v1.3.8, Part 3a): a small fake of the surface that src/ui/settings/data.js, src/ui/import.js and src/ui/settings/dialog.js use, for
// the unit tests that run in Node without a browser. It is not a DOM: an element tree with attributes, listeners, text and a click helper, a document with a
// body and `getElementById`, and just enough of `<dialog>` (`showModal`, `close`) for src/ui/dialogs.js to open over it.
//
//   const w = createFakeUiDom();
//   w.doc                       the document (createElement, body, getElementById, activeElement, defaultView.matchMedia, add and remove listener)
//   el.text()                   the text of an element and its descendants
//   el.find(pred), el.byId(id), el.byClass(name), el.byTag(tag)    descendants (not the element itself), in document order
//   el.click()                  runs the element's click listeners (an event with preventDefault); returns the event
//   el.fire(type, event)        any listener type
//   w.dialogs()                 the open `<dialog>` elements in the body
//
// An element keeps `listeners` and `attrs` as plain Maps, `hidden`, `className`, `id`, `tabIndex`, `type`, `checked`, `value`, `files` as properties, and
// `style.setProperty` in `style.map`. It never touches a real DOM, the clock or storage.

export class FakeEl {
  constructor(doc, tag) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
    this.nodes = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.style = { map: new Map(), setProperty(name, value) { this.map.set(name, value); } };
    this.className = '';
    this.id = '';
    this.hidden = false;
    this.tabIndex = -1;
    this.type = '';
    this.checked = false;
    this.disabled = false;
    this.value = '';
    this.files = null;
    this.parent = null;
    this.open = false;
    this.clicks = 0;
    this.own = '';
  }

  get isConnected() {
    let n = this;
    while (n.parent !== null) n = n.parent;
    return n === this.ownerDocument.body || n === this.ownerDocument.documentElement;
  }

  get children() { return this.nodes.filter((n) => typeof n !== 'string'); }
  get textContent() { return this.nodes.length === 0 ? this.own : this.nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join(''); }
  set textContent(v) {
    for (const n of this.nodes) if (typeof n !== 'string') n.parent = null;
    this.own = String(v);
    this.nodes = [];
  }

  text() { return this.textContent; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  removeAttribute(k) { this.attrs.delete(k); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  get title() { return this.getAttribute('title') ?? ''; }
  set title(v) { this.setAttribute('title', v); }

  append(...items) {
    for (const it of items) {
      if (typeof it !== 'string') {
        if (it.parent !== null) it.parent.nodes = it.parent.nodes.filter((n) => n !== it);
        it.parent = this;
      }
      this.nodes.push(it);
    }
    this.own = '';
  }

  replaceChildren(...items) {
    for (const n of this.nodes) if (typeof n !== 'string') n.parent = null;
    this.nodes = [];
    this.own = '';
    this.append(...items);
  }

  remove() {
    if (this.parent !== null) this.parent.nodes = this.parent.nodes.filter((n) => n !== this);
    this.parent = null;
    this.removed = true;
  }

  contains(other) {
    for (let n = other; n !== null && n !== undefined; n = n.parent) if (n === this) return true;
    return false;
  }

  addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn)); }
  focus() { this.ownerDocument.activeElement = this; }

  fire(type, event = {}) {
    const ev = event;
    ev.defaultPrevented = false;
    ev.preventDefault = function preventDefault() { this.defaultPrevented = true; };
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
    return ev;
  }

  click() {
    this.clicks += 1;
    return this.fire('click');
  }

  find(pred, out = []) {
    for (const n of this.children) {
      if (pred(n)) out.push(n);
      n.find(pred, out);
    }
    return out;
  }

  byId(id) { return this.find((n) => n.id === id)[0] ?? null; }
  byClass(name) { return this.find((n) => n.className.split(' ').includes(name)); }
  byTag(tag) { return this.find((n) => n.tagName === tag.toUpperCase()); }

  // just enough for src/ui/dialogs.js
  showModal() { this.open = true; }
  close() { this.open = false; }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  matches() { return false; }
  closest() { return null; }
  getClientRects() { return [{}]; }
}

export function createFakeUiDom({ narrow = false } = {}) {
  const listeners = [];
  const media = { matches: narrow, addEventListener() {}, removeEventListener() {} };
  const doc = {
    activeElement: null,
    defaultView: { matchMedia: () => media },
    createElement: (tag) => new FakeEl(doc, tag),
    addEventListener: (type) => listeners.push(type),
    removeEventListener() {},
    querySelector: () => null,
    getElementById: (id) => (doc.body.id === id ? doc.body : doc.body.byId(id)),
    listeners,
  };
  doc.body = new FakeEl(doc, 'body');
  doc.documentElement = new FakeEl(doc, 'html');
  return { doc, dialogs: () => doc.body.byTag('dialog').filter((d) => d.open) };
}
