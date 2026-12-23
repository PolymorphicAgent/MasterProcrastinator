// tests/helpers/fake-drag-dom.js (v1.3.5, item 11): a fake of the SURFACE that src/ui/pointer-drag.js uses, not a DOM. It lets the engine's
// unit tests run in Node: a document, its window, elements with a class list, attributes, a recorded style and a settable rect, and a
// dispatcher that walks the path the way a browser does.
//
//   const w = createFakeDragDom();
//   const list = w.make('ul', { parent: w.body, rect: { left: 0, top: 0, width: 300, height: 400 } });
//   const card = w.make('li', { parent: list, classes: ['card'], rect: { left: 0, top: 0, width: 300, height: 40 } });
//   w.fire(card, 'pointerdown', { clientX: 5, clientY: 5 });        // returns the event
//   w.step(16)                                                     // runs the pending animation frames with that timestamp
//   w.doc, w.win, w.root (documentElement), w.body
//
// What it holds, and nothing more than the engine needs:
//   - `doc`: defaultView, documentElement, body, createElement, querySelector (only 'dialog:modal', answered from `w.modal`; any other selector
//     throws a SyntaxError, as does 'dialog:modal' while `w.querySelectorThrows` is set), visibilityState (settable), add and remove listener.
//   - `win`: Element, innerWidth and innerHeight (settable), getComputedStyle (`{ touchAction }` only: the element's `touchAction`, undefined unless
//     the test sets it), requestAnimationFrame and cancelAnimationFrame (stepped by the test with a
//     timestamp), scrollBy (records its argument in `w.scrolls` and moves every element's rect by -dy; it fires no scroll event), listeners.
//   - elements: classList, attributes (`setAttribute('style', ...)`, an assignment to `style.cssText`, to `style` or to any property of the
//     style object (`style.left = ...`, `Object.assign(style, ...)`: the style is a Proxy) throw an Error naming the rule "style only through
//     style.setProperty"), `style.setProperty(name, value, priority)` recorded with its priority,
//     getBoundingClientRect from `el.rect`, closest and matches (a tag, a class, or both: `li.card`; any other selector throws a SyntaxError),
//     contains, append, remove, isConnected, cloneNode(true), querySelectorAll of a comma list of `[attr]` presence selectors and nothing else, ownerDocument.
//   - recording: every add and remove of a listener (`w.listenerLog`, with `w.listeners()` the current set as sorted `label:type:capture`
//     strings, so a test checks that they balance), every style write and every rect read in order (`w.ops`: 'style' and 'rect' entries).
//   - `fire(target, type, props)` builds an event with preventDefault, stopPropagation, defaultPrevented and the pointer and key fields and
//     dispatches it: the window's and the document's capture listeners first, then the elements from the top down, the target (every listener
//     on it), then the bubble path up through the document to the window. A removed listener is not called; stopPropagation ends the walk
//     after the node it was called on. A detached element's path ends at its own top.
// It uses its own listener registry rather than Node's EventTarget (a tree and the capture order are not in it). It never touches a real
// DOM, the clock or storage.

const STYLE_RULE = 'style only through style.setProperty';

function parseCapture(options) {
  if (typeof options === 'boolean') return options;
  return Boolean(options && options.capture);
}

class FakeTarget {
  constructor(label) {
    this.label = label;
    this.registry = [];
    this.world = null;
  }

  addEventListener(type, fn, options) {
    const capture = parseCapture(options);
    this.world.listenerLog.push({ op: 'add', target: this.label, type, capture });
    if (this.registry.some((l) => l.type === type && l.fn === fn && l.capture === capture)) return;
    this.registry.push({ type, fn, capture });
  }

  removeEventListener(type, fn, options) {
    const capture = parseCapture(options);
    this.world.listenerLog.push({ op: 'remove', target: this.label, type, capture });
    const i = this.registry.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
    if (i >= 0) this.registry.splice(i, 1);
  }
}

function parseSimple(selector) {
  const m = typeof selector === 'string' ? /^([a-z][a-z0-9-]*)?((?:\.[A-Za-z0-9_-]+)*)$/.exec(selector) : null;
  if (m === null || selector === '') throw new SyntaxError(`fake-drag-dom: unsupported selector`);
  return { tag: m[1] ?? null, classes: m[2] === '' ? [] : m[2].slice(1).split('.') };
}

export function createFakeDragDom() {
  const world = {
    listenerLog: [],
    ops: [],
    styleLog: [],
    scrolls: [],
    modal: false,
    querySelectorThrows: false,
  };
  const elements = new Set();

  class FakeStyle {
    constructor(el) {
      Object.defineProperty(this, 'el', { value: el });
      Object.defineProperty(this, 'props', { value: new Map() });
      // A plain property write (`style.left = ...`, `Object.assign(style, ...)`) is as much a bypass as `cssText`: the only way in is `setProperty`.
      return new Proxy(this, {
        set() { throw new Error(STYLE_RULE); },
        defineProperty() { throw new Error(STYLE_RULE); },
        deleteProperty() { throw new Error(STYLE_RULE); },
      });
    }

    setProperty(name, value, priority = '') {
      this.props.set(String(name), { value: String(value), priority: String(priority) });
      const rec = { el: this.el, name: String(name), value: String(value), priority: String(priority) };
      world.styleLog.push(rec);
      world.ops.push({ op: 'style', ...rec });
    }

    getPropertyValue(name) {
      return this.props.get(name)?.value ?? '';
    }

    getPropertyPriority(name) {
      return this.props.get(name)?.priority ?? '';
    }

    get cssText() {
      return [...this.props].map(([k, v]) => `${k}: ${v.value}${v.priority ? ` !${v.priority}` : ''};`).join(' ');
    }

    set cssText(_value) {
      throw new Error(STYLE_RULE);
    }
  }

  class FakeElement extends FakeTarget {
    constructor(tag) {
      super(tag);
      this.tagName = tag.toUpperCase();
      this.tag = tag;
      this.ownerDocument = doc;
      this.parentNode = null;
      this.children = [];
      this.attrs = new Map();
      this.classes = new Set();
      this.rect = { left: 0, top: 0, width: 0, height: 0 };
      this.touchAction = undefined; // what getComputedStyle answers: a test sets it
      this.world = world;
      Object.defineProperty(this, '_style', { value: new FakeStyle(this), writable: true });
      elements.add(this);
    }

    get style() {
      return this._style;
    }

    set style(_value) {
      throw new Error(STYLE_RULE);
    }

    get classList() {
      const self = this;
      return {
        add: (...names) => { for (const n of names) self.classes.add(n); },
        remove: (...names) => { for (const n of names) self.classes.delete(n); },
        contains: (n) => self.classes.has(n),
        get length() { return self.classes.size; },
      };
    }

    get id() {
      return this.attrs.get('id') ?? '';
    }

    get isConnected() {
      let n = this;
      while (n.parentNode !== null) n = n.parentNode;
      return n === doc.documentElement;
    }

    setAttribute(name, value) {
      if (String(name).toLowerCase() === 'style') throw new Error(STYLE_RULE);
      if (name === 'class') {
        this.classes = new Set(String(value).split(/\s+/).filter(Boolean));
        return;
      }
      this.attrs.set(String(name), String(value));
    }

    getAttribute(name) {
      if (name === 'class') return this.classes.size ? [...this.classes].join(' ') : null;
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    }

    hasAttribute(name) {
      return name === 'class' ? this.classes.size > 0 : this.attrs.has(name);
    }

    removeAttribute(name) {
      if (name === 'class') this.classes.clear();
      else this.attrs.delete(name);
    }

    getBoundingClientRect() {
      world.ops.push({ op: 'rect', el: this });
      const r = this.rect;
      return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.left + r.width, bottom: r.top + r.height };
    }

    matches(selector) {
      const { tag, classes } = parseSimple(selector);
      return (tag === null || tag === this.tag) && classes.every((c) => this.classes.has(c));
    }

    closest(selector) {
      parseSimple(selector);
      for (let n = this; n !== null; n = n.parentNode) if (n.matches(selector)) return n;
      return null;
    }

    contains(other) {
      for (let n = other; n !== null && n !== undefined; n = n.parentNode) if (n === this) return true;
      return false;
    }

    append(...nodes) {
      for (const node of nodes) {
        node.remove();
        node.parentNode = this;
        this.children.push(node);
      }
    }

    remove() {
      if (this.parentNode === null) return;
      const siblings = this.parentNode.children;
      siblings.splice(siblings.indexOf(this), 1);
      this.parentNode = null;
    }

    cloneNode(deep) {
      const copy = new FakeElement(this.tag);
      for (const [k, v] of this.attrs) copy.attrs.set(k, v);
      copy.classes = new Set(this.classes);
      copy.rect = { ...this.rect };
      for (const [k, v] of this.style.props) copy.style.props.set(k, { ...v });
      if (deep) for (const child of this.children) copy.append(child.cloneNode(true));
      return copy;
    }

    querySelectorAll(selector) {
      // a comma list of attribute-presence selectors: `[id], [name]`
      const attrs = typeof selector === 'string' ? selector.split(',').map((part) => /^\s*\[([a-z][a-z-]*)\]\s*$/.exec(part)?.[1]) : [];
      if (attrs.length === 0 || attrs.some((a) => a === undefined)) throw new SyntaxError('fake-drag-dom: unsupported selector');
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (attrs.some((a) => c.attrs.has(a))) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  }

  const win = new FakeTarget('win');
  const doc = new FakeTarget('doc');
  win.world = world;
  doc.world = world;

  Object.assign(win, {
    Element: FakeElement,
    document: doc,
    innerWidth: 1000,
    innerHeight: 800,
    scrollY: 0,
  });
  win.getComputedStyle = (el) => ({ touchAction: el.touchAction });
  let nextFrame = 1;
  const frames = new Map();
  win.requestAnimationFrame = (cb) => {
    const id = nextFrame++;
    frames.set(id, cb);
    return id;
  };
  win.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  win.scrollBy = (arg) => {
    world.scrolls.push(arg);
    const dy = arg.top ?? 0;
    for (const el of elements) el.rect = { ...el.rect, top: el.rect.top - dy };
    win.scrollY += dy;
  };

  doc.defaultView = win;
  doc.visibilityState = 'visible';
  doc.createElement = (tag) => new FakeElement(String(tag));
  doc.querySelector = (selector) => {
    if (selector !== 'dialog:modal' || world.querySelectorThrows) throw new SyntaxError('fake-drag-dom: unsupported selector');
    return world.modal ? new FakeElement('dialog') : null;
  };
  doc.documentElement = new FakeElement('html');
  doc.body = new FakeElement('body');
  doc.documentElement.append(doc.body);

  function pathOf(target) {
    const chain = [];
    for (let n = target; n !== null && n !== undefined; n = n.parentNode) chain.push(n);
    // The chain ends at the topmost element; only a connected element's path goes on through the document and the window.
    const top = chain[chain.length - 1];
    if (target === win) return [win];
    if (target === doc) return [doc, win];
    if (top === doc.documentElement) return [...chain, doc, win];
    return chain;
  }

  function run(node, event, wantCapture) {
    for (const l of [...node.registry]) {
      if (l.type !== event.type) continue;
      if (wantCapture !== null && l.capture !== wantCapture) continue;
      if (!node.registry.includes(l)) continue;
      event.currentTarget = node;
      l.fn.call(node, event);
    }
  }

  function dispatch(target, event) {
    event.target = target;
    const path = pathOf(target);
    const outer = path.slice(1); // from the target's parent up to the window
    for (let i = outer.length - 1; i >= 0 && !event.propagationStopped; i--) run(outer[i], event, true);
    if (!event.propagationStopped) run(path[0], event, null);
    for (let i = 0; i < outer.length && !event.propagationStopped; i++) run(outer[i], event, false);
    return event;
  }

  function fire(target, type, props = {}) {
    const base = {};
    if (type.startsWith('pointer')) {
      Object.assign(base, {
        pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
        clientX: 0, clientY: 0, ctrlKey: false,
      });
    }
    const event = {
      type,
      defaultPrevented: false,
      ...base,
      ...props,
      propagationStopped: false,
      target: null,
      currentTarget: null,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
    };
    return dispatch(target, event);
  }

  function make(tag, { parent = null, classes = [], attrs = {}, rect = null } = {}) {
    const el = new FakeElement(tag);
    for (const c of classes) el.classes.add(c);
    for (const [k, v] of Object.entries(attrs)) el.attrs.set(k, String(v));
    if (rect !== null) el.rect = { left: 0, top: 0, width: 0, height: 0, ...rect };
    if (parent !== null) parent.append(el);
    return el;
  }

  function step(timestamp) {
    const pending = [...frames];
    frames.clear();
    for (const [, cb] of pending) cb(timestamp);
  }

  function listeners() {
    const out = [];
    for (const t of [win, doc, ...elements]) {
      for (const l of t.registry) out.push(`${t.label}:${l.type}:${l.capture ? 'capture' : 'bubble'}`);
    }
    return out.sort();
  }

  return Object.assign(world, {
    doc,
    win,
    root: doc.documentElement,
    body: doc.body,
    make,
    fire,
    step,
    listeners,
    pendingFrames: () => frames.size,
    elements,
  });
}
