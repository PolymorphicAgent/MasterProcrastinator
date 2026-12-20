// Unit tests of src/ui/keyboard.js (v1.3.7, item 9): the `N` key's guards over fake events and a fake document, in Node.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): `e.key.toLowerCase() === 'n'`
// (Shift+N opens a dialog), the field rule replaced by toasts.js' `isTextEntry` (a focused card checkbox opens one), `live` not consulted, `preventDefault`
// dropped, `off()` not removing the listener.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { newKeyAllowed, wireNewKey } from '../../src/ui/keyboard.js';

const FIELD_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** A fake element: `tag`, `attrs`, `parent`; `closest` knows the keyboard module's one selector (input, textarea, select, editable not false). */
function el(tag, { attrs = {}, parent = null } = {}) {
  const node = {
    tagName: tag.toUpperCase(),
    attrs,
    parent,
    closest(selector) {
      assert.match(selector, /input, textarea, select, \[contenteditable\]/, 'the field rule\'s selector');
      for (let n = this; n !== null; n = n.parent) {
        if (FIELD_TAGS.has(n.tagName)) return n;
        if (Object.hasOwn(n.attrs, 'contenteditable') && n.attrs.contenteditable !== 'false') return n;
      }
      return null;
    },
  };
  return node;
}

const BODY = el('body');
const doc = (over = {}) => ({
  openDialogs: 0,
  activeElement: BODY,
  querySelector(selector) {
    assert.equal(selector, 'dialog[open]');
    return this.openDialogs > 0 ? {} : null;
  },
  ...over,
});
const event = (over = {}) => ({
  key: 'n', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, keyCode: 78, defaultPrevented: false, target: BODY,
  ...over,
});
const FREE = Object.freeze({ dragActive: () => false, menuOpen: () => false });
const allowed = (e, d = doc(), guards = FREE) => newKeyAllowed(e, d, guards);

describe('importing the module in Node', () => {
  test('it loads with no document and exports its two functions', () => {
    assert.equal(typeof globalThis.document, 'undefined');
    assert.equal(typeof newKeyAllowed, 'function');
    assert.equal(typeof wireNewKey, 'function');
  });
});

describe('newKeyAllowed: the guard table, each guard alone', () => {
  test('a plain n on the page is allowed', () => {
    assert.equal(allowed(event()), true);
  });

  test('only the key n: not N (Shift+N), not other keys', () => {
    assert.equal(allowed(event({ key: 'N', shiftKey: true })), false);
    assert.equal(allowed(event({ key: 'N' })), false, 'Caps Lock');
    for (const key of ['m', 'Enter', 'Escape', ' ', 'Dead', 'Unidentified']) assert.equal(allowed(event({ key })), false, key);
  });

  test('Ctrl, Meta and Alt each refuse', () => {
    for (const mod of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(allowed(event({ [mod]: true })), false, mod);
  });

  test('a repeat, a composition and keyCode 229 each refuse', () => {
    assert.equal(allowed(event({ repeat: true })), false, 'repeat');
    assert.equal(allowed(event({ isComposing: true })), false, 'isComposing');
    assert.equal(allowed(event({ keyCode: 229 })), false, 'keyCode 229');
  });

  test('a key another handler already handled refuses', () => {
    assert.equal(allowed(event({ defaultPrevented: true })), false);
  });

  test('an open dialog refuses', () => {
    assert.equal(allowed(event(), doc({ openDialogs: 1 })), false);
    assert.equal(allowed(event(), doc({ openDialogs: 0 })), true);
  });

  test('the target in a field refuses: input, textarea, select, contenteditable', () => {
    for (const tag of ['input', 'textarea', 'select']) assert.equal(allowed(event({ target: el(tag) })), false, tag);
    assert.equal(allowed(event({ target: el('div', { attrs: { contenteditable: 'true' } }) })), false, 'contenteditable="true"');
    assert.equal(allowed(event({ target: el('div', { attrs: { contenteditable: '' } }) })), false, 'contenteditable=""');
  });

  test('a card checkbox (an input) refuses too, unlike a text-entry rule', () => {
    const checkbox = el('input', { attrs: { type: 'checkbox' } });
    assert.equal(allowed(event({ target: checkbox })), false);
    assert.equal(allowed(event(), doc({ activeElement: checkbox })), false, 'focused, with the event aimed elsewhere');
  });

  test('a child of a contenteditable refuses; contenteditable="false" does not', () => {
    const editor = el('div', { attrs: { contenteditable: 'true' } });
    assert.equal(allowed(event({ target: el('span', { parent: editor }) })), false);
    assert.equal(allowed(event({ target: el('div', { attrs: { contenteditable: 'false' } }) })), true);
  });

  test('the focused element is checked as well as the target', () => {
    assert.equal(allowed(event({ target: BODY }), doc({ activeElement: el('textarea') })), false);
    assert.equal(allowed(event({ target: BODY }), doc({ activeElement: el('button') })), true);
  });

  test('a target that is not an element (the document, null) is not a field', () => {
    assert.equal(allowed(event({ target: {} })), true);
    assert.equal(allowed(event({ target: null }), doc({ activeElement: null })), true);
  });

  test('a drag in progress refuses (v1.3.5\'s engine)', () => {
    assert.equal(allowed(event(), doc(), { dragActive: () => true, menuOpen: () => false }), false);
  });

  test('an open menu refuses (a menu is no dialog)', () => {
    assert.equal(allowed(event(), doc(), { dragActive: () => false, menuOpen: () => true }), false);
  });

  test('the guards are asked at the call, not once', () => {
    let drag = false;
    const guards = { dragActive: () => drag, menuOpen: () => false };
    assert.equal(allowed(event(), doc(), guards), true);
    drag = true;
    assert.equal(allowed(event(), doc(), guards), false);
  });
});

describe('newKeyAllowed: a bad argument is a TypeError naming the function', () => {
  test('doc, guards and event', () => {
    assert.throws(() => newKeyAllowed(event(), null, FREE), /^TypeError: newKeyAllowed: doc must be a document$/);
    assert.throws(() => newKeyAllowed(event(), {}, FREE), /^TypeError: newKeyAllowed: doc must be a document$/);
    assert.throws(() => newKeyAllowed(event(), doc(), null), /^TypeError: newKeyAllowed: /);
    assert.throws(() => newKeyAllowed(event(), doc(), { menuOpen: () => false }), /^TypeError: newKeyAllowed: dragActive must be a function$/);
    assert.throws(() => newKeyAllowed(event(), doc(), { dragActive: () => false }), /^TypeError: newKeyAllowed: menuOpen must be a function$/);
    assert.throws(() => newKeyAllowed(null, doc(), FREE), /^TypeError: newKeyAllowed: e must be an event$/);
  });
});

describe('wireNewKey', () => {
  /** A fake window: records its listeners; `fire(e)` runs them and reports whether the default was prevented by one. */
  function fakeWin() {
    const listeners = new Set();
    return {
      listeners,
      addEventListener(type, fn) {
        assert.equal(type, 'keydown');
        listeners.add(fn);
      },
      removeEventListener(type, fn) {
        assert.equal(type, 'keydown');
        listeners.delete(fn);
      },
    };
  }
  const press = (win, e) => {
    const calls = { prevented: 0 };
    const fake = { ...e, preventDefault() { calls.prevented++; } };
    for (const fn of [...win.listeners]) fn(fake);
    return calls.prevented;
  };
  const wire = (over = {}) => {
    const win = fakeWin();
    const seen = { news: 0 };
    const off = wireNewKey(doc(), win, { onNew: () => { seen.news++; }, live: () => true, ...FREE, ...over });
    return { win, seen, off };
  };

  test('one keydown listener on the window; an allowed n prevents the default and calls onNew once', () => {
    const { win, seen } = wire();
    assert.equal(win.listeners.size, 1);
    assert.equal(press(win, event()), 1);
    assert.equal(seen.news, 1);
  });

  test('a refused key does neither', () => {
    const { win, seen } = wire();
    assert.equal(press(win, event({ key: 'N' })), 0);
    assert.equal(press(win, event({ ctrlKey: true })), 0);
    assert.equal(press(win, event({ target: el('input') })), 0);
    assert.equal(seen.news, 0);
  });

  test('live false: no onNew and no preventDefault, even for an allowed key; asked at each key', () => {
    let live = false;
    const { win, seen } = wire({ live: () => live });
    assert.equal(press(win, event()), 0);
    assert.equal(seen.news, 0);
    live = true;
    assert.equal(press(win, event()), 1);
    assert.equal(seen.news, 1);
  });

  test('the guards of newKeyAllowed apply through the listener: a drag and a menu', () => {
    let drag = true;
    let menu = false;
    const { win, seen } = wire({ dragActive: () => drag, menuOpen: () => menu });
    assert.equal(press(win, event()), 0);
    drag = false;
    menu = true;
    assert.equal(press(win, event()), 0);
    menu = false;
    assert.equal(press(win, event()), 1);
    assert.equal(seen.news, 1);
  });

  test('off() removes the listener: nothing happens after it', () => {
    const { win, seen, off } = wire();
    off();
    assert.equal(win.listeners.size, 0);
    assert.equal(press(win, event()), 0);
    assert.equal(seen.news, 0);
  });

  test('bad arguments are TypeErrors naming wireNewKey', () => {
    const ok = { onNew: () => {}, live: () => true, ...FREE };
    assert.throws(() => wireNewKey(null, fakeWin(), ok), /^TypeError: wireNewKey: doc must be a document$/);
    assert.throws(() => wireNewKey(doc(), {}, ok), /^TypeError: wireNewKey: win must be a window$/);
    assert.throws(() => wireNewKey(doc(), fakeWin(), null), /^TypeError: wireNewKey: /);
    for (const name of ['onNew', 'live', 'dragActive', 'menuOpen']) {
      assert.throws(() => wireNewKey(doc(), fakeWin(), { ...ok, [name]: undefined }), new RegExp(`^TypeError: wireNewKey: ${name} must be a function$`), name);
    }
  });

  test('nothing is added to the window when an argument is bad', () => {
    const win = fakeWin();
    assert.throws(() => wireNewKey(doc(), win, { onNew: () => {}, live: () => true }), TypeError);
    assert.equal(win.listeners.size, 0);
  });
});
