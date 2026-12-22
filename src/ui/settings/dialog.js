// The Settings dialog of the new app (roadmap section 7 v1.3.3; the brief's item 13): five tabs, General, Appearance, Notifications, Data and
// About, in a native `<dialog>` made by `openDialog`. Text only; the one Markdown (About) goes through `about.js`.
//
//   const d = openSettings(document, { theme, version, mode, local, particles, data, tab, focus });   the handle of `openDialog` (element, body, result, close)
//
// The first open in a page selects General; a later one selects the last tab selected in this page. An open while one is already open returns
// the open one. There is no `<form>` (B11: no Enter or button can submit anything). Appearance holds the theme tiles and then the Background
// particles section (v1.3.4; `particles` is the page's particle control, required). When the dialog closes, by any way, the tabs' media
// listener and both Appearance sections' subscriptions end.
//
// v1.4.1 (item 11): `created` (required: the page's "Show date created" control of src/ui/sort.js, `state`, `change`, `onChange`) is checked after `data`, `tab` and `focus`.
// General holds its switch (About's `label.switch` pattern): it always shows `created.state().on` (at open and from `created.onChange`, never its own `checked`), so another
// tab's change shows while the dialog is open and a failed save leaves the switch and the cards on the page's value; a `failed` result toasts CREATED_NOT_SAVED.
//
// v1.4.3 (item 9): `search` (required: the page's toolbar Search control of src/ui/sort.js, `state`, `change`, `onChange`) is checked right after `created`. General's second
// switch, "Search in the toolbar", is built as the first is: it always shows `search.state().on`, writes only through `search.change`, and a `failed` result toasts
// SEARCH_NOT_SAVED. Neither switch is a `<form>` control (B11).
//
// v1.3.9: `local` (the page's local adapter; required in real mode by `buildAbout`, which checks it when About is built) goes to About's "Always open
// classic" switch, and an `AbortController` made here ends that switch's `onChange` subscription when the dialog closes.
//
// v1.3.8: `data` (required) is `{ store, io, exporter, storage, copy }` (`copy` null in preview mode; the test seams `dialogs`, `toast` and `save` of
// settings/data.js pass through): the Data tab is `buildData(doc, { ...data, mode })`, and its `dispose` joins the teardown. `tab` (an id of `SETTINGS_TABS`) and
// `focus` (`'storage' | 'export' | 'import' | 'backups'`; it implies `tab: 'data'`) are optional deep links: the tab is selected (`lastTab` follows) and the focus goes to the section's
// heading. An open while one is open does the same on the open one (a defence: a notice can't be reached under the modal, the old-tab question is the one data
// surface that opens over others).

import { openDialog } from '../dialogs.js';
import { createTabs } from '../tabs.js';
import { buildAbout } from './about.js';
import { buildAppearance } from './appearance.js';
import { buildData } from './data.js';
import { buildParticles } from './particles.js';
import { CREATED_NOT_SAVED, SEARCH_NOT_SAVED } from '../sort.js';
import { showToast } from '../toasts.js';

export const SETTINGS_TABS = Object.freeze([
  Object.freeze({ id: 'general', label: 'General' }),
  Object.freeze({ id: 'appearance', label: 'Appearance' }),
  Object.freeze({ id: 'notifications', label: 'Notifications' }),
  Object.freeze({ id: 'data', label: 'Data' }),
  Object.freeze({ id: 'about', label: 'About' }),
]);

export const GENERAL_TEXT = 'More settings arrive in later versions: a default color and icon.';
/** v1.4.1 (item 11): General's one switch, "Show date created", bound to the page's `created` control (the toolbar ⋯ item is the same value). */
export const CREATED_SWITCH_LABEL = 'Show date created on cards';
export const CREATED_SWITCH_HINT = 'A small “created Nov 28” line on each card.';
/** v1.4.3 (item 9): General's second switch, bound to the page's toolbar Search control (the label is the import preview's, data-model.js). */
export const SEARCH_SWITCH_LABEL = 'Search in the toolbar';
export const SEARCH_SWITCH_HINT = 'A 🔍 Search button in the toolbar. Search, filter and sort stay in the ⋯ menu too.';
export const NOTIFICATIONS_TEXT = 'Reminders need a reminder server. They arrive in version 1.8.';
/** The Data sections a deep link can focus (the headings `#data-<name>`). */
export const DATA_FOCUS = Object.freeze(['storage', 'export', 'import', 'backups']);

/** The tab selected last in this page (module state): the next open starts there. */
let lastTab = 'general';
let open = null;
/** The tabs of the open dialog (module state, with `open`). */
let openTabs = null;

function fail(what) {
  return new TypeError(`openSettings: ${what}`);
}

/** Select `tab` on `tabs` and, when `focus` names a Data section, move the focus to its heading. */
function goTo(doc, tabs, tab, focus) {
  if (tab !== undefined) tabs.select(tab); // `onSelect` makes `lastTab` follow
  if (focus !== undefined) {
    const heading = doc.getElementById(`data-${focus}`);
    if (heading !== null && heading !== undefined) heading.focus();
  }
}

let switchCount = 0;

/**
 * One of General's switches: { element, dispose }. It shows `control.state().on` (at build and from `control.onChange`, never its own `checked`) and writes only through
 * `control.change`; a `failed` result toasts `failText`; a TypeError of the control is rethrown from a timer. `prefix` names the ids (`mp-general-<prefix>-<n>`).
 */
function buildSwitch(doc, control, { prefix, label: labelText, hint: hintText, failText }) {
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.id = `mp-general-${prefix}-${++switchCount}`;
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-labelledby', `${input.id}-label`);
  input.setAttribute('aria-describedby', `${input.id}-hint`);
  const name = doc.createElement('b');
  name.id = `${input.id}-label`;
  name.textContent = labelText;
  const small = doc.createElement('small');
  small.id = `${input.id}-hint`;
  small.textContent = hintText;
  const text = doc.createElement('span');
  text.append(name, small);
  const label = doc.createElement('label');
  label.className = 'switch';
  label.append(text, input);

  const sync = () => {
    input.checked = control.state().on === true;
  };
  sync();
  input.addEventListener('change', () => {
    let result;
    try {
      result = control.change(input.checked);
    } catch (error) {
      sync();
      setTimeout(() => { throw error; }, 0); // a caller's mistake, not the user's to see
      return;
    }
    // The control shows the user's value at once (its `onChange` ran), so the switch already agrees; a failed save leaves both on the page's value.
    Promise.resolve(result).then((res) => {
      if (res !== null && typeof res === 'object' && res.status === 'failed') showToast(doc, { text: failText, kind: 'error' });
    });
  });
  const off = control.onChange(sync);
  let ended = false;
  return {
    element: label,
    dispose() {
      if (ended) return;
      ended = true;
      off();
    },
  };
}

/** General's "Show date created" switch (v1.4.1). */
const buildCreatedSwitch = (doc, created) => buildSwitch(doc, created, { prefix: 'created', label: CREATED_SWITCH_LABEL, hint: CREATED_SWITCH_HINT, failText: CREATED_NOT_SAVED });
/** General's "Search in the toolbar" switch (v1.4.3). */
const buildSearchSwitch = (doc, search) => buildSwitch(doc, search, { prefix: 'search', label: SEARCH_SWITCH_LABEL, hint: SEARCH_SWITCH_HINT, failText: SEARCH_NOT_SAVED });

function hint(doc, ...parts) {
  const p = doc.createElement('p');
  p.className = 'hint-line';
  p.append(...parts);
  return p;
}

export function openSettings(doc, options) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (options === null || typeof options !== 'object') throw fail('options must be an object');
  const { theme, version, mode, local } = options;
  if (theme === null || typeof theme !== 'object') throw fail('theme must be a theme engine');
  if (typeof version !== 'string') throw fail('version must be a string');
  if (mode !== 'real' && mode !== 'preview') throw fail('mode must be real or preview');
  const { particles } = options;
  if (particles === null || typeof particles !== 'object' || typeof particles.state !== 'function' || typeof particles.change !== 'function'
    || typeof particles.onChange !== 'function') {
    throw fail('particles must be a particle control');
  }
  const { data, focus } = options;
  const tab = options.tab ?? (focus !== undefined ? 'data' : undefined); // a section's heading is in the Data panel
  if (data === null || typeof data !== 'object') throw fail('data must be the Data tab\'s surfaces');
  if (tab !== undefined && !SETTINGS_TABS.some((t) => t.id === tab)) throw fail('tab must be the id of a tab');
  if (focus !== undefined && !DATA_FOCUS.includes(focus)) throw fail('focus must be storage, export, import or backups');
  const { created } = options;
  if (created === null || typeof created !== 'object' || ['state', 'change', 'onChange'].some((m) => typeof created[m] !== 'function')) {
    throw fail('created must be a created control');
  }
  const { search } = options;
  if (search === null || typeof search !== 'object' || ['state', 'change', 'onChange'].some((m) => typeof search[m] !== 'function')) {
    throw fail('search must be a toolbar search control');
  }
  if (mode === 'real' && (local === null || typeof local !== 'object' || ['get', 'set', 'remove', 'onChange'].some((m) => typeof local[m] !== 'function'))) {
    throw fail('local must be the local adapter in real mode'); // About's switch needs it; a late TypeError would be an unhandled rejection
  }
  if (open !== null && open.element.isConnected) {
    if (openTabs !== null) goTo(doc, openTabs, tab, focus);
    return open;
  }

  const d = openDialog(doc, {
    title: 'Settings',
    className: 'mp-settings',
    closeButton: true,
    dismissible: true,
    actions: [{ label: 'Done', value: 'done', kind: 'primary' }],
    initialFocus: 'title',
  });
  open = d;

  let aboutStarted = false;
  const closing = new AbortController();
  function startAbout() {
    if (aboutStarted) return;
    aboutStarted = true;
    buildAbout(doc, { version, mode, local, signal: closing.signal }).then((content) => panels.about.replaceChildren(content));
  }

  const tabs = createTabs(doc, {
    label: 'Settings',
    tabs: SETTINGS_TABS,
    selected: tab ?? lastTab,
    onSelect: (id) => {
      lastTab = id;
      if (id === 'about') startAbout();
    },
  });
  const { panels } = tabs;
  openTabs = tabs;
  lastTab = tabs.selected();

  const createdSwitch = buildCreatedSwitch(doc, created);
  const searchSwitch = buildSearchSwitch(doc, search);
  panels.general.append(createdSwitch.element, searchSwitch.element, hint(doc, GENERAL_TEXT));
  const appearance = buildAppearance(doc, { theme });
  const particleSection = buildParticles(doc, { particles });
  panels.appearance.append(appearance.element, particleSection.element);
  panels.notifications.append(hint(doc, NOTIFICATIONS_TEXT));
  const dataTab = buildData(doc, { ...data, mode });
  panels.data.append(dataTab.element);

  const wrap = doc.createElement('div');
  wrap.className = 'settings-wrap';
  wrap.append(tabs.tablist, ...SETTINGS_TABS.map((t) => panels[t.id]));
  d.body.append(wrap);
  if (tabs.selected() === 'about') startAbout();
  if (focus !== undefined) goTo(doc, tabs, undefined, focus);
  else doc.getElementById(`settings-tab-${tabs.selected()}`).focus();

  d.result.then(() => {
    closing.abort();
    tabs.destroy();
    appearance.dispose();
    particleSection.dispose();
    dataTab.dispose();
    createdSwitch.dispose();
    searchSwitch.dispose();
    if (open === d) {
      open = null;
      openTabs = null;
    }
  });
  return d;
}
