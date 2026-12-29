// Menus of the new app (roadmap section 7 v1.3.2; the brief's item 15): the WAI-ARIA menu-button pattern, text only.
//
//   const m = openMenu(document, anchorButton, items, { focus: 'first' | 'last', label, onClose(reason) });   m.element, m.close()
//   items: '-' (a separator), { heading }, { label, hint, onSelect, disabled, reason, danger, checked }, or (v1.3.6) a swatch item
//          { swatch, label, onSelect, checked, disabled, reason }: `swatch` a stored color (#rgb or #rrggbb), `label` its name
//   closeMenu()  isMenuOpen(anchor)  menuStep(count, index, key)
//
// A swatch item (F3's `.sws`, v1.3.6) is a `button` with `role="menuitemradio"`, `aria-checked` and `aria-label` = its label, painted by
// `applyUserColor` (`--c`, `--on-c`) and holding a `✓` (`aria-hidden`, shown only when checked, so the choice is not color alone). Consecutive swatch
// items share one `div.sws` row (`role="none"`) inside the current group; they are in the one Arrow order, and a disabled one refuses with its reason.
// `label` (v1.4.2, optional string) is the menu's `aria-label`; absent, the anchor's own `aria-label` or text as before. An item with a `hint` has the `aria-label`
// `<label> <hint>` (one space): its two spans would otherwise be read joined ("Bravo#2") by some browsers.
// Every label, hint, heading and reason is put in the page with `textContent`. A disabled item takes the focus like the others and refuses
// activation; its reason is its title and, through `aria-describedby` on a hidden node outside the button, its description. Enter activates
// on keydown, Space on keyup (so the keyup of the Space that activated never lands on the anchor). Tab and Shift+Tab close the menu and move
// the focus to the anchor without cancelling the key, so the browser moves on from the anchor. Reasons given to `onClose`: select, escape,
// tab, outside, replaced, resize, scroll, closed.

import { applyUserColor, isUserColor } from '../theme/usercolor.js';

const KEYS = ['ArrowDown', 'ArrowUp', 'Home', 'End'];

let counter = 0;
/** The open menu: { anchor, menu, close(reason) }, or null. */
let current = null;

/** Pure: the next item position of a menu of `count` items from `index` (-1 when none has the focus) for one of the four navigation keys. */
export function menuStep(count, index, key) {
  if (!Number.isInteger(count) || count < 0) throw new TypeError('menuStep: count must be a non-negative integer');
  if (!Number.isInteger(index) || index < -1) throw new TypeError('menuStep: index must be an integer of at least -1');
  if (!KEYS.includes(key)) throw new TypeError('menuStep: key must be ArrowDown, ArrowUp, Home or End');
  if (count === 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return index + 1 >= count ? 0 : index + 1;
  return index <= 0 ? count - 1 : index - 1;
}

function checkItems(items) {
  if (!Array.isArray(items)) throw new TypeError('openMenu: items must be an array');
  items.forEach((it, i) => {
    if (it === '-') return;
    if (it === null || typeof it !== 'object') throw new TypeError(`openMenu: items[${i}] must be '-' or an object`);
    if ('heading' in it) {
      if (typeof it.heading !== 'string') throw new TypeError(`openMenu: items[${i}].heading must be a string`);
      return;
    }
    if ('swatch' in it && !isUserColor(it.swatch)) throw new TypeError(`openMenu: items[${i}].swatch must be a color (#rgb or #rrggbb)`);
    if (typeof it.label !== 'string') throw new TypeError(`openMenu: items[${i}].label must be a string`);
    if (typeof it.onSelect !== 'function') throw new TypeError(`openMenu: items[${i}].onSelect must be a function`);
    if (it.hint !== undefined && typeof it.hint !== 'string') throw new TypeError(`openMenu: items[${i}].hint must be a string`);
    if (it.reason !== undefined && typeof it.reason !== 'string') throw new TypeError(`openMenu: items[${i}].reason must be a string`);
    for (const flag of ['disabled', 'danger', 'checked']) {
      if (it[flag] !== undefined && typeof it[flag] !== 'boolean') throw new TypeError(`openMenu: items[${i}].${flag} must be a boolean`);
    }
  });
}

/** Close the open menu, if any, with the reason 'closed'. */
export function closeMenu() {
  if (current !== null) current.close('closed');
}

/** Is a menu open for this anchor? */
export function isMenuOpen(anchor) {
  return current !== null && current.anchor === anchor;
}

/** Open a menu under `anchor`; see the header. Returns a frozen { element, close() }. */
export function openMenu(doc, anchor, items, options = {}) {
  if (doc === null || typeof doc !== 'object' || doc.defaultView === null || typeof doc.defaultView !== 'object' || doc.defaultView === undefined) {
    throw new TypeError('openMenu: doc must be a document');
  }
  const win = doc.defaultView;
  if (typeof win.Element !== 'function' || !(anchor instanceof win.Element) || anchor.ownerDocument !== doc) {
    throw new TypeError('openMenu: anchor must be an element of doc');
  }
  checkItems(items);
  if (options === null || typeof options !== 'object') throw new TypeError('openMenu: options must be an object');
  const { focus = 'first', onClose, label: menuLabel } = options;
  if (menuLabel !== undefined && typeof menuLabel !== 'string') throw new TypeError('openMenu: label must be a string');
  if (focus !== 'first' && focus !== 'last') throw new TypeError('openMenu: focus must be first or last');
  if (onClose !== undefined && typeof onClose !== 'function') throw new TypeError('openMenu: onClose must be a function');

  // From here on the DOM is used.
  if (current !== null) current.close('replaced');
  const n = ++counter;
  const menu = doc.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', menuLabel ?? anchor.getAttribute('aria-label') ?? anchor.textContent.trim());

  const buttons = [];
  const reasons = [];
  let group = null;
  let swatchRow = null; // the open `div.sws`: consecutive swatch items share it
  items.forEach((it, i) => {
    if (it === '-') {
      menu.append(doc.createElement('hr'));
      group = null;
      swatchRow = null;
      return;
    }
    if ('heading' in it) {
      swatchRow = null;
      group = doc.createElement('div');
      group.setAttribute('role', 'group');
      const labelId = `mp-menu-${n}-lbl-${i}`;
      group.setAttribute('aria-labelledby', labelId);
      const lbl = doc.createElement('div');
      lbl.className = 'lbl';
      lbl.id = labelId;
      lbl.setAttribute('role', 'presentation');
      lbl.textContent = it.heading;
      group.append(lbl);
      menu.append(group);
      return;
    }
    const b = doc.createElement('button');
    b.type = 'button';
    b.tabIndex = -1;
    const isSwatch = 'swatch' in it;
    if (isSwatch) {
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', it.checked === true ? 'true' : 'false');
      b.setAttribute('aria-label', it.label);
      applyUserColor(b, it.swatch);
      // The mark is always there and hidden when unchecked (the choice is not color alone, and the swatch never changes size).
      const mark = doc.createElement('span');
      mark.className = it.checked === true ? 'sw-mark' : 'sw-mark off';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = '✓';
      b.append(mark);
    } else {
      const checkable = it.checked !== undefined;
      b.setAttribute('role', checkable ? 'menuitemcheckbox' : 'menuitem');
      if (checkable) b.setAttribute('aria-checked', it.checked ? 'true' : 'false');
      if (it.danger === true) b.className = 'danger';
      const label = doc.createElement('span');
      if (checkable) {
        // The mark is inside the label (F3), and an unchecked item has the same mark hidden, so the labels of a checkable menu line up.
        const mark = doc.createElement('span');
        mark.className = it.checked ? 'check-mark' : 'check-mark off';
        mark.setAttribute('aria-hidden', 'true');
        mark.textContent = '✓ ';
        label.append(mark);
      }
      label.append(doc.createTextNode(it.label));
      b.append(label);
      if (typeof it.hint === 'string') {
        const hint = doc.createElement('span');
        hint.className = 'hint';
        hint.textContent = it.hint;
        b.append(hint);
        b.setAttribute('aria-label', `${it.label} ${it.hint}`);
      }
    }
    if (it.disabled === true) {
      b.setAttribute('aria-disabled', 'true');
      if (typeof it.reason === 'string' && it.reason !== '') {
        const reasonId = `mp-menu-${n}-reason-${i}`;
        b.title = it.reason;
        b.setAttribute('aria-describedby', reasonId);
        const reason = doc.createElement('span');
        reason.hidden = true;
        reason.id = reasonId;
        reason.textContent = it.reason;
        reasons.push(reason);
      }
    }
    b.addEventListener('click', () => activate(b, it));
    if (isSwatch) {
      if (swatchRow === null) {
        swatchRow = doc.createElement('div');
        swatchRow.className = 'sws';
        swatchRow.setAttribute('role', 'none');
        (group ?? menu).append(swatchRow);
      }
      swatchRow.append(b);
    } else {
      swatchRow = null;
      (group ?? menu).append(b);
    }
    buttons.push({ b, it });
  });
  for (const r of reasons) menu.append(r);

  const list = () => buttons.map((x) => x.b);
  let closedAlready = false;
  let spaceDown = null;

  function close(reason) {
    if (closedAlready) return;
    closedAlready = true;
    if (current === token) current = null;
    doc.removeEventListener('pointerdown', onPointerDown, true);
    doc.removeEventListener('scroll', onScroll, true);
    win.removeEventListener('resize', onResize);
    const hadFocus = menu.contains(doc.activeElement);
    menu.remove();
    anchor.setAttribute('aria-expanded', 'false');
    if (reason === 'select' || reason === 'escape' || reason === 'tab' || (hadFocus && (reason === 'resize' || reason === 'scroll'))) {
      // v2.0.0: only Escape and Tab scroll to the anchor (the keyboard user sees where the focus went). After a pick the anchor may stand in the sticky header's room:
      // `onSelect` can open a second menu on it (the swap picker), and the queued scroll event would close that one at once. A scroll or a resize close must not
      // move the page back under the user's hand (R2-13-1)
      if (anchor.isConnected) anchor.focus({ preventScroll: reason !== 'escape' && reason !== 'tab' });
    }
    if (onClose !== undefined) onClose(reason);
  }

  function activate(button, it) {
    if (button.getAttribute('aria-disabled') === 'true') return;
    close('select');
    it.onSelect();
  }

  function onPointerDown(e) {
    if (menu.contains(e.target) || anchor.contains(e.target)) return;
    close('outside');
  }
  function onResize() {
    close('resize');
  }
  function onScroll(e) {
    const t = e.target;
    if (t === null || menu.contains(t)) return;
    if (typeof t.contains === 'function' && t.contains(anchor)) close('scroll');
  }

  menu.addEventListener('keydown', (e) => {
    const all = list();
    const at = all.indexOf(doc.activeElement);
    if (KEYS.includes(e.key)) {
      e.preventDefault();
      const next = menuStep(all.length, at, e.key);
      if (next !== -1) all[next].focus();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close('escape');
      return;
    }
    if (e.key === 'Tab') {
      e.stopPropagation(); // not cancelled: the browser then moves on from the anchor
      close('tab');
      return;
    }
    if (at === -1) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) activate(all[at], buttons[at].it);
    } else if (e.key === ' ') {
      e.preventDefault();
      if (!e.repeat) spaceDown = all[at];
    }
  });
  menu.addEventListener('keyup', (e) => {
    if (e.key !== ' ') return;
    const item = spaceDown;
    spaceDown = null;
    if (item === null || item !== doc.activeElement || closedAlready) return;
    e.preventDefault();
    const at = list().indexOf(item);
    if (at !== -1) activate(item, buttons[at].it);
  });

  const token = { anchor, menu, close };
  current = token;
  if (!anchor.hasAttribute('aria-haspopup')) anchor.setAttribute('aria-haspopup', 'menu');
  anchor.setAttribute('aria-expanded', 'true');
  const host = anchor.closest('dialog') ?? doc.body;
  host.append(menu);

  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(r.left, win.innerWidth - w - 8))}px`;
  menu.style.top = `${r.bottom + 6 + h > win.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;

  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('scroll', onScroll, true);
  win.addEventListener('resize', onResize);

  const all = list();
  if (all.length > 0) (focus === 'last' ? all[all.length - 1] : all[0]).focus();
  return Object.freeze({ element: menu, close: () => close('closed') });
}
