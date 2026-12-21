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

export const SETTINGS_TABS = Object.freeze([
  Object.freeze({ id: 'general', label: 'General' }),
  Object.freeze({ id: 'appearance', label: 'Appearance' }),
  Object.freeze({ id: 'notifications', label: 'Notifications' }),
  Object.freeze({ id: 'data', label: 'Data' }),
  Object.freeze({ id: 'about', label: 'About' }),
]);

export const GENERAL_TEXT = 'More settings arrive in later versions: the date a task was created, a default color and icon, and where the search and sort tools live.';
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

  panels.general.append(hint(doc, GENERAL_TEXT));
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
    if (open === d) {
      open = null;
      openTabs = null;
    }
  });
  return d;
}
