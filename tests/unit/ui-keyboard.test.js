// Unit tests of src/ui/keyboard.js (v1.3.7, item 9): the `N` key's guards over fake events and a fake document, in Node.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): `e.key.toLowerCase() === 'n'`
// (Shift+N opens a dialog), the field rule replaced by toasts.js' `isTextEntry` (a focused card checkbox opens one), `live` not consulted, `preventDefault`
// dropped, `off()` not removing the listener.
// v1.3.8 (item 10), the export key: the N guards reused (a focused field blocks Ctrl+S), `preventDefault` skipped on a repeat or when `live()` is false,
// Alt or Shift accepted, Meta refused, `key` compared case-sensitively (Caps Lock `S` refused), `off()` not removing the listener.
// v1.4.3 (item 12), Esc leaves select mode (shown failing in a scratch copy, never committed): `defaultPrevented` not checked (a menu's or the drag's Esc also leaves), the
// dialog, menu, drag or IME guard left out (each its own row), `isTextEntry` replaced by the field rule or left out (a search field's Esc leaves; a checkbox's does not),
// `active()` or `live()` not consulted, `preventDefault` dropped, `onEsc` called for another key, `off()` not removing the listener.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { exportKeyAllowed, newKeyAllowed, selectEscAllowed, wireExportKey, wireNewKey, wireSelectEsc } from '../../src/ui/keyboard.js';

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
  test('it loads with no document and exports its four functions', () => {
    assert.equal(typeof globalThis.document, 'undefined');
    assert.equal(typeof newKeyAllowed, 'function');
    assert.equal(typeof wireNewKey, 'function');
    assert.equal(typeof exportKeyAllowed, 'function');
    assert.equal(typeof wireExportKey, 'function');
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

// ---------- v1.3.8, item 10: the export key ----------

const sEvent = (over = {}) => ({
  key: 's', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, keyCode: 83, defaultPrevented: false, target: BODY,
  ...over,
});

describe('exportKeyAllowed: the table', () => {
  test('Ctrl+S and Cmd+S match; Caps Lock S (key S, no Shift) matches too', () => {
    assert.equal(exportKeyAllowed(sEvent()), true, 'Ctrl+S');
    assert.equal(exportKeyAllowed(sEvent({ ctrlKey: false, metaKey: true })), true, 'Cmd+S');
    assert.equal(exportKeyAllowed(sEvent({ key: 'S' })), true, 'Caps Lock');
    assert.equal(exportKeyAllowed(sEvent({ ctrlKey: true, metaKey: true })), true, 'both');
  });

  test('a plain s, Shift, Alt and AltGr (Ctrl+Alt) do not match', () => {
    assert.equal(exportKeyAllowed(sEvent({ ctrlKey: false })), false, 'plain s');
    assert.equal(exportKeyAllowed(sEvent({ shiftKey: true, key: 'S' })), false, 'Ctrl+Shift+S');
    assert.equal(exportKeyAllowed(sEvent({ altKey: true })), false, 'Ctrl+Alt+S');
    assert.equal(exportKeyAllowed(sEvent({ altKey: true, ctrlKey: false, metaKey: true })), false, 'Cmd+Alt+S');
    assert.equal(exportKeyAllowed(sEvent({ shiftKey: true, ctrlKey: false, metaKey: true, key: 'S' })), false, 'Cmd+Shift+S');
  });

  test('other keys do not match', () => {
    for (const key of ['n', 'a', 'Enter', 'Control', 'Meta', 's ', 'ś', 'Dead', 'Unidentified', undefined]) assert.equal(exportKeyAllowed(sEvent({ key })), false, String(key));
  });

  test('a key another handler already handled does not match', () => {
    assert.equal(exportKeyAllowed(sEvent({ defaultPrevented: true })), false);
  });

  test('no field, dialog, menu, drag or IME guard: it matches from an input, a textarea, a contenteditable and inside a dialog', () => {
    for (const tag of ['input', 'textarea', 'select']) assert.equal(exportKeyAllowed(sEvent({ target: el(tag) })), true, tag);
    assert.equal(exportKeyAllowed(sEvent({ target: el('div', { attrs: { contenteditable: 'true' } }) })), true, 'contenteditable');
    assert.equal(exportKeyAllowed(sEvent({ isComposing: true, keyCode: 229 })), true, 'an IME key');
    assert.equal(exportKeyAllowed(sEvent({ repeat: true })), true, 'a repeat still matches (it is prevented, not acted on)');
  });

  test('a bad event is a TypeError naming the function', () => {
    assert.throws(() => exportKeyAllowed(null), /^TypeError: exportKeyAllowed: e must be an event$/);
    assert.throws(() => exportKeyAllowed('s'), /^TypeError: exportKeyAllowed: e must be an event$/);
  });
});

describe('wireExportKey', () => {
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
    const seen = { exports: 0 };
    const off = wireExportKey(doc(), win, { onExport: () => { seen.exports++; }, live: () => true, ...over });
    return { win, seen, off };
  };

  test('one keydown listener; Ctrl+S prevents the default and calls onExport once', () => {
    const { win, seen } = wire();
    assert.equal(win.listeners.size, 1);
    assert.equal(press(win, sEvent()), 1);
    assert.equal(seen.exports, 1);
  });

  test('it fires from a focused field and over an open dialog (no N guard is reused)', () => {
    const win = fakeWin();
    const seen = { exports: 0 };
    wireExportKey(doc({ openDialogs: 1, activeElement: el('input') }), win, { onExport: () => { seen.exports++; }, live: () => true });
    assert.equal(press(win, sEvent({ target: el('textarea') })), 1);
    assert.equal(seen.exports, 1);
  });

  test('a repeat is prevented (no Save Page dialog) but exports nothing', () => {
    const { win, seen } = wire();
    assert.equal(press(win, sEvent({ repeat: true })), 1);
    assert.equal(seen.exports, 0);
  });

  test('live() false: the default is still prevented, nothing is exported; asked at each key', () => {
    let live = false;
    const { win, seen } = wire({ live: () => live });
    assert.equal(press(win, sEvent()), 1);
    assert.equal(seen.exports, 0);
    live = true;
    assert.equal(press(win, sEvent()), 1);
    assert.equal(seen.exports, 1);
  });

  test('keys that do not match do nothing: plain s, Ctrl+Shift+S, Ctrl+Alt+S, an already handled key', () => {
    const { win, seen } = wire();
    assert.equal(press(win, sEvent({ ctrlKey: false })), 0);
    assert.equal(press(win, sEvent({ shiftKey: true, key: 'S' })), 0);
    assert.equal(press(win, sEvent({ altKey: true })), 0);
    assert.equal(press(win, sEvent({ defaultPrevented: true })), 0);
    assert.equal(seen.exports, 0);
  });

  test('off() removes the listener', () => {
    const { win, seen, off } = wire();
    off();
    assert.equal(win.listeners.size, 0);
    assert.equal(press(win, sEvent()), 0);
    assert.equal(seen.exports, 0);
  });

  test('bad arguments are TypeErrors naming wireExportKey, and nothing is added', () => {
    const ok = { onExport: () => {}, live: () => true };
    assert.throws(() => wireExportKey(null, fakeWin(), ok), /^TypeError: wireExportKey: doc must be a document$/);
    assert.throws(() => wireExportKey(doc(), {}, ok), /^TypeError: wireExportKey: win must be a window$/);
    assert.throws(() => wireExportKey(doc(), fakeWin(), null), /^TypeError: wireExportKey: /);
    const win = fakeWin();
    for (const name of ['onExport', 'live']) {
      assert.throws(() => wireExportKey(doc(), win, { ...ok, [name]: undefined }), new RegExp(`^TypeError: wireExportKey: ${name} must be a function$`), name);
    }
    assert.equal(win.listeners.size, 0);
  });
});

// ---- v1.4.3 (item 12): Esc leaves select mode -------------------------------------------------------------------------------------

describe('selectEscAllowed: the guard table, each guard alone', () => {
  const esc = (over = {}) => event({ key: 'Escape', keyCode: 27, ...over });
  const ok = (e, d = doc(), guards = FREE) => selectEscAllowed(e, d, guards);
  const tagged = (tag) => el(tag);

  test('a plain Escape on the page is allowed, with the focus on a checkbox or a button too', () => {
    assert.equal(ok(esc()), true);
    assert.equal(ok(esc({ target: Object.assign(el('input'), { type: 'checkbox' }) })), true, 'a card box: Esc leaves');
    assert.equal(ok(esc({ target: tagged('button') })), true);
  });

  test('only the key Escape', () => {
    for (const key of ['n', 'Enter', ' ', 'Esc', 'escape']) assert.equal(ok(event({ key })), false, key);
  });

  test('an Escape another handler already handled (a menu, the drag engine, a dialog) is not ours', () => {
    assert.equal(ok(esc({ defaultPrevented: true })), false);
  });

  test('a composition and keyCode 229 refuse', () => {
    assert.equal(ok(esc({ isComposing: true })), false, 'isComposing');
    assert.equal(ok(esc({ keyCode: 229 })), false, 'keyCode 229');
  });

  test('an open dialog, an open menu and a drag each refuse', () => {
    assert.equal(ok(esc(), doc({ openDialogs: 1 })), false, 'dialog[open]');
    assert.equal(ok(esc(), doc(), { dragActive: () => false, menuOpen: () => true }), false, 'menu');
    assert.equal(ok(esc(), doc(), { dragActive: () => true, menuOpen: () => false }), false, 'drag');
  });

  test('a text entry keeps its Esc: a text input, a textarea, a select; an untyped input is text; a checkbox is not', () => {
    const input = (type) => Object.assign(el('input'), type === undefined ? {} : { type });
    for (const target of [input('text'), input('search'), input(undefined), tagged('textarea'), tagged('select'), { tagName: 'DIV', isContentEditable: true }]) {
      assert.equal(ok(esc({ target })), false, target.tagName + (target.type ?? ''));
    }
    assert.equal(ok(esc({ target: input('checkbox') })), true);
  });

  test('a bad event, document or guard is a TypeError naming the function', () => {
    assert.throws(() => selectEscAllowed(null, doc(), FREE), /^TypeError: selectEscAllowed: e must be an event$/);
    assert.throws(() => selectEscAllowed(esc(), null, FREE), /^TypeError: selectEscAllowed: doc must be a document$/);
    assert.throws(() => selectEscAllowed(esc(), doc(), { menuOpen: () => false }), /^TypeError: selectEscAllowed: dragActive must be a function$/);
    assert.throws(() => selectEscAllowed(esc(), doc(), { dragActive: () => false }), /^TypeError: selectEscAllowed: menuOpen must be a function$/);
  });
});

describe('wireSelectEsc', () => {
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
  const ESC = { key: 'Escape', keyCode: 27, isComposing: false, defaultPrevented: false, target: BODY };
  const wire = (over = {}) => {
    const win = fakeWin();
    const seen = { esc: 0, live: 0, active: 0 };
    const off = wireSelectEsc(doc(), win, {
      onEsc: () => { seen.esc++; },
      active: () => { seen.active++; return true; },
      live: () => { seen.live++; return true; },
      ...FREE,
      ...over,
    });
    return { win, seen, off };
  };

  test('one keydown listener; Escape prevents the default and calls onEsc once', () => {
    const { win, seen } = wire();
    assert.equal(win.listeners.size, 1);
    assert.equal(press(win, ESC), 1);
    assert.equal(seen.esc, 1);
  });

  test('other keys, a handled Escape and a search field do nothing and prevent nothing', () => {
    const { win, seen } = wire();
    assert.equal(press(win, { ...ESC, key: 'n' }), 0);
    assert.equal(press(win, { ...ESC, defaultPrevented: true }), 0);
    assert.equal(press(win, { ...ESC, target: Object.assign(el('input'), { type: 'search' }) }), 0);
    assert.equal(seen.esc, 0);
  });

  test('active() false (select mode is off) and live() false each do nothing, and are asked at each key', () => {
    const off = wire({ active: () => false });
    assert.equal(press(off.win, ESC), 0);
    assert.equal(off.seen.esc, 0);
    const dead = wire({ live: () => false });
    assert.equal(press(dead.win, ESC), 0);
    assert.equal(dead.seen.esc, 0);
    let on = false;
    const flip = wire({ active: () => on });
    assert.equal(press(flip.win, ESC), 0);
    on = true;
    assert.equal(press(flip.win, ESC), 1);
    assert.equal(flip.seen.esc, 1);
  });

  test('a menu, a drag and a dialog each leave the Escape alone', () => {
    const menu = wire({ menuOpen: () => true });
    assert.equal(press(menu.win, ESC), 0);
    const drag = wire({ dragActive: () => true });
    assert.equal(press(drag.win, ESC), 0);
    const win = fakeWin();
    const seen = { esc: 0 };
    wireSelectEsc(doc({ openDialogs: 1 }), win, { onEsc: () => { seen.esc++; }, active: () => true, live: () => true, ...FREE });
    assert.equal(press(win, ESC), 0);
    assert.equal(seen.esc, 0);
  });

  test('off() removes the listener', () => {
    const { win, seen, off } = wire();
    off();
    assert.equal(win.listeners.size, 0);
    assert.equal(press(win, ESC), 0);
    assert.equal(seen.esc, 0);
  });

  test('bad arguments are TypeErrors naming wireSelectEsc, and nothing is added', () => {
    const ok = { onEsc: () => {}, active: () => true, live: () => true, ...FREE };
    assert.throws(() => wireSelectEsc(null, fakeWin(), ok), /^TypeError: wireSelectEsc: doc must be a document$/);
    assert.throws(() => wireSelectEsc(doc(), {}, ok), /^TypeError: wireSelectEsc: win must be a window$/);
    assert.throws(() => wireSelectEsc(doc(), fakeWin(), null), /^TypeError: wireSelectEsc: /);
    const win = fakeWin();
    for (const name of ['onEsc', 'active', 'live', 'dragActive', 'menuOpen']) {
      assert.throws(() => wireSelectEsc(doc(), win, { ...ok, [name]: undefined }), new RegExp(`^TypeError: wireSelectEsc: ${name} must be a function$`), name);
    }
    assert.equal(win.listeners.size, 0);
  });
});
