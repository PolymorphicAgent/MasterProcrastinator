// Settings > About (roadmap section 7 v1.3.3; the brief's item 15): the head row, "What's new in <minor>", the new app's About text and the
// link to the classic version. The two Markdown files are the project's own and go through `project-md.js`; every other text is `textContent`.
//
//   const content = await buildAbout(document, { version, mode });
//
// It resolves with the panel's content (a `div.about`), or with a `p.hint-line` holding ABOUT_FAILED_TEXT when a fetch or a render fails (never a
// rejection). The headings: the dialog's title is the h2, the notes' and ABOUT's `##` are h3 (`headingOffset: 1`, their `#` title dropped), and
// "Classic version" is an h3, so no level is skipped.

import { NOTES_MINORS, minorOf } from '../../core/whatsnew.js';
import { fetchAbout, fetchNotes, renderProjectMarkdown } from '../project-md.js';

export const ABOUT_FAILED_TEXT = "About couldn't be loaded. Reload the page to try again.";
export const ABOUT_PREVIEW_NOTE = 'This is the preview: it works on a copy of your tasks.';
export const CLASSIC_TEXT_REAL = 'The classic version stays at /v1/. Both versions use the same tasks on this device.';
export const CLASSIC_TEXT_PREVIEW = 'The classic version stays at /v1/ and shows your real tasks. This preview works on a copy of them, and its changes never reach them.';
export const CLASSIC_LINK_TEXT = 'Open classic version';

function fail(what) {
  return new TypeError(`buildAbout: ${what}`);
}

const el = (doc, tag, className, text) => {
  const e = doc.createElement(tag);
  if (className !== '') e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

function failedContent(doc) {
  return el(doc, 'p', 'hint-line', ABOUT_FAILED_TEXT);
}

export async function buildAbout(doc, options) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (options === null || typeof options !== 'object') throw fail('options must be an object');
  const { version, mode } = options;
  if (typeof version !== 'string') throw fail('version must be a string');
  const minor = minorOf(version); // a TypeError for a string that is not a version
  if (mode !== 'real' && mode !== 'preview') throw fail('mode must be real or preview');

  try {
    const wantsNotes = NOTES_MINORS.includes(minor);
    const [about, notes] = await Promise.all([fetchAbout(), wantsNotes ? fetchNotes(minor) : Promise.resolve(null)]);

    const root = el(doc, 'div', 'about');

    const head = el(doc, 'div', 'about-head');
    const logo = doc.createElement('img');
    logo.src = 'img/1920.png';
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
    classic.append(el(doc, 'p', '', mode === 'real' ? CLASSIC_TEXT_REAL : CLASSIC_TEXT_PREVIEW), link);
    root.append(el(doc, 'h3', 'sec-title', 'Classic version'), classic);
    return root;
  } catch {
    return failedContent(doc);
  }
}
