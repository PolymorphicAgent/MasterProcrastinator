// tests/unit/ui-theme-editor.test.js (v1.6.0, item 6): src/ui/settings/theme-editor.js over the real theme engine and the real store (the fakes of
// tests/helpers/store-world.js), on the fake page of tests/helpers/fake-ui-dom.js, with `mock.timers` driving every timer. Another tab's writes
// are `w.set`. The question, the toasts and the download are the module's seams. The page's look and the keyboard are in the e2e specs.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): a preview's repaint not ignored;
// a load at every `source` 'page' apply; another tab loading over a dirty editor; a tile's click not loading; Reset keeping the preview; an input
// not previewing; the name not the effective one; the target the source although the name changed; the second press saving; the question's
// sentences missing; `expect` not the seen text; a save that picks over a later pick; the editor loading for its own pick; an edit during a save
// lost; a pick's failure or throw unsaid; dispose not ending the preview, or unsubscribing while a save runs; a question after dispose; an import
// that picks over an input or a pick; the file read before its size; Save not blocked; Export with the stored theme instead of the draft.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';
import { sealedLocal } from '../helpers/seal.js';
import { finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { KEYS } from '../../src/core/schema.js';
import { draftOf, hexToHsl, hslToHex, shadowAt } from '../../src/theme/draft.js';
import { createThemeEngine } from '../../src/theme/engine.js';
import { THEME_FILE_MAX } from '../../src/theme/library.js';
import { presetById } from '../../src/theme/presets.js';
import { readOnlyText } from '../../src/ui/list-model.js';
import { createThemeEditor } from '../../src/ui/settings/theme-editor.js';
import { REASON_ID, THEME_GROUPS, THEME_WORDS } from '../../src/ui/settings/theme-model.js';

const NOW = 1_800_000_000_000;
const MIDNIGHT = draftOf(presetById('midnight'));
const entry = (id, name, extra = {}) => ({
  id, name, description: 'Custom theme', isPreset: false, vars: { ...MIDNIGHT.vars, '--bg': '#102030' }, particles: { ...MIDNIGHT.particles }, ...extra,
});

const stores = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  const closes = stores.splice(0).map((s) => s.close());
  try {
    await finish(Promise.all(closes), 120000);
  } catch {
    // nothing more to wait for
  }
  mock.timers.reset();
});

/**
 * The engine's page: the inline properties of `<html>` and the color-scheme meta. With `forced` (a boolean) it has a window too, so that the
 * engine's probe answers what `probe.forced` says now; `flip(value)` changes it and gives the window the focus, where the engine looks again.
 */
function enginePage(forced) {
  const style = new Map();
  const meta = { content: '' };
  const doc = {
    documentElement: { dataset: {}, style: { setProperty: (n, v) => style.set(n, v), removeProperty: (n) => style.delete(n) } },
    querySelector: () => meta,
  };
  if (forced === undefined) return { style, doc };
  const probe = { forced };
  let focused = () => {};
  doc.defaultView = {
    matchMedia: (query) => ({ matches: false, addEventListener: () => {} }),
    getComputedStyle: () => {
      const color = probe.forced ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)';
      return { backgroundColor: probe.forced ? 'rgb(18, 18, 18)' : color, color };
    },
    addEventListener: (type, fn) => { focused = fn; },
  };
  doc.createElement = () => ({ style: { setProperty: () => {} }, remove: () => {} });
  doc.documentElement.append = () => {};
  doc.addEventListener = () => {};
  const flip = (value) => {
    probe.forced = value;
    focused();
  };
  return { style, doc, flip };
}

/** A promise and its `release()`. */
function gate() {
  let release;
  const promise = new Promise((r) => { release = r; });
  return { promise, release };
}

/**
 * A page over a stored themes list and active id: a loaded store, the engine wired as src/main.js wires it, and the editor. `holdWrite` and
 * `holdPick` are promises a save's write and its pick wait for; `pickFails` makes the store fail every pick; `afterWrite` runs after a write.
 */
async function setup({ themes = [entry('th1', 'Mine')], active = 'midnight', initial = {}, pickFails = false, forced = undefined } = {}) {
  const w = storeWorld({
    initial: { ...sealedLocal(JSON.stringify([item('t_a')])), [KEYS.themes]: typeof themes === 'string' ? themes : JSON.stringify(themes), [KEYS.activeTheme]: active, ...initial },
  });
  const { store, local } = w.tab('A');
  stores.push(store);
  const html = enginePage(forced);
  const engine = createThemeEngine(html.doc);
  engine.attach(local);
  await finish(store.load(), 400);
  await store.idle();
  const hooks = { holdWrite: null, holdPick: null, afterWrite: null };
  engine.connect({
    run: async (...args) => {
      if (hooks.holdPick !== null) await hooks.holdPick;
      return pickFails ? { status: 'failed', cause: 'quota' } : store.run(...args);
    },
  });
  store.on('change', (e) => { if (e.what === KEYS.themes || e.what === 'activeTheme') engine.refresh(); });

  const ui = createFakeUiDom({ live: true });
  const toasts = [];
  const questions = [];
  const files = [];
  const editor = createThemeEditor(ui.doc, {
    theme: engine,
    store: {
      state: () => store.state(),
      on: (...a) => store.on(...a),
      mutateKey: async (...args) => {
        if (hooks.holdWrite !== null) await hooks.holdWrite;
        const res = await store.mutateKey(...args);
        hooks.afterWrite?.();
        return res;
      },
    },
    dialogs: { confirmDialog: (doc, options) => new Promise((answer) => { questions.push({ ...options, answer }); }) },
    toast: (doc, { text, kind }) => toasts.push({ text, kind }),
    save: (doc, text, name) => files.push({ text, name }),
  });
  ui.doc.body.append(editor.element);

  const el = editor.element;
  const labelled = (text) => el.byClass('ecol').find((l) => l.byTag('span')[0].textContent === text).byTag('input')[0];
  const button = (text) => el.byTag('button').find((b) => b.textContent === text && !b.closest('.pv'));
  const nameInput = el.byClass('theme-name')[0].byTag('input')[0];
  const nameHint = el.byClass('theme-name')[0].byClass('hint-line')[0];
  const range = el.byTag('input').find((i) => i.type === 'range');
  const svg = el.byTag('svg')[0];
  const settled = () => settle(400);
  const p = {
    w, store, engine, html, hooks, ui, editor, el, toasts, questions, files, labelled, button, nameInput, nameHint, range, svg, settled,
    hint: () => el.byClass('hint-line')[0].textContent,
    list: () => JSON.parse(w.read(KEYS.themes)),
    active: () => w.read(KEYS.activeTheme),
    css: (name) => html.style.get(name),
    color: (label, value) => {
      const input = labelled(label);
      input.value = value;
      input.fire('input');
    },
    type: (value) => {
      nameInput.value = value;
      nameInput.fire('input');
    },
    opacity: (value) => {
      range.value = String(value);
      range.fire('input');
    },
    arrow: (key) => svg.fire('keydown', { key }),
    press: async (text) => {
      button(text).fire('click');
      await settled();
    },
    save: () => p.press(THEME_WORDS.save),
    toastTexts: () => toasts.map((t) => t.text),
    /** Choose `file` in the Import chooser. */
    choose: async (file) => {
      button(THEME_WORDS.importTheme).fire('click');
      const chooser = el.byTag('input').find((i) => i.type === 'file');
      chooser.files = [file];
      chooser.fire('change');
      await settled();
    },
  };
  return p;
}

const themeFileOf = (theme) => {
  const text = JSON.stringify({ version: 1, type: 'mp-theme', theme });
  return { size: text.length, text: async () => text };
};

describe('createThemeEditor: the controls', () => {
  test('are loaded from the current theme: the hint, the eleven colors in their groups, the particles, the shadow and the name; nothing is written or previewed', async () => {
    const p = await setup();
    const before = p.w.origin.log.length;
    assert.equal(p.hint(), THEME_WORDS.hintPreset('Midnight'));
    const boxes = p.el.find((n) => n.getAttribute('role') === 'group');
    assert.deepEqual(boxes.map((b) => b.getAttribute('aria-label')), ['Surfaces', 'Text', 'Brand', 'Effects']);
    for (const [i, { fields }] of THEME_GROUPS.entries()) {
      assert.deepEqual(boxes[i].byClass('ecol').map((l) => l.byTag('span')[0].textContent), fields.map((f) => f.label));
      for (const f of fields) {
        const input = p.labelled(f.label);
        assert.deepEqual([input.type, input.value], ['color', MIDNIGHT.vars[f.name]], f.label);
      }
    }
    const { h, s, l, opacity } = MIDNIGHT.particles;
    assert.equal(p.labelled(THEME_WORDS.particleColor).value, hslToHex(h, s, l));
    assert.equal(p.range.value, String(Math.round(opacity * 100)));
    assert.equal(p.range.getAttribute('aria-valuetext'), '22%');
    assert.equal(p.el.byClass('slv')[0].textContent, '22%');
    assert.equal(p.labelled(THEME_WORDS.shadowColor).value, '#000000');
    assert.equal(p.el.byClass('shp-value')[0].textContent, THEME_WORDS.defaultShadow);
    assert.equal(p.nameInput.value, '');
    assert.equal(p.nameInput.getAttribute('maxlength'), '40');
    assert.equal(p.nameInput.getAttribute('placeholder'), 'Custom Midnight');
    assert.equal(p.nameHint.textContent, 'Left empty, it is saved as “Custom Midnight”.');
    assert.equal(p.nameInput.getAttribute('aria-describedby'), p.nameHint.id);
    const sample = p.el.byClass('pv')[0];
    assert.equal(sample.hasAttribute('inert'), true);
    assert.deepEqual(sample.byTag('button').map((b) => [b.type, b.textContent]), [['button', 'Primary button'], ['button', 'Default button']]);
    assert.equal(sample.byTag('a').length, 1);
    assert.equal(p.el.byTag('form').length, 0);
    assert.equal(p.engine.previewing(), false);
    assert.equal(p.w.origin.log.length, before);
    // a filled field has no hint line, so nothing describes it
    p.type('x');
    assert.deepEqual([p.nameHint.hidden, p.nameInput.getAttribute('aria-describedby')], [true, null]);
  });

  test('a custom theme: its hint and its name, with no hint line while the field is filled; an emptied name counts as its own', async () => {
    const p = await setup({ active: 'th1' });
    assert.equal(p.hint(), THEME_WORDS.hintCustom('Mine'));
    assert.equal(p.nameInput.value, 'Mine');
    assert.equal(p.nameHint.hidden, true);
    assert.equal(p.nameInput.getAttribute('aria-describedby'), null);
    p.type('');
    assert.equal(p.nameHint.hidden, false);
    assert.equal(p.nameHint.textContent, 'Left empty, it is saved as “Mine”.');
    assert.equal(p.nameInput.getAttribute('placeholder'), 'Mine');
  });

  test('every input previews the draft on the page and stores nothing', async () => {
    const p = await setup();
    const stored = [p.w.read(KEYS.themes), p.active()];
    for (const { fields } of THEME_GROUPS) {
      for (const [i, f] of fields.entries()) {
        p.color(f.label, `#1122${30 + i}`);
        assert.equal(p.css(f.name), `#1122${30 + i}`, f.name);
      }
    }
    assert.equal(p.engine.previewing(), true);
    p.color(THEME_WORDS.particleColor, '#336699');
    let shown = null;
    p.engine.onApply((cur, theme) => { shown = theme; });
    p.opacity(40);
    assert.equal(p.range.getAttribute('aria-valuetext'), '40%');
    assert.equal(p.el.byClass('slv')[0].textContent, '40%');
    assert.deepEqual(shown.particles, { ...hexToHsl('#336699'), opacity: 0.4 });
    p.arrow('ArrowRight');
    assert.equal(p.css('--card-shadow'), shadowAt(105, 120, '#000000'));
    assert.equal(p.el.byClass('shp-value')[0].textContent, '4 px down, 1 px right, blur 14 px');
    p.arrow('ArrowRight'); // from where the dot is, not from the stored shadow's rounding
    assert.equal(p.css('--card-shadow'), shadowAt(110, 120, '#000000'));
    p.color(THEME_WORDS.shadowColor, '#ff0000');
    assert.equal(p.css('--card-shadow'), shadowAt(110, 120, '#ff0000'));
    p.arrow('ArrowRight');
    assert.equal(p.css('--card-shadow'), shadowAt(115, 120, '#ff0000'), 'a move keeps the color');
    await p.press(THEME_WORDS.defaultShadow);
    assert.equal(p.css('--card-shadow'), undefined);
    assert.equal(p.labelled(THEME_WORDS.shadowColor).value, '#000000');
    assert.equal(p.el.byClass('shp-value')[0].textContent, THEME_WORDS.defaultShadow);
    p.color(THEME_WORDS.shadowColor, '#00ff00');
    assert.equal(p.css('--card-shadow'), shadowAt(100, 120, '#00ff00'), 'a color over the default shadow is the default dot\'s');
    assert.deepEqual([p.w.read(KEYS.themes), p.active()], stored);
  });

  test('Reset ends the preview and loads the current theme', async () => {
    const p = await setup();
    p.color('Background', '#445566');
    p.type('Draft');
    await p.press(THEME_WORDS.reset);
    assert.equal(p.engine.previewing(), false);
    assert.equal(p.css('--bg'), MIDNIGHT.vars['--bg']);
    assert.equal(p.labelled('Background').value, MIDNIGHT.vars['--bg']);
    assert.equal(p.nameInput.value, '');
    assert.equal(p.toasts.length, 0);
    assert.equal(p.questions.length, 0);
  });
});

describe('createThemeEditor: what loads it', () => {
  test('a tile\'s click drops unsaved changes; another tab\'s change loads a clean editor and never a dirty one', async () => {
    const p = await setup();
    p.w.set(KEYS.activeTheme, 'th1');
    await p.settled();
    assert.equal(p.labelled('Background').value, '#102030', 'clean: another tab\'s pick is loaded');
    assert.equal(p.nameInput.value, 'Mine');
    p.color('Text', '#abcdef');
    p.w.set(KEYS.activeTheme, 'forest-night');
    await p.settled();
    assert.equal(p.labelled('Text').value, '#abcdef', 'dirty: kept');
    assert.equal(p.css('--text'), '#abcdef', 'and still previewed');
    assert.equal(p.nameInput.value, 'Mine');
    await finish(p.engine.pick('arctic-frost'), 400);
    assert.equal(p.labelled('Text').value, draftOf(presetById('arctic-frost')).vars['--text']);
    assert.equal(p.hint(), THEME_WORDS.hintPreset('Arctic Frost'));
    assert.equal(p.engine.previewing(), false);
  });

  test('a typed name alone is dirty: another tab does not take the name away', async () => {
    const p = await setup();
    p.type('Draft');
    p.w.set(KEYS.activeTheme, 'th1');
    await p.settled();
    assert.equal(p.nameInput.value, 'Draft');
    assert.equal(p.hint(), THEME_WORDS.hintPreset('Midnight'));
  });

  test('another tab\'s pick of a theme that looks the same does not reload a clean editor', async () => {
    const p = await setup({ themes: [entry('th1', 'Twin of Midnight', { vars: { ...MIDNIGHT.vars } })] });
    p.w.set(KEYS.activeTheme, 'th1');
    await p.settled();
    assert.equal(p.engine.current().theme.id, 'th1');
    assert.equal(p.hint(), THEME_WORDS.hintPreset('Midnight'));
    assert.equal(p.nameInput.value, '');
  });

  test('a preview\'s repaint is not a load: on a read-only and on a full store a picked theme stays in the draft as it is changed', async () => {
    for (const options of [{ initial: { 'hw.schema': '3' } }, { pickFails: true }]) {
      const p = await setup(options);
      await finish(p.engine.pick('th1'), 400);
      p.color('Text', '#aa0000');
      p.color('Muted', '#00aa00');
      assert.deepEqual([p.labelled('Text').value, p.labelled('Muted').value], ['#aa0000', '#00aa00'], JSON.stringify(options));
      assert.deepEqual([p.css('--text'), p.css('--muted')], ['#aa0000', '#00aa00']);
    }
  });
});

describe('createThemeEditor: Save', () => {
  test('from a preset: a new theme under the typed name or "Custom <preset>", picked, and then the source; the second save asks about it', async () => {
    const p = await setup({ themes: [] });
    p.color('Background', '#010203');
    await p.save();
    const [made] = p.list();
    assert.equal(made.name, 'Custom Midnight');
    assert.equal(made.vars['--bg'], '#010203');
    assert.equal(p.active(), made.id);
    assert.equal(p.engine.current().theme.id, made.id);
    assert.equal(p.engine.previewing(), false);
    assert.deepEqual(p.toasts, [{ text: 'Saved “Custom Midnight”.', kind: 'info' }]);
    assert.equal(p.hint(), THEME_WORDS.hintCustom('Custom Midnight'));
    assert.equal(p.nameInput.value, 'Custom Midnight');
    assert.equal(p.questions.length, 0);
    // the editor is clean: another tab's pick loads
    p.w.set(KEYS.activeTheme, 'arctic-frost');
    await p.settled();
    assert.equal(p.hint(), THEME_WORDS.hintPreset('Arctic Frost'));
  });

  test('a custom theme under its own name asks; Cancel writes nothing, Replace writes the draft over it and keeps its unknown fields', async () => {
    const p = await setup({ themes: [entry('th0', 'Mine'), entry('th1', 'Mine', { note: 'keep' })], active: 'th1' });
    const before = p.w.read(KEYS.themes);
    p.color('Background', '#010203');
    await p.save();
    assert.equal(p.questions.length, 1);
    const q = p.questions[0];
    assert.deepEqual([q.title, q.text, q.confirmLabel, q.cancelLabel, q.initialFocus], ['Replace “Mine”?', THEME_WORDS.replaceText, 'Replace', 'Cancel', 'cancel']);
    q.answer(false);
    await p.settled();
    assert.equal(p.w.read(KEYS.themes), before);
    assert.equal(p.toasts.length, 0);
    assert.equal(p.engine.previewing(), true, 'the draft stays');
    await p.save();
    p.questions[1].answer(true);
    await p.settled();
    const list = p.list();
    assert.deepEqual(list[0], entry('th0', 'Mine'), 'the source, not the first theme with that name');
    assert.equal(list[1].vars['--bg'], '#010203');
    assert.equal(list[1].note, 'keep');
    assert.equal(p.active(), 'th1');
    assert.deepEqual(p.toastTexts(), ['Saved “Mine”.']);
  });

  test('a stored name with a line break, which the name field shows without it, is still asked about and replaced, not copied', async () => {
    for (const [stored, shown] of [['Two\nLines', 'TwoLines'], ['Two\r\nLines\n', 'TwoLines'], ['Two\nLines', '']]) {
      const p = await setup({ themes: [entry('th1', stored)], active: 'th1' });
      // a browser's text input drops CR and LF from the value it is given; the fake one keeps them
      p.nameInput.value = shown;
      p.color('Background', '#010203');
      await p.save();
      assert.equal(p.questions.length, 1, JSON.stringify([stored, shown]));
      p.questions[0].answer(true);
      await p.settled();
      assert.deepEqual(p.list().map((t) => [t.id, t.name, t.vars['--bg']]), [['th1', stored, '#010203']], JSON.stringify([stored, shown]));
    }
  });

  test('a new name makes a copy with no question', async () => {
    const p = await setup({ active: 'th1' });
    p.type('  Copy  ');
    await p.save();
    assert.equal(p.questions.length, 0);
    assert.deepEqual(p.list().map((t) => t.name), ['Mine', 'Copy']);
    assert.equal(p.active(), p.list()[1].id);
  });

  test('the question says that the theme was changed elsewhere and counts the values it can\'t read, and asks again about a newer one', async () => {
    const p = await setup({ active: 'th1' });
    p.color('Text', '#aa0000');
    p.w.set(KEYS.themes, JSON.stringify([entry('th1', 'Mine', { vars: { ...MIDNIGHT.vars, '--bg': 'white' } })]));
    await p.settled();
    await p.save();
    assert.equal(p.questions[0].text, [THEME_WORDS.replaceText, THEME_WORDS.replaceChanged, THEME_WORDS.replaceUnreadable(1)].join(' '));
    p.w.set(KEYS.themes, JSON.stringify([entry('th1', 'Mine', { note: 'again' })]));
    p.questions[0].answer(true);
    await p.settled();
    assert.equal(p.questions.length, 2, 'asked again');
    assert.equal(p.list()[0].note, 'again');
    assert.equal(p.list()[0].vars['--text'], MIDNIGHT.vars['--text'], 'nothing written');
    assert.ok(p.questions[1].text.includes(THEME_WORDS.replaceChanged));
    p.questions[1].answer(true);
    await p.settled();
    assert.equal(p.list()[0].vars['--text'], '#aa0000');
  });

  test('a change by another tab to the source that this page has already read is still said', async () => {
    const p = await setup({ active: 'th1' });
    p.color('Text', '#aa0000');
    p.w.set(KEYS.themes, JSON.stringify([entry('th1', 'Mine', { vars: { ...MIDNIGHT.vars, '--bg': '#999999' } })]));
    await p.settled();
    await p.save();
    assert.equal(p.questions[0].text, `${THEME_WORDS.replaceText} ${THEME_WORDS.replaceChanged}`);
    p.questions[0].answer(false);
  });

  test('a source deleted elsewhere is saved as a new theme without a question', async () => {
    const p = await setup({ active: 'th1' });
    p.color('Text', '#aa0000');
    p.w.set(KEYS.themes, '[]');
    await p.settled();
    await p.save();
    assert.equal(p.questions.length, 0);
    assert.deepEqual(p.list().map((t) => t.name), ['Mine']);
    assert.notEqual(p.list()[0].id, 'th1');
  });

  test('one save at a time, its question included', async () => {
    const p = await setup({ themes: [] });
    const held = gate();
    p.hooks.holdWrite = held.promise;
    p.button(THEME_WORDS.save).fire('click');
    p.button(THEME_WORDS.save).fire('click');
    held.release();
    await p.settled();
    assert.equal(p.list().length, 1);
    assert.equal(p.questions.length, 0);
    await p.save(); // the same name again: a question
    await p.save();
    assert.equal(p.questions.length, 1);
    p.button(THEME_WORDS.importTheme).fire('click');
    assert.equal(p.el.byTag('input').filter((i) => i.type === 'file').length, 0, 'no import beside a question');
    p.questions[0].answer(false);
  });

  test('a change made while the save waits stays, previewed over the saved theme', async () => {
    const p = await setup({ themes: [] });
    p.color('Background', '#010203');
    const held = gate();
    p.hooks.holdWrite = held.promise;
    p.button(THEME_WORDS.save).fire('click');
    p.color('Text', '#aa0000');
    held.release();
    await p.settled();
    const [made] = p.list();
    assert.equal(made.vars['--text'], MIDNIGHT.vars['--text'], 'the draft of the press');
    assert.equal(p.active(), made.id);
    assert.equal(p.labelled('Text').value, '#aa0000');
    assert.equal(p.css('--text'), '#aa0000');
    assert.equal(p.css('--bg'), '#010203');
    assert.equal(p.hint(), THEME_WORDS.hintCustom('Custom Midnight'));
    // dirty: another tab does not load over it
    p.w.set(KEYS.activeTheme, 'arctic-frost');
    await p.settled();
    assert.equal(p.labelled('Text').value, '#aa0000');
  });

  test('after a save with a change made while it waited, the next save does not say the theme was changed elsewhere', async () => {
    const p = await setup({ themes: [] });
    p.color('Background', '#010203');
    const held = gate();
    p.hooks.holdWrite = held.promise;
    p.button(THEME_WORDS.save).fire('click');
    p.color('Text', '#aa0000');
    held.release();
    await p.settled();
    p.hooks.holdWrite = null;
    await p.save();
    assert.equal(p.questions.length, 1);
    assert.equal(p.questions[0].text, THEME_WORDS.replaceText);
    p.questions[0].answer(false);
  });

  test('a change between the pick and the end of its save stays too', async () => {
    const p = await setup({ themes: [] });
    const held = gate();
    p.hooks.holdPick = held.promise;
    p.button(THEME_WORDS.save).fire('click');
    await p.settled();
    assert.equal(p.engine.current().theme.id, p.list()[0].id, 'picked, its write held');
    p.color('Text', '#aa0000');
    held.release();
    await p.settled();
    assert.equal(p.labelled('Text').value, '#aa0000');
    assert.equal(p.css('--text'), '#aa0000');
    assert.deepEqual(p.toastTexts(), ['Saved “Custom Midnight”.']);
  });

  test('a name typed while the save waits stays', async () => {
    const p = await setup({ themes: [] });
    const held = gate();
    p.hooks.holdWrite = held.promise;
    p.button(THEME_WORDS.save).fire('click');
    p.type('Next one');
    held.release();
    await p.settled();
    assert.equal(p.list()[0].name, 'Custom Midnight');
    assert.equal(p.nameInput.value, 'Next one');
  });

  test('the later choice wins: a tile or 🌗 pressed while the save waits keeps the active theme, and the theme is stored', async () => {
    for (const [choose, want] of [[(p) => p.engine.pick('forest-night'), 'forest-night'], [(p) => p.engine.toggle(), 'soft-light']]) {
      const p = await setup({ themes: [] });
      p.color('Text', '#aa0000');
      const held = gate();
      p.hooks.holdWrite = held.promise;
      p.button(THEME_WORDS.save).fire('click');
      const picked = choose(p);
      held.release();
      await finish(picked, 400);
      await p.settled();
      assert.equal(p.list().length, 1);
      assert.equal(p.active(), want);
      assert.equal(p.engine.current().theme.id, want);
      assert.equal(p.labelled('Text').value, draftOf(presetById(want)).vars['--text']);
      assert.deepEqual(p.toastTexts(), ['Saved “Custom Midnight”.']);
    }
  });

  test('a theme that is gone before the pick, and a pick that fails, are said and nothing is thrown', async () => {
    const gone = await setup({ themes: [] });
    gone.color('Text', '#aa0000');
    gone.hooks.afterWrite = () => gone.w.set(KEYS.themes, '[]');
    await gone.save();
    assert.deepEqual(gone.toasts, [{ text: '“Custom Midnight” was saved, but couldn\'t be made the active theme.', kind: 'error' }]);
    assert.equal(gone.active(), 'midnight');
    assert.equal(gone.labelled('Text').value, '#aa0000', 'the editor and its preview stay');
    assert.equal(gone.css('--text'), '#aa0000');

    const failed = await setup({ themes: [], pickFails: true });
    await failed.save();
    assert.deepEqual(failed.toasts, [{ text: '“Custom Midnight” was saved, but couldn\'t be made the active theme.', kind: 'error' }]);
  });

  test('dispose ends the preview; a save that ends later still stores, picks and says so, and previews nothing', async () => {
    const p = await setup({ themes: [] });
    p.color('Text', '#aa0000');
    const held = gate();
    p.hooks.holdWrite = held.promise;
    p.button(THEME_WORDS.save).fire('click');
    p.color('Muted', '#00aa00');
    p.editor.dispose();
    assert.equal(p.engine.previewing(), false);
    assert.equal(p.css('--text'), MIDNIGHT.vars['--text']);
    held.release();
    await p.settled();
    assert.equal(p.list().length, 1);
    assert.equal(p.active(), p.list()[0].id);
    assert.equal(p.engine.previewing(), false);
    assert.equal(p.css('--text'), '#aa0000');
    assert.equal(p.css('--muted'), MIDNIGHT.vars['--muted']);
    assert.deepEqual(p.toastTexts(), ['Saved “Custom Midnight”.']);
  });

  test('after dispose a later pick still wins over a running save', async () => {
    const p = await setup({ themes: [] });
    const held = gate();
    p.hooks.holdWrite = held.promise;
    p.button(THEME_WORDS.save).fire('click');
    p.editor.dispose();
    const picked = p.engine.pick('forest-night');
    held.release();
    await finish(picked, 400);
    await p.settled();
    assert.equal(p.list().length, 1);
    assert.equal(p.active(), 'forest-night');
  });

  test('with Settings closed there is no question: nothing is written and an error says so', async () => {
    const p = await setup({ active: 'th1' });
    p.color('Text', '#aa0000');
    const before = p.w.read(KEYS.themes);
    const held = gate();
    p.hooks.holdWrite = held.promise;
    p.button(THEME_WORDS.save).fire('click');
    p.editor.dispose();
    held.release();
    await p.settled();
    assert.equal(p.questions.length, 0);
    assert.equal(p.w.read(KEYS.themes), before);
    assert.deepEqual(p.toasts, [{ text: '“Mine” wasn\'t saved: a theme with that name is already there.', kind: 'error' }]);
  });

  test('a refusal is said: a themes list that can\'t be read', async () => {
    const p = await setup({ themes: [] });
    p.hooks.holdWrite = Promise.resolve().then(() => p.w.set(KEYS.themes, '{'));
    await p.save();
    assert.deepEqual(p.toasts, [{ text: THEME_WORDS.unreadable, kind: 'error' }]);
    assert.equal(p.w.read(KEYS.themes), '{');
  });
});

describe('createThemeEditor: while the browser forces its dark colors (v1.6.1)', () => {
  test('a flip redraws the hint over a dirty light draft, both ways, and changes nothing in the editor or in storage', async () => {
    const p = await setup({ active: 'soft-light', forced: false });
    p.color('Background', '#fefefe');
    p.type('Paper');
    assert.equal(p.hint(), THEME_WORDS.hintPreset('Soft Light'));
    const before = p.w.origin.log.length;
    p.html.flip(true);
    assert.equal(p.engine.forced(), true);
    assert.equal(p.hint(), THEME_WORDS.hintForced('Soft Light', false));
    assert.deepEqual([p.labelled('Background').value, p.nameInput.value, p.engine.previewing()], ['#fefefe', 'Paper', true]);
    await p.press(THEME_WORDS.exportTheme);
    assert.equal(JSON.parse(p.files[0].text).theme.vars['--bg'], '#fefefe', 'Export keeps the true color');
    p.html.flip(false);
    assert.equal(p.hint(), THEME_WORDS.hintPreset('Soft Light'));
    assert.equal(p.labelled('Background').value, '#fefefe');
    assert.equal(p.w.origin.log.length, before, 'nothing was written');
  });

  test('the hint goes by the draft\'s background: a light one says its changes can\'t show, a dark one does not', async () => {
    const p = await setup({ active: 'soft-light', forced: true });
    assert.equal(p.hint(), THEME_WORDS.hintForced('Soft Light', false), 'from the load');
    p.color('Background', '#000000');
    assert.equal(p.hint(), THEME_WORDS.hintPreset('Soft Light'));
    p.color('Background', '#ffffff');
    assert.equal(p.hint(), THEME_WORDS.hintForced('Soft Light', false));
    await p.press(THEME_WORDS.reset);
    assert.equal(p.hint(), THEME_WORDS.hintForced('Soft Light', false));
  });

  test('a light draft of a dark custom theme says it with the custom sentence; a dark custom theme as it is does not', async () => {
    const p = await setup({ active: 'th1', forced: true });
    assert.equal(p.hint(), THEME_WORDS.hintCustom('Mine'));
    p.color('Background', '#eeeeee');
    assert.equal(p.hint(), THEME_WORDS.hintForced('Mine', true));
    await p.press(THEME_WORDS.reset);
    assert.equal(p.hint(), THEME_WORDS.hintCustom('Mine'));
  });

  test('Save while forcing stores the true colors', async () => {
    const p = await setup({ active: 'soft-light', forced: true });
    p.color('Background', '#ffffff');
    p.type('Paper');
    await p.save();
    const saved = p.list().find((t) => t.name === 'Paper');
    assert.equal(saved.vars['--bg'], '#ffffff');
    assert.equal(p.hint(), THEME_WORDS.hintForced('Paper', true));
  });
});

describe('createThemeEditor: blocked', () => {
  test('a read-only page: Save and Import are aria-disabled with the reason line, only say why; the colors, Reset and Export work', async () => {
    const p = await setup({ initial: { 'hw.schema': '3' } });
    for (const text of [THEME_WORDS.save, THEME_WORDS.importTheme]) {
      assert.equal(p.button(text).getAttribute('aria-disabled'), 'true', text);
      assert.equal(p.button(text).getAttribute('aria-describedby'), REASON_ID);
    }
    for (const text of [THEME_WORDS.reset, THEME_WORDS.exportTheme, THEME_WORDS.defaultShadow]) assert.equal(p.button(text).getAttribute('aria-disabled'), null, text);
    const before = p.w.read(KEYS.themes);
    p.color('Text', '#aa0000');
    await p.save();
    await p.press(THEME_WORDS.importTheme);
    const why = readOnlyText(p.store.state().readOnly);
    assert.deepEqual(p.toastTexts(), [why, why]);
    assert.equal(p.el.byTag('input').filter((i) => i.type === 'file').length, 0);
    assert.equal(p.w.read(KEYS.themes), before);
    assert.equal(p.css('--text'), '#aa0000');
    await p.press(THEME_WORDS.exportTheme);
    assert.equal(p.files.length, 1);
  });

  test('a themes key that can\'t be read blocks, and the mark goes when the key reads again', async () => {
    const p = await setup();
    assert.equal(p.button(THEME_WORDS.save).getAttribute('aria-disabled'), null);
    p.w.set(KEYS.themes, '{');
    await p.settled();
    assert.equal(p.button(THEME_WORDS.save).getAttribute('aria-disabled'), 'true');
    await p.save();
    assert.deepEqual(p.toastTexts(), [THEME_WORDS.unreadable]);
    p.w.set(KEYS.themes, '[]');
    await p.settled();
    assert.equal(p.button(THEME_WORDS.save).getAttribute('aria-disabled'), null);
    assert.equal(p.button(THEME_WORDS.save).getAttribute('aria-describedby'), null);
  });
});

describe('createThemeEditor: Import and Export', () => {
  const sea = { name: 'Sea', vars: { '--bg': '#001020' }, particles: { h: 200, s: 0.5, l: 0.5, opacity: 0.3 } };

  test('Import adds the file\'s theme and picks it, and it loads over unsaved changes as a tile does', async () => {
    const p = await setup();
    p.color('Text', '#aa0000');
    await p.choose(themeFileOf(sea));
    const made = p.list()[1];
    assert.equal(made.name, 'Sea');
    assert.equal(p.active(), made.id);
    assert.equal(p.nameInput.value, 'Sea');
    assert.equal(p.labelled('Background').value, '#001020');
    assert.equal(p.engine.previewing(), false);
    assert.equal(p.toasts.length, 1);
    assert.match(p.toasts[0].text, /^Imported “Sea”\. 10 values /);
  });

  test('an input, or a pick, made after the file was chosen keeps the imported theme from being picked', async () => {
    for (const after of [(p) => p.color('Text', '#aa0000'), (p) => p.engine.pick('forest-night'), (p) => p.type('x')]) {
      const p = await setup();
      const read = gate();
      const file = themeFileOf(sea);
      await p.choose({ size: file.size, text: async () => { await read.promise; return file.text(); } });
      await after(p);
      read.release();
      await p.settled();
      assert.equal(p.list().length, 2);
      assert.notEqual(p.active(), p.list()[1].id);
      assert.notEqual(p.engine.current().theme.id, p.list()[1].id);
      assert.match(p.toasts.at(-1).text, /^Imported “Sea”\./);
    }
  });

  test('a file that is too large is not read; a wrong file, an export of the whole app and an unreadable one say why; nothing is written', async () => {
    const p = await setup();
    const before = p.w.read(KEYS.themes);
    let reads = 0;
    await p.choose({ size: THEME_FILE_MAX + 1, text: async () => { reads += 1; return '{}'; } });
    assert.equal(reads, 0);
    await p.choose({ size: 3, text: async () => '{}' });
    await p.choose({ size: 3, text: async () => { throw new Error('denied'); } });
    const whole = JSON.stringify({ version: 1, exportedAt: '2026-01-01T00:00:00.000Z', tasks: [] });
    await p.choose({ size: whole.length, text: async () => whole });
    assert.deepEqual(p.toasts, [THEME_WORDS.fileTooLarge, THEME_WORDS.notTheme, THEME_WORDS.notTheme, THEME_WORDS.fullExport].map((text) => ({ text, kind: 'error' })));
    assert.equal(p.w.read(KEYS.themes), before);
  });

  test('Export saves the draft as it is, under the name it would be saved as, and writes nothing', async () => {
    const p = await setup();
    const before = p.w.read(KEYS.themes);
    p.color('Background', '#010203');
    await p.press(THEME_WORDS.exportTheme);
    p.type('My Sea!');
    await p.press(THEME_WORDS.exportTheme);
    assert.deepEqual(p.files.map((f) => f.name), ['theme-custom-midnight.json', 'theme-my-sea.json']);
    const { theme } = JSON.parse(p.files[1].text);
    assert.deepEqual([theme.name, theme.vars['--bg']], ['My Sea!', '#010203']);
    assert.equal(p.w.read(KEYS.themes), before);
    assert.equal(p.toasts.length, 0);
  });
});

describe('createThemeEditor: a file chosen, or an input, too late', () => {
  const late = () => {
    const file = themeFileOf({ name: 'Sea', vars: { '--bg': '#001020' } });
    let reads = 0;
    return { size: file.size, text: () => { reads += 1; return file.text(); }, reads: () => reads };
  };
  /** Open the chooser; resolves a function that chooses `file` in it later. */
  const opened = async (p) => {
    await p.press(THEME_WORDS.importTheme);
    const chooser = p.el.byTag('input').find((i) => i.type === 'file');
    return async (file) => {
      chooser.files = [file];
      chooser.fire('change');
      await p.settled();
    };
  };

  test('a file chosen after Settings closed is not read and nothing is written', async () => {
    const p = await setup();
    const choose = await opened(p);
    p.editor.dispose();
    const before = p.w.read(KEYS.themes);
    const file = late();
    await choose(file);
    assert.equal(file.reads(), 0);
    assert.equal(p.w.read(KEYS.themes), before);
    assert.equal(p.toasts.length, 0);
  });

  test('a file chosen while a save waits is not read', async () => {
    const p = await setup({ themes: [] });
    const choose = await opened(p);
    const held = gate();
    p.hooks.holdWrite = held.promise;
    p.button(THEME_WORDS.save).fire('click');
    const file = late();
    await choose(file);
    held.release();
    await p.settled();
    assert.equal(file.reads(), 0);
    assert.deepEqual(p.list().map((t) => t.name), ['Custom Midnight']);
  });

  test('a file chosen after the page was blocked is not read, and the reason is said', async () => {
    const p = await setup();
    const choose = await opened(p);
    p.w.set(KEYS.themes, '{');
    await p.settled();
    const file = late();
    await choose(file);
    assert.equal(file.reads(), 0);
    assert.deepEqual(p.toastTexts(), [THEME_WORDS.unreadable]);
    assert.equal(p.w.read(KEYS.themes), '{');
  });

  test('an input after dispose previews nothing: the page keeps the stored look', async () => {
    const p = await setup();
    p.editor.dispose();
    p.color('Text', '#aa0000');
    p.color(THEME_WORDS.particleColor, '#336699');
    p.opacity(40);
    p.arrow('ArrowRight');
    p.color(THEME_WORDS.shadowColor, '#ff0000');
    await p.press(THEME_WORDS.defaultShadow);
    assert.equal(p.engine.previewing(), false);
    assert.equal(p.css('--text'), MIDNIGHT.vars['--text']);
    assert.equal(p.css('--card-shadow'), undefined);
  });
});

describe('createThemeEditor: arguments', () => {
  test('a bad argument is a TypeError that names createThemeEditor', async () => {
    const p = await setup();
    const { doc } = createFakeUiDom({ live: true });
    const good = { theme: p.engine, store: p.store };
    const bad = [
      [null, good, /createThemeEditor: doc/], [doc, null, /options/], [doc, { ...good, theme: {} }, /theme/], [doc, { ...good, store: {} }, /store/],
      [doc, { ...good, dialogs: {} }, /dialogs/], [doc, { ...good, toast: 1 }, /toast/], [doc, { ...good, save: 1 }, /save/],
    ];
    for (const [d, options, message] of bad) assert.throws(() => createThemeEditor(d, options), message);
  });
});
