// tests/unit/ui-feedback.test.js (v1.9.0, item 3; v1.9.1, item 5): src/ui/dialog-feedback.js in Node, over the small fake document (tests/helpers/fake-ui-dom.js,
// live mode) with the real src/ui/dialogs.js. The real keyboard, clipboard, download and request are the browser's: tests/e2e/app/feedback.spec.js and
// feedback-send.spec.js. The send is the test's (the `send` seam); its request is judged in net-feedback-send.test.js. Time is the test's: performance.now() and
// setTimeout are faked in the Send tests. The form in Settings' Feedback tab (v2.0.0) is the last but one block; the others open the form's own dialog, which a
// page without Settings gets.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the text given to `copy` or `save` built before
// the last input; the copy awaited after the click's step; the details taken at each draw; the draft kept after a copy of the same text, or dropped after a copy
// and one more letter; Start over leaving a field; `open` while open building a second form; the prefill added twice, or behind the draft; no focus to `back`,
// or the footer focused over a dialog below; ticking not opening the preview; a check left out; the argument checks dropped. v1.9.1: the report built after the
// wait, or the details read again at the press; no wait to 3.2 s; no busy dialog; a closed form after a failure or after a text changed under way; the draft
// left after a sent report; no 30 seconds, or a failure starting them; the hidden field's text passed on; a `why` with another line. v2.0.0 (the tab): a Close
// button in the tab; a second form beside the tab's; `hide` keeping nothing; no `setBusy`, or the tab's buttons pressable while busy; a sent form not renewed (old
// details, the old age, the draft left); the focus moved at a close when nothing asked for the form, or not to `back` after a message.

import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { FakeEl, createFakeUiDom } from '../helpers/fake-ui-dom.js';
import { FEEDBACK_WORDS, createFeedback } from '../../src/ui/dialog-feedback.js';
import { openDialog } from '../../src/ui/dialogs.js';
import { createErrorLog, reportName, textOf } from '../../src/net/feedback.js';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BUILD = '0123456789abcdef';
const ORIGIN = 'http://app.test';

const settle = () => new Promise((r) => setImmediate(r));

const opened = [];
afterEach(async () => {
  // a test that left a dialog open closes it: dialogs.js keeps a stack of open dialogs for the whole process
  for (const w of opened.splice(0)) for (const d of w.dialogs().reverse()) d.fire('cancel');
  await settle();
});

/** An element that dialogs.js takes as an opener, in the page. */
function control(w, id = '') {
  const b = w.doc.createElement('button');
  b.id = id;
  b.matches = (selector) => selector !== ':disabled';
  w.doc.body.append(b);
  return b;
}

/** A page with the footer's button, a feedback form over it and the seams' records. `copyResult` and `sendResult` are what `copy` and `send` return. */
function world({ copyResult = () => Promise.resolve(), sendResult = async () => ({ sent: true }), errors, seams = true } = {}) {
  const w = createFakeUiDom({ live: true });
  Object.assign(w.doc.defaultView, { Node: FakeEl, innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1.25, navigator: { userAgent: UA } });
  const footer = control(w, 'feedback-button');
  const log = errors ?? createErrorLog({ origin: ORIGIN, now: () => new Date(2026, 11, 27, 9, 5, 7).getTime() });
  const calls = { copy: [], save: [], toast: [], send: [] };
  const options = { version: '1.9.0', build: BUILD, errors: log, toast: (doc, o) => calls.toast.push(o) };
  if (seams) {
    options.copy = (text) => { calls.copy.push(text); return copyResult(); };
    options.save = (doc, text, name) => calls.save.push({ text, name });
    options.send = (report, envelope) => { calls.send.push({ report, envelope }); return sendResult(); };
  }
  const feedback = createFeedback(w.doc, options);
  opened.push(w);
  return { w, footer, log, calls, feedback };
}

/** The parts of the open form. */
function form(t) {
  const dialog = t.w.dialogs().find((d) => d.className.includes('mp-feedback'));
  assert.ok(dialog !== undefined, 'the form is open');
  const [text, steps] = dialog.byTag('textarea');
  const inputs = dialog.byTag('input');
  const email = inputs.find((i) => i.type === 'email');
  const tick = inputs.find((i) => i.type === 'checkbox');
  const [preview] = dialog.byTag('pre');
  const button = (label) => dialog.byTag('button').find((b) => b.textContent === label);
  const type = (field, value) => { field.value = value; field.fire('input'); };
  const press = (label) => { button(label).click(); };
  const tickBox = (on) => { tick.checked = on; tick.fire('change'); };
  const close = async () => { press(FEEDBACK_WORDS.close); await settle(); };
  const captions = dialog.byClass('field').map((l) => l.children[0].textContent);
  const error = dialog.byClass('fb-error')[0];
  const status = dialog.byClass('fb-status')[0];
  const hidden = dialog.byClass('fb-hp')[0];
  const action = (label) => dialog.byClass('dlg-actions')[0].byTag('button').find((b) => b.textContent === label);
  const note = dialog.byClass('fb-restored')[0];
  return { dialog, text, steps, email, tick, preview, button, type, press, tickBox, close, captions, error, note, status, hidden, action };
}

const open = (t, request) => { t.feedback.open(request); return form(t); };

const invalid = (f, field, message) => {
  assert.equal(f.error.hidden, false);
  assert.equal(f.error.textContent, message);
  assert.equal(field.getAttribute('aria-invalid'), 'true');
  assert.equal(field.getAttribute('aria-describedby'), f.error.id);
  assert.equal(f.dialog.ownerDocument.activeElement, field);
};

const noError = (f) => {
  assert.equal(f.error.hidden, true);
  assert.equal(f.error.textContent, '');
  for (const field of [f.text, f.email]) {
    assert.equal(field.getAttribute('aria-invalid'), null);
    assert.equal(field.getAttribute('aria-describedby'), null);
  }
};

describe('the form', () => {
  test('its sentences are the brief\'s, in one frozen object', () => {
    const W = FEEDBACK_WORDS;
    assert.ok(Object.isFrozen(W));
    assert.deepEqual([W.title, W.problem, W.idea, W.textProblem, W.textIdea, W.steps, W.email, W.details], ['Send feedback', 'Problem', 'Idea', 'What happened?',
      "What's your idea?", 'Steps to make it happen (optional)', 'Your email (optional, only to reply)', 'Include technical details']);
    assert.equal(W.detailsHint, "The app's version and build, your browser and system, the window's size and the last 5 errors.");
    // Changes on purpose in v1.9.1 (item 5): the hints say what Send does.
    assert.equal(W.privacy, "A report holds what you type, your email if you add one, and technical details only if you tick the box. The app doesn't add your tasks, but a word from one can turn up in an error message, so read the report before you send it or pass it on.");
    assert.equal(W.nothingSent, 'Send passes two things to the site\'s owner: the report, as "Show the report" shows it, and how many seconds this form was open. The report is kept on the owner\'s server for up to a year (30 days once handled), and the owner\'s alert names only its kind. Your network address is used only in memory, to limit abuse, and never stored.');
    assert.deepEqual([W.needProblem, W.needIdea, W.badEmail, W.copied, W.copyFailed, W.downloaded('a.txt')], ['Write what happened first.', 'Write your idea first.',
      'Check the email address, or leave it empty.', 'Report copied.', "The report couldn't be copied here. Download it instead.", 'Downloaded a.txt']);
    assert.deepEqual([W.restored, W.startOver, W.appShowed('x'), W.doing], ['Your unfinished report is back.', 'Start over', 'The app showed: “x”', 'What I was doing: ']);
    assert.equal(W.report, 'Report this');
  });

  test('Send\'s sentences (v1.9.1)', () => {
    const W = FEEDBACK_WORDS;
    assert.deepEqual([W.send, W.sending, W.sent], ['Send', 'Sending…', 'Report sent. Thank you!']);
    assert.deepEqual([W.justSent(30), W.justSent(1)], ['You just sent a report. Wait 30 seconds.', 'You just sent a report. Wait 1 second.']);
    assert.equal(W.tooMany('10 minutes'), 'Too many reports from your network. Try again in 10 minutes, or copy the report or download it.');
    assert.ok(Object.isFrozen(W.notSent));
    assert.deepEqual({ ...W.notSent }, {
      off: "This site doesn't take reports. Copy the report or download it instead.",
      undelivered: "The report couldn't be delivered. Try again later, or copy it or download it.",
      unsure: "It isn't certain that the report arrived. Try again later, or copy it or download it.",
      refused: "The server didn't accept the report. Copy it or download it instead.",
      offline: "You're offline. Send it later, or copy the report or download it.",
    });
  });

  test('F3\'s order, no form element, every button type="button", the limits, the focus in the text', () => {
    const t = world();
    const f = open(t);
    assert.equal(f.dialog.byTag('h2')[0].textContent, 'Send feedback');
    assert.equal(f.dialog.byTag('form').length, 0);
    for (const b of f.dialog.byTag('button')) assert.equal(b.type, 'button', b.textContent);
    const group = f.dialog.byClass('seg')[0];
    assert.deepEqual([group.getAttribute('role'), group.getAttribute('aria-label')], ['group', 'Kind']);
    assert.deepEqual(group.children.map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['Problem', 'true'], ['Idea', 'false']]);
    assert.deepEqual(f.captions, ['What happened?', 'Steps to make it happen (optional)', 'Your email (optional, only to reply)']);
    assert.deepEqual([f.text.getAttribute('maxlength'), f.steps.getAttribute('maxlength'), f.email.getAttribute('maxlength')], ['5000', '3000', '200']);
    assert.equal(f.text.getAttribute('required'), '');
    assert.deepEqual([f.email.type, f.email.getAttribute('autocomplete')], ['email', 'email']);
    assert.equal(f.tick.checked, false);
    assert.equal(f.tick.getAttribute('aria-describedby'), f.dialog.byClass('hint-line')[0].id);
    assert.equal(f.dialog.byClass('hint-line')[0].textContent, FEEDBACK_WORDS.detailsHint);
    assert.equal(f.preview.hidden, true);
    assert.deepEqual([f.preview.getAttribute('role'), f.preview.getAttribute('aria-label'), f.preview.tabIndex], ['region', 'The report', 0]);
    const toggle = f.button('Show the report');
    assert.deepEqual([toggle.getAttribute('aria-expanded'), toggle.getAttribute('aria-controls')], ['false', f.preview.id]);
    assert.deepEqual(f.dialog.byClass('hint-line').slice(1).map((p) => p.textContent), [FEEDBACK_WORDS.privacy, FEEDBACK_WORDS.nothingSent]);
    // Changes on purpose in v1.9.1 (item 5): Send is the fourth button, and the primary one.
    assert.deepEqual(f.dialog.byClass('dlg-actions')[0].byTag('button').map((b) => [b.textContent, b.className]), [['Close', ''], ['Download', ''], ['Copy report', ''], ['Send', 'primary-btn']]);
    assert.deepEqual([f.status.getAttribute('role'), f.status.textContent, f.status.hidden], ['status', '', false]);
    assert.deepEqual([f.hidden.type, f.hidden.value, ...['name', 'tabindex', 'autocomplete', 'aria-hidden'].map((a) => f.hidden.getAttribute(a))], ['text', '', 'website', '-1', 'off', 'true']);
    assert.equal(f.error.getAttribute('role'), 'alert');
    assert.equal(f.note.hidden, true);
    assert.equal(t.w.doc.activeElement, f.text);
    noError(f);
  });

  test('Show the report opens and closes the preview; it is drawn again at every change, as text', () => {
    const t = world();
    const f = open(t);
    const toggle = f.button('Show the report');
    toggle.click();
    assert.equal(f.preview.hidden, false);
    assert.deepEqual([toggle.textContent, toggle.getAttribute('aria-expanded')], ['Hide the report', 'true']);
    assert.match(f.preview.textContent, /\(nothing written\)/);
    f.type(f.text, '<b>broke</b>');
    assert.match(f.preview.textContent, /What happened:\n<b>broke<\/b>/);
    assert.equal(f.preview.children.length, 0);
    f.type(f.steps, 'press it');
    assert.match(f.preview.textContent, /Steps:\npress it/);
    f.type(f.email, 'me@example.test');
    assert.match(f.preview.textContent, /Email: me@example\.test/);
    toggle.click();
    assert.equal(f.preview.hidden, true);
    assert.deepEqual([toggle.textContent, toggle.getAttribute('aria-expanded')], ['Show the report', 'false']);
  });

  test('ticking opens the preview and adds the details; unticking takes them out', () => {
    const t = world();
    const f = open(t);
    f.type(f.text, 'broke');
    f.tickBox(true);
    assert.equal(f.preview.hidden, false);
    assert.match(f.preview.textContent, /Technical details:\nBuild: 1\.9\.0 \(0123456789abcdef\)\nBrowser: Chrome 131\nSystem: Linux\nWindow: 1440×900 at 1\.25×\nRecent uncaught errors: none$/);
    f.tickBox(false);
    assert.doesNotMatch(f.preview.textContent, /Technical details/);
  });

  test('an idea hides the steps and keeps what was typed there; a problem brings them back', () => {
    const t = world();
    const f = open(t);
    f.button('Show the report').click();
    f.type(f.steps, 'click twice');
    f.type(f.text, 'a thought');
    f.press('Idea');
    assert.equal(f.steps.parent.hidden, true);
    assert.deepEqual(f.dialog.byClass('seg')[0].children.map((b) => b.getAttribute('aria-pressed')), ['false', 'true']);
    assert.equal(f.dialog.byClass('field')[0].children[0].textContent, "What's your idea?");
    assert.match(f.preview.textContent, /feedback: an idea\n\nThe idea:\na thought/);
    assert.doesNotMatch(f.preview.textContent, /Steps/);
    f.press('Problem');
    assert.equal(f.steps.parent.hidden, false);
    assert.equal(f.steps.value, 'click twice');
    assert.match(f.preview.textContent, /Steps:\nclick twice/);
  });
});

describe('the checks', () => {
  test('no text, and an address that is none, are refused before anything is taken; the next input clears the line', async () => {
    const t = world();
    const f = open(t);
    for (const [label, seam] of [['Copy report', 'copy'], ['Download', 'save'], ['Send', 'send']]) {
      f.type(f.text, '  \n ');
      f.press(label);
      invalid(f, f.text, 'Write what happened first.');
      assert.equal(t.calls[seam].length, 0);
      f.type(f.text, 'broke');
      noError(f);
      f.type(f.email, 'not an address');
      f.press(label);
      invalid(f, f.email, 'Check the email address, or leave it empty.');
      assert.equal(t.calls[seam].length, 0);
      f.type(f.email, '');
      noError(f);
    }
    await settle();
    assert.equal(t.calls.toast.length, 0);
    f.press('Idea');
    f.type(f.text, '');
    f.press('Copy report');
    invalid(f, f.text, 'Write your idea first.');
    f.type(f.steps, 'x');
    noError(f);
  });
});

describe('the refusal line', () => {
  test('it stands under the field it is about and is scrolled into view; a failed copy puts it back under the email', async () => {
    const t = world({ copyResult: () => Promise.reject(new Error('no')) });
    const f = open(t);
    const [textLabel, , emailLabel] = f.dialog.byClass('field');
    const after = (el) => el.parent.nodes[el.parent.nodes.indexOf(el) + 1];
    const scrolled = () => t.w.scrolls.at(-1);
    f.press('Copy report');
    assert.equal(after(textLabel), f.error, 'under the text');
    assert.deepEqual(scrolled(), ['scrollIntoView', f.error, { block: 'nearest' }]);
    f.type(f.text, 'broke');
    f.type(f.email, 'nope@');
    f.press('Download');
    assert.equal(after(emailLabel), f.error, 'under the email');
    f.type(f.email, '');
    f.type(f.text, '');
    f.press('Download');
    assert.equal(after(textLabel), f.error);
    f.type(f.text, 'broke');
    f.press('Copy report');
    await settle();
    assert.equal(f.error.textContent, FEEDBACK_WORDS.copyFailed);
    assert.equal(after(emailLabel), f.error, 'a failed copy is about no field');
    assert.deepEqual(scrolled(), ['scrollIntoView', f.error, { block: 'nearest' }]);
  });
});

describe('Copy and Download', () => {
  test('both take the report\'s text as it stands at the press, the preview open or not; copy is called in the click\'s own step', async () => {
    const t = world();
    const f = open(t);
    f.type(f.text, 'brok');
    f.button('Show the report').click();
    f.type(f.text, 'broke');
    f.press('Copy report');
    assert.equal(t.calls.copy.length, 1, 'called before anything is awaited');
    assert.equal(t.calls.copy[0], f.preview.textContent);
    assert.match(t.calls.copy[0], /\nbroke\n/);
    await settle();
    assert.deepEqual(t.calls.toast, [{ text: 'Report copied.' }]);
    f.button('Hide the report').click();
    f.type(f.text, 'broke again');
    f.press('Download');
    assert.equal(t.calls.save.length, 1);
    assert.equal(t.calls.save[0].text, f.preview.textContent);
    assert.match(t.calls.save[0].text, /broke again/);
    assert.equal(t.calls.save[0].name, reportName(Date.now()));
    assert.deepEqual(t.calls.toast.at(-1), { text: `Downloaded ${t.calls.save[0].name}` });
    assert.equal(t.w.dialogs().length, 1, 'the form stays open after both');
  });

  test('a field changed without an input event is still in the text, and the preview is drawn from it', () => {
    const t = world();
    const f = open(t);
    f.type(f.text, 'one');
    f.text.value = 'two';
    f.press('Copy report');
    assert.match(t.calls.copy[0], /\ntwo\n/);
    assert.equal(t.calls.copy[0], f.preview.textContent);
  });

  test('a refused copy and a missing one say so in the alert line; the form stays and nothing toasts', async () => {
    for (const copyResult of [() => Promise.reject(new Error('NotAllowedError')), () => { throw new TypeError('no writeText'); }]) {
      const t = world({ copyResult });
      const f = open(t);
      f.type(f.text, 'broke');
      f.press('Copy report');
      await settle();
      assert.equal(f.error.hidden, false);
      assert.equal(f.error.textContent, "The report couldn't be copied here. Download it instead.");
      assert.equal(t.calls.toast.length, 0);
      assert.equal(t.w.dialogs().length, 1);
      f.press('Download');
      assert.equal(t.calls.save.length, 1);
      t.w.dialogs()[0].fire('cancel');
      await settle();
    }
  });

  test('without the seam, copy is the browser\'s writeText, and its absence is the same sentence', async () => {
    const t = world({ seams: false });
    const written = [];
    t.w.doc.defaultView.navigator.clipboard = { writeText: async (text) => { written.push(text); } };
    const f = open(t);
    f.type(f.text, 'broke');
    f.press('Copy report');
    await settle();
    assert.equal(written.length, 1);
    assert.match(written[0], /broke/);
    delete t.w.doc.defaultView.navigator.clipboard;
    f.press('Copy report');
    await settle();
    assert.equal(f.error.textContent, FEEDBACK_WORDS.copyFailed);
  });
});

describe('Send (v1.9.1)', () => {
  /** The test's clock for `performance.now()`, and faked timers: `pass(ms)` moves both and lets what is due run. */
  function clocked(t) {
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    return {
      pass: async (ms) => {
        now += ms;
        t.mock.timers.tick(ms);
        await settle();
      },
    };
  }

  /** A `send` that waits until the test answers it. */
  function held() {
    let answer;
    const promise = new Promise((resolve) => { answer = resolve; });
    return { sendResult: () => promise, answer: async (value) => { answer(value); await settle(); } };
  }

  /** While it sends, Send is aria-disabled (the dialog itself is not marked busy: see the status line's test). */
  const busy = (f) => f.action('Send').getAttribute('aria-disabled') === 'true';

  test('the Sending… line has its words outside any busy element, so that a screen reader may say them', async (t) => {
    const clock = clocked(t);
    const h = held();
    const w = world(h);
    const f = open(w);
    f.type(f.text, 'broke');
    await clock.pass(5000);
    f.press('Send');
    assert.equal(f.status.textContent, 'Sending…');
    for (let e = f.status; e; e = e.parent) assert.notEqual(e.getAttribute?.('aria-busy'), 'true', `no busy ancestor: ${e.tagName}`);
    await h.answer({ sent: true });
  });

  test('Problem, Idea and Start over wait while it is under way: the sent report does not stay as an unfinished one', async (t) => {
    const clock = clocked(t);
    const h = held();
    const w = world(h);
    let f = open(w);
    f.type(f.text, 'sent once');
    await f.close(); // reopened: the draft is back, with Start over
    f = open(w);
    await clock.pass(5000);
    f.press('Send');
    const waiting = () => ['Problem', 'Idea', 'Start over'].map((label) => f.button(label).getAttribute('aria-disabled'));
    assert.deepEqual(waiting(), ['true', 'true', 'true']);
    f.press('Idea');
    f.press('Start over');
    assert.deepEqual([f.button('Idea').getAttribute('aria-pressed'), f.text.value], ['false', 'sent once']);
    await h.answer({ sent: true });
    assert.equal(w.w.dialogs().length, 0, 'the form closes');
    f = open(w);
    assert.deepEqual([f.text.value, f.note.hidden], ['', true]);
  });

  test('after a send that failed, Problem, Idea and Start over work again', async (t) => {
    const clock = clocked(t);
    const w = world({ sendResult: async () => ({ sent: false, why: 'unsure', wait: 0 }) });
    const f = open(w);
    f.type(f.text, 'broke');
    await clock.pass(5000);
    f.press('Send');
    await settle();
    for (const label of ['Problem', 'Idea', 'Start over']) assert.equal(f.button(label).getAttribute('aria-disabled'), null, label);
    f.press('Idea');
    assert.equal(f.button('Idea').getAttribute('aria-pressed'), 'true');
  });

  test('the report sent is the preview\'s at the press: the details as taken when the form opened, what is typed after the press left out', async (t) => {
    const clock = clocked(t);
    const w = world();
    const f = open(w);
    f.type(f.text, 'broke');
    f.type(f.steps, 'press it');
    f.type(f.email, 'me@example.test');
    f.tickBox(true);
    w.w.doc.defaultView.innerWidth = 320; // the details were taken at the opening
    const shown = f.preview.textContent;
    f.press('Send');
    f.type(f.text, 'typed after the press');
    await clock.pass(3200);
    assert.equal(w.calls.send.length, 1);
    const { report } = w.calls.send[0];
    assert.equal(textOf(report), shown);
    assert.equal(report.details.window, '1440×900 at 1.25×');
    assert.deepEqual(Object.keys(report), ['kind', 'text', 'steps', 'email', 'details']);
  });

  test('without the box, no details go', async (t) => {
    const clock = clocked(t);
    const w = world();
    const f = open(w);
    f.type(f.text, 'broke');
    f.press('Send');
    await clock.pass(3200);
    assert.equal(w.calls.send[0].report.details, null);
  });

  test('a form younger than 3.2 s waits for that moment, then sends how long it was open', async (t) => {
    const clock = clocked(t);
    const w = world();
    const f = open(w);
    f.type(f.text, 'broke');
    await clock.pass(500);
    f.press('Send');
    assert.equal(busy(f), true);
    assert.equal(f.status.textContent, 'Sending…');
    await clock.pass(2699);
    assert.equal(w.calls.send.length, 0, 'not before 3.2 s');
    await clock.pass(1);
    assert.equal(w.calls.send.length, 1);
    assert.deepEqual(w.calls.send[0].envelope, { website: '', elapsed: 3.2 });
  });

  test('an older form sends at once; `elapsed` is to a tenth of a second', async (t) => {
    const clock = clocked(t);
    const w = world();
    const f = open(w);
    f.type(f.text, 'broke');
    await clock.pass(12_345);
    f.press('Send');
    assert.equal(w.calls.send.length, 1, 'called in the click\'s own step');
    assert.equal(w.calls.send[0].envelope.elapsed, 12.3);
  });

  test('while it is under way: busy, Sending…, and Close, ✕, Esc, a second press, Copy and Download do nothing', async (t) => {
    const clock = clocked(t);
    const h = held();
    const w = world(h);
    const f = open(w);
    f.type(f.text, 'broke');
    await clock.pass(5000);
    f.press('Send');
    assert.equal(busy(f), true);
    assert.equal(f.status.textContent, 'Sending…');
    for (const label of ['Close', 'Download', 'Copy report', 'Send']) f.action(label).click();
    f.dialog.byTag('button').find((b) => b.getAttribute('aria-label') === 'Close').click();
    f.dialog.fire('cancel');
    await settle();
    assert.equal(w.w.dialogs().length, 1, 'the form is open');
    assert.deepEqual([w.calls.send.length, w.calls.copy.length, w.calls.save.length], [1, 0, 0]);
    await h.answer({ sent: false, why: 'unsure', wait: 0 });
    assert.equal(busy(f), false);
    assert.equal(f.status.textContent, '');
    assert.equal(f.action('Close').getAttribute('aria-disabled'), null);
  });

  test('sent: the form closes, the focus goes back, the toast, and no draft', async (t) => {
    const clock = clocked(t);
    const w = world();
    const opener = control(w.w);
    opener.focus();
    const f = open(w);
    f.press('Idea');
    f.type(f.text, 'a thought');
    f.type(f.email, 'me@example.test');
    await clock.pass(5000);
    f.press('Send');
    await settle();
    assert.equal(w.w.dialogs().length, 0);
    assert.equal(w.feedback.isOpen(), false);
    assert.equal(w.w.doc.activeElement, opener);
    assert.deepEqual(w.calls.toast, [{ text: 'Report sent. Thank you!' }]);
    const g = open(w);
    assert.deepEqual([g.text.value, g.email.value, g.note.hidden], ['', '', true]);
  });

  test('not sent: the form stays with everything in it, the line says why under the email, Copy works, nothing is sent again, and the draft stays', async (t) => {
    const clock = clocked(t);
    const rows = [
      [{ why: 'off' }, FEEDBACK_WORDS.notSent.off],
      [{ why: 'limit', wait: 600 }, FEEDBACK_WORDS.tooMany('10 minutes')],
      [{ why: 'limit', wait: 7200 }, FEEDBACK_WORDS.tooMany('2 hours')],
      [{ why: 'undelivered' }, FEEDBACK_WORDS.notSent.undelivered],
      [{ why: 'unsure' }, FEEDBACK_WORDS.notSent.unsure],
      [{ why: 'refused' }, FEEDBACK_WORDS.notSent.refused],
      [{ why: 'offline' }, FEEDBACK_WORDS.notSent.offline],
    ];
    for (const [answer, line] of rows) {
      const w = world({ sendResult: async () => ({ sent: false, wait: 0, ...answer }) });
      let f = open(w);
      f.type(f.text, 'broke');
      f.type(f.steps, 'press it');
      await clock.pass(5000);
      f.press('Send');
      await settle();
      assert.equal(w.w.dialogs().length, 1, line);
      assert.equal(f.error.hidden, false, line);
      assert.equal(f.error.textContent, line);
      const emailLabel = f.dialog.byClass('field')[2];
      assert.equal(emailLabel.parent.nodes[emailLabel.parent.nodes.indexOf(emailLabel) + 1], f.error, 'about no field: under the last one');
      assert.deepEqual([f.text.value, f.steps.value, f.status.textContent, busy(f)], ['broke', 'press it', '', false], line);
      assert.equal(f.text.getAttribute('aria-invalid'), null);
      assert.equal(w.calls.toast.length, 0, line);
      await clock.pass(60_000);
      assert.equal(w.calls.send.length, 1, `${line}: never sent again by itself`);
      f.press('Copy report');
      await settle();
      assert.equal(w.calls.copy.length, 1, line);
      assert.equal(f.error.hidden, true, 'the line goes');
      f.type(f.text, 'broke!');
      await f.close();
      f = open(w);
      assert.equal(f.text.value, 'broke!', `${line}: the draft`);
      f.dialog.fire('cancel');
      await settle();
    }
  });

  test('a failed send is not a taking: closed as it was sent, with nothing copied or changed, it is the draft', async (t) => {
    const clock = clocked(t);
    const w = world({ sendResult: async () => ({ sent: false, why: 'undelivered', wait: 0 }) });
    let f = open(w);
    f.type(f.text, 'broke');
    f.type(f.steps, 'press it');
    await clock.pass(5000);
    f.press('Send');
    await settle();
    await f.close();
    f = open(w);
    assert.deepEqual([f.text.value, f.steps.value, f.note.hidden], ['broke', 'press it', false]);
  });

  test('a text changed while it was under way: the form stays with it, the toast comes, and it is the draft', async (t) => {
    const clock = clocked(t);
    for (const change of [(w, f) => f.type(f.text, 'broke and more'), (w) => w.feedback.open({ shown: 'That item is gone.' })]) {
      const h = held();
      const w = world(h);
      let f = open(w);
      f.type(f.text, 'broke');
      await clock.pass(5000);
      f.press('Send');
      change(w, f);
      const changed = f.text.value;
      await h.answer({ sent: true });
      assert.equal(w.w.dialogs().length, 1);
      assert.equal(f.text.value, changed);
      assert.equal(busy(f), false);
      assert.deepEqual(w.calls.toast, [{ text: 'Report sent. Thank you!' }]);
      await f.close();
      f = open(w);
      assert.equal(f.text.value, changed);
      f.dialog.fire('cancel');
      await settle();
    }
  });

  test('30 seconds after a sent report, the next one is refused with the seconds left; then it goes', async (t) => {
    const clock = clocked(t);
    const w = world();
    let f = open(w);
    f.type(f.text, 'one');
    await clock.pass(5000);
    f.press('Send');
    await settle();
    f = open(w);
    f.type(f.text, 'two');
    f.press('Send');
    assert.equal(f.error.textContent, 'You just sent a report. Wait 30 seconds.');
    assert.equal(busy(f), false);
    await clock.pass(29_500);
    f.press('Send');
    assert.equal(f.error.textContent, 'You just sent a report. Wait 1 second.');
    assert.equal(w.calls.send.length, 1);
    await clock.pass(500);
    f.press('Send');
    await settle();
    assert.equal(w.calls.send.length, 2);
  });

  test('a failed send starts no 30 seconds', async (t) => {
    const clock = clocked(t);
    const w = world({ sendResult: async () => ({ sent: false, why: 'unsure', wait: 0 }) });
    const f = open(w);
    f.type(f.text, 'one');
    await clock.pass(5000);
    f.press('Send');
    await settle();
    f.press('Send');
    await settle();
    assert.equal(w.calls.send.length, 2);
  });

  test('the hidden field: its text never leaves the form, only the word `filled`; blank is nothing', async (t) => {
    const clock = clocked(t);
    for (const [typed, website] of [['Alex Example, 12 Some Street', 'filled'], ['   ', ''], ['', '']]) {
      const w = world();
      const f = open(w);
      f.type(f.text, 'broke');
      f.hidden.value = typed;
      await clock.pass(5000);
      assert.doesNotMatch(f.preview.textContent, /Alex/);
      f.press('Send');
      await settle();
      assert.equal(w.calls.send[0].envelope.website, website);
      assert.doesNotMatch(JSON.stringify(w.calls.send), /Alex/);
    }
  });
});

describe('the details are taken once, when the form opens', () => {
  test('an error noted and a resize while it is open are not in the report; the next opening has them', async () => {
    const t = world();
    const f = open(t);
    f.tickBox(true);
    const error = new TypeError('x is not a function');
    error.stack = `TypeError: x is not a function\n    at f (${ORIGIN}/src/a.js:1:2)`;
    t.log.note({ error });
    assert.equal(t.log.list().length, 1, 'noted');
    t.w.doc.defaultView.innerWidth = 320;
    f.type(f.text, 'broke');
    assert.match(f.preview.textContent, /Window: 1440×900/);
    assert.match(f.preview.textContent, /Recent uncaught errors: none$/);
    await f.close();
    const g = open(t);
    g.tickBox(true);
    assert.match(g.preview.textContent, /Window: 320×900/);
    assert.match(g.preview.textContent, /Recent uncaught errors:\n1\. 09:05:07 TypeError: x is not a function/);
  });
});

describe('the draft', () => {
  const reopen = async (t, f) => {
    await f.close();
    return open(t);
  };

  test('what was typed comes back, with the sentence and Start over; the details are unticked and the preview closed', async () => {
    const t = world();
    let f = open(t);
    f.press('Idea');
    f.type(f.text, 'a thought');
    f.type(f.steps, 'steps kept');
    f.type(f.email, 'me@example.test');
    f.tickBox(true);
    f = await reopen(t, f);
    assert.equal(f.note.hidden, false);
    assert.equal(f.note.children[0].textContent, 'Your unfinished report is back.');
    assert.deepEqual([f.text.value, f.steps.value, f.email.value], ['a thought', 'steps kept', 'me@example.test']);
    assert.equal(f.dialog.byClass('seg')[0].children[1].getAttribute('aria-pressed'), 'true');
    assert.equal(f.steps.parent.hidden, true);
    assert.equal(f.tick.checked, false);
    assert.equal(f.preview.hidden, true);
    assert.equal(t.w.doc.activeElement, f.text);
  });

  test('every way of closing keeps it', async () => {
    const t = world();
    let f = open(t);
    f.type(f.text, 'one');
    for (const end of [(x) => x.press('Close'), (x) => x.dialog.fire('cancel'), (x) => x.dialog.byTag('button').find((b) => b.getAttribute('aria-label') === 'Close').click()]) {
      end(f);
      await settle();
      f = open(t);
      assert.equal(f.text.value, 'one');
    }
  });

  test('Start over empties everything, goes away, and nothing comes back', async () => {
    const t = world();
    let f = open(t);
    f.press('Idea');
    f.type(f.text, 'a');
    f.type(f.steps, 'b');
    f.type(f.email, 'c@example.test');
    f = await reopen(t, f);
    f.tickBox(true);
    f.press('Start over');
    assert.deepEqual([f.text.value, f.steps.value, f.email.value, f.tick.checked, f.preview.hidden, f.note.hidden], ['', '', '', false, true, true]);
    assert.equal(f.dialog.byClass('seg')[0].children[0].getAttribute('aria-pressed'), 'true');
    assert.equal(t.w.doc.activeElement, f.text);
    f = await reopen(t, f);
    assert.equal(f.note.hidden, true);
  });

  test('a form with nothing typed (blank, or only the kind) leaves no draft', async () => {
    const t = world();
    let f = open(t);
    f.press('Idea');
    f.type(f.text, '  \n');
    f.tickBox(true);
    f = await reopen(t, f);
    assert.equal(f.note.hidden, true);
    assert.equal(f.dialog.byClass('seg')[0].children[0].getAttribute('aria-pressed'), 'true');
  });

  test('a copy or a download drops it as it stands, and one more letter keeps it', async () => {
    for (const label of ['Copy report', 'Download']) {
      const t = world();
      let f = open(t);
      f.type(f.text, 'broke');
      f.press(label);
      await settle();
      f = await reopen(t, f);
      assert.equal(f.note.hidden, true, label);
      assert.equal(f.text.value, '', label);
      f.type(f.text, 'broke');
      f.press(label);
      await settle();
      f.type(f.text, 'broke!');
      f = await reopen(t, f);
      assert.equal(f.note.hidden, false, label);
      assert.equal(f.text.value, 'broke!', label);
      t.w.dialogs()[0].fire('cancel');
      await settle();
    }
  });

  test('after a copy or a download, a change of only the email, the steps or the kind keeps it', async () => {
    const changes = [
      ['email', (f) => f.type(f.email, 'me@example.test'), (f) => assert.equal(f.email.value, 'me@example.test')],
      ['steps', (f) => f.type(f.steps, 'open the list'), (f) => assert.equal(f.steps.value, 'open the list')],
      ['kind', (f) => f.press('Idea'), (f) => assert.equal(f.dialog.byClass('seg')[0].children[1].getAttribute('aria-pressed'), 'true')],
    ];
    for (const label of ['Copy report', 'Download']) {
      for (const [what, change, held] of changes) {
        const t = world();
        let f = open(t);
        f.type(f.text, 'broke');
        f.press(label);
        await settle();
        change(f);
        f = await reopen(t, f);
        assert.equal(f.note.hidden, false, `${label}, ${what}`);
        assert.equal(f.text.value, 'broke', `${label}, ${what}`);
        held(f);
        f.dialog.fire('cancel');
        await settle();
      }
    }
  });

  test('a form with only steps, or only an email, is kept', async () => {
    for (const [field, value] of [['steps', 'open the list'], ['email', 'me@example.test']]) {
      const t = world();
      let f = open(t);
      f.type(f[field], value);
      f = await reopen(t, f);
      assert.equal(f.note.hidden, false, field);
      assert.equal(f[field].value, value, field);
      f.dialog.fire('cancel');
      await settle();
    }
  });

  test('a failed copy keeps it; a copy that answers after the form is closed drops it', async () => {
    const t = world({ copyResult: () => Promise.reject(new Error('no')) });
    let f = open(t);
    f.type(f.text, 'broke');
    f.press('Copy report');
    await settle();
    f = await reopen(t, f);
    assert.equal(f.text.value, 'broke');
    f.dialog.fire('cancel');
    await settle();

    let resolve;
    const late = world({ copyResult: () => new Promise((r) => { resolve = r; }) });
    const g = open(late);
    g.type(g.text, 'broke');
    g.press('Copy report');
    await g.close();
    resolve();
    await settle();
    assert.equal(open(late).text.value, '');
  });
});

describe('opening with a message (Report this)', () => {
  const START = 'The app showed: “That item is gone.”\n\nWhat I was doing: ';

  test('a Problem that starts with the message, the details unticked, the focus at the end of the text', () => {
    const t = world();
    const f = open(t, { shown: 'That item is gone.' });
    assert.equal(f.text.value, START);
    assert.equal(f.dialog.byClass('seg')[0].children[0].getAttribute('aria-pressed'), 'true');
    assert.equal(f.tick.checked, false);
    assert.equal(t.w.doc.activeElement, f.text);
    assert.equal(f.note.hidden, true);
  });

  test('it goes in front of a draft, which becomes a Problem, unless the draft holds the line', async () => {
    const t = world();
    let f = open(t);
    f.press('Idea');
    f.type(f.text, 'my thought');
    await f.close();
    f = open(t, { shown: 'That item is gone.' });
    assert.equal(f.text.value, `${START}\n\nmy thought`);
    assert.equal(f.dialog.byClass('seg')[0].children[0].getAttribute('aria-pressed'), 'true');
    assert.equal(f.note.hidden, false);
    await f.close();
    f = open(t, { shown: 'That item is gone.' });
    assert.equal(f.text.value, `${START}\n\nmy thought`);
    await f.close();
    f = open(t, { shown: 'Another message.' });
    assert.equal(f.text.value, `The app showed: “Another message.”\n\nWhat I was doing: \n\n${START}\n\nmy thought`);
  });

  test('while the form is open: in front of its text, the focus there, never a second form', () => {
    const t = world();
    const f = open(t);
    f.type(f.text, 'typed');
    f.press('Idea');
    t.w.doc.activeElement = t.w.doc.body;
    t.feedback.open({ shown: 'That item is gone.' });
    assert.equal(t.w.dialogs().length, 1);
    assert.equal(f.text.value, `${START}\n\ntyped`);
    assert.equal(f.dialog.byClass('seg')[0].children[0].getAttribute('aria-pressed'), 'true');
    assert.equal(t.w.doc.activeElement, f.text);
    t.feedback.open({ shown: 'That item is gone.' });
    assert.equal(f.text.value, `${START}\n\ntyped`, 'not twice');
    t.feedback.open();
    assert.equal(t.w.dialogs().length, 1);
  });

  test('isOpen follows the form', async () => {
    const t = world();
    assert.equal(t.feedback.isOpen(), false);
    const f = open(t);
    assert.equal(t.feedback.isOpen(), true);
    await f.close();
    assert.equal(t.feedback.isOpen(), false);
  });
});

describe('the focus after closing', () => {
  /** A dialog below the form, whose heading is findable as in a browser. */
  function below(t) {
    const d = openDialog(t.w.doc, { title: 'Below', actions: [{ label: 'Done', value: 'done' }] });
    d.element.querySelector = (selector) => (selector === 'h2' ? d.element.byTag('h2')[0] : null);
    return d;
  }

  test('the opener gets it back (openDialog\'s own rule)', async () => {
    const t = world();
    const opener = control(t.w);
    opener.focus();
    const f = open(t);
    await f.close();
    assert.equal(t.w.doc.activeElement, opener);
  });

  test('a toast\'s button that is gone: `back`, when it can take it', async () => {
    const t = world();
    const back = control(t.w);
    const toastButton = control(t.w);
    toastButton.focus();
    const f = open(t, { shown: 'x', back });
    toastButton.remove();
    await f.close();
    assert.equal(t.w.doc.activeElement, back);
  });

  test('`back` gone or absent, and no dialog below: the footer\'s button, without scrolling', async () => {
    for (const back of ['gone', 'none', 'body']) {
      const t = world();
      const element = control(t.w);
      const toastButton = control(t.w);
      toastButton.focus();
      const f = open(t, { shown: 'x', back: back === 'gone' ? element : back === 'body' ? t.w.doc.body : null });
      toastButton.remove();
      element.remove();
      await f.close();
      assert.equal(t.w.doc.activeElement, t.footer, back);
      assert.deepEqual(t.footer.focusOptions, { preventScroll: true }, back);
    }
  });

  test('over a dialog: `back` inside it, else its heading, never the footer', async () => {
    for (const withBack of [true, false]) {
      const t = world();
      const d = below(t);
      const back = d.element.byTag('button').find((b) => b.textContent === 'Done');
      const toastButton = control(t.w);
      toastButton.focus();
      const f = open(t, { shown: 'x', back: withBack ? back : null });
      toastButton.remove();
      await f.close();
      assert.equal(t.w.doc.activeElement, withBack ? back : d.element.byTag('h2')[0]);
      d.close();
    }
  });
});

describe('the form in Settings\' Feedback tab (v2.0.0)', () => {
  /** The test's clock for `performance.now()`, and faked timers, as in Send's block. */
  function clocked(t) {
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    return {
      pass: async (ms) => {
        now += ms;
        t.mock.timers.tick(ms);
        await settle();
      },
    };
  }

  /** A `world` with a panel in the page and the tab's handle on it; `busy` records what Settings was told. */
  function tabbed(options) {
    const t = world(options);
    const panel = t.w.doc.createElement('div');
    t.w.doc.body.append(panel);
    const busy = [];
    const tab = t.feedback.tab(panel, { setBusy: (on) => busy.push(on) });
    return { ...t, panel, tab, busy };
  }

  /** The parts of the form in the panel. */
  function inPanel(t) {
    const [root] = t.panel.byClass('fb-form');
    assert.ok(root !== undefined, 'the form is in the panel');
    const [text, steps] = root.byTag('textarea');
    const inputs = root.byTag('input');
    const email = inputs.find((i) => i.type === 'email');
    const tick = inputs.find((i) => i.type === 'checkbox');
    const [preview] = root.byTag('pre');
    const button = (label) => root.byTag('button').find((b) => b.textContent === label);
    const type = (field, value) => { field.value = value; field.fire('input'); };
    const press = (label) => { button(label).click(); };
    const tickBox = (on) => { tick.checked = on; tick.fire('change'); };
    const actions = () => root.byClass('fb-actions')[0].byTag('button');
    const [note] = root.byClass('fb-restored');
    const [status] = root.byClass('fb-status');
    const [alert] = root.byClass('fb-error');
    const [hidden] = root.byClass('fb-hp');
    return { root, text, steps, email, tick, preview, button, type, press, tickBox, actions, note, status, alert, hidden };
  }

  test('show puts one form in the panel, with Download, Copy report and Send at its end and no Close; no dialog; hide takes it out', () => {
    const t = tabbed();
    assert.equal(t.panel.children.length, 0, 'nothing until the tab is shown');
    assert.equal(t.feedback.isOpen(), false);
    t.tab.show();
    t.tab.show();
    assert.equal(t.panel.byClass('fb-form').length, 1);
    const f = inPanel(t);
    assert.deepEqual(f.actions().map((b) => [b.textContent, b.className, b.type]), [['Download', '', 'button'], ['Copy report', '', 'button'], ['Send', 'primary-btn', 'button']]);
    assert.equal(f.root.children.at(-1).className, 'fb-actions', 'at the form\'s end');
    assert.equal(f.button('Close'), undefined);
    assert.equal(t.w.dialogs().length, 0);
    assert.equal(t.feedback.isOpen(), true);
    assert.notEqual(t.w.doc.activeElement, f.text, 'a tab selected by the user keeps the focus where it is');
    t.tab.hide();
    assert.equal(t.panel.byClass('fb-form').length, 0);
    assert.equal(t.feedback.isOpen(), false);
  });

  test('open with the tab\'s form showing adds to it, the focus in its text, and builds no dialog', () => {
    const t = tabbed();
    t.tab.show();
    t.feedback.open();
    let f = inPanel(t);
    assert.equal(t.w.doc.activeElement, f.text);
    f.type(f.text, 'my words');
    t.feedback.open({ shown: 'Boom.' });
    f = inPanel(t);
    assert.equal(f.text.value, `${FEEDBACK_WORDS.appShowed('Boom.')}\n\n${FEEDBACK_WORDS.doing}\n\nmy words`);
    assert.equal(t.w.dialogs().length, 0);
    assert.equal(t.panel.byClass('fb-form').length, 1);
  });

  test('leaving the tab is closing the form: the draft is one, back in the tab and in the dialog, and a copied one is dropped', async () => {
    const t = tabbed();
    t.tab.show();
    let f = inPanel(t);
    f.type(f.text, 'half a report');
    f.type(f.steps, 'one step');
    f.tickBox(true);
    t.tab.hide();
    t.tab.show();
    f = inPanel(t);
    assert.deepEqual([f.text.value, f.steps.value, f.note.hidden, f.tick.checked, f.preview.hidden], ['half a report', 'one step', false, false, true]);
    t.tab.dispose();
    t.feedback.open(); // a page without Settings: the same draft
    assert.equal(form(t).text.value, 'half a report');
    await form(t).close();

    const u = tabbed();
    u.tab.show();
    f = inPanel(u);
    f.type(f.text, 'copied as it stands');
    f.press('Copy report');
    await settle();
    u.tab.hide();
    u.tab.show();
    assert.deepEqual([inPanel(u).text.value, inPanel(u).note.hidden], ['', true]);
  });

  test('Copy and Download take the report\'s text, as in the dialog', async () => {
    const t = tabbed();
    t.tab.show();
    const f = inPanel(t);
    f.press('Download');
    assert.equal(f.alert.textContent, FEEDBACK_WORDS.needProblem);
    f.type(f.text, 'broke');
    f.press('Download');
    f.press('Copy report');
    await settle();
    assert.deepEqual([t.calls.save.length, t.calls.copy.length], [1, 1]);
    assert.equal(t.calls.copy[0], t.calls.save[0].text);
  });

  test('a send under way: Settings is told to wait, the three buttons are aria-disabled and do nothing; not sent: all stays and says why', async (t) => {
    const clock = clocked(t);
    let answer;
    const w = tabbed({ sendResult: () => new Promise((resolve) => { answer = resolve; }) });
    w.tab.show();
    const f = inPanel(w);
    f.type(f.text, 'broke');
    await clock.pass(5000);
    f.press('Send');
    assert.deepEqual(w.busy, [true]);
    assert.equal(f.status.textContent, 'Sending…');
    assert.deepEqual(f.actions().map((b) => b.getAttribute('aria-disabled')), ['true', 'true', 'true']);
    for (const label of ['Send', 'Copy report', 'Download']) f.press(label);
    await settle();
    assert.deepEqual([w.calls.send.length, w.calls.copy.length, w.calls.save.length], [1, 0, 0]);
    answer({ sent: false, why: 'unsure', wait: 0 });
    await settle();
    assert.deepEqual(w.busy, [true, false]);
    assert.deepEqual(f.actions().map((b) => b.getAttribute('aria-disabled')), [null, null, null]);
    assert.deepEqual([f.text.value, f.alert.textContent, f.status.textContent], ['broke', FEEDBACK_WORDS.notSent.unsure, '']);
  });

  test('a send\'s line and Sending… stand above the tab\'s buttons; a field\'s line stays under its field', async (t) => {
    const clock = clocked(t);
    const w = tabbed({ sendResult: async () => ({ sent: false, why: 'unsure', wait: 0 }) });
    w.tab.show();
    const f = inPanel(w);
    const lineAt = () => f.root.children.indexOf(f.root.byClass('fb-error')[0]);
    const under = (field) => f.root.children.indexOf(field.parent) + 1;
    f.press('Send'); // nothing typed: the line is the text's
    assert.equal(lineAt(), under(f.text));
    f.type(f.text, 'broke');
    await clock.pass(5000);
    f.press('Send');
    await settle();
    assert.equal(f.alert.textContent, FEEDBACK_WORDS.notSent.unsure);
    const end = f.root.children.slice(-3);
    assert.deepEqual([end[0] === f.status, end[1] === f.alert, end[2].className], [true, true, 'fb-actions']);
    f.type(f.text, '');
    f.press('Send'); // and back under its field
    assert.equal(lineAt(), under(f.text));
  });

  test('sent: the toast, and the form in the tab is as one just opened: empty, no draft, details taken again, its age from now, the focus not moved', async (t) => {
    const clock = clocked(t);
    const w = tabbed();
    w.tab.show();
    const f = inPanel(w);
    f.press('Idea');
    f.type(f.text, 'a thought');
    f.type(f.email, 'me@example.test');
    f.tickBox(true);
    f.hidden.value = 'bot';
    await clock.pass(10_000);
    w.w.doc.defaultView.innerWidth = 320;
    f.button('Send').focus();
    f.press('Send');
    await settle();
    assert.equal(w.calls.send.length, 1);
    assert.equal(w.calls.send[0].report.details.window, '1440×900 at 1.25×', 'the details of the opening');
    assert.equal(w.calls.toast.at(-1).text, FEEDBACK_WORDS.sent);
    assert.equal(w.panel.byClass('fb-form')[0], f.root, 'the same form, in place');
    assert.deepEqual([f.text.value, f.steps.value, f.email.value, f.tick.checked, f.preview.hidden, f.note.hidden, f.hidden.value], ['', '', '', false, true, true, '']);
    assert.equal(f.button('Problem').getAttribute('aria-pressed'), 'true');
    assert.equal(w.w.doc.activeElement, f.button('Send'), 'the focus stays');

    // the next report: the 30 seconds hold, the details are those of the renewal and `elapsed` counts from it
    f.type(f.text, 'second');
    f.tickBox(true);
    assert.match(f.preview.textContent, /Window: 320×900/);
    f.press('Send');
    assert.equal(f.alert.textContent, FEEDBACK_WORDS.justSent(30));
    await clock.pass(30_000);
    f.press('Send');
    await settle();
    assert.equal(w.calls.send[1].envelope.elapsed, 30);
    w.tab.hide();
    w.tab.show();
    assert.deepEqual([inPanel(w).text.value, inPanel(w).note.hidden], ['', true], 'no draft after a sent report');
  });

  test('a text changed while it was under way: the tab\'s form keeps it, and it is the draft', async (t) => {
    const clock = clocked(t);
    let answer;
    const w = tabbed({ sendResult: () => new Promise((resolve) => { answer = resolve; }) });
    w.tab.show();
    let f = inPanel(w);
    f.type(f.text, 'broke');
    await clock.pass(5000);
    f.press('Send');
    f.type(f.text, 'broke, and more');
    answer({ sent: true });
    await settle();
    assert.equal(f.text.value, 'broke, and more');
    w.tab.hide();
    w.tab.show();
    assert.equal(inPanel(w).text.value, 'broke, and more');
  });

  test('closing Settings looks after the focus only when the form was asked for, and gives it to a message\'s `back`, also across a change of tab', () => {
    const lost = (t) => { t.w.doc.activeElement = t.w.doc.body; };
    // the tab picked by hand: the focus is Settings' own business
    const t = tabbed();
    t.tab.show();
    lost(t);
    t.tab.dispose();
    assert.equal(t.w.doc.activeElement, t.w.doc.body);

    const u = tabbed();
    const back = control(u.w);
    u.tab.show();
    u.feedback.open({ shown: 'x', back });
    u.tab.hide(); // another tab
    u.tab.show();
    lost(u);
    u.tab.dispose();
    assert.equal(u.w.doc.activeElement, back);

    // `back` gone: the footer's button, as after the dialog
    const v = tabbed();
    v.tab.show();
    v.feedback.open({ shown: 'x', back: null });
    lost(v);
    v.tab.dispose();
    assert.equal(v.w.doc.activeElement, v.footer);
    assert.deepEqual(v.footer.focusOptions, { preventScroll: true });
  });

  /** A dialog over whatever is shown, as a question over Settings. */
  const question = (t) => openDialog(t.w.doc, { title: 'A question', content: 'x', actions: [{ label: 'Fine', value: 'fine' }] });

  test('another dialog over the tab\'s form: not open; `open` lends that same form to a dialog on top, and its closing puts it back', async () => {
    const t = tabbed();
    t.tab.show();
    const f = inPanel(t);
    f.type(f.text, 'my words');
    f.tickBox(true);
    const over = question(t);
    assert.equal(t.feedback.isOpen(), false, 'out of reach');
    t.feedback.open({ shown: 'Boom.' });
    const lent = form(t);
    assert.equal(lent.text, f.text, 'the same form, not a second one');
    assert.equal(t.panel.byClass('fb-form').length, 0);
    assert.equal(lent.text.value, `${FEEDBACK_WORDS.appShowed('Boom.')}\n\n${FEEDBACK_WORDS.doing}\n\nmy words`);
    assert.equal(lent.tick.checked, true);
    assert.equal(t.w.doc.activeElement, lent.text);
    assert.equal(t.feedback.isOpen(), true);
    await lent.close();
    assert.equal(t.w.dialogs().filter((d) => d.className.includes('mp-feedback')).length, 0);
    assert.equal(inPanel(t).root, f.root, 'back in the panel');
    assert.equal(t.feedback.isOpen(), false, 'the question is still there');
    over.close();
    await settle();
    assert.equal(t.feedback.isOpen(), true);
  });

  test('a lent form that a second dialog covers is lent on to the top', async () => {
    const t = tabbed();
    t.tab.show();
    const f = inPanel(t);
    f.type(f.text, 'my words');
    question(t);
    t.feedback.open();
    question(t);
    assert.equal(t.feedback.isOpen(), false);
    t.feedback.open();
    await settle();
    assert.equal(t.w.dialogs().filter((d) => d.className.includes('mp-feedback')).length, 1);
    const lent = form(t);
    assert.equal(lent.text, f.text);
    await lent.close();
    assert.equal(inPanel(t).root, f.root);
  });

  test('a lent form that is sent: its dialog closes, and the form in the tab is empty; Settings closing takes the lent dialog with it', async (t) => {
    const clock = clocked(t);
    const w = tabbed();
    w.tab.show();
    const f = inPanel(w);
    f.type(f.text, 'broke');
    question(w);
    w.feedback.open();
    await clock.pass(5000);
    form(w).press('Send');
    await settle();
    assert.equal(w.calls.send.length, 1);
    assert.equal(w.w.dialogs().filter((d) => d.className.includes('mp-feedback')).length, 0);
    assert.equal(inPanel(w).text.value, '');

    inPanel(w).type(f.text, 'second');
    w.feedback.open();
    w.tab.dispose();
    await settle();
    assert.equal(w.w.dialogs().filter((d) => d.className.includes('mp-feedback')).length, 0);
    assert.equal(w.panel.byClass('fb-form').length, 0, 'not put back into a closed Settings');
    assert.equal(w.feedback.isOpen(), false);
  });

  test('tab checks its arguments', () => {
    const t = world();
    const panel = t.w.doc.createElement('div');
    for (const bad of [null, {}, 'x']) assert.throws(() => t.feedback.tab(bad, { setBusy: () => {} }), /tab: the panel/);
    for (const bad of [null, {}, { setBusy: 1 }]) assert.throws(() => t.feedback.tab(panel, bad), /tab: setBusy/);
  });
});

describe('the arguments', () => {
  test('createFeedback and open check them', () => {
    const w = createFakeUiDom();
    const errors = { list: () => [] };
    const good = { version: '1.9.0', build: BUILD, errors };
    assert.throws(() => createFeedback(null, good), { name: 'TypeError', message: 'createFeedback: doc must be a document' });
    assert.throws(() => createFeedback(w.doc, null), /createFeedback: options/);
    for (const [name, bad] of [['version', { version: 1 }], ['build', { build: null }], ['errors', { errors: [] }], ['toast', { toast: 'x' }], ['save', { save: 1 }], ['copy', { copy: {} }], ['send', { send: 'x' }]]) {
      assert.throws(() => createFeedback(w.doc, { ...good, ...bad }), (e) => e instanceof TypeError && e.message.includes(`createFeedback: ${name}`), name);
    }
    const feedback = createFeedback(w.doc, good);
    assert.ok(Object.isFrozen(feedback));
    assert.throws(() => feedback.open(null), /open: the request/);
    assert.throws(() => feedback.open({ shown: 1 }), /open: shown/);
    assert.equal(feedback.isOpen(), false);
    assert.equal(w.dialogs().length, 0);
  });
});
