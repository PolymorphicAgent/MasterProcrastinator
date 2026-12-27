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
// v1.6.0: `doc.createElementNS(ns, tag)` (the theme editor's shadow picker draws an svg) gives an element as `createElement` does, with `namespaceURI`.
//
// `createFakeUiDom({ live: true })` (v1.5.0, opt-in; the users above are unchanged) adds what a focus and "nothing is touched" test needs, as a browser does it:
// `insertBefore`, `before`, `after`, `classList`, `hasAttribute`, `style.removeProperty`; `fire` bubbles up the parents with `event.target` (and
// `stopPropagation`); `closest` matches a comma list of tags and `.class`es; an element that is moved or removed drops the focus to `body`, and `focus()` does
// nothing on an element out of the page; `w.changes()` counts the writes to elements that are in the page (a child added, moved or removed; a text, an
// attribute, a style or a property written, the same value too); `w.media.set(narrow)` flips `matches` and fires `change`; `querySelectorAll` of one `[attr]`
// presence selector gives the descendants that have it, in document order (any other selector gives `[]`, as without `live`). v1.5.3: `w.scrolls` records, in
// order, every `defaultView.scrollTo(x, y)` as ['scrollTo', x, y] and every `el.scrollIntoView(options)` as ['scrollIntoView', el, options]; nothing moves.
// `doc.querySelector` answers one `tag.class` selector (v1.5.3: the rail's `aside.rail` has no id) with the first such element in the body, else null.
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

/** Count one write to `el` when it is in the page (live mode). */
const touched = (el) => {
  if (el.parent !== undefined && el.isConnected) el.ownerDocument.changes += 1; // `parent` is not set yet while the constructor writes
};

/** The element of `createFakeUiDom({ live: true })`: see the header. */
export class LiveEl extends FakeEl {
  constructor(doc, tag) {
    super(doc, tag);
    // A failing assertion prints every enumerable property (it ignores custom inspection): with the document and the parent an element would print the
    // whole page, which takes minutes.
    Object.defineProperty(this, 'ownerDocument', { enumerable: false });
    Object.defineProperty(this, 'parent', { enumerable: false });
    const el = this;
    this.style = {
      map: new Map(),
      setProperty(name, value) { touched(el); this.map.set(name, String(value)); },
      removeProperty(name) { touched(el); this.map.delete(name); },
    };
    const names = () => el.className.split(' ').filter(Boolean);
    this.classList = {
      contains: (c) => names().includes(c),
      add: (...n) => { el.className = [...new Set([...names(), ...n])].join(' '); },
      remove: (...n) => { el.className = names().filter((c) => !n.includes(c)).join(' '); },
      toggle: (c, force) => {
        const on = force === undefined ? !names().includes(c) : force === true;
        if (on) el.classList.add(c);
        else el.classList.remove(c);
        return on;
      },
    };
  }

  set textContent(v) {
    touched(this);
    for (const n of [...this.nodes]) if (typeof n !== 'string') this.drop(n);
    this.own = String(v);
    this.nodes = [];
  }

  get textContent() { return this.nodes.length === 0 ? this.own : this.nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join(''); }

  setAttribute(k, v) { touched(this); super.setAttribute(k, v); }
  removeAttribute(k) { touched(this); super.removeAttribute(k); }
  hasAttribute(k) { return this.attrs.has(k); }

  querySelectorAll(selector) {
    const attr = /^\[([a-z][a-z-]*)\]$/.exec(selector)?.[1];
    return attr === undefined ? [] : this.find((n) => n.attrs.has(attr));
  }

  /** Take the child `node` out: the focus inside it falls to `body`, as in a browser (moving an element drops it too). */
  drop(node) {
    touched(this);
    const doc = this.ownerDocument;
    if (doc.activeElement !== null && node.contains(doc.activeElement)) doc.activeElement = doc.body;
    this.nodes = this.nodes.filter((n) => n !== node);
    node.parent = null;
  }

  insertBefore(node, ref) {
    if (typeof node !== 'string' && node.parent !== null) node.parent.drop(node);
    const at = ref === null || ref === undefined ? this.nodes.length : this.nodes.indexOf(ref);
    if (at < 0) throw new Error('insertBefore: the reference is not a child');
    this.nodes.splice(at, 0, node);
    if (typeof node !== 'string') node.parent = this;
    this.own = '';
    touched(this);
  }

  append(...items) {
    for (const it of items) this.insertBefore(it, null);
  }

  before(...items) {
    for (const it of items) this.parent.insertBefore(it, this);
  }

  after(...items) {
    // as the DOM: the next sibling that is not itself one of the items (a node put where it already stands stays there)
    const next = this.parent.nodes.slice(this.parent.nodes.indexOf(this) + 1).find((n) => !items.includes(n)) ?? null;
    for (const it of items) this.parent.insertBefore(it, next);
  }

  replaceChildren(...items) {
    for (const n of [...this.nodes]) if (typeof n !== 'string') this.drop(n);
    if (this.nodes.length > 0 || this.own !== '') touched(this);
    this.nodes = [];
    this.own = '';
    this.append(...items);
  }

  remove() {
    if (this.parent !== null) this.parent.drop(this);
  }

  focus(options) {
    if (!this.isConnected) return;
    this.ownerDocument.activeElement = this;
    this.focusOptions = options;
  }

  fire(type, props = {}) {
    const ev = {
      type, target: this, stopped: false, ...props, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.stopped = true; },
    };
    for (let n = this; n !== null && !ev.stopped; n = n.parent) for (const fn of [...(n.listeners.get(type) ?? [])]) fn(ev);
    return ev;
  }

  scrollIntoView(options) {
    this.ownerDocument.scrolls.push(['scrollIntoView', this, options]);
  }

  closest(selector) {
    const parts = String(selector).split(',').map((x) => x.trim());
    const hit = (n) => parts.some((q) => (q.startsWith('.') ? n.classList.contains(q.slice(1)) : n.tagName === q.toUpperCase()));
    for (let n = this; n !== null; n = n.parent) if (hit(n)) return n;
    return null;
  }
}

// The properties a draw writes, as accessors that count the write.
for (const name of ['className', 'id', 'hidden', 'tabIndex', 'type', 'disabled']) {
  Object.defineProperty(LiveEl.prototype, name, {
    get() { return this[`_${name}`]; },
    set(v) {
      touched(this);
      this[`_${name}`] = v;
    },
    configurable: true,
  });
}

/** The `matchMedia` answer of live mode: `set(narrow)` flips `matches` and tells the `change` listeners. */
function liveMedia(narrow) {
  const fns = new Set();
  const media = {
    matches: narrow,
    addEventListener: (type, fn) => { if (type === 'change') fns.add(fn); },
    removeEventListener: (type, fn) => { fns.delete(fn); },
    set(next) {
      media.matches = next;
      for (const fn of [...fns]) fn({ matches: next, media: '' });
    },
    listenerCount: () => fns.size,
  };
  return media;
}

export function createFakeUiDom({ narrow = false, live = false } = {}) {
  const listeners = [];
  const media = live ? liveMedia(narrow) : { matches: narrow, addEventListener() {}, removeEventListener() {} };
  const Element = live ? LiveEl : FakeEl;
  const doc = {
    activeElement: null,
    changes: 0,
    defaultView: { matchMedia: () => media },
    createElement: (tag) => new Element(doc, tag),
    createElementNS: (ns, tag) => Object.assign(new Element(doc, tag), { namespaceURI: ns }),
    addEventListener: (type) => listeners.push(type),
    removeEventListener() {},
    querySelector: () => null,
    getElementById: (id) => (doc.body.id === id ? doc.body : doc.body.byId(id)),
    listeners,
  };
  if (live) {
    doc.querySelector = (selector) => {
      const parts = /^([a-z][a-z0-9]*)\.([a-zA-Z][\w-]*)$/.exec(selector);
      if (parts === null) return null;
      return doc.body.find((n) => n.tagName === parts[1].toUpperCase() && n.className.split(' ').includes(parts[2]))[0] ?? null;
    };
  }
  doc.body = new Element(doc, 'body');
  doc.documentElement = new Element(doc, 'html');
  const world = { doc, dialogs: () => doc.body.byTag('dialog').filter((d) => d.open) };
  if (!live) return world;
  doc.activeElement = doc.body;
  doc.scrolls = [];
  doc.defaultView.scrollTo = (x, y) => { doc.scrolls.push(['scrollTo', x, y]); };
  return { ...world, media, changes: () => doc.changes, scrolls: doc.scrolls };
}
