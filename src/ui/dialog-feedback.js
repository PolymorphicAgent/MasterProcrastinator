// The "Send feedback" form (roadmap section 7 v1.9.0, and Send in v1.9.1; the briefs' item 3 and item 5): what the user types, and on request a few technical
// details, made into a report that can be sent to the site's owner, copied or downloaded. Only a press of Send sends it. It reads no stored data and writes none:
// an unfinished report lives in memory until the page is closed or reloaded. Every text is `textContent` or a value, never HTML; there is no `<form>` and every
// button is `type="button"`.
//
//   const feedback = createFeedback(document, { version, build, errors, toast, save, copy, send });
//   feedback.open({ shown, back })   shows the form, or (while it is open) puts the message in front of its text; there is never a second form
//   feedback.isOpen()
//
// `errors` is the page's log ({ list() }, src/net/feedback.js); `toast`, `save`, `copy` and `send` are test seams (showToast, download.js' saveReport, the
// browser's writeText and feedback-send.js' sendReport). `shown` is an app message to start a Problem report with, already made safe by the caller
// (`shownText`); `back` is the element that had the focus when that message came.
//
// One function, `current()`, gives { report, text }: the preview, Copy, Download and Send all take it from there, so Send passes on the very report the preview
// shows. The technical details are taken once, when the form opens, so what is shown can't change before the press. Copy calls `copy` in the click's own step,
// with nothing awaited before it.
//
// Send: the same checks as Copy; not within SEND_AGAIN_MS of a sent report; not before the form is MIN_OPEN_MS old (it waits for that moment, since a faster
// report is dropped as a bot's). While it is under way Close, ✕, Esc, Download, Copy, Send, Problem, Idea and Start over wait; the dialog is not marked
// `aria-busy`, since the line that says Sending… is in it. Sent: the form closes and the draft is gone, unless the fields changed meanwhile. Not sent: the form stays with everything in it and says why. Never sent again by itself. The hidden field `website` is
// for bots: of what stands in it only '' or 'filled' leaves the form.
//
// Closing in any way keeps what was typed (the draft), unless it is empty or was sent, copied or downloaded as it stands; the next opening shows it and offers
// Start over. The focus goes back to what opened the form (openDialog does that); when that is gone (a toast's button), to `back`, and else, with no dialog
// below, to the footer's button without scrolling.

import { openDialog, topDialog } from './dialogs.js';
import { showToast } from './toasts.js';
import { saveReport } from './download.js';
import { LIMITS, detailsOf, emailOk, reportName, reportOf, textOf } from '../net/feedback.js';
import { sendReport, waitText } from '../net/feedback-send.js';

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
    + 'but a word from one can turn up in an error message, so read the report before you send it or pass it on.',
  nothingSent: 'Send passes two things to the site\'s owner: the report, as "Show the report" shows it, and how many seconds this form was open. The report is '
    + 'kept on the owner\'s server for up to a year (30 days once handled), and the owner\'s alert names only its kind. Your network address is used only in '
    + 'memory, to limit abuse, and never stored.',
  close: 'Close',
  download: 'Download',
  copy: 'Copy report',
  send: 'Send',
  sending: 'Sending…',
  sent: 'Report sent. Thank you!',
  justSent: (seconds) => `You just sent a report. Wait ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`,
  tooMany: (wait) => `Too many reports from your network. Try again in ${wait}, or copy the report or download it.`,
  notSent: Object.freeze({
    off: "This site doesn't take reports. Copy the report or download it instead.",
    undelivered: "The report couldn't be delivered. Try again later, or copy it or download it.",
    unsure: "It isn't certain that the report arrived. Try again later, or copy it or download it.",
    refused: "The server didn't accept the report. Copy it or download it instead.",
    offline: "You're offline. Send it later, or copy the report or download it.",
  }),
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

/** A report sent sooner after the form opened is dropped as a bot's (the route counts 3 seconds): Send waits for this age. */
const MIN_OPEN_MS = 3200;
/** After a sent report, the next one can't be sent for this long. */
const SEND_AGAIN_MS = 30_000;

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
  const send = options.send ?? sendReport;
  for (const [name, value] of [['toast', toast], ['save', save], ['copy', copy], ['send', send]]) {
    if (typeof value !== 'function') throw fail(`${name} must be a function`);
  }

  /** What was typed in a form that was closed: { kind, text, steps, email }, or null. In memory only. */
  let draft = null;
  /** The open form: { element, add(shown) }, or null. */
  let form = null;
  /** When the last report was sent, by the clock that can't be set back (`performance.now()`), or null. A failed send doesn't count. */
  let sentAt = null;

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
    const openedAt = performance.now();
    const win = doc.defaultView;
    const details = detailsOf({
      version, build, ua: win.navigator.userAgent, width: win.innerWidth, height: win.innerHeight, dpr: win.devicePixelRatio, errors: errors.list(),
    });
    let kind = 'problem';
    /** The fields as they were when last sent, copied or downloaded. */
    let taken = null;
    /** True while a send is under way. */
    let sending = false;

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

    // For bots: out of sight (overlays.css), out of the Tab order and of the accessibility tree. What is put in it never leaves the page.
    const hidden = node('input', 'fb-hp');
    hidden.type = 'text';
    hidden.setAttribute('name', 'website');
    hidden.setAttribute('tabindex', '-1');
    hidden.setAttribute('autocomplete', 'off');
    hidden.setAttribute('aria-hidden', 'true');

    // In the page while empty, so that a screen reader hears it fill.
    const status = node('p', 'fb-status');
    status.setAttribute('role', 'status');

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

    /** Sent, copied or downloaded as `key` says: a draft that is exactly that (the form was closed before the answer came) goes. */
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

    /** The dialog's busy state, and the form's own buttons that would change what is being sent. */
    function setSending(on) {
      sending = on;
      dialog.setBusy(on);
      // A screen reader may hold back what changes inside a busy element, and the Sending… line is inside this one. The buttons stay aria-disabled, and ✕ and
      // Esc stay blocked.
      dialog.element.removeAttribute('aria-busy');
      for (const b of [problemButton, ideaButton, startOver]) {
        if (on) b.setAttribute('aria-disabled', 'true');
        else b.removeAttribute('aria-disabled');
      }
    }

    async function sendOn() {
      const made = checked(); // the report of the press: what the preview shows now
      if (made === null) return;
      const cooling = sentAt === null ? 0 : Math.ceil((sentAt + SEND_AGAIN_MS - performance.now()) / 1000);
      if (cooling > 0) {
        say(emailField, W.justSent(cooling));
        showLine();
        return;
      }
      const key = keyOf(read());
      const website = hidden.value.trim() === '' ? '' : 'filled';
      setSending(true);
      status.textContent = W.sending;
      status.scrollIntoView?.({ block: 'nearest' });
      const early = openedAt + MIN_OPEN_MS - performance.now();
      if (early > 0) await new Promise((done) => setTimeout(done, early));
      const elapsed = Math.round((performance.now() - openedAt) / 100) / 10;
      const answer = await send(made.report, { website, elapsed });
      status.textContent = '';
      setSending(false);
      if (!answer.sent) {
        say(emailField, answer.why === 'limit' ? W.tooMany(waitText(answer.wait)) : W.notSent[answer.why]); // about no field
        showLine();
        return;
      }
      sentAt = performance.now();
      const changedSince = keyOf(read()) !== key; // a message's "Report this" (or typing) while it was under way
      took(key);
      if (!changedSince) dialog.close();
      toast(doc, { text: W.sent });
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
    // Not while a send is under way: a changed kind or an emptied form would leave the sent report behind as an unfinished one. A message's "Report this"
    // still comes through (it calls prefill, not these).
    problemButton.addEventListener('click', () => { if (!sending) setKind('problem'); });
    ideaButton.addEventListener('click', () => { if (!sending) setKind('idea'); });
    toggle.addEventListener('click', () => showPreview(preview.hidden));
    startOver.addEventListener('click', () => { if (!sending) empty(); });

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
      content: [note, seg, textField.label, stepsField.label, emailField.label, alert, status, tickRow, tickHint, toggle, preview,
        node('p', 'hint-line', W.privacy), node('p', 'hint-line', W.nothingSent), hidden],
      actions: [
        { label: W.close, value: 'close' },
        { label: W.download, value: 'download', closes: false },
        { label: W.copy, value: 'copy', closes: false },
        { label: W.send, value: 'send', kind: 'primary', closes: false },
      ],
      onAction: (value) => ({ copy: copyReport, download: downloadReport, send: sendOn })[value](),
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
