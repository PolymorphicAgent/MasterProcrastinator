// src/ui/settings/theme-editor.js (v1.6.0, item 6; roadmap section 7 v1.6.0, F3's editor): Settings › Appearance's theme editor, the eleven colors,
// the particle color and opacity and the shadow, previewed live on the whole page, saved as a custom theme, reset, exported and imported. Text only:
// a theme's name goes into the page with `textContent` or as a value; a color only as an input's value and through `theme.preview`. No `<form>` (B11).
//
//   const e = createThemeEditor(document, { theme, store, dialogs, toast, save });   e.element, e.dispose()
//
// `dialogs` (`{ confirmDialog }`), `toast` (`showToast`) and `save` (`saveText`) are test seams; the page passes none.
//
// The **source** is the theme the controls were loaded from, the **draft** what Save would store (theme/draft.js), **dirty** that the user changed a
// control or the name since the load. Every input makes a new draft and previews it (`theme.preview`); a name only marks it dirty. The editor loads
// at its creation and from `theme.onApply`: the same `current()` object again is a preview's own repaint and is ignored; a pick of this page (a
// tile, 🌗) loads the picked theme, dirty or not; anything else (another tab, a restore, a refresh) only a clean editor, and only when the look
// differs. So a tile's click drops unsaved changes, and another tab never does.
//
// Save and Import write through theme/library.js, then `theme.refresh()` and pick what they stored. An overwrite is asked first, about the very
// entry it replaces (`expect`). The later choice wins: a pick or 🌗 made in this page after the press (also after `dispose()`) keeps the save from
// picking. A change made while a save waits stays, previewed over the saved theme. One flag holds one save or import at a time, its question
// included. While `themesBlocked` gives a reason, Save and Import are `aria-disabled` with the reason line under the tiles (`REASON_ID`, drawn by
// appearance.js); the colors, the preview, Reset and Export still work.
//
// While the browser forces its dark colors (`theme.forced()`, v1.6.1), a draft with a light background is not what the page shows (the engine wears
// a dark theme), and the hint over the controls says so; the draft, the inputs, Save and Export keep the true colors.
//
// `dispose()` ends the preview, so no way of closing Settings leaves an unsaved look. A save that ends after it still stores, picks and says so.
// It never writes storage itself: every write is theme/library.js' or the engine's pick. A caller's mistake is a TypeError that names the argument.

import { bubbleLeft } from './particles.js';
import { createShadowPicker } from './shadow-picker.js';
import { REASON_ID, THEME_GROUPS, THEME_WORDS, shadowText, themeText, themesBlocked } from './theme-model.js';
import { isLightColor } from '../../theme/color.js';
import { draftOf, hexOf, hexToHsl, hslToHex, pointOf, recolor, sameLook, shadowAt, shadowColorOf } from '../../theme/draft.js';
import { THEME_FILE_MAX, importTheme, saveTheme, themeFile } from '../../theme/library.js';
import { TEXT } from '../../theme/presets.js';
import { confirmDialog } from '../dialogs.js';
import { saveText } from '../download.js';
import { WORDS } from '../list-model.js';
import { showToast } from '../toasts.js';

/** The longest name a user can type; a loaded one may be longer. */
export const THEME_NAME_INPUT_MAX = 40;

const fail = (what) => new TypeError(`createThemeEditor: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const throwLater = (error) => setTimeout(() => { throw error; }, 0);

/** How many editors this page has made: each one's ids are its own. */
let made = 0;

export function createThemeEditor(doc, options) {
  if (!isObj(doc) || typeof doc.createElement !== 'function' || typeof doc.createElementNS !== 'function') throw fail('doc must be a document');
  if (!isObj(options)) throw fail('options must be an object');
  const { theme, store, dialogs = { confirmDialog }, toast = showToast, save = saveText } = options;
  if (!isObj(theme) || ['current', 'forced', 'pick', 'preview', 'onApply', 'refresh'].some((m) => typeof theme[m] !== 'function')) {
    throw fail('theme must be a theme engine');
  }
  if (!isObj(store) || ['state', 'on', 'mutateKey'].some((m) => typeof store[m] !== 'function')) throw fail('store must be a store');
  if (!isObj(dialogs) || typeof dialogs.confirmDialog !== 'function') throw fail('dialogs must be { confirmDialog }');
  if (typeof toast !== 'function') throw fail('toast must be a function');
  if (typeof save !== 'function') throw fail('save must be a function');

  const n = ++made;
  const idOf = (part) => `mp-theme-${part}-${n}`;

  /** The source, its draft at the load, the draft now, whether it was changed, and the shadow picker's dot. */
  let loaded = null;
  let loadedLook = null;
  let draft = null;
  let dirty = false;
  let point = null;
  /** The last `current()` object seen: a preview's repaint gives the same one. */
  let handled = null;
  /** True during the pick of a save: its apply is not a load. */
  let ownPick = false;
  /** The picks and 🌗 of this page, but a save's own. */
  let picks = 0;
  /** An input since the running save or import began (or since the last load). */
  let acted = false;
  let busy = false;
  let disposed = false;

  // ---------- the elements ----------

  const node = (tag, className, text = null) => {
    const el = doc.createElement(tag);
    if (className !== '') el.className = className;
    if (text !== null) el.textContent = text;
    return el;
  };
  const inputOf = (type) => {
    const input = doc.createElement('input');
    input.type = type;
    return input;
  };
  const buttonOf = (text, className = '') => {
    const b = node('button', className, text);
    b.type = 'button';
    return b;
  };
  /** A color input with its label around it. */
  const colorRow = (text) => {
    const label = node('label', 'ecol');
    const input = inputOf('color');
    label.append(input, node('span', '', text));
    return { label, input };
  };
  const groupOf = (name, className) => {
    const box = node('div', className);
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', name);
    box.append(node('h4', '', name));
    return box;
  };

  const element = node('div', 'theme-editor');
  const hint = node('p', 'hint-line');
  const groups = node('div', 'egroups');
  const colorInputs = new Map();
  for (const { label, fields } of THEME_GROUPS) {
    const box = groupOf(label, 'egrp');
    for (const field of fields) {
      const row = colorRow(field.label);
      colorInputs.set(field.name, row.input);
      box.append(row.label);
    }
    groups.append(box);
  }

  // Effects: the particle color and opacity, then the shadow
  const effects = groupOf(THEME_WORDS.effects, 'egrp fx');
  const particleCol = node('div', 'fxcol');
  const particleRow = colorRow(THEME_WORDS.particleColor);
  const particleColor = particleRow.input;
  const sl = node('div', 'sl');
  const opacityLabel = node('label', 'flabel', THEME_WORDS.particleOpacity);
  opacityLabel.setAttribute('for', idOf('opacity'));
  const slw = node('div', 'slw');
  const range = inputOf('range');
  range.id = idOf('opacity');
  range.setAttribute('min', '0');
  range.setAttribute('max', '100');
  range.setAttribute('step', '1');
  const bubble = node('output', 'slv');
  bubble.setAttribute('for', idOf('opacity'));
  bubble.setAttribute('aria-hidden', 'true');
  slw.append(range, bubble);
  const slinfo = node('div', 'slinfo');
  slinfo.setAttribute('aria-hidden', 'true');
  slinfo.append(node('span', '', '0%'), node('span', '', '100%'));
  sl.append(opacityLabel, slw, slinfo);
  particleCol.append(particleRow.label, sl);

  const shadowCol = node('div', 'fxcol');
  const picker = createShadowPicker(doc, { label: THEME_WORDS.shadowDirection, onMove });
  const shadowRow = colorRow(THEME_WORDS.shadowColor);
  const shadowColor = shadowRow.input;
  const defaultShadow = buttonOf(THEME_WORDS.defaultShadow, 'small');
  const shadowButtons = node('div', 'row-inline');
  shadowButtons.append(defaultShadow);
  shadowCol.append(picker.element, shadowRow.label, shadowButtons);
  effects.append(particleCol, shadowCol);
  groups.append(effects);

  // F3's sample card: it shows the theme on the page, and nothing in it can be used
  const sample = node('div', 'pv');
  sample.setAttribute('inert', '');
  const card = node('div', 'pvc');
  const muted = node('small', '', `${THEME_WORDS.sampleMuted} `);
  muted.append(node('a', '', THEME_WORDS.sampleLink));
  card.append(node('span', '', THEME_WORDS.sampleCard), muted);
  const sampleButtons = node('div', 'row-inline');
  sampleButtons.append(buttonOf(THEME_WORDS.samplePrimary, 'primary-btn small'), buttonOf(THEME_WORDS.sampleButton, 'small'));
  sample.append(node('b', '', THEME_WORDS.sampleTitle), card, sampleButtons);

  // the name, then the buttons
  const nameField = node('div', 'theme-name');
  const nameLabel = node('label', 'flabel', THEME_WORDS.nameLabel);
  nameLabel.setAttribute('for', idOf('name'));
  const nameInput = inputOf('text');
  nameInput.id = idOf('name');
  nameInput.setAttribute('maxlength', String(THEME_NAME_INPUT_MAX));
  nameInput.setAttribute('autocomplete', 'off');
  const nameHint = node('p', 'hint-line');
  nameHint.id = idOf('name-hint');
  nameField.append(nameLabel, nameInput, nameHint);

  const saveBtn = buttonOf(THEME_WORDS.save, 'primary-btn');
  const resetBtn = buttonOf(THEME_WORDS.reset);
  const saveRow = node('div', 'row-inline');
  saveRow.append(saveBtn, resetBtn);
  const importBtn = buttonOf(THEME_WORDS.importTheme);
  const exportBtn = buttonOf(THEME_WORDS.exportTheme);
  const fileRow = node('div', 'row-inline');
  fileRow.append(importBtn, exportBtn);

  element.append(hint, groups, sample, nameField, saveRow, fileRow);

  // ---------- drawing ----------

  const say = (text, kind = 'info') => toast(doc, { text, kind });
  function sayResult(action, result) {
    const t = themeText(action, result);
    if (t !== null) say(t.text, t.kind);
  }

  /** The name an empty field counts as. */
  const fallbackName = () => (loaded.custom === true ? loaded.name : THEME_WORDS.customName(loaded.name));
  const effectiveName = () => nameInput.value.trim() || fallbackName();
  /** Whether the name field still names the source: empty, or the source's name as a text field shows it (without CR and LF). */
  const namesSource = () => ['', loaded.name.replace(/[\r\n]/g, '').trim()].includes(nameInput.value.trim());

  /** The line over the controls; it goes by the draft's background while the browser forces its dark colors. */
  function drawHint() {
    const custom = loaded.custom === true;
    let text;
    if (theme.forced() && isLightColor(draft.vars['--bg'])) text = THEME_WORDS.hintForced(loaded.name, custom);
    else text = custom ? THEME_WORDS.hintCustom(loaded.name) : THEME_WORDS.hintPreset(loaded.name);
    if (hint.textContent !== text) hint.textContent = text;
  }

  function drawName() {
    drawHint();
    const fallback = fallbackName();
    nameInput.setAttribute('placeholder', fallback);
    const empty = nameInput.value.trim() === '';
    nameHint.textContent = empty ? THEME_WORDS.emptyName(fallback) : '';
    nameHint.hidden = !empty;
    // a hidden node still describes: the attribute goes with the line
    if (empty) nameInput.setAttribute('aria-describedby', nameHint.id);
    else nameInput.removeAttribute('aria-describedby');
  }

  function paintOpacity(percent) {
    const text = `${percent}%`;
    bubble.textContent = text;
    bubble.style.setProperty('left', bubbleLeft(percent, 0, 100));
    range.setAttribute('aria-valuetext', text);
  }

  const drawShadow = () => picker.set(point, shadowText(draft.shadow));

  function draw() {
    for (const [name, input] of colorInputs) input.value = draft.vars[name];
    const { h, s, l, opacity } = draft.particles;
    particleColor.value = hslToHex(h, s, l);
    const percent = Math.round(opacity * 100);
    range.value = String(percent);
    paintOpacity(percent);
    shadowColor.value = shadowColorOf(draft.shadow);
    drawShadow();
    drawName();
  }

  function load(source) {
    loaded = source;
    draft = draftOf(source);
    loadedLook = draft;
    dirty = false;
    acted = false;
    point = pointOf(draft.shadow);
    nameInput.value = source.custom === true ? source.name : '';
    draw();
  }

  function applied(cur) {
    // before the early return: a preview's repaint (every input) and a change of the browser's forced dark come with the same `current()`
    drawHint();
    if (cur === handled) return;
    handled = cur;
    if (ownPick) return;
    if (cur.source === 'page') picks += 1;
    if (disposed) return;
    if (cur.source === 'page' || (!dirty && !sameLook(draft, draftOf(cur.theme)))) load(cur.theme);
  }

  // ---------- the inputs ----------

  function edit({ vars = {}, particles = {}, shadow = draft.shadow }) {
    if (disposed) return; // a color picker can outlive the dialog, and nothing would end its preview
    draft = Object.freeze({
      vars: Object.freeze({ ...draft.vars, ...vars }), particles: Object.freeze({ ...draft.particles, ...particles }), shadow,
    });
    dirty = true;
    acted = true;
    theme.preview(draft);
  }

  /** `fn(hex)` at each input of a color input. */
  const onColor = (input, fn) => input.addEventListener('input', () => {
    const hex = hexOf(input.value);
    if (hex !== null) fn(hex);
  });
  for (const [name, input] of colorInputs) onColor(input, (hex) => edit({ vars: { [name]: hex } }));
  onColor(particleColor, (hex) => edit({ particles: hexToHsl(hex) }));
  range.addEventListener('input', () => {
    const percent = Number(range.value);
    paintOpacity(percent);
    edit({ particles: { opacity: percent / 100 } });
  });
  // the picker keeps the point the user chose; `pointOf` is for a load
  function onMove(next) {
    point = next;
    edit({ shadow: shadowAt(next.x, next.y, hexOf(shadowColor.value) ?? TEXT.black) });
    drawShadow();
  }
  onColor(shadowColor, (hex) => {
    edit({ shadow: recolor(draft.shadow, hex) });
    drawShadow();
  });
  defaultShadow.addEventListener('click', () => {
    point = pointOf(null);
    shadowColor.value = TEXT.black;
    edit({ shadow: null });
    drawShadow();
  });
  nameInput.addEventListener('input', () => {
    dirty = true;
    acted = true;
    drawName();
  });

  resetBtn.addEventListener('click', () => {
    theme.preview(null);
    load(theme.current().theme);
  });

  // ---------- Save ----------

  /** Toast why Save and Import can't work, when they can't. */
  function refusedNow() {
    const reason = themesBlocked(store.state());
    if (reason !== null) say(reason);
    return reason !== null;
  }

  function ask(result, press) {
    const elsewhere = result.changed || (result.id === press.source.id && !sameLook(result.look, press.look));
    const sentences = [THEME_WORDS.replaceText];
    if (elsewhere) sentences.push(THEME_WORDS.replaceChanged);
    if (result.unreadable > 0) sentences.push(THEME_WORDS.replaceUnreadable(result.unreadable));
    return dialogs.confirmDialog(doc, {
      title: THEME_WORDS.replaceTitle(result.name),
      text: sentences.join(' '),
      confirmLabel: THEME_WORDS.replace,
      cancelLabel: THEME_WORDS.cancel,
      initialFocus: 'cancel',
    });
  }

  /** The editor after its own pick: the saved theme is the source; a change made while the save waited stays. */
  function adopt(press) {
    if (disposed) return;
    const saved = theme.current().theme;
    if (!acted && draft !== press.draft) {
      load(saved);
      return;
    }
    loaded = saved;
    loadedLook = draftOf(saved);
    dirty = acted;
    if (!acted) nameInput.value = saved.name;
    drawName();
    if (acted) theme.preview(draft);
  }

  /** Pick what a save stored, unless the user chose another theme since the press. */
  async function useSaved(result, press) {
    theme.refresh();
    if (picks !== press.picks) {
      sayResult('save', result);
      return;
    }
    let pending;
    ownPick = true;
    try {
      pending = theme.pick(result.id);
    } catch {
      say(THEME_WORDS.notActive(result.name), 'error'); // the theme went away again
      return;
    } finally {
      ownPick = false;
    }
    adopt(press); // at once: before a frame is drawn
    const picked = await pending;
    if (picked.status === 'failed') say(THEME_WORDS.notActive(result.name), 'error');
    else sayResult('save', result);
  }

  async function storeDraft(press, target) {
    const what = { draft: press.draft, name: press.name };
    let result = await saveTheme(store, { ...what, target });
    while (result.status === 'exists') {
      if (disposed) {
        sayResult('save', result); // no question once Settings is closed
        return;
      }
      if (!(await ask(result, press))) return;
      result = await saveTheme(store, { ...what, target: result.id, expect: result.seen });
    }
    if (result.status === 'saved') await useSaved(result, press);
    else sayResult('save', result);
  }

  /** Run a save or an import, one at a time; `applied` stays subscribed until it ends. */
  async function run(flow) {
    busy = true;
    acted = false;
    try {
      await flow();
    } catch (error) {
      say(WORDS.failed, 'error');
      throwLater(error);
    } finally {
      busy = false;
      if (disposed) offApply();
    }
  }

  saveBtn.addEventListener('click', () => {
    if (refusedNow() || busy) return;
    const press = { draft, name: effectiveName(), source: loaded, look: loadedLook, picks };
    // two themes may share a name: the source itself while its name is kept
    const target = loaded.custom === true && namesSource() ? loaded.id : null;
    run(() => storeDraft(press, target));
  });

  // ---------- Import and Export ----------

  async function importFrom(file) {
    const picksAtChoice = picks;
    if (file.size > THEME_FILE_MAX) {
      say(THEME_WORDS.fileTooLarge, 'error');
      return;
    }
    let text;
    try {
      text = await file.text();
    } catch {
      say(THEME_WORDS.notTheme, 'error');
      return;
    }
    const result = await importTheme(store, text);
    if (result.status !== 'imported') {
      sayResult('import', result);
      return;
    }
    theme.refresh();
    if (picks === picksAtChoice && !acted) {
      let picked;
      try {
        picked = await theme.pick(result.id); // it loads as a tile's click does
      } catch {
        picked = { status: 'failed' };
      }
      if (picked.status === 'failed') {
        say(THEME_WORDS.notActive(result.name), 'error');
        return;
      }
    }
    sayResult('import', result);
  }

  let fileInput = null;
  function chooser() {
    if (fileInput !== null) return fileInput;
    fileInput = inputOf('file');
    fileInput.hidden = true;
    fileInput.tabIndex = -1;
    fileInput.setAttribute('accept', '.json,application/json');
    fileInput.setAttribute('aria-hidden', 'true');
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file !== undefined && !disposed && !busy && !refusedNow()) run(() => importFrom(file));
    });
    element.append(fileInput);
    return fileInput;
  }
  importBtn.addEventListener('click', () => {
    if (refusedNow() || busy) return;
    chooser().click();
  });

  exportBtn.addEventListener('click', () => {
    try {
      const file = themeFile(draft, effectiveName(), Date.now());
      save(doc, file.text, file.name);
    } catch (error) {
      say(WORDS.failed, 'error');
      throwLater(error);
    }
  });

  // ---------- blocked, and the start ----------

  function drawBlocked() {
    if (disposed) return;
    const blocked = themesBlocked(store.state()) !== null;
    for (const button of [saveBtn, importBtn]) {
      if (blocked) {
        button.setAttribute('aria-disabled', 'true');
        button.setAttribute('aria-describedby', REASON_ID);
      } else {
        button.removeAttribute('aria-disabled');
        button.removeAttribute('aria-describedby');
      }
    }
  }

  handled = theme.current();
  load(handled.theme);
  drawBlocked();
  const offApply = theme.onApply(applied);
  const offState = store.on('state', drawBlocked);

  return Object.freeze({
    element,
    dispose() {
      if (disposed) return;
      disposed = true;
      offState();
      if (!busy) offApply(); // else it counts the later picks until the save ends
      theme.preview(null);
    },
  });
}
