// src/ui/view.js (v1.5.0, item 9; roadmap section 7): which of the two views the page shows, List or Calendar. The switch's buttons belong to the toolbar (the shell
// wires them); this module decides what a press does, and stores it through the view's setting control (src/ui/sort.js, `createViewControl`).
//
//   const view = createViewSwitch(document, { shell, control, select, month });   // `shell`: setView(view); `control`: state(), change(view);
//                                                                               // `select`: off() (select mode); `month`: show(), hide()
//   view.view()     the shown view, 'list' or 'calendar'
//   view.set(v)     shows `v` and stores it; nothing at all for the shown view
//   view.showList() set('list'), for what lives in the list (⋯ > Search, Filter, Sort, Select items)
//
//   const save = createSaveAndTell(doc, control, text);   // v1.5.1: the save of a press, also the calendar's Month | Week: `save(value)` calls
//                                                         // `control.change(value)`, and a write that fails says `text` in a toast, once per page
//
// At creation it shows what the control says (an unknown stored value shows the list) and writes nothing. A page reads the stored view once, at load: it does not
// follow another tab's choice, an import or a restore (they show at the next load), so it does not listen to the control. Going to the calendar leaves select mode
// first (that may move the focus to ☑ Select, which the calendar then hides). A view that could not be stored stays on the page and says so, once per page.

import { VIEW_CHOICES } from '../core/schema.js';
import { VIEW_NOT_SAVED } from './sort.js';
import { showToast } from './toasts.js';

const typeError = (fn, what) => new TypeError(`${fn}: ${what}`);
const hasFunctions = (v, names) => v !== null && typeof v === 'object' && names.every((n) => typeof v[n] === 'function');

export function createSaveAndTell(doc, control, text) {
  if (doc === null || typeof doc !== 'object') throw typeError('createSaveAndTell', 'doc must be a document');
  if (!hasFunctions(control, ['change'])) throw typeError('createSaveAndTell', 'control must have change');
  if (typeof text !== 'string' || text === '') throw typeError('createSaveAndTell', 'text must be a sentence');
  let told = false;
  return (value) => {
    control.change(value).then((res) => {
      if (res.status !== 'failed' || told) return;
      told = true;
      showToast(doc, { text, kind: 'error' });
    });
  };
}

export function createViewSwitch(doc, options = {}) {
  if (doc === null || typeof doc !== 'object') throw typeError('createViewSwitch', 'doc must be a document');
  if (options === null || typeof options !== 'object') throw typeError('createViewSwitch', 'options must be an object');
  const { shell, control, select, month } = options;
  if (!hasFunctions(shell, ['setView'])) throw typeError('createViewSwitch', 'shell must have setView');
  if (!hasFunctions(control, ['state', 'change'])) throw typeError('createViewSwitch', 'control must have state and change');
  if (!hasFunctions(select, ['off'])) throw typeError('createViewSwitch', 'select must have off');
  if (!hasFunctions(month, ['show', 'hide'])) throw typeError('createViewSwitch', 'month must have show and hide');

  let shown = control.state().view;
  const save = createSaveAndTell(doc, control, VIEW_NOT_SAVED);

  function apply(view) {
    if (view === 'calendar') {
      select.off();
      shell.setView(view);
      month.show();
    } else {
      month.hide();
      shell.setView(view);
    }
  }

  // The page's first view: the list is the markup's already, the calendar needs its month drawn.
  if (shown === 'calendar') apply(shown);
  else shell.setView(shown);

  function set(view) {
    if (!VIEW_CHOICES.includes(view)) throw typeError('set', `view must be one of ${VIEW_CHOICES.join(', ')}`);
    if (view === shown) return;
    shown = view;
    apply(view);
    save(view);
  }

  return Object.freeze({
    view: () => shown,
    set,
    showList: () => set('list'),
  });
}
