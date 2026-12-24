// Settings > About (roadmap section 7 v1.3.3; the brief's item 15): the head row, "What's new in <minor>", the new app's About text and the
// link to the classic version. The two Markdown files are the project's own and go through `project-md.js`; every other text is `textContent`.
//
//   const content = await buildAbout(document, { version, mode, local, signal });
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
// It resolves with the panel's content (a `div.about`), or with a `p.hint-line` holding ABOUT_FAILED_TEXT when a fetch or a render fails (never a
// rejection). The headings: the dialog's title is the h2, the notes' and ABOUT's `##` are h3 (`headingOffset: 1`, their `#` title dropped), and
// "Classic version" is an h3, so no level is skipped.

import { KEYS } from '../../core/schema.js';
import { NOTES_MINORS, minorOf } from '../../core/whatsnew.js';
import { fetchAbout, fetchNotes, renderProjectMarkdown } from '../project-md.js';
import { showToast } from '../toasts.js';

export const ABOUT_FAILED_TEXT = "About couldn't be loaded. Reload the page to try again.";
export const ABOUT_PREVIEW_NOTE = 'This is the preview: it works on a copy of your tasks.';
export const CLASSIC_TEXT_REAL = 'The classic version stays at /v1/. Both versions use the same tasks on this device.';
export const CLASSIC_TEXT_PREVIEW = 'The classic version stays at /v1/ and shows your real tasks. This preview works on a copy of them, and its changes never reach them.';
export const CLASSIC_LINK_TEXT = 'Open classic version';
export const ALWAYS_CLASSIC_TEXT = 'Always open classic';
export const ALWAYS_CLASSIC_HINT = 'From your next visit, this browser opens the classic version. Its "Try the new version →" link turns this off.';
export const ALWAYS_CLASSIC_FAILED = "Couldn't save this choice. Your storage may be full.";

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

/**
 * The "Always open classic" switch: { element, dispose }. The checkbox follows the stored choice; `dispose()` ends the `onChange` subscription.
 * Nothing is written here until the user changes it.
 */
function buildChoiceSwitch(doc, { local, signal, toast }) {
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

  input.addEventListener('change', () => {
    const want = input.checked;
    try {
      if (want) local.set(KEYS.classic, '1');
      else local.remove(KEYS.classic);
    } catch {
      input.checked = !want;
      toast(doc, { text: ALWAYS_CLASSIC_FAILED, kind: 'error' });
    }
  });

  let off = null;
  if (signal === undefined || !signal.aborted) {
    off = local.onChange((e) => {
      if (e.key === null || e.key === KEYS.classic) input.checked = stored(); // another page changed it (null: the area was cleared)
    });
  }
  const dispose = () => {
    if (off !== null) off();
    off = null;
  };
  if (signal !== undefined) {
    if (signal.aborted) dispose();
    else signal.addEventListener('abort', dispose, { once: true });
  }
  return { element: label, dispose };
}

function failedContent(doc) {
  return el(doc, 'p', 'hint-line', ABOUT_FAILED_TEXT);
}

export async function buildAbout(doc, options) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (options === null || typeof options !== 'object') throw fail('options must be an object');
  const { version, mode, local, signal } = options;
  const toast = options.toast ?? showToast;
  if (typeof version !== 'string') throw fail('version must be a string');
  const minor = minorOf(version); // a TypeError for a string that is not a version
  if (mode !== 'real' && mode !== 'preview') throw fail('mode must be real or preview');
  if (mode === 'real' && (local === null || typeof local !== 'object' || ['get', 'set', 'remove', 'onChange'].some((m) => typeof local[m] !== 'function'))) {
    throw fail('local must be the local adapter in real mode');
  }
  if (signal !== undefined && (signal === null || typeof signal !== 'object' || typeof signal.addEventListener !== 'function')) throw fail('signal must be an AbortSignal');
  if (typeof toast !== 'function') throw fail('toast must be a function');

  try {
    const wantsNotes = NOTES_MINORS.includes(minor);
    const [about, notes] = await Promise.all([fetchAbout(), wantsNotes ? fetchNotes(minor) : Promise.resolve(null)]);

    const root = el(doc, 'div', 'about');

    const head = el(doc, 'div', 'about-head');
    const logo = doc.createElement('img');
    logo.src = 'img/logo-140.png';
    logo.srcset = 'img/logo-140.png 2x, img/logo-280.png 4x';
    logo.alt = '';
    logo.width = 56;
    logo.height = 56;
    const who = doc.createElement('div');
    who.append(el(doc, 'b', '', 'Master Procrastinator'), ' ', el(doc, 'span', 'pill', `v${version}`), el(doc, 'p', 'hint-line', 'Runs in your browser · open source'));
    head.append(logo, who);
    root.append(head);

    if (mode === 'preview') root.append(el(doc, 'p', 'hint-line', ABOUT_PREVIEW_NOTE));

    if (notes !== null) {
      const details = doc.createElement('details');
      details.className = 'whatsnew';
      details.open = true;
      details.append(el(doc, 'summary', '', `What's new in ${minor}`), renderProjectMarkdown(doc, notes, { headingOffset: 1, dropTitle: true }));
      root.append(details);
    }

    root.append(renderProjectMarkdown(doc, about, { headingOffset: 1, dropTitle: true }));

    const classic = el(doc, 'div', 'classic');
    const link = el(doc, 'a', 'button-link', CLASSIC_LINK_TEXT);
    link.href = 'v1/';
    classic.append(el(doc, 'p', '', mode === 'real' ? CLASSIC_TEXT_REAL : CLASSIC_TEXT_PREVIEW));
    if (mode === 'real') classic.append(buildChoiceSwitch(doc, { local, signal, toast }).element);
    classic.append(link);
    root.append(el(doc, 'h3', 'sec-title', 'Classic version'), classic);
    return root;
  } catch {
    return failedContent(doc);
  }
}
