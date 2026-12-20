// src/ui/import.js (v1.3.8, items 16 and 18; roadmap sections 4.9, 4.13): the import and the restore, from a chosen file or a chosen backup to the dialog
// that shows what would change, to the apply and its Undo. DOM only through the `doc` the caller passes; every write goes through `io` (the preview, then
// `applyImport` or `applyRestore`, then `undo`); nothing here reads or writes storage, and no browser dialog or log is used.
//
//   const picker = pickAndImport(document, { io, exporter, onDone, dialogs, toast, save });
//   picker.open()            opens the file chooser (a hidden `input type="file"`, made once, its value reset after each pick); ignored while an import runs
//   picker.importFile(file)  the rest of a pick, for a File-like `{ name, size, text() }`: a promise that never rejects
//   picker.running()         whether a pick, or the dialog of one, is open
//   picker.dispose()         removes the input
//   startRestore(document, { io, exporter, id, onDone, dialogs, toast, save })   a promise that never rejects: previews the backup `id`, then the restore dialog
//
// `dialogs` is `{ openDialog, confirmDialog }`, `toast` is `showToast`, `save` is `saveFile` (the test seams of v1.3.7's L5; the page passes none). `exporter` is
// the page's single-flight exporter (the dialogs' `Export now` runs it); `onDone()` is called after every apply, so the Data tab can list the safety
// backup that was made. (The brief's signature had no `exporter`: `Export now` needs the page's one export, and no `store`: nothing here reads it.)
//
// The import: a file over `IMPORT_MAX_BYTES` is refused before `file.text()` (the browser holds the whole text), then `io.previewImport(text)`; a refusal is
// an error toast and no dialog. The dialog (`.mp-import`, a title with the file's name cut to 80 code points, text only) shows the summary lines, the three
// group boxes (tiles and themes on, settings off), and the actions `Cancel`, `Replace`, `Merge`, with `Export now` and `Close` hidden until a result needs
// them. A stale plan or a `changed` result runs `previewImport` once more on the same text and says the numbers are new; the next apply is the user's click.
// The restore dialog (`.mp-restore`) is the same machine over `previewRestore` and `applyRestore`, its boxes all off.
//
// A result that wrote something with an undo record closes the dialog and shows its toast with Undo (`partial` keeps the dialog, with `Export now` and
// `Close`, and shows the Undo toast too). The words are data-model.js's; the three of this file (`IMPORT_WORDS`) wait for data-model.js to take them.
//
// It must never: call `file.text()` for a file over the bound, apply twice for two clicks (one flag, `setBusy`), apply on its own after a re-preview, show a
// value from the file but through data-model.js's checks (the title's name is cut and cleaned there), use `innerHTML`, or log. A TypeError names the function
// and the field and is rethrown from a timer when it comes out of a promise, so the console guard sees it.

import {
  DATA_WORDS, causeText, importGates, importGroups, importOutcome, importSummary, importTitle, refusalText, restoreGates, restoreGroups, restoreLabel,
  restoreOutcome, restoreSummary, undoOutcome,
} from './data-model.js';
import { confirmDialog as defaultConfirm, openDialog as defaultOpen } from './dialogs.js';
import { saveFile } from './download.js';
import { WORDS } from './list-model.js';
import { sizeOf } from './task-model.js';
import { showToast } from './toasts.js';

/** 384 MiB: below the engines' string limit of about 2^29 characters, since `file.text()` and `JSON.parse` hold the whole text. */
export const IMPORT_MAX_BYTES = 384 * 1024 * 1024;

/** Sentences of this file that belong in data-model.js (item 7 names them; that file is Part 2's): moved there by the parent. */
export const IMPORT_WORDS = Object.freeze({
  // (`\u0028` is the opening parenthesis: core-greps.test.js reads `import (` anywhere in a source, a string included, as a dynamic import)
  tooLarge: (size) => `This file is too large to import \u0028${sizeOf(typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : 0)}).`,
  unreadableFile: "This file can't be read.",
  compareFailed: (cause) => `Couldn't compare the file with your saved data: ${causeText(cause)}.`,
});

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const isFn = (v) => typeof v === 'function';
const throwLater = (error) => setTimeout(() => { throw error; }, 0);

let counter = 0;

function checkDoc(doc, fn) {
  if (!isObj(doc) || !isFn(doc.createElement)) throw fail(fn, 'doc must be a document');
}

function checkCommon(fn, options) {
  if (!isObj(options)) throw fail(fn, 'options must be an object');
  const {
    io, exporter, onDone, dialogs = { openDialog: defaultOpen, confirmDialog: defaultConfirm }, toast = showToast, save = saveFile,
  } = options;
  if (!isObj(io)) throw fail(fn, 'io must be an io');
  if (!isObj(exporter) || !isFn(exporter.run)) throw fail(fn, 'exporter must have run');
  if (onDone !== undefined && !isFn(onDone)) throw fail(fn, 'onDone must be a function');
  if (!isObj(dialogs) || !isFn(dialogs.openDialog)) throw fail(fn, 'dialogs must have openDialog');
  if (!isFn(toast)) throw fail(fn, 'toast must be a function');
  if (!isFn(save)) throw fail(fn, 'save must be a function');
  return { io, exporter, onDone, dialogs, toast, save };
}

/** The sentence of a preview that is not `ok` (a refusal's reason, a failure's cause), by action. */
function previewProblem(res, action) {
  if (res.status === 'failed') {
    return action === 'import' ? IMPORT_WORDS.compareFailed(res.cause) : refusalText(res, action);
  }
  return refusalText(res, action);
}

/**
 * One plan dialog (the import's or the restore's) over a preview. `cfg`: `title`, `className`, `summary(preview)`, `groups(preview)`, `gates(preview, boxes)`
 * (`{ <action value>: { disabled, reason } }`), `applyActions` (`[{ label, value, kind }]`), `apply(value, plan, boxes)`, `outcome(result)`, `reload()`
 * (a fresh `{ status, plan, preview }`), `problem(res)` (the sentence of a reload that is not `ok`), `closeValue`.
 */
function openPlanDialog(doc, env, cfg, first) {
  const { io, exporter, onDone, dialogs, toast } = env;
  let { plan, preview } = first;
  const state = {};
  let applying = false;
  let dead = false;

  const make = (tag, className) => {
    const node = doc.createElement(tag);
    if (className !== undefined) node.className = className;
    return node;
  };
  const content = make('div', 'import-body');
  const alertEl = make('p', 'import-alert');
  alertEl.setAttribute('role', 'alert');

  const boxesNow = () => {
    const out = {};
    for (const b of cfg.groups(preview)) out[b.id] = state[b.id] === true && !b.disabled;
    return out;
  };
  const gatesNow = () => cfg.gates(preview, boxesNow());

  // the boxes' defaults count from the first gate on (a default-ticked group over its limit disables its modes at open)
  for (const b of cfg.groups(preview)) if (!Object.hasOwn(state, b.id)) state[b.id] = b.checked;
  const initialGates = gatesNow();
  const applyActions = cfg.applyActions.map((a) => ({ ...a, closes: false, disabled: initialGates[a.value].disabled, reason: initialGates[a.value].reason }));
  const actions = [
    { label: DATA_WORDS.cancel, value: 'cancel' },
    ...applyActions,
    { label: DATA_WORDS.exportNow, value: 'export-now', closes: false, hidden: true },
    { label: DATA_WORDS.close, value: 'close', hidden: true },
  ];

  function paintGates(handle) {
    const gates = gatesNow();
    for (const a of cfg.applyActions) handle.setAction(a.value, { disabled: gates[a.value].disabled, reason: gates[a.value].disabled ? gates[a.value].reason : '' });
  }

  let handleRef = null;

  function draw() {
    content.replaceChildren();
    const lines = make('div', 'import-lines');
    for (const text of cfg.summary(preview)) {
      const p = make('p');
      p.textContent = text;
      lines.append(p);
    }
    const groups = make('div', 'import-groups');
    for (const b of cfg.groups(preview)) {
      counter += 1;
      const row = make('div', 'import-group');
      const label = make('label', 'check');
      const input = make('input');
      input.type = 'checkbox';
      input.id = `mp-plan-${counter}`;
      if (!Object.hasOwn(state, b.id)) state[b.id] = b.checked;
      input.checked = state[b.id] === true && !b.disabled;
      input.disabled = b.disabled;
      const name = make('span');
      name.textContent = b.label;
      label.append(input, name);
      row.append(label);
      const detail = make('small', 'import-detail');
      detail.id = `mp-plan-${counter}-detail`;
      detail.textContent = b.disabled ? b.reason : b.lines.join('; ');
      input.setAttribute('aria-describedby', detail.id);
      row.append(detail);
      input.addEventListener('change', () => {
        state[b.id] = input.checked;
        if (handleRef !== null) paintGates(handleRef);
      });
      groups.append(row);
    }
    content.append(lines, groups, alertEl);
  }
  draw();

  const handle = dialogs.openDialog(doc, {
    title: cfg.title,
    className: cfg.className,
    content: [content],
    actions,
    initialFocus: 'cancel',
    onAction: (value) => onAction(value),
  });
  handleRef = handle;
  handle.result.then(() => { dead = true; });

  const say = (text) => { alertEl.textContent = text; };

  const showAfterPartial = () => {
    handle.setAction('cancel', { hidden: true });
    for (const a of cfg.applyActions) handle.setAction(a.value, { hidden: true });
    handle.setAction('export-now', { hidden: false });
    handle.setAction('close', { hidden: false });
  };

  async function undoRun(record) {
    try {
      const out = undoOutcome(await io.undo(record), record.kind);
      toast(doc, { text: out.text, kind: out.kind });
    } catch (error) {
      throwLater(error);
    }
  }

  async function applyNow(value) {
    if (applying || dead) return;
    applying = true;
    handle.setBusy(true);
    say('');
    let result;
    try {
      result = await cfg.apply(value, plan, boxesNow());
    } catch (error) {
      throwLater(error);
      result = { status: 'failed', cause: 'unavailable' };
    }
    if (onDone !== undefined) {
      try {
        onDone(result);
      } catch (error) {
        throwLater(error);
      }
    }
    let out;
    try {
      out = cfg.outcome(result);
    } catch (error) {
      throwLater(error);
      out = { kind: 'error', text: DATA_WORDS.unchanged, undo: false, closeDialog: false, exportNow: false, repreview: null };
    }
    try {
      if (out.repreview !== null) {
        const fresh = await cfg.reload();
        if (dead) return;
        if (fresh.status === 'ok') {
          plan = fresh.plan;
          preview = fresh.preview;
          draw();
          paintGates(handle);
          say(out.text);
        } else {
          say(cfg.problem(fresh));
        }
        return;
      }
      if (dead) return;
      const record = out.undo && isObj(result.undo) ? result.undo : null;
      if (out.closeDialog) {
        handle.close(cfg.closeValue);
        if (out.text !== '') toast(doc, { text: out.text, kind: out.kind, action: record === null ? undefined : { label: WORDS.undo, run: () => undoRun(record), undo: true } });
        return;
      }
      say(out.text);
      if (out.exportNow) {
        if (result.status === 'partial') showAfterPartial();
        else handle.setAction('export-now', { hidden: false });
      }
      if (record !== null) toast(doc, { text: out.text, kind: out.kind, action: { label: WORDS.undo, run: () => undoRun(record), undo: true } });
    } finally {
      applying = false;
      if (!dead) handle.setBusy(false);
    }
  }

  function onAction(value) {
    if (value === 'export-now') return exporter.run();
    if (cfg.applyActions.some((a) => a.value === value)) return applyNow(value);
    return undefined;
  }

  return handle;
}

// ---------- the import ----------

function importConfig(doc, env, text, name) {
  const { io } = env;
  return {
    title: importTitle(name),
    className: 'mp-import',
    summary: (preview) => importSummary(preview),
    groups: (preview) => importGroups(preview),
    gates: (preview, boxes) => importGates(preview, boxes),
    applyActions: [
      { label: DATA_WORDS.replace, value: 'replace', kind: 'danger' },
      { label: DATA_WORDS.merge, value: 'merge', kind: 'primary' },
    ],
    apply: (value, plan, boxes) => io.applyImport(plan, { mode: value, tiles: boxes.tiles === true, themes: boxes.themes === true, settings: boxes.settings === true }),
    outcome: (result) => importOutcome(result),
    reload: () => io.previewImport(text),
    problem: (res) => previewProblem(res, 'import'),
    closeValue: 'done',
  };
}

/** The file picker and the import's flow; see the header. */
export function pickAndImport(doc, options) {
  checkDoc(doc, 'pickAndImport');
  const env = checkCommon('pickAndImport', options);
  const { io, toast } = env;
  let input = null;
  let busy = false;

  const say = (text) => toast(doc, { text, kind: 'error' });

  async function run(file) {
    busy = true;
    try {
      if (file.size > IMPORT_MAX_BYTES) {
        say(IMPORT_WORDS.tooLarge(file.size));
        busy = false;
        return;
      }
      let text;
      try {
        text = await file.text();
      } catch {
        say(IMPORT_WORDS.unreadableFile);
        busy = false;
        return;
      }
      const res = await io.previewImport(text);
      if (res.status !== 'ok') {
        say(previewProblem(res, 'import'));
        busy = false;
        return;
      }
      const dialog = openPlanDialog(doc, env, importConfig(doc, env, text, file.name), res);
      dialog.result.then(() => { busy = false; });
    } catch (error) {
      busy = false;
      throwLater(error);
      try {
        say(previewProblem({ status: 'failed', cause: 'unavailable' }, 'import'));
      } catch (inner) {
        throwLater(inner);
      }
    }
  }

  function importFile(file) {
    if (!isObj(file) || typeof file.size !== 'number' || !isFn(file.text)) throw fail('importFile', 'file must be a File');
    if (busy) return Promise.resolve();
    return run(file);
  }

  function ensureInput() {
    if (input !== null) return input;
    input = doc.createElement('input');
    input.type = 'file';
    input.hidden = true;
    input.setAttribute('accept', '.json,application/json');
    input.setAttribute('aria-hidden', 'true');
    input.tabIndex = -1;
    input.addEventListener('change', () => {
      const file = input.files !== null && input.files !== undefined ? input.files[0] : undefined;
      input.value = '';
      if (file !== undefined) importFile(file);
    });
    doc.body.append(input);
    return input;
  }

  return Object.freeze({
    open() {
      if (busy) return;
      ensureInput().click();
    },
    importFile,
    running: () => busy,
    dispose() {
      if (input !== null) {
        input.remove();
        input = null;
      }
    },
  });
}

// ---------- the restore ----------

/** The restore dialog of backup `id`; see the header. The arguments are checked at the call (a TypeError), the rest never rejects. */
export function startRestore(doc, options) {
  checkDoc(doc, 'startRestore');
  const env = checkCommon('startRestore', options);
  const { id } = options;
  if (typeof id !== 'string' || !id.startsWith('b_')) throw fail('startRestore', 'id must be a backup id');
  return restoreFlow(doc, env, id);
}

async function restoreFlow(doc, env, id) {
  const { io, toast } = env;
  try {
    const res = await io.previewRestore(id);
    if (res.status !== 'ok') {
      toast(doc, { text: previewProblem(res, 'restore'), kind: 'error' });
      return;
    }
    const label = restoreLabel(res.preview.backup);
    openPlanDialog(doc, env, {
      title: `Restore ${label}`,
      className: 'mp-restore',
      summary: (preview) => restoreSummary(preview),
      groups: (preview) => restoreGroups(preview),
      gates: (preview, boxes) => restoreGates(preview, boxes),
      applyActions: [{ label: DATA_WORDS.restore, value: 'restore', kind: 'primary' }],
      apply: (value, plan, boxes) => io.applyRestore(plan, { themes: boxes.themes === true, tiles: boxes.tiles === true, settings: boxes.settings === true }),
      outcome: (result) => restoreOutcome(result, label),
      reload: () => io.previewRestore(id),
      problem: (r) => previewProblem(r, 'restore'),
      closeValue: 'done',
    }, res);
  } catch (error) {
    throwLater(error);
    try {
      toast(doc, { text: previewProblem({ status: 'failed', cause: 'unavailable' }, 'restore'), kind: 'error' });
    } catch (inner) {
      throwLater(inner);
    }
  }
}
