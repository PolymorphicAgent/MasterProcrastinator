// src/ui/foreign.js (v1.3.8, item 20; v1.3.2's told fill 3, roadmap section 4.4): the old-tab question. When an older tab (or an older version before this page
// opened) replaced the list and no safety copy could be saved, the store holds `state().pendingForeign` and refuses every write until it is answered. This
// shows that question: one dialog that can't be dismissed (no cross, Esc and a close request do nothing, the title has the focus), with
//
//   Put back the tasks shown here   primary; absent when there is no list of this page's own to put back (`source: 'shadow'`)
//   Keep the other tab's list       `store.resolveForeign('keep')`
//   Export them                     the page's one exporter (the shown list)
//
// all three `closes: false`; a choice sets the dialog busy until `store.resolveForeign(answer)` settles. An error result shows its sentence in the dialog
// (`foreignAnswerOutcome`); `not-pending`, `no-memory` and `unreadable` close it silently; `written` and `noop` wait for the state. The dialog closes itself
// when `pendingForeign` becomes null (an answer here or in another tab), and it is a single instance: it opens over Settings or another dialog.
//
//   const watch = watchForeign(document, { store, exporter, dialogs });   watch.dispose()
//
// `dialogs` (`{ openDialog }`) is the test seam of v1.3.7's L5. Text only (the words are `data-model.js`'s `foreignQuestion`). It writes only through
// `store.resolveForeign`, reads no storage, calls no browser dialog and logs nothing. A TypeError names the function and the field; one out of a promise is
// thrown again from a timer, so the console guard sees it.

import { DATA_WORDS, foreignAnswerOutcome, foreignQuestion } from './data-model.js';
import { openDialog as defaultOpen } from './dialogs.js';

const fail = (what) => new TypeError(`watchForeign: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const isFn = (v) => typeof v === 'function';
const throwLater = (error) => setTimeout(() => { throw error; }, 0);

export function watchForeign(doc, options) {
  if (!isObj(doc) || !isFn(doc.createElement)) throw fail('doc must be a document');
  if (!isObj(options)) throw fail('options must be an object');
  const { store, exporter, dialogs = { openDialog: defaultOpen } } = options;
  if (!isObj(store) || !['state', 'on', 'resolveForeign'].every((n) => isFn(store[n]))) throw fail('store must be a store');
  if (!isObj(exporter) || !isFn(exporter.run)) throw fail('exporter must be an exporter');
  if (!isObj(dialogs) || !isFn(dialogs.openDialog)) throw fail('dialogs must have openDialog');

  let disposed = false;
  let handle = null;
  let alertEl = null;
  let answering = false;

  const closeIt = () => {
    if (handle === null) return;
    const h = handle;
    handle = null;
    alertEl = null;
    answering = false;
    h.close('resolved');
  };

  async function answer(which) {
    if (answering || handle === null) return;
    const mine = handle;
    answering = true;
    mine.setBusy(true);
    alertEl.textContent = '';
    let res;
    try {
      res = await store.resolveForeign(which);
    } catch (error) {
      throwLater(error);
      res = { status: 'failed', cause: 'unavailable' };
    }
    if (handle !== mine) return; // closed meanwhile (the state became null, or dispose)
    let out;
    try {
      out = foreignAnswerOutcome(res);
    } catch (error) {
      throwLater(error);
      out = { kind: 'error', text: DATA_WORDS.unchanged, closeDialog: false };
    }
    if (out.closeDialog) {
      closeIt();
      return;
    }
    if (out.kind === 'error') {
      alertEl.textContent = out.text;
    } else if (isObj(store.state()) && store.state().pendingForeign === null) {
      closeIt();
      return;
    }
    answering = false;
    mine.setBusy(false);
  }

  function onAction(value) {
    if (value === 'export') return exporter.run();
    if (value === 'put-back') return answer('putBack');
    if (value === 'keep') return answer('keep');
    return undefined;
  }

  function open(pending) {
    const q = foreignQuestion(pending);
    if (q === null) return;
    alertEl = doc.createElement('p');
    alertEl.className = 'foreign-alert';
    alertEl.setAttribute('role', 'alert');
    const actions = [];
    if (q.putBack) actions.push({ label: DATA_WORDS.foreignPutBack, value: 'put-back', kind: 'primary', closes: false });
    actions.push({ label: DATA_WORDS.foreignKeep, value: 'keep', closes: false });
    actions.push({ label: DATA_WORDS.foreignExport, value: 'export', closes: false });
    const mine = dialogs.openDialog(doc, {
      title: q.title, content: [q.text, alertEl], actions, onAction, dismissible: false, closeButton: false, initialFocus: 'title', className: 'mp-foreign',
    });
    handle = mine;
    mine.result.then(() => {
      if (handle === mine) {
        // closed from outside (a test, or another module): let the next state open a fresh one
        handle = null;
        alertEl = null;
        answering = false;
      }
    });
  }

  function sync() {
    if (disposed) return;
    const pending = store.state().pendingForeign;
    if (pending === null || pending === undefined) closeIt();
    else if (handle === null) open(pending);
  }

  const off = store.on('state', sync);
  sync();

  return Object.freeze({
    dispose() {
      if (disposed) return;
      disposed = true;
      off();
      closeIt();
    },
  });
}
