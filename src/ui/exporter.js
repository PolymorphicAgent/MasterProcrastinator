// src/ui/exporter.js (v1.3.8, item 9; roadmap sections 4.12, 4.13; O3): the one export of the page, behind every Export entry: the Data tab's button, the
// toolbar's ⋯ item, Ctrl+S, every notice's Export, the inline Delete question's Export and the old-tab question's Export. One click, one download.
//
//   const exporter = createExporter(document, { io, store, dialogs = { openDialog, confirmDialog }, toast = showToast, save = saveFile });
//   exporter.run()        a promise that never rejects: does nothing while an export runs
//   exporter.running()    whether one runs now
//   exporter.onChange(fn) `fn(running)` at every start and end; returns the function that ends the subscription
//
// `dialogs`, `toast` and `save` are the seams of v1.3.7's L5 (a test passes fakes; the page passes nothing). `run()` sets the running flag in its first
// synchronous step and clears it in one `finally`, so two calls in one tick make one `io.exportData`. Then: `ok` saves the file (`download.js`), says
// `exported(...)` in a toast, and, when files were unreadable or a saved group could not be read, opens the gaps dialog (it is not awaited: the export is
// done); `refused` `files` asks the files question (the flag stays set while it is open) and, on `Export without files`, runs `exportData({ withoutFiles:
// true })` with the same handling; `refused` `unreadable` says `exportUnreadable`; `not-loaded` and `closed` say nothing (the page says so elsewhere);
// `failed` says `exportFailed(cause)`; anything else says its sentence from `data-model.js` (an unknown result is never a success). A rejection (a wiring
// bug: a TypeError) says `exportFailed` too and is rethrown from a timer, so the console guard sees it. The setting "Include attachments in exports" decides
// the files (`io.exportData()` is called with no argument); the store is read only to tell the toast whether attachments were left out on purpose.
//
// It never writes storage, never reads a stored value but the settings group's `includeAttachments`, and logs nothing. A TypeError names the function and the
// argument.

import { KEYS, readVerdict, settingsView } from '../core/schema.js';
import {
  DATA_WORDS, FILES_QUESTION, exportFailed, exportGaps, exported, refusalText,
} from './data-model.js';
import { confirmDialog, openDialog } from './dialogs.js';
import { saveFile } from './download.js';
import { showToast } from './toasts.js';

const fail = (what) => new TypeError(`createExporter: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const isFn = (v) => typeof v === 'function';

/** Whether "Include attachments in exports" is on now: the stored setting, on when it is absent or can't be read (the export then leaves the group out). */
function attachmentsOn(store) {
  try {
    const g = store.group(KEYS.settings);
    if (g.state === 'malformed') return true;
    const verdict = readVerdict(KEYS.settings, g.raw);
    return verdict.state === 'unreadable' ? true : settingsView(verdict.value).includeAttachments;
  } catch {
    return true;
  }
}

const throwLater = (error) => setTimeout(() => { throw error; }, 0);

/** The page's exporter; see the header. */
export function createExporter(doc, options = {}) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (!isObj(options)) throw fail('options must be an object');
  const { io, store, dialogs = { openDialog, confirmDialog }, toast = showToast, save = saveFile } = options;
  if (!isObj(io) || !isFn(io.exportData)) throw fail('io must have exportData');
  if (!isObj(store) || !isFn(store.group)) throw fail('store must have group');
  if (!isObj(dialogs) || !isFn(dialogs.openDialog) || !isFn(dialogs.confirmDialog)) throw fail('dialogs must have openDialog and confirmDialog');
  if (!isFn(toast)) throw fail('toast must be a function');
  if (!isFn(save)) throw fail('save must be a function');

  let flag = false;
  const listeners = new Set();
  const emit = () => {
    for (const fn of [...listeners]) {
      try {
        fn(flag);
      } catch (error) {
        throwLater(error);
      }
    }
  };
  const say = (text, kind = 'info') => toast(doc, { text, kind });

  /** The handling of an `ok` result: the file, the toast, and the gaps dialog when something was left out. */
  function finish(res, includeAttachments) {
    save(doc, res.blob, res.name);
    say(exported(res.name, { withoutFiles: res.withoutFiles === true, includeAttachments }));
    const gaps = exportGaps({ unreadable: res.unreadable, skipped: res.skipped });
    if (gaps !== null) {
      dialogs.openDialog(doc, { title: gaps.title, content: [...gaps.paragraphs], actions: [{ label: DATA_WORDS.close, value: 'close', kind: 'primary' }], className: 'mp-gaps' });
    }
  }

  /** Handle one `exportData` result (`retried`: it is the answer to the files question, which is asked once). */
  async function handle(res, retried) {
    const includeAttachments = attachmentsOn(store);
    if (res.status === 'ok') {
      finish(res, includeAttachments);
      return;
    }
    if (res.status === 'refused' && res.reason === 'files' && !retried) {
      const yes = await dialogs.confirmDialog(doc, { ...FILES_QUESTION });
      if (yes !== true) return;
      await handle(await io.exportData({ withoutFiles: true }), true);
      return;
    }
    if (res.status === 'refused' && res.reason === 'unreadable') {
      say(DATA_WORDS.exportUnreadable, 'error');
      return;
    }
    if (res.status === 'refused' && (res.reason === 'not-loaded' || res.reason === 'closed')) return;
    if (res.status === 'failed') {
      say(exportFailed(res.cause), 'error');
      return;
    }
    say(refusalText(res, 'export'), 'error');
  }

  async function run() {
    if (flag) return;
    flag = true;
    emit();
    try {
      await handle(await io.exportData(), false);
    } catch (error) {
      try {
        say(exportFailed('unavailable'), 'error');
      } catch (inner) {
        throwLater(inner);
      }
      throwLater(error);
    } finally {
      flag = false;
      emit();
    }
  }

  return Object.freeze({
    run,
    running: () => flag,
    onChange(fn) {
      if (!isFn(fn)) throw new TypeError('onChange: fn must be a function');
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  });
}
