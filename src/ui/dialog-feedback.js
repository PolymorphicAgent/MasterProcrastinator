// The "Send feedback" form (roadmap section 7 v1.9.0; the brief's item 3): what the user types, and on request a few technical details, made into a report
// that can be copied or downloaded. Nothing is sent. It reads no stored data and writes none: an unfinished report lives in memory until the page is closed or
// reloaded. Every text is `textContent` or a value, never HTML; there is no `<form>` and every button is `type="button"`.
//
//   const feedback = createFeedback(document, { version, build, errors, toast, save, copy });
//   feedback.open({ shown, back })   shows the form, or (while it is open) puts the message in front of its text; there is never a second form
//   feedback.isOpen()
//
// `errors` is the page's log ({ list() }, src/net/feedback.js); `toast`, `save` and `copy` are test seams (showToast, download.js' saveReport and the
// browser's writeText). `shown` is an app message to start a Problem report with, already made safe by the caller (`shownText`); `back` is the element that
// had the focus when that message came.
//
// One function, `current()`, gives { report, text }: the preview, Copy and Download all take it from there. The technical details are taken once, when the
// form opens, so what is shown can't change before the press. Copy calls `copy` in the click's own step, with nothing awaited before it.
//
// Closing in any way keeps what was typed (the draft), unless it is empty or was copied or downloaded as it stands; the next opening shows it and offers
// Start over. The focus goes back to what opened the form (openDialog does that); when that is gone (a toast's button), to `back`, and else, with no dialog
// below, to the footer's button without scrolling.

import { openDialog, topDialog } from './dialogs.js';
import { showToast } from './toasts.js';
import { saveReport } from './download.js';
import { LIMITS, detailsOf, emailOk, reportName, reportOf, textOf } from '../net/feedback.js';

export const FEEDBACK_WORDS = Object.freeze({
  title: 'Send feedback',
  kind: 'Kind',
  problem: 'Problem',
  idea: 'Idea',
  textProblem: 'What happened?',
  textIdea: "What's your idea?",
  steps: 'Steps to make it happen (optional)',
  email: 'Your email (optional, only to reply)',
  details: 'Include technical details',
  detailsHint: "The app's version and build, your browser and system, the window's size and the last 5 errors.",
  show: 'Show the report',
  hide: 'Hide the report',
  preview: 'The report',
  privacy: "A report holds what you type, your email if you add one, and technical details only if you tick the box. The app doesn't add your tasks, "
    + 'but a word from one can turn up in an error message, so read the report before you pass it on.',
  nothingSent: 'Nothing is sent: copy the report or download it, then pass it on.',
  close: 'Close',
  download: 'Download',
  copy: 'Copy report',
  needProblem: 'Write what happened first.',
  needIdea: 'Write your idea first.',
  badEmail: 'Check the email address, or leave it empty.',
  copied: 'Report copied.',
  copyFailed: "The report couldn't be copied here. Download it instead.",
  downloaded: (name) => `Downloaded ${name}`,
  restored: 'Your unfinished report is back.',
  startOver: 'Start over',
  report: 'Report this',
  appShowed: (shown) => `The app showed: “${shown}”`,
  doing: 'What I was doing: ',
});

const W = FEEDBACK_WORDS;

let counter = 0;

const fail = (what) => new TypeError(`createFeedback: ${what}`);

/** The fields as one string: two states are the same report to the user when these four are. */
const keyOf = (f) => JSON.stringify([f.kind, f.text, f.steps, f.email]);

/** Can the focus go to `target`? (the dialog's own rule, and never <body>) */
function canTake(target) {
  if (target === null || typeof target !== 'object' || typeof target.focus !== 'function' || target.isConnected !== true) return false;
  if (target.tagName === 'BODY' || (typeof target.matches === 'function' && target.matches(':disabled'))) return false;
  return target.closest('[inert], [hidden]') === null;
}

export function createFeedback(doc, options = {}) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (options === null || typeof options !== 'object') throw fail('options must be an object');
  const { version, build, errors } = options;
  if (typeof version !== 'string') throw fail('version must be a string');
  if (typeof build !== 'string') throw fail('build must be a string');
  if (errors === null || typeof errors !== 'object' || typeof errors.list !== 'function') throw fail('errors must be the error log');
  const toast = options.toast ?? showToast;
  const save = options.save ?? saveReport;
  const copy = options.copy ?? ((text) => doc.defaultView.navigator.clipboard.writeText(text));
  for (const [name, value] of [['toast', toast], ['save', save], ['copy', copy]]) {
    if (typeof value !== 'function') throw fail(`${name} must be a function`);
  }

  /** What was typed in a form that was closed: { kind, text, steps, email }, or null. In memory only. */
  let draft = null;
  /** The open form: { element, add(shown) }, or null. */
  let form = null;

  const node = (tag, className = '', text = null) => {
    const e = doc.createElement(tag);
    if (className !== '') e.className = className;
    if (text !== null) e.textContent = text;
    return e;
  };

  const button = (className, text) => {
    const b = node('button', className, text);
    b.type = 'button';
    return b;
  };

  /** A caption over a control, as one `<label>`. */
  const field = (caption, control) => {
    const label = node('label', 'field');
    const span = node('span', '', caption);
    label.append(span, control);
    return { label, span };
  };

  /** After the form is gone: the dialog's own restore may have found nothing to give the focus to. */
  function giveFocusBack(back) {
    const at = doc.activeElement;
    const below = topDialog();
    const lost = at === null || at.tagName === 'BODY' || (below !== null && at === below.querySelector('h2'));
    if (!lost) return;
    if (canTake(back)) {
      back.focus();
      if (doc.activeElement === back) return;
    }
    if (topDialog() === null) doc.getElementById('feedback-button')?.focus({ preventScroll: true });
  }

  function openForm(back) {
    const n = ++counter;
    const win = doc.defaultView;
    const details = detailsOf({
      version, build, ua: win.navigator.userAgent, width: win.innerWidth, height: win.innerHeight, dpr: win.devicePixelRatio, errors: errors.list(),
    });
    let kind = 'problem';
    /** The fields as they were when last copied or downloaded. */
    let taken = null;

    const note = node('div', 'row-inline fb-restored');
    const startOver = button('ghost-btn small', W.startOver);
    note.append(node('span', '', W.restored), startOver);
    note.hidden = true;

    const seg = node('div', 'seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', W.kind);
    const problemButton = button('', W.problem);
    const ideaButton = button('', W.idea);
    seg.append(problemButton, ideaButton);

    const text = node('textarea');
    text.setAttribute('maxlength', String(LIMITS.text));
    text.setAttribute('required', '');
    text.setAttribute('rows', '5');
    const textField = field(W.textProblem, text);

    const steps = node('textarea');
    steps.setAttribute('maxlength', String(LIMITS.steps));
    steps.setAttribute('rows', '3');
    const stepsField = field(W.steps, steps);

    const email = node('input');
    email.type = 'email';
    email.setAttribute('autocomplete', 'email');
    email.setAttribute('maxlength', String(LIMITS.email));
    const emailField = field(W.email, email);

    const alert = node('p', 'fb-error');
    alert.id = `mp-feedback-${n}-error`;
    alert.setAttribute('role', 'alert');
    alert.hidden = true;

    const tick = node('input');
    tick.type = 'checkbox';
    const tickRow = node('label', 'check-row');
    tickRow.append(tick, node('span', '', W.details));
    const tickHint = node('p', 'hint-line', W.detailsHint);
    tickHint.id = `mp-feedback-${n}-hint`;
    tick.setAttribute('aria-describedby', tickHint.id);

    const toggle = button('ghost-btn small fb-toggle', W.show);
    const preview = node('pre', 'fb-preview');
    preview.id = `mp-feedback-${n}-preview`;
    preview.tabIndex = 0;
    preview.setAttribute('role', 'region');
    preview.setAttribute('aria-label', W.preview);
    preview.hidden = true;
    toggle.setAttribute('aria-controls', preview.id);
    toggle.setAttribute('aria-expanded', 'false');

    const read = () => ({ kind, text: text.value, steps: steps.value, email: email.value });

    function current() {
      const report = reportOf(read(), tick.checked ? details : null);
      return { report, text: textOf(report) };
    }

    function draw() {
      const shownNow = current().text;
      if (preview.textContent !== shownNow) preview.textContent = shownNow;
    }

    function clearError() {
      alert.hidden = true;
      alert.textContent = '';
      for (const control of [text, email]) {
        control.removeAttribute('aria-invalid');
        control.removeAttribute('aria-describedby');
      }
    }

    /** Puts the one line under `under` and says it. */
    function say(under, message) {
      under.label.after(alert);
      alert.hidden = false;
      alert.textContent = ''; // emptied first, so the same sentence is read again
      alert.textContent = message;
    }

    /** On a phone the line can be out of the dialog's visible part: scrolled to after the focus has moved. */
    const showLine = () => alert.scrollIntoView?.({ block: 'nearest' });

    function refuse(under, control, message) {
      say(under, message);
      control.setAttribute('aria-invalid', 'true');
      control.setAttribute('aria-describedby', alert.id);
      control.focus();
      showLine();
    }

    function changed() {
      clearError();
      draw();
    }

    function setKind(next) {
      kind = next;
      problemButton.setAttribute('aria-pressed', String(next === 'problem'));
      ideaButton.setAttribute('aria-pressed', String(next === 'idea'));
      textField.span.textContent = next === 'idea' ? W.textIdea : W.textProblem;
      stepsField.label.hidden = next === 'idea'; // what was typed in it stays
      changed();
    }

    function showPreview(on) {
      preview.hidden = !on;
      toggle.textContent = on ? W.hide : W.show;
      toggle.setAttribute('aria-expanded', String(on));
    }

    function focusText() {
      text.focus();
      text.setSelectionRange?.(text.value.length, text.value.length);
    }

    /** A Problem report that starts with what the app said, in front of what is there unless that holds the line already. */
    function prefill(shown) {
      const line = W.appShowed(shown);
      if (!text.value.includes(line)) {
        const start = `${line}\n\n${W.doing}`;
        text.value = text.value.trim() === '' ? start : `${start}\n\n${text.value}`;
      }
      setKind('problem');
    }

    /** The report to take, or null with the reason on the page. */
    function checked() {
      changed();
      const made = current();
      if (made.report.text === '') {
        refuse(textField, text, kind === 'idea' ? W.needIdea : W.needProblem);
        return null;
      }
      if (!emailOk(made.report.email)) {
        refuse(emailField, email, W.badEmail);
        return null;
      }
      return made;
    }

    /** Copied or downloaded as `key` says: a draft that is exactly that (the form was closed before the copy answered) goes. */
    function took(key) {
      taken = key;
      if (draft !== null && keyOf(draft) === key) draft = null;
    }

    function copyReport() {
      const made = checked();
      if (made === null) return;
      const key = keyOf(read());
      let done;
      try {
        done = Promise.resolve(copy(made.text)); // in the click's own step: a browser refuses a later one
      } catch (error) {
        done = Promise.reject(error); // no writeText at all (an insecure address)
      }
      done.then(() => {
        took(key);
        toast(doc, { text: W.copied });
      }, () => {
        say(emailField, W.copyFailed); // about no field: in its own place, under the last one
        showLine();
      });
    }

    function downloadReport() {
      const made = checked();
      if (made === null) return;
      const name = reportName(Date.now());
      save(doc, made.text, name);
      took(keyOf(read()));
      toast(doc, { text: W.downloaded(name) });
    }

    function empty() {
      text.value = '';
      steps.value = '';
      email.value = '';
      tick.checked = false;
      note.hidden = true;
      showPreview(false);
      setKind('problem');
      focusText();
    }

    for (const control of [text, steps, email]) control.addEventListener('input', changed);
    tick.addEventListener('change', () => {
      if (tick.checked) showPreview(true);
      changed();
    });
    problemButton.addEventListener('click', () => setKind('problem'));
    ideaButton.addEventListener('click', () => setKind('idea'));
    toggle.addEventListener('click', () => showPreview(preview.hidden));
    startOver.addEventListener('click', empty);

    if (draft !== null) {
      text.value = draft.text;
      steps.value = draft.steps;
      email.value = draft.email;
      note.hidden = false;
      setKind(draft.kind);
    } else {
      setKind('problem');
    }

    const dialog = openDialog(doc, {
      title: W.title,
      className: 'mp-feedback',
      content: [note, seg, textField.label, stepsField.label, emailField.label, alert, tickRow, tickHint, toggle, preview,
        node('p', 'hint-line', W.privacy), node('p', 'hint-line', W.nothingSent)],
      actions: [
        { label: W.close, value: 'close' },
        { label: W.download, value: 'download', closes: false },
        { label: W.copy, value: 'copy', kind: 'primary', closes: false },
      ],
      onAction: (value) => (value === 'copy' ? copyReport() : downloadReport()),
      initialFocus: 'title',
    });

    const me = {
      element: dialog.element,
      add(shown) {
        if (shown !== undefined) prefill(shown);
        focusText();
      },
    };
    dialog.result.then(() => {
      if (form === me) form = null;
      const fields = read();
      const blank = [fields.text, fields.steps, fields.email].every((value) => value.trim() === '');
      draft = blank || keyOf(fields) === taken ? null : fields;
      giveFocusBack(back);
    });
    return me;
  }

  return Object.freeze({
    open(request = {}) {
      if (request === null || typeof request !== 'object') throw new TypeError('open: the request must be an object');
      const { shown, back = null } = request;
      if (shown !== undefined && typeof shown !== 'string') throw new TypeError('open: shown must be a string');
      if (form === null || !form.element.isConnected) form = openForm(back);
      form.add(shown);
    },
    isOpen: () => form !== null && form.element.isConnected,
  });
}
