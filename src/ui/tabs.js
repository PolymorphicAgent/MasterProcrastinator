// The WAI-ARIA tabs pattern of the new app (roadmap section 7 v1.3.3; the brief's item 11). Text only: a label is put in the page with `textContent`.
//
//   const tabs = createTabs(document, { label, tabs: [{ id, label }], selected, onSelect });
//   tabs.tablist (the `div.stabs`), tabs.panels[id] (the `div.spanel` of each tab), tabs.select(id), tabs.selected(), tabs.hold(on), tabs.destroy()
//   tabStep(count, index, key)  the pure step of the arrow keys
//
// One `button[role=tab]` per tab (`settings-tab-<id>`, roving tabindex), one `div.spanel[role=tabpanel]` per tab (`settings-panel-<id>`,
// `tabindex="0"`, `hidden` unless selected). Activation follows the focus: an arrow, Home or End selects the tab it moves to, and `onSelect(id)`
// runs after each change (not for the first selection). `aria-orientation` is `vertical`, and `horizontal` while `matchMedia('(max-width: 640px)')`
// matches (the layout of styles/settings.css); both arrow pairs work in both layouts. `destroy()` removes the media listener, so the caller
// (the Settings dialog) calls it when it closes. `hold(true)` (v2.0.0) keeps the selected tab until `hold(false)`: a click, a key and `select` change nothing,
// and the other tabs are `aria-disabled` (a report under way waits there). A caller's mistake is a TypeError naming the function and the field, never a value.

export const NARROW_QUERY = '(max-width: 640px)';

const STEP_KEYS = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

/** Pure: the position a key moves to among `count` tabs from `index` (arrows wrap both ways), or null for any other key and for no tabs. */
export function tabStep(count, index, key) {
  if (!Number.isInteger(count) || count < 0) throw fail('tabStep', 'count must be a non-negative integer');
  if (!Number.isInteger(index) || index < -1) throw fail('tabStep', 'index must be an integer of at least -1');
  if (typeof key !== 'string') throw fail('tabStep', 'key must be a string');
  if (count === 0 || !STEP_KEYS.includes(key)) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown' || key === 'ArrowRight') return index + 1 >= count ? 0 : index + 1;
  return index <= 0 ? count - 1 : index - 1;
}

const isDoc = (doc) => doc !== null && typeof doc === 'object' && doc.defaultView !== null && typeof doc.defaultView === 'object';

/** Build the tabs; see the header. */
export function createTabs(doc, options) {
  if (!isDoc(doc)) throw fail('createTabs', 'doc must be a document');
  if (options === null || typeof options !== 'object') throw fail('createTabs', 'options must be an object');
  const { label, tabs, selected, onSelect } = options;
  if (typeof label !== 'string' || label === '') throw fail('createTabs', 'label must be a non-empty string');
  if (!Array.isArray(tabs) || tabs.length === 0) throw fail('createTabs', 'tabs must be a non-empty array');
  const ids = [];
  tabs.forEach((t, i) => {
    if (t === null || typeof t !== 'object') throw fail('createTabs', `tabs[${i}] must be an object`);
    if (typeof t.id !== 'string' || !/^[a-z0-9-]+$/.test(t.id)) throw fail('createTabs', `tabs[${i}].id must be a string of a-z, 0-9 and -`);
    if (ids.includes(t.id)) throw fail('createTabs', `tabs[${i}].id must be unique`);
    if (typeof t.label !== 'string' || t.label === '') throw fail('createTabs', `tabs[${i}].label must be a non-empty string`);
    ids.push(t.id);
  });
  if (selected !== undefined && !ids.includes(selected)) throw fail('createTabs', 'selected must be the id of a tab');
  if (onSelect !== undefined && typeof onSelect !== 'function') throw fail('createTabs', 'onSelect must be a function');

  const tablist = doc.createElement('div');
  tablist.className = 'stabs';
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', label);

  const buttons = new Map();
  const panels = {};
  for (const t of tabs) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.id = `settings-tab-${t.id}`;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-controls', `settings-panel-${t.id}`);
    b.textContent = t.label;
    buttons.set(t.id, b);
    tablist.append(b);
    const p = doc.createElement('div');
    p.className = 'spanel';
    p.id = `settings-panel-${t.id}`;
    p.setAttribute('role', 'tabpanel');
    p.setAttribute('aria-labelledby', b.id);
    p.tabIndex = 0;
    panels[t.id] = p;
  }

  let current = selected ?? ids[0];
  let destroyed = false;
  let held = false;

  function paint() {
    for (const id of ids) {
      const on = id === current;
      const b = buttons.get(id);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      panels[id].hidden = !on;
      if (held && !on) b.setAttribute('aria-disabled', 'true');
      else b.removeAttribute('aria-disabled');
    }
  }
  paint();

  function select(id) {
    if (!ids.includes(id)) throw fail('select', 'id must be the id of a tab');
    if (held || id === current) return;
    current = id;
    paint();
    if (onSelect !== undefined) onSelect(id);
  }

  for (const id of ids) {
    const b = buttons.get(id);
    b.addEventListener('click', () => select(id));
    b.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const next = tabStep(ids.length, ids.indexOf(id), e.key);
      if (next === null) return;
      e.preventDefault();
      if (held) return;
      select(ids[next]);
      buttons.get(ids[next]).focus();
    });
  }

  const media = typeof doc.defaultView.matchMedia === 'function' ? doc.defaultView.matchMedia(NARROW_QUERY) : null;
  const orient = () => tablist.setAttribute('aria-orientation', media !== null && media.matches ? 'horizontal' : 'vertical');
  orient();
  if (media !== null) media.addEventListener('change', orient);

  return Object.freeze({
    tablist,
    panels: Object.freeze(panels),
    select,
    selected: () => current,
    hold(on) {
      if (typeof on !== 'boolean') throw fail('hold', 'on must be a boolean');
      held = on;
      paint();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (media !== null) media.removeEventListener('change', orient);
    },
  });
}
