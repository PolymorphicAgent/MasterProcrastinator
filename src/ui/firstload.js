// The first-load dialogs of the new app (roadmap section 7 v1.3.3; the brief's item 16): About for a first-time visitor, "Welcome to the new look"
// for a returning user, What's new after an update. Real mode only, on a writable store only: `firstLoadPlan` (src/core/whatsnew.js) decides, this
// file shows and records. The dialogs take text; the two Markdown files (About, the notes) go through `project-md.js`.
//
//   const r = await runFirstLoad(document, { mode, store, local, version });   // a frozen { shown, why, saved }, never a rejection
//
// v1.3.8 (item 19): `options.previewCopy` is the page's preview copy (core/previewcopy.js; `null` in preview mode and when the page has none). Welcome awaits its
// `status()` before it opens and, when a copy is `present`, its body gains a fourth paragraph with two buttons in the text: "Export it" (`exportCopy()`, then the
// download) and "Delete it now" (the copy question of settings/data.js, stacked over Welcome; the copy is deleted only on its confirm). Closing Welcome never
// deletes anything. `dialogs` (`{ openDialog, confirmDialog }`), `toast` and `save` are the test seams of v1.3.7's L5 (the page passes none).
//
// `shown` is 'about', 'welcome', 'whatsnew' or null; `why` is the plan's reason, or 'unavailable' (a file could not be fetched: nothing is marked, it
// shows on a later load), 'busy' (a dialog or the menu was open when this one would open: nothing is marked) or 'error'; `saved` is whether the
// mark landed (written or already there), false when it did not, null when there was nothing to mark. v2 writes neither `noFirstVisit` nor
// `lastLoadedVersion` (classic's), and writes `mp.welcomed` and `mp.lastSeenVersion` only through the store's `tx.markSeen`, when a dialog closes.

import { KEYS } from '../core/schema.js';
import { firstLoadPlan } from '../core/whatsnew.js';
import { DATA_WORDS, copyDeleteOutcome, copyExportOutcome, exportGaps, exported, welcomeCopyText } from './data-model.js';
import { confirmDialog, openDialog, topDialog } from './dialogs.js';
import { saveFile } from './download.js';
import { fetchAbout, fetchNotes, renderProjectMarkdown } from './project-md.js';
import { askDeleteCopy } from './settings/data.js';
import { showToast } from './toasts.js';

const NO_FIRST_VISIT = 'noFirstVisit';

export const WELCOME_TEXT = Object.freeze({
  title: 'Welcome to the new look',
  first: 'Master Procrastinator has a new look. Your tasks, themes and settings are all here: this version uses the same data on this device.',
  second: 'It is still being built, so a few things you know from the classic version arrive over the next updates.',
  thirdBefore: 'The classic version stays at ',
  thirdLink: '/v1/',
  thirdAfter: ', and you can switch back any time.',
});

const result = (shown, why, saved) => Object.freeze({ shown, why, saved });

function throwLater(err) {
  setTimeout(() => {
    throw err;
  }, 0);
}

function readRaw(local, key) {
  try {
    const raw = local.get(key);
    return typeof raw === 'string' ? raw : null;
  } catch {
    return null; // a throwing read counts as absent
  }
}

const isWritable = (state) => state.phase === 'ready' && state.readOnly === null && state.pendingForeign === null;

/** Record that the dialog was seen: the store's `markSeen`, in the background (it waits for the lock without a deadline and shows no busy state). */
async function markSeen(store, mark) {
  const res = await store.run('seen', (tx) => tx.markSeen(mark), { kind: 'background', wait: 'background' });
  return res.status === 'written' || res.status === 'noop';
}

/** Make the body of a long Markdown dialog a region the keyboard can reach (Tab from the title: the cross, then the body). */
function makeScrollable(d) {
  d.body.tabIndex = 0;
  d.body.setAttribute('role', 'region');
  d.body.setAttribute('aria-labelledby', d.element.getAttribute('aria-labelledby'));
}

/**
 * The fourth paragraph of Welcome when the preview copy is present (item 19): its text, "Export it" and "Delete it now". The buttons are disabled while one
 * action runs (`aria-disabled`, clicks ignored). Failures say their sentence in the paragraph; a deletion says "The preview copy is deleted." and takes the
 * buttons away.
 */
function copyOffer(doc, env, status) {
  const { copy, dialogs, toast, save } = env;
  const p = doc.createElement('p');
  p.className = 'welcome-copy';
  p.tabIndex = -1;
  const text = doc.createElement('span');
  text.className = 'welcome-copy-text';
  text.setAttribute('role', 'status');
  text.textContent = welcomeCopyText(status.deleteAfter);
  const exportBtn = doc.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'ghost-btn small';
  exportBtn.textContent = DATA_WORDS.copyExportIt;
  const deleteBtn = doc.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'ghost-btn small danger-btn';
  deleteBtn.textContent = DATA_WORDS.copyDeleteIt;
  p.append(text, ' ', exportBtn, ' ', deleteBtn);

  let working = false;
  const buttons = [exportBtn, deleteBtn];
  const setWorking = (on) => {
    working = on;
    for (const b of buttons) {
      if (on) b.setAttribute('aria-disabled', 'true');
      else b.removeAttribute('aria-disabled');
    }
  };

  async function exportIt() {
    let res;
    try {
      res = await copy.exportCopy();
    } catch (err) {
      throwLater(err);
      res = { status: 'failed', cause: 'unavailable' };
    }
    if (res.status === 'ok') {
      save(doc, res.blob, res.name);
      toast(doc, { text: exported(res.name), kind: 'info' });
      const gaps = exportGaps({ unreadable: res.unreadable, skipped: res.skipped });
      if (gaps !== null) {
        dialogs.openDialog(doc, { title: gaps.title, content: [...gaps.paragraphs], actions: [{ label: DATA_WORDS.close, value: 'close', kind: 'primary' }], className: 'mp-gaps' });
      }
      return;
    }
    text.textContent = copyExportOutcome(res).text;
  }

  async function deleteIt() {
    let yes;
    try {
      yes = await askDeleteCopy(doc, dialogs);
    } catch (err) {
      throwLater(err);
      return;
    }
    if (yes !== true) return;
    text.textContent = DATA_WORDS.copyDeleting;
    let res;
    try {
      res = await copy.remove();
    } catch (err) {
      throwLater(err);
      res = { status: 'failed', cause: 'unavailable' };
    }
    const out = copyDeleteOutcome(res);
    text.textContent = out.text;
    if (res.status === 'deleted') {
      exportBtn.remove();
      deleteBtn.remove();
      p.focus();
    }
  }

  const wire = (btn, fn) => btn.addEventListener('click', () => {
    if (working) return;
    setWorking(true);
    fn().then(undefined, throwLater).then(() => setWorking(false));
  });
  wire(exportBtn, exportIt);
  wire(deleteBtn, deleteIt);
  return p;
}

function welcomeBody(doc, offer) {
  const p1 = doc.createElement('p');
  p1.textContent = WELCOME_TEXT.first;
  const p2 = doc.createElement('p');
  p2.textContent = WELCOME_TEXT.second;
  const p3 = doc.createElement('p');
  const link = doc.createElement('a');
  link.href = 'v1/';
  link.textContent = WELCOME_TEXT.thirdLink;
  p3.append(WELCOME_TEXT.thirdBefore, link, WELCOME_TEXT.thirdAfter);
  return offer === null ? [p1, p2, p3] : [p1, p2, p3, offer];
}

/**
 * What the dialog of `plan` needs before it can open: for Welcome the preview copy's offer paragraph or null (the copy's `status()` never rejects; a copy
 * that is not `present` offers nothing), the rendered Markdown for About and What's new. Rejects on a failed fetch.
 */
async function prepare(doc, plan, env) {
  if (plan.show === 'welcome') {
    if (env.copy === null) return null;
    let status;
    try {
      status = await env.copy.status();
    } catch (err) {
      throwLater(err);
      return null;
    }
    return status !== null && typeof status === 'object' && status.state === 'present' ? copyOffer(doc, env, status) : null;
  }
  if (plan.show === 'about') return renderProjectMarkdown(doc, await fetchAbout(), { headingOffset: 1, dropTitle: true });
  const texts = await Promise.all(plan.minors.map((m) => fetchNotes(m)));
  return texts.map((t) => renderProjectMarkdown(doc, t, { headingOffset: 2 }));
}

function open(doc, plan, prepared, env) {
  const base = { dismissible: true, initialFocus: 'title' };
  if (plan.show === 'about') {
    const d = env.dialogs.openDialog(doc, { ...base, title: 'About Master Procrastinator', className: 'mp-about', content: [prepared], actions: [{ label: 'Get started', value: 'start', kind: 'primary' }] });
    makeScrollable(d);
    return d;
  }
  if (plan.show === 'welcome') {
    return env.dialogs.openDialog(doc, { ...base, title: WELCOME_TEXT.title, className: 'mp-welcome', content: welcomeBody(doc, prepared), actions: [{ label: 'Get started', value: 'start', kind: 'primary' }] });
  }
  const d = env.dialogs.openDialog(doc, { ...base, title: "What's new", className: 'mp-whatsnew', content: prepared, actions: [{ label: 'Done', value: 'done', kind: 'primary' }] });
  makeScrollable(d);
  return d;
}

export async function runFirstLoad(doc, options) {
  try {
    if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw new TypeError('runFirstLoad: doc must be a document');
    if (options === null || typeof options !== 'object') throw new TypeError('runFirstLoad: options must be an object');
    const { mode, store, local, version, previewCopy = null, dialogs = { openDialog, confirmDialog }, toast = showToast, save = saveFile } = options;
    if (store === null || typeof store !== 'object' || typeof store.run !== 'function') throw new TypeError('runFirstLoad: store must be a store');
    if (local === null || typeof local !== 'object' || typeof local.get !== 'function') throw new TypeError('runFirstLoad: local must be an adapter');

    if (previewCopy !== null && (typeof previewCopy !== 'object' || ['status', 'remove', 'exportCopy'].some((n) => typeof previewCopy[n] !== 'function'))) {
      throw new TypeError('runFirstLoad: previewCopy must be a preview copy or null');
    }
    if (dialogs === null || typeof dialogs !== 'object' || typeof dialogs.openDialog !== 'function' || typeof dialogs.confirmDialog !== 'function') {
      throw new TypeError('runFirstLoad: dialogs must have openDialog and confirmDialog');
    }
    if (typeof toast !== 'function') throw new TypeError('runFirstLoad: toast must be a function');
    if (typeof save !== 'function') throw new TypeError('runFirstLoad: save must be a function');
    const env = { copy: previewCopy, dialogs, toast, save };

    const noFirstVisit = readRaw(local, NO_FIRST_VISIT);
    const welcomed = readRaw(local, KEYS.welcomed);
    const lastSeen = readRaw(local, KEYS.lastSeenVersion);
    const returning = (noFirstVisit !== null && noFirstVisit !== '') || store.tasks().views.length > 0;
    const plan = firstLoadPlan({ mode, writable: isWritable(store.state()), current: version, welcomed, lastSeen, returning });

    if (plan.show === null) {
      if (plan.mark === null) return result(null, plan.why, null);
      return result(null, plan.why, await markSeen(store, plan.mark));
    }

    let prepared;
    try {
      prepared = await prepare(doc, plan, env);
    } catch {
      return result(null, 'unavailable', null); // a file could not be fetched (or is not fit to show): nothing is marked, it comes back on a later load
    }
    // The user opened Settings or the menu while the files were loading: a modal over an open menu would leave the menu in the inert page.
    if (topDialog() !== null || doc.querySelector('.menu[role="menu"]') !== null) return result(null, 'busy', null);

    const d = open(doc, plan, prepared, env);
    await d.result; // the action, the cross and Esc all end here
    return result(plan.show, plan.why, await markSeen(store, plan.mark));
  } catch (err) {
    throwLater(err);
    return result(null, 'error', null);
  }
}
