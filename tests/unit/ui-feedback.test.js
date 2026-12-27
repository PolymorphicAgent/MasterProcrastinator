// tests/unit/ui-feedback.test.js (v1.9.0, item 3): src/ui/dialog-feedback.js in Node, over the small fake document (tests/helpers/fake-ui-dom.js, live mode) with
// the real src/ui/dialogs.js. The real keyboard, clipboard and download are the browser's: tests/e2e/app/feedback.spec.js.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the text given to `copy` or `save` built before
// the last input; the copy awaited after the click's step; the details taken at each draw; the draft kept after a copy of the same text, or dropped after a copy
// and one more letter; Start over leaving a field; `open` while open building a second form; the prefill added twice, or behind the draft; no focus to `back`,
// or the footer focused over a dialog below; ticking not opening the preview; a check left out; the argument checks dropped.

import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { FakeEl, createFakeUiDom } from '../helpers/fake-ui-dom.js';
import { FEEDBACK_WORDS, createFeedback } from '../../src/ui/dialog-feedback.js';
import { openDialog } from '../../src/ui/dialogs.js';
import { createErrorLog, reportName } from '../../src/net/feedback.js';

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

/** A page with the footer's button, a feedback form over it and the seams' records. `copyResult` is what `copy` returns (or throws). */
function world({ copyResult = () => Promise.resolve(), errors, seams = true } = {}) {
  const w = createFakeUiDom({ live: true });
  Object.assign(w.doc.defaultView, { Node: FakeEl, innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1.25, navigator: { userAgent: UA } });
  const footer = control(w, 'feedback-button');
  const log = errors ?? createErrorLog({ origin: ORIGIN, now: () => new Date(2026, 11, 27, 9, 5, 7).getTime() });
  const calls = { copy: [], save: [], toast: [] };
  const options = { version: '1.9.0', build: BUILD, errors: log, toast: (doc, o) => calls.toast.push(o) };
  if (seams) {
    options.copy = (text) => { calls.copy.push(text); return copyResult(); };
    options.save = (doc, text, name) => calls.save.push({ text, name });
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
  const note = dialog.byClass('fb-restored')[0];
  return { dialog, text, steps, email, tick, preview, button, type, press, tickBox, close, captions, error, note };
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
    assert.equal(W.privacy, "A report holds what you type, your email if you add one, and technical details only if you tick the box. The app doesn't add your tasks, but a word from one can turn up in an error message, so read the report before you pass it on.");
    assert.equal(W.nothingSent, 'Nothing is sent: copy the report or download it, then pass it on.');
    assert.deepEqual([W.needProblem, W.needIdea, W.badEmail, W.copied, W.copyFailed, W.downloaded('a.txt')], ['Write what happened first.', 'Write your idea first.',
      'Check the email address, or leave it empty.', 'Report copied.', "The report couldn't be copied here. Download it instead.", 'Downloaded a.txt']);
    assert.deepEqual([W.restored, W.startOver, W.appShowed('x'), W.doing], ['Your unfinished report is back.', 'Start over', 'The app showed: “x”', 'What I was doing: ']);
    assert.equal(W.report, 'Report this');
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
    assert.deepEqual(f.dialog.byClass('dlg-actions')[0].byTag('button').map((b) => [b.textContent, b.className]), [['Close', ''], ['Download', ''], ['Copy report', 'primary-btn']]);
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
    for (const [label, seam] of [['Copy report', 'copy'], ['Download', 'save']]) {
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

describe('the arguments', () => {
  test('createFeedback and open check them', () => {
    const w = createFakeUiDom();
    const errors = { list: () => [] };
    const good = { version: '1.9.0', build: BUILD, errors };
    assert.throws(() => createFeedback(null, good), { name: 'TypeError', message: 'createFeedback: doc must be a document' });
    assert.throws(() => createFeedback(w.doc, null), /createFeedback: options/);
    for (const [name, bad] of [['version', { version: 1 }], ['build', { build: null }], ['errors', { errors: [] }], ['toast', { toast: 'x' }], ['save', { save: 1 }], ['copy', { copy: {} }]]) {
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
