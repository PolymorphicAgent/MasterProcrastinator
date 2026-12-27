// Settings > About (roadmap section 7 v1.3.3; the brief's item 15): the head row, "What's new in <minor>", the new app's About text and the
// link to the classic version. The two Markdown files are the project's own and go through `project-md.js`; every other text is `textContent`.
//
//   const content = await buildAbout(document, { version, mode, build, updates, local, reminders, onFeedback, signal, place });
//
// v1.9.0 (item 4): after the "Classic version" block stands **Send feedback**, which calls `onFeedback` (required in real mode; preview mode has the button only
// when it is given). It is in the page before the texts load.
//
// v1.7.0 (item 8): the head, the lines under it and the "Classic version" block never depend on a fetch: a failed one (the site down, the device offline,
// just when a failed update check sends the user here) replaces only the two Markdown texts, by one line saying so. Under the head's line stand
// `Build <16 hex>` (`build`, required) and, in real mode, the update check's line (`updateText`, not a live region), live while Settings is open, with
// **Reload** once the tab is outdated. `updates` is { state, onChange, reload, status, onStatus, store } (a TypeError in real mode without it; preview mode
// shows the build only): the check's state and listener, the prompt's `reload()` and its status text, and the store, whose `outdated` flag and `state` event
// the line follows. v1.7.1 (item 5): while the prompt has a status (a step of a running Reload, or why it failed) the line shows that text, and a visually
// hidden status says it too, for a screen reader. Reload works while one runs: pressed again it is no longer Settings that the running one waits for. The
// subscriptions end with `signal`.
//
// v1.3.9 (the switch-over, item 12): in real mode the "Classic version" block holds "Always open classic", a switch (the Data tab's "Include
// attachments" pattern, `label.switch` with a `role="switch"` checkbox) for the version choice, `mp.classic`. `local` (the page's local adapter) is
// required in real mode (a TypeError naming `local`) and ignored in preview mode, which has no switch. The switch is on exactly when the stored value is
// '1' (src/boot/classic.js reads the same key, before this page loads). It is read when the panel is built (nothing is written then) and again when
// `local.onChange` reports `mp.classic` from another page, until `signal` (an AbortSignal; the Settings dialog aborts it when it closes) aborts. A user's
// change writes `local.set(KEYS.classic, '1')` or `local.remove(KEYS.classic)` and nothing else, with no `mp.tasks` lock (one key, no read-modify-write);
// a throw puts the checkbox back and shows ALWAYS_CLASSIC_FAILED as an error toast. The switch is never gated by the store's state and never navigates:
// the choice takes effect from the next visit. `toast` is a test seam.
//
// v1.8.2 (item 6): **turning it on never leaves the reminder server ringing unnoticed.** The classic version sends nothing, so the server would keep the last
// schedule. `reminders` is the page's engine (required in real mode), asked at the press with `fresh()` (both keys read now, never the remembered mode):
//   - `locked`, or `paused` and `quiet` (the server has the empty schedule): as above, no question, no request. Turning it off is always as above.
//   - `unknown` (the keys can't be read): it stays off, with ALWAYS_CLASSIC_FAILED.
//   - `on`, or `paused` but not quiet: it goes back off and a dialog asks. **Pause** waits for `pause()`, and then writes only if the mode read right before is
//     still `paused` or `locked`; **Keep them running** writes at once; **Cancel** (first focus, and Esc) writes and sends nothing.
//   - `leaving` (turned off here, the server's data not deleted yet): no question; the DELETE is tried once more (`turnOff()`) and it turns on if that worked.
// Why it stayed off is said by one `role="status"` line under the switch, which goes once what it says is no longer true (the empty schedule landed, a Resume
// elsewhere, the device deleted) or at the next press.
//
// About never waits for its texts: the whole `div.about` is built first and handed to `place` (the panel gets it at once), with a hidden placeholder
// where the two texts go. They take its place when the fetches settle (each has project-md.js' deadline, so a request that never answers ends too).
// It then resolves with that same `div.about`; a fetch or a render that fails puts ABOUT_FAILED_TEXT in the place of the two texts, never a
// rejection. A failed fetch is not cached, so opening Settings again retries. The headings: the dialog's title is the h2, the notes' and ABOUT's `##` are h3 (`headingOffset: 1`, their `#` title dropped), and
// "Classic version" is an h3, so no level is skipped.

import { KEYS } from '../../core/schema.js';
import { NOTES_MINORS, minorOf } from '../../core/whatsnew.js';
import { FEEDBACK_WORDS } from '../dialog-feedback.js';
import { openDialog } from '../dialogs.js';
import { fetchAbout, fetchNotes, renderProjectMarkdown } from '../project-md.js';
import { REMINDER_WORDS } from '../reminders-model.js';
import { showToast } from '../toasts.js';
import { UPDATE_WORDS, updateText } from '../update-prompt.js';

export const ABOUT_FAILED_TEXT = "The rest of About couldn't be loaded. Open Settings again to retry.";
export const ABOUT_PREVIEW_NOTE = 'This is the preview: it works on a copy of your tasks.';
export const CLASSIC_TEXT_REAL = 'The classic version stays at /v1/. Both versions use the same tasks on this device.';
export const CLASSIC_TEXT_PREVIEW = 'The classic version stays at /v1/ and shows your real tasks. This preview works on a copy of them, and its changes never reach them.';
export const CLASSIC_LINK_TEXT = 'Open classic version';
export const ALWAYS_CLASSIC_TEXT = 'Always open classic';
export const ALWAYS_CLASSIC_HINT = 'From your next visit, this browser opens the classic version. Its "Try the new version →" link turns this off.';
export const ALWAYS_CLASSIC_FAILED = "Couldn't save this choice. Your storage may be full.";
/** v1.8.2 (item 6): the question before "Always open classic" while reminders run, and the line that says why the switch stayed off. */
export const CLASSIC_REMINDER_WORDS = Object.freeze({
  title: 'Pause reminders?',
  question: 'Reminders update only while the new version is open. Pause them?',
  pause: 'Pause',
  pausing: 'Pausing…',
  keep: 'Keep them running',
  cancel: 'Cancel',
  pausedUnconfirmed: REMINDER_WORDS.pausedWaiting,
  offUnconfirmed: "Reminders are off here, but the server hasn't confirmed it yet.",
  whenOnline: "Turn this on again when you're online.",
  again: 'Try again in a moment.',
  storage: REMINDER_WORDS.pauseStorage,
  resumed: 'Reminders were resumed in another tab.',
});

let switchCount = 0;

function fail(what) {
  return new TypeError(`buildAbout: ${what}`);
}

const el = (doc, tag, className, text) => {
  const e = doc.createElement(tag);
  if (className !== '') e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** Is `reminders` what the switch needs of the engine: state, fresh, onChange, pause and turnOff? */
export function isAboutReminders(reminders) {
  return reminders !== null && typeof reminders === 'object' && ['state', 'fresh', 'onChange', 'pause', 'turnOff'].every((m) => typeof reminders[m] === 'function');
}

/**
 * The "Always open classic" switch: { element, line, dispose }. The checkbox follows the stored choice; `dispose()` ends the two `onChange` subscriptions.
 * Nothing is written here until the user changes it. `line` is the status under it (v1.8.2): empty unless the switch stayed off for the reminders' sake.
 */
function buildChoiceSwitch(doc, { local, signal, toast, reminders }) {
  const W = CLASSIC_REMINDER_WORDS;
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.id = `mp-about-classic-${++switchCount}`;
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-labelledby', `${input.id}-label`);
  input.setAttribute('aria-describedby', `${input.id}-hint`);
  const name = el(doc, 'b', '', ALWAYS_CLASSIC_TEXT);
  name.id = `${input.id}-label`;
  const hint = el(doc, 'small', '', ALWAYS_CLASSIC_HINT);
  hint.id = `${input.id}-hint`;
  const text = doc.createElement('span');
  text.append(name, hint);
  const label = el(doc, 'label', 'switch');
  label.append(text, input);

  /** Whether the stored choice is on: exactly '1' (anything else, a failed read included, is off). */
  function stored() {
    try {
      return local.get(KEYS.classic) === '1';
    } catch {
      return false;
    }
  }
  input.checked = stored();

  const line = el(doc, 'div', 'hint-line classic-note'); // a div: the block's `p` is its one sentence
  line.setAttribute('role', 'status');
  /** While the line says something: whether that is still true in a state of the engine. */
  let holds = null;
  /** The DELETE of a `leaving` press is under way. */
  let busy = false;

  function clear() {
    holds = null;
    line.textContent = '';
  }
  function recheck() {
    if (holds !== null && !holds(reminders.state())) clear();
  }
  function say(text, stillTrue) {
    holds = stillTrue;
    line.textContent = text;
    recheck(); // it may have stopped being true already: no change event would come
  }
  const cantSave = () => toast(doc, { text: ALWAYS_CLASSIC_FAILED, kind: 'error' });

  function write(on) {
    try {
      if (on) local.set(KEYS.classic, '1');
      else local.remove(KEYS.classic);
      input.checked = on;
    } catch {
      input.checked = !on;
      cantSave();
    }
  }

  /** After the server was asked: the mode is read again right before the write, and the choice is written only while this browser's reminders are silent. */
  function conclude(result) {
    const now = reminders.fresh();
    if (now.mode === 'locked' || (now.mode === 'paused' && result.status === 'ok')) {
      write(true);
      return;
    }
    if (now.mode === 'on') {
      say(W.resumed, (s) => s.mode === 'on');
      return;
    }
    if (now.mode === 'unknown') {
      cantSave();
      return;
    }
    const second = result.cause === 'offline' ? W.whenOnline : W.again;
    if (now.mode === 'paused') say(`${W.pausedUnconfirmed} ${second}`, (s) => s.mode === 'paused' && !s.quiet);
    else say(`${W.offUnconfirmed} ${second}`, (s) => s.mode === 'leaving');
  }

  async function pauseThenWrite(dialog) {
    dialog.setBusy(true);
    const button = dialog.element.querySelector('.primary-btn');
    if (button !== null) button.textContent = W.pausing;
    const result = await reminders.pause();
    dialog.close('asked');
    if (result.status === 'failed' && result.cause === 'storage') say(W.storage, () => true); // the flag was not written: nothing changed
    else conclude(result);
  }

  function askPause() {
    const dialog = openDialog(doc, {
      title: W.title,
      content: W.question,
      className: 'mp-confirm',
      actions: [
        { label: W.pause, value: 'pause', kind: 'primary', closes: false },
        { label: W.keep, value: 'keep' },
        { label: W.cancel, value: 'cancel' },
      ],
      initialFocus: 'cancel',
      onAction: (value, d) => pauseThenWrite(d),
    });
    dialog.result.then((value) => {
      if (value === 'keep') write(true);
    });
  }

  async function turnOffThenWrite() {
    busy = true;
    for (const name of ['aria-disabled', 'aria-busy']) input.setAttribute(name, 'true');
    const result = await reminders.turnOff();
    busy = false;
    for (const name of ['aria-disabled', 'aria-busy']) input.removeAttribute(name);
    conclude(result);
  }

  input.addEventListener('change', () => {
    const want = input.checked;
    if (busy) {
      input.checked = stored();
      return;
    }
    clear();
    if (!want) {
      write(false);
      return;
    }
    const now = reminders.fresh();
    if (now.mode === 'locked' || (now.mode === 'paused' && now.quiet)) {
      write(true);
      return;
    }
    input.checked = false;
    if (now.mode === 'unknown') cantSave();
    else if (now.mode === 'leaving') turnOffThenWrite();
    else askPause();
  });

  const offs = [];
  if (signal === undefined || !signal.aborted) {
    offs.push(local.onChange((e) => {
      if (e.key === null || e.key === KEYS.classic) input.checked = stored(); // another page changed it (null: the area was cleared)
    }), reminders.onChange(recheck));
  }
  const dispose = () => {
    for (const off of offs.splice(0)) off();
  };
  if (signal !== undefined) {
    if (signal.aborted) dispose();
    else signal.addEventListener('abort', dispose, { once: true });
  }
  return { element: label, line, dispose };
}

/** Is `updates` what About's update line needs: { state, onChange, reload, status, onStatus, store: { state, on } }? */
export function isAboutUpdates(updates) {
  const fns = (o, names) => o !== null && typeof o === 'object' && names.every((m) => typeof o[m] === 'function');
  return fns(updates, ['state', 'onChange', 'reload', 'status', 'onStatus']) && fns(updates.store, ['state', 'on']);
}

/** The update check's line and its Reload: a `div.about-update`, redrawn at each check, at the prompt's status and at the store's `state` until `signal` aborts. */
function buildUpdateLine(doc, { updates, signal }) {
  const line = el(doc, 'p', 'hint-line'); // not a live region: the prompt is what is read out
  const button = el(doc, 'button', 'small', UPDATE_WORDS.reload);
  button.type = 'button';
  // The steps of a Reload, for a screen reader: the line is not live, and the prompt, which is, is inert under the dialog. In the page from the start.
  const answer = el(doc, 'span', 'about-answer');
  answer.setAttribute('role', 'status');

  function draw() {
    const outdated = updates.store.state().outdated === true;
    const said = updates.status();
    const text = said === '' ? updateText(updates.state(), outdated) : said;
    if (line.textContent !== text) line.textContent = text;
    if (answer.textContent !== said) answer.textContent = said; // only a change is read out
    button.hidden = !outdated;
  }

  button.addEventListener('click', () => { updates.reload(); });
  draw();

  if (signal === undefined || !signal.aborted) {
    const offs = [updates.onChange(draw), updates.onStatus(draw), updates.store.on('state', draw)];
    signal?.addEventListener('abort', () => { for (const off of offs) off(); }, { once: true });
  }

  const element = el(doc, 'div', 'about-update');
  element.append(line, button, answer);
  return element;
}

/** The two texts: the minor's notes (when it has some) and ABOUT, or the one line saying they could not be loaded. Never rejects. */
async function loadTexts(doc, minor) {
  try {
    const wantsNotes = NOTES_MINORS.includes(minor);
    const [about, notes] = await Promise.all([fetchAbout(), wantsNotes ? fetchNotes(minor) : Promise.resolve(null)]);
    const texts = [];
    if (notes !== null) {
      const details = doc.createElement('details');
      details.className = 'whatsnew';
      details.open = true;
      details.append(el(doc, 'summary', '', `What's new in ${minor}`), renderProjectMarkdown(doc, notes, { headingOffset: 1, dropTitle: true }));
      texts.push(details);
    }
    texts.push(renderProjectMarkdown(doc, about, { headingOffset: 1, dropTitle: true }));
    return texts;
  } catch {
    return [el(doc, 'p', 'hint-line', ABOUT_FAILED_TEXT)];
  }
}

export async function buildAbout(doc, options) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (options === null || typeof options !== 'object') throw fail('options must be an object');
  const { version, mode, build, updates, local, reminders, onFeedback, signal } = options;
  const toast = options.toast ?? showToast;
  const place = options.place ?? (() => {});
  if (typeof version !== 'string') throw fail('version must be a string');
  const minor = minorOf(version); // a TypeError for a string that is not a version
  if (mode !== 'real' && mode !== 'preview') throw fail('mode must be real or preview');
  if (mode === 'real' && (local === null || typeof local !== 'object' || ['get', 'set', 'remove', 'onChange'].some((m) => typeof local[m] !== 'function'))) {
    throw fail('local must be the local adapter in real mode');
  }
  if (typeof build !== 'string') throw fail('build must be a string');
  if (mode === 'real' && !isAboutUpdates(updates)) throw fail('updates must be the update check in real mode');
  if (mode === 'real' && !isAboutReminders(reminders)) throw fail('reminders must be the reminders engine in real mode');
  if (mode === 'real' ? typeof onFeedback !== 'function' : onFeedback !== undefined && typeof onFeedback !== 'function') {
    throw fail('onFeedback must be a function in real mode');
  }
  if (signal !== undefined && (signal === null || typeof signal !== 'object' || typeof signal.addEventListener !== 'function')) throw fail('signal must be an AbortSignal');
  if (typeof toast !== 'function') throw fail('toast must be a function');
  if (typeof place !== 'function') throw fail('place must be a function');

  const root = el(doc, 'div', 'about');

  const head = el(doc, 'div', 'about-head');
  const logo = doc.createElement('img');
  logo.src = 'img/logo-140.png';
  logo.srcset = 'img/logo-140.png 2x, img/logo-280.png 4x';
  logo.alt = '';
  logo.width = 56;
  logo.height = 56;
  const who = doc.createElement('div');
  who.append(el(doc, 'b', '', 'Master Procrastinator'), ' ', el(doc, 'span', 'pill', `v${version}`), el(doc, 'p', 'hint-line', 'Runs in your browser · open source'),
    el(doc, 'p', 'hint-line', `Build ${build}`));
  if (mode === 'real') who.append(buildUpdateLine(doc, { updates, signal }));
  head.append(logo, who);
  root.append(head);

  if (mode === 'preview') root.append(el(doc, 'p', 'hint-line', ABOUT_PREVIEW_NOTE));
  // Only the two texts depend on the network: everything else is in the page before the first await.
  const slot = el(doc, 'div', 'about-texts');
  slot.hidden = true;
  root.append(slot);

  const classic = el(doc, 'div', 'classic');
  const link = el(doc, 'a', 'button-link', CLASSIC_LINK_TEXT);
  link.href = 'v1/';
  classic.append(el(doc, 'p', '', mode === 'real' ? CLASSIC_TEXT_REAL : CLASSIC_TEXT_PREVIEW));
  if (mode === 'real') {
    const choice = buildChoiceSwitch(doc, { local, signal, toast, reminders });
    classic.append(choice.element, choice.line);
  }
  classic.append(link);
  root.append(el(doc, 'h3', 'sec-title', 'Classic version'), classic);
  if (onFeedback !== undefined) {
    const send = el(doc, 'button', '', FEEDBACK_WORDS.title);
    send.type = 'button';
    send.addEventListener('click', () => { onFeedback(); });
    const row = el(doc, 'div', 'row-inline');
    row.append(send);
    root.append(row);
  }
  place(root);
  slot.replaceWith(...(await loadTexts(doc, minor)));
  return root;
}
