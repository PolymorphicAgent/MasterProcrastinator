// The Settings dialog of the new app (roadmap section 7 v1.3.3; the brief's item 13): five tabs, General, Appearance, Notifications, Data and
// About, in a native `<dialog>` made by `openDialog`. Text only; the one Markdown (About) goes through `about.js`.
//
//   const d = openSettings(document, { theme, version, mode, particles });   the handle of `openDialog` (element, body, result, close)
//
// The first open in a page selects General; a later one selects the last tab selected in this page. An open while one is already open returns
// the open one. There is no `<form>` (B11: no Enter or button can submit anything). Appearance holds the theme tiles and then the Background
// particles section (v1.3.4; `particles` is the page's particle control, required). When the dialog closes, by any way, the tabs' media
// listener and both Appearance sections' subscriptions end.

import { openDialog } from '../dialogs.js';
import { createTabs } from '../tabs.js';
import { buildAbout } from './about.js';
import { buildAppearance } from './appearance.js';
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
export const DATA_TEXT_BEFORE = 'Export, import, backups and storage arrive in a later version. Until then, use ';
export const DATA_TEXT_LINK = 'the classic version';
export const DATA_TEXT_AFTER = '.';

/** The tab selected last in this page (module state): the next open starts there. */
let lastTab = 'general';
let open = null;

function fail(what) {
  return new TypeError(`openSettings: ${what}`);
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
  const { theme, version, mode } = options;
  if (theme === null || typeof theme !== 'object') throw fail('theme must be a theme engine');
  if (typeof version !== 'string') throw fail('version must be a string');
  if (mode !== 'real' && mode !== 'preview') throw fail('mode must be real or preview');
  const { particles } = options;
  if (particles === null || typeof particles !== 'object' || typeof particles.state !== 'function' || typeof particles.change !== 'function'
    || typeof particles.onChange !== 'function') {
    throw fail('particles must be a particle control');
  }
  if (open !== null && open.element.isConnected) return open;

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
  function startAbout() {
    if (aboutStarted) return;
    aboutStarted = true;
    buildAbout(doc, { version, mode }).then((content) => panels.about.replaceChildren(content));
  }

  const tabs = createTabs(doc, {
    label: 'Settings',
    tabs: SETTINGS_TABS,
    selected: lastTab,
    onSelect: (id) => {
      lastTab = id;
      if (id === 'about') startAbout();
    },
  });
  const { panels } = tabs;

  const dataLink = doc.createElement('a');
  dataLink.href = 'v1/';
  dataLink.textContent = DATA_TEXT_LINK;
  panels.general.append(hint(doc, GENERAL_TEXT));
  const appearance = buildAppearance(doc, { theme });
  const particleSection = buildParticles(doc, { particles });
  panels.appearance.append(appearance.element, particleSection.element);
  panels.notifications.append(hint(doc, NOTIFICATIONS_TEXT));
  panels.data.append(hint(doc, DATA_TEXT_BEFORE, dataLink, DATA_TEXT_AFTER));

  const wrap = doc.createElement('div');
  wrap.className = 'settings-wrap';
  wrap.append(tabs.tablist, ...SETTINGS_TABS.map((t) => panels[t.id]));
  d.body.append(wrap);
  if (tabs.selected() === 'about') startAbout();
  doc.getElementById(`settings-tab-${tabs.selected()}`).focus();

  d.result.then(() => {
    tabs.destroy();
    appearance.dispose();
    particleSection.dispose();
    if (open === d) open = null;
  });
  return d;
}
