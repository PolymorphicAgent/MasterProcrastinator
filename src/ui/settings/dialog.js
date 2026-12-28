// The Settings dialog of the new app (roadmap section 7 v1.3.3; the brief's item 13): six tabs, General, Appearance, Notifications, Data,
// Feedback and About, in a native `<dialog>` made by `openDialog`. Text only; the one Markdown (About) goes through `about.js`.
//
//   const d = openSettings(document, { theme, version, mode, local, particles, data, created, search, defaults, build, updates, reminders, feedback, tab, focus });
//   the handle of `openDialog`
//
// The first open in a page selects General; a later one selects the last tab selected in this page. An open while one is already open returns
// the open one. There is no `<form>` (B11: no Enter or button can submit anything). Appearance holds the theme tiles (with the delete of a custom
// theme, over `defaults.store`, v1.6.0) and then the Background particles section (v1.3.4; `particles` is the page's particle control, required).
// When the dialog closes, by any way, the tabs' media listener and both Appearance sections' subscriptions end.
//
// v1.4.1 (item 11): `created` (required: the page's "Show date created" control of src/ui/sort.js, `state`, `change`, `onChange`) is checked after `data`, `tab` and `focus`.
// General holds its switch (About's `label.switch` pattern): it always shows `created.state().on` (at open and from `created.onChange`, never its own `checked`), so another
// tab's change shows while the dialog is open and a failed save leaves the switch and the cards on the page's value; a `failed` result toasts CREATED_NOT_SAVED.
//
// v1.4.3 (item 9): `search` (required: the page's toolbar Search control of src/ui/sort.js, `state`, `change`, `onChange`) is checked right after `created`. General's second
// switch, "Search in the toolbar", is built as the first is: it always shows `search.state().on`, writes only through `search.change`, and a `failed` result toasts
// SEARCH_NOT_SAVED. Neither switch is a `<form>` control (B11).
//
// v1.4.4 (item 11): `defaults` (required: { store, files }, the page's store and its blob cache) is checked right after `search`. Under the two switches General holds
// **Default task color** (a color input, written on `change` only, the "Theme color" note while there is none, the saved color tiles and **Use theme color**, shown
// while a value is stored) and **Default icon** (the tile row with `None` first and a stored default that is not a saved tile as its last, `loose` tile; blocked with a
// visible reason while file storage is down), then the note and the shortcuts. The tiles remove here too, with the task dialog's words, Undo and focus rules, one
// removal at a time. The controls show the stored value and follow the store's `change` and `state`; every write is core/tiles.js'. Nothing is written by opening.
// The subscriptions and the pictures' scope end at the teardown.
//
// v1.3.9: `local` (the page's local adapter; required in real mode by `buildAbout`, which checks it when About is built) goes to About's "Always open
// classic" switch, and an `AbortController` made here ends that switch's `onChange` subscription when the dialog closes.
//
// v1.7.0 (item 8): `build` (the page's build) and `updates` ({ state, onChange, reload, store }, required in real mode, null in preview mode) go to About's
// build line, update line and Reload; both are checked here, after `local`, so a late TypeError of `buildAbout` is never an unhandled rejection. About holds
// nothing a Reload would lose; the Feedback tab's words are in the dialog only once it is used again, and then the Reload waits for it (update-prompt.js).
//
// v2.0.0: `feedback` (required: the page's `createFeedback`, src/ui/dialog-feedback.js, checked after `reminders`) builds the Send feedback form into the
// Feedback tab: it shows while that tab is selected, leaving the tab or closing Settings closes it (the draft stays), and while a report is under way Done, ✕,
// Esc and the tab switch wait. `otherDialogOnTop()` says whether a dialog that isn't Settings is on top: Settings is not opened or switched for the form then.
//
// v1.8.2 (item 4): `reminders` is the page's reminders engine (src/net/reminders.js), required in real mode, ignored in preview mode (which shows one line). It
// goes to the Notifications tab (notifications.js), checked after `updates`; the tab asks the server only while it is the selected one, and its listener ends
// with the dialog. About's "Always open classic" switch gets it too (item 6).
//
// v1.3.8: `data` (required) is `{ store, io, exporter, storage, copy }` (`copy` null in preview mode; the test seams `dialogs`, `toast` and `save` of
// settings/data.js pass through): the Data tab is `buildData(doc, { ...data, mode })`, and its `dispose` joins the teardown. `tab` (an id of `SETTINGS_TABS`) and
// `focus` (`'storage' | 'export' | 'import' | 'backups'`; it implies `tab: 'data'`) are optional deep links: the tab is selected (`lastTab` follows) and the focus goes to the section's
// heading. An open while one is open does the same on the open one (a defence: a notice can't be reached under the modal, the old-tab question is the one data
// surface that opens over others).

import { ITEM_FIELDS, KEYS } from '../../core/schema.js';
import {
  removeColorTile, removeIconTile, restoreColorTile, restoreIconTile, setDefaultColor, setDefaultIcon,
} from '../../core/tiles.js';
import { SWATCHES } from '../../theme/presets.js';
import { openDialog, topDialog } from '../dialogs.js';
import { FEEDBACK_WORDS } from '../dialog-feedback.js';
import { createTabs } from '../tabs.js';
import { buildAbout, isAboutReminders, isAboutUpdates } from './about.js';
import { buildAppearance } from './appearance.js';
import { buildData } from './data.js';
import { buildNotifications, isReminders } from './notifications.js';
import { buildParticles } from './particles.js';
import { WORDS } from '../list-model.js';
import { CREATED_NOT_SAVED, SEARCH_NOT_SAVED } from '../sort.js';
import { TASK_WORDS } from '../task-model.js';
import { TILE_WORDS, defaultsShown, tileText, tilesShown } from '../tile-model.js';
import { createTileRow } from '../tiles.js';
import { showToast } from '../toasts.js';

export const SETTINGS_TABS = Object.freeze([
  Object.freeze({ id: 'general', label: 'General' }),
  Object.freeze({ id: 'appearance', label: 'Appearance' }),
  Object.freeze({ id: 'notifications', label: 'Notifications' }),
  Object.freeze({ id: 'data', label: 'Data' }),
  Object.freeze({ id: 'feedback', label: FEEDBACK_WORDS.tab }),
  Object.freeze({ id: 'about', label: 'About' }),
]);

/** v1.4.4 (item 11): General's last line, F3's shortcuts hint. */
export const GENERAL_TEXT = 'Shortcuts: N new task · Ctrl+S export all tasks · Esc close';
/** v1.4.1 (item 11): General's one switch, "Show date created", bound to the page's `created` control (the toolbar ⋯ item is the same value). */
export const CREATED_SWITCH_LABEL = 'Show date created on cards';
export const CREATED_SWITCH_HINT = 'A small “created Nov 28” line on each card.';
/** v1.4.3 (item 9): General's second switch, bound to the page's toolbar Search control (the label is the import preview's, data-model.js). */
export const SEARCH_SWITCH_LABEL = 'Search in the toolbar';
export const SEARCH_SWITCH_HINT = 'A 🔍 Search button in the toolbar. Search, filter and sort stay in the ⋯ menu too.';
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

/**
 * Is a dialog that isn't Settings on top (a task dialog, a question)? Settings is not to be opened or switched then. Opened over that dialog, its About would offer
 * a Reload and the classic version, and neither waits for what is typed below. Lying under it, Settings is out of reach.
 */
export function otherDialogOnTop() {
  const top = topDialog();
  return top !== null && top !== open?.element;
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

let defaultsCount = 0;

const isObj = (v) => v !== null && typeof v === 'object';
const throwLater = (error) => setTimeout(() => { throw error; }, 0);

function node(doc, tag, className, text = null) {
  const e = doc.createElement(tag);
  e.className = className;
  if (text !== null) e.textContent = text;
  return e;
}

/** A named group of General: F3's field caption over its controls. */
function group(doc, id, label) {
  const element = node(doc, 'div', 'field defaults-group');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-labelledby', id);
  const caption = node(doc, 'span', '', label);
  caption.id = id;
  element.append(caption);
  return element;
}

/**
 * General's two defaults (v1.4.4): { elements, dispose }. The controls show what is stored, redrawn at the store's `change` and `state` and after each of their own
 * writes, so a refused or failed write puts the stored value back; every write is core/tiles.js'. `files` is the page's blob cache: the pictures have their own scope.
 */
function buildDefaults(doc, { store, files }) {
  const n = ++defaultsCount;
  const scope = files.scope();
  const handleOf = (id) => Promise.resolve(scope.file(id)).then((h) => h, () => null);
  let disposed = false;
  let removing = false;

  const say = (text, kind = 'info', action = null) => showToast(doc, { text, kind, action });
  function sayTile(action, result, undo = null) {
    const t = tileText(action, result);
    if (t !== null) say(t.text, t.kind, t.undo && undo !== null ? { label: WORDS.undo, run: undo, undo: true } : null);
  }

  // ---------- the controls ----------
  const colorGroup = group(doc, `mp-general-color-${n}`, TILE_WORDS.defaultColor);
  const colorInput = doc.createElement('input');
  colorInput.type = 'color';
  /** The color the input was last given. An open picker holds its pick in the input until `change`, so a redraw gives it only another stored color. */
  let shownColor = null;
  colorInput.setAttribute('aria-label', TILE_WORDS.defaultColor);
  // a color input always shows a color: while no default is set it says so
  const colorNote = node(doc, 'span', 'task-color-note', TASK_WORDS.themeColor);
  colorNote.id = `mp-general-color-note-${n}`;
  const useThemeBtn = node(doc, 'button', 'ghost-btn small', TILE_WORDS.useTheme);
  useThemeBtn.type = 'button';

  const iconGroup = group(doc, `mp-general-icon-${n}`, TILE_WORDS.defaultIcon);
  const iconsHint = node(doc, 'p', 'hint-line', TILE_WORDS.iconsDown);
  iconsHint.id = `mp-general-icons-hint-${n}`;

  // ---------- the writes ----------
  async function setDefault(write) {
    try {
      sayTile('setDefault', await write());
    } catch (error) {
      say(WORDS.failed, 'error');
      throwLater(error);
    }
    shownColor = null; // a refused or failed write puts the stored color back
    draw();
  }

  /** The Undo of a removal; the restored tile takes the focus only when the user hasn't moved on. */
  async function undoRemove(kind, removed) {
    try {
      const result = await (kind === 'color' ? restoreColorTile(store, removed) : restoreIconTile(store, removed));
      const { row, fallback } = rows[kind];
      if (result.status === 'written' && row.element.isConnected) {
        const at = doc.activeElement;
        if (at === null || at === doc.body || at === fallback || row.element.contains(at)) row.focusValue(removed.value);
      }
      sayTile('undoRemove', result);
    } catch (error) {
      throwLater(error);
    }
  }

  async function removeTile(kind, value) {
    if (removing) return;
    removing = true;
    try {
      const result = await (kind === 'color' ? removeColorTile(store, value) : removeIconTile(store, value));
      sayTile(kind === 'color' ? 'removeColor' : 'removeIcon', result, result.status === 'written' ? () => { undoRemove(kind, result.removed); } : null);
    } catch (error) {
      say(WORDS.failed, 'error');
      throwLater(error);
    }
    removing = false;
  }

  const tileRow = (kind, label, onPick, fallback, none = false) => createTileRow(doc, {
    kind, label, handleOf, none, onPick, onRemove: (value) => { removeTile(kind, value); }, onBlocked: (reason) => say(reason), fallback,
  });
  const colors = tileRow('color', TILE_WORDS.savedColors, (color) => setDefault(() => setDefaultColor(store, color)), () => colorInput.focus());
  // the None tile is always there, so this row is never left without a tile to take the focus
  const icons = tileRow('icon', TILE_WORDS.savedIcons, (id) => setDefault(() => setDefaultIcon(store, id)), () => icons.focusValue(null), true);
  const rows = { color: { row: colors, fallback: colorInput }, icon: { row: icons, fallback: null } };

  colorInput.addEventListener('change', () => {
    // a value that is not a hex color (WebKit on Windows gives '' on Enter or Space) changes nothing: the input shows the stored default again
    if (!ITEM_FIELDS.color.valid(colorInput.value)) { shownColor = null; draw(); return; }
    setDefault(() => setDefaultColor(store, colorInput.value));
  });
  useThemeBtn.addEventListener('click', () => { setDefault(() => setDefaultColor(store, null)); });

  const colorRow = node(doc, 'div', 'defaults-row');
  colorRow.append(colorInput, colorNote, colors.element, useThemeBtn);
  colorGroup.append(colorRow);
  iconGroup.append(icons.element, iconsHint);

  function draw() {
    if (disposed) return;
    const tiles = tilesShown(store.group(KEYS.tiles));
    const stored = defaultsShown(store.group(KEYS.settings));
    const color = stored.color ?? SWATCHES[0].value;
    if (color !== shownColor) {
      colorInput.value = color;
      shownColor = color;
    }
    colorNote.hidden = stored.color !== null;
    if (colorNote.hidden) colorInput.removeAttribute('aria-describedby');
    else colorInput.setAttribute('aria-describedby', colorNote.id);
    colors.draw({ values: tiles.colors, pressed: stored.color });
    const onButton = doc.activeElement === useThemeBtn;
    useThemeBtn.hidden = !stored.colorStored;
    if (onButton && useThemeBtn.hidden) colorInput.focus();
    const down = store.state().files !== 'available';
    icons.draw({
      values: tiles.icons, pressed: stored.iconId, loose: stored.iconId, blocked: down ? { reason: TILE_WORDS.iconsDown, describedBy: iconsHint.id } : null,
    });
    iconsHint.hidden = !down;
  }
  draw();

  const offs = [
    store.on('change', (e) => {
      if (isObj(e) && (e.what === KEYS.tiles || e.what === KEYS.settings)) draw();
    }),
    store.on('state', () => draw()),
  ];

  return {
    elements: [colorGroup, iconGroup, hint(doc, TILE_WORDS.defaultNote)],
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of offs) off();
      colors.dispose();
      icons.dispose();
      scope.close();
    },
  };
}

export function openSettings(doc, options) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (options === null || typeof options !== 'object') throw fail('options must be an object');
  const { theme, version, mode, local, build, updates } = options;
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
  const { defaults } = options;
  if (!isObj(defaults) || !isObj(defaults.store) || ['state', 'group', 'on', 'mutateKey', 'run'].some((m) => typeof defaults.store[m] !== 'function')
    || !isObj(defaults.files) || typeof defaults.files.scope !== 'function') {
    throw fail('defaults must be { store, files }');
  }
  if (mode === 'real' && (local === null || typeof local !== 'object' || ['get', 'set', 'remove', 'onChange'].some((m) => typeof local[m] !== 'function'))) {
    throw fail('local must be the local adapter in real mode'); // About's switch needs it; a late TypeError would be an unhandled rejection
  }
  if (typeof build !== 'string') throw fail('build must be a string');
  if (mode === 'real' && !isAboutUpdates(updates)) throw fail('updates must be the update check in real mode');
  const reminders = mode === 'real' ? options.reminders : null;
  if (mode === 'real' && !(isReminders(reminders) && isAboutReminders(reminders))) throw fail('reminders must be the reminders engine in real mode');
  const { feedback } = options;
  if (!isObj(feedback) || typeof feedback.tab !== 'function') throw fail('feedback must be the feedback form');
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
    buildAbout(doc, { version, mode, build, updates, local, reminders, signal: closing.signal, place: (content) => panels.about.replaceChildren(content) });
  }

  let notifications = null;
  let feedbackTab = null;
  const tabs = createTabs(doc, {
    label: 'Settings',
    tabs: SETTINGS_TABS,
    selected: tab ?? lastTab,
    onSelect: (id) => {
      lastTab = id;
      if (id === 'about') startAbout();
      if (id === 'notifications') notifications.show();
      else notifications.hide();
      if (id === 'feedback') feedbackTab.show();
      else feedbackTab.hide();
    },
  });
  const { panels } = tabs;
  openTabs = tabs;
  lastTab = tabs.selected();

  const createdSwitch = buildCreatedSwitch(doc, created);
  const searchSwitch = buildSearchSwitch(doc, search);
  const defaultsSection = buildDefaults(doc, defaults);
  panels.general.append(createdSwitch.element, searchSwitch.element, ...defaultsSection.elements, hint(doc, GENERAL_TEXT));
  const appearance = buildAppearance(doc, { theme, store: defaults.store });
  const particleSection = buildParticles(doc, { particles });
  panels.appearance.append(appearance.element, particleSection.element);
  notifications = buildNotifications(doc, { reminders });
  panels.notifications.append(notifications.element);
  const dataTab = buildData(doc, { ...data, mode });
  panels.data.append(dataTab.element);
  feedbackTab = feedback.tab(panels.feedback, {
    setBusy(on) {
      d.setBusy(on);
      // As the form's own dialog: a screen reader may hold back what changes inside a busy element, and the Sending… line is in this one.
      d.element.removeAttribute('aria-busy');
      tabs.hold(on);
    },
  });

  const wrap = doc.createElement('div');
  wrap.className = 'settings-wrap';
  wrap.append(tabs.tablist, ...SETTINGS_TABS.map((t) => panels[t.id]));
  d.body.append(wrap);
  if (tabs.selected() === 'about') startAbout();
  if (tabs.selected() === 'notifications') notifications.show(); // the first selection of createTabs runs no onSelect
  if (tabs.selected() === 'feedback') feedbackTab.show();
  if (focus !== undefined) goTo(doc, tabs, undefined, focus);
  else doc.getElementById(`settings-tab-${tabs.selected()}`).focus();

  d.result.then(() => {
    closing.abort();
    tabs.destroy();
    appearance.dispose();
    particleSection.dispose();
    dataTab.dispose();
    notifications.dispose();
    createdSwitch.dispose();
    searchSwitch.dispose();
    defaultsSection.dispose();
    if (open === d) {
      open = null;
      openTabs = null;
    }
    feedbackTab.dispose(); // last: it may give the focus back to where a message's "Report this" found it
  });
  return d;
}
