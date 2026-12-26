// Settings › Notifications (v1.8.2, item 4) in Node: the words and pure rules of src/ui/reminders-model.js, and src/ui/settings/notifications.js over a fake
// document (tests/helpers/fake-ui-dom.js, live mode) and a fake engine (tests/helpers/fake-reminders.js). No browser, no server, no request. Focus order, the
// real dialogs and the layout are in the e2e specs.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them).

import assert from 'node:assert/strict';
import { afterEach, describe, mock, test } from 'node:test';
import {
  REMINDER_WORDS as W, appLines, dayText, failureText, minutesText, serverLines, testText, topicOf, whenText,
} from '../../src/ui/reminders-model.js';
import { STATUS_AGAIN_MS, buildNotifications } from '../../src/ui/settings/notifications.js';
import { TOPIC_RE } from '../../src/core/reminders.js';
import { FAKE_STATUS, fakeReminders } from '../helpers/fake-reminders.js';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';

const TOPIC = 'a-topic_of_22_chars_ab';
const KEY = 'the-access-key-0123456789';
const AT = new Date(2026, 11, 26, 14, 5).getTime(); // local time, so the words don't depend on the zone
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
const report = (more = {}) => ({ at: 1, count: 0, untitled: 0, over: 0, far: 0, titles: false, ...more });

// ---------- the words ----------

describe('the words of the tab', () => {
  test('every fixed sentence, as the brief writes them', () => {
    assert.equal(W.intro, 'Reminders arrive through the ntfy app and need an access key from whoever runs this site. Once unlocked, this site\'s server keeps your due times, your ntfy topic and, only if you choose, your titles, and sends the reminders through ntfy.');
    assert.equal(W.topicHint, 'Subscribe to this topic in the ntfy app. Anyone who knows it can read your reminders: 16 to 64 letters, digits, - or _.');
    assert.equal(W.forgotten, 'This device was forgotten. Enter your access key again.');
    assert.equal(W.on, 'Reminders are on.');
    assert.equal(W.paused, 'Paused.');
    assert.equal(W.testSent, 'Sent. It should arrive in a few seconds.');
    assert.equal(W.testLimit, 'The daily limit is reached. It starts again at 00:00 UTC.');
    assert.equal(W.leadHint, 'New tasks and events start with these. Existing ones don\'t change.');
    assert.equal(W.allDayHint, 'When a reminder counts from an item without a time.');
    assert.equal(W.titlesHint, 'Without them a notification says “An item is due”.');
    assert.equal(W.turnOffText, 'This deletes this device\'s data from the server: its topic, its schedule and any titles. To turn reminders on again you need your access key.');
    assert.equal(W.leaving, 'Reminders are off here. This device\'s data is deleted from the server as soon as it can be reached.');
    assert.equal(W.unknown, 'Your browser\'s storage can\'t be read right now.');
    // what worked, for the status line (review U27-1)
    assert.equal(W.pausedNow, 'Reminders paused.');
    assert.equal(W.resumed, 'Reminders resumed.');
    assert.equal(W.unlocked, 'Reminders are on now.');
    assert.equal(W.unlockedPaused, 'This device is unlocked. Reminders are paused.');
    assert.equal(W.turnedOff, 'Reminders are off.');
    assert.equal(W.deviceForgotten, 'Device forgotten.');
  });

  test('a Retry-After is whole minutes rounded up, singular at 1; none without a valid one', () => {
    assert.equal(minutesText(1), '1 minute');
    assert.equal(minutesText(60), '1 minute');
    assert.equal(minutesText(61), '2 minutes');
    assert.equal(minutesText(299), '5 minutes');
    assert.equal(minutesText(3600), '60 minutes');
    for (const none of [null, undefined, 0, -1, NaN, '300']) assert.equal(minutesText(none), null, String(none));
  });

  test('dates and times are formatDate and formatTime on a 12-hour clock', () => {
    assert.equal(dayText(AT), 'Dec 26, 2026');
    assert.equal(whenText(AT), 'Dec 26, 2026, 2:05 PM');
    assert.equal(whenText(new Date(2027, 0, 2, 0, 0).getTime()), 'Jan 2, 2027, 12:00 AM');
    assert.equal(whenText(NaN), '');
  });

  test('each refusal of an unlock has its own sentence', () => {
    const f = (cause, more = {}) => failureText({ cause, ...more }, 'unlock');
    assert.equal(f('refused'), 'Not accepted. Check the access key.');
    assert.equal(f('many'), 'This key already has 10 devices. Forget one on a device that is still unlocked, or ask whoever runs this site.');
    assert.equal(f('busy', { retryAfter: 300 }), 'Too many tries. Try again in 5 minutes.');
    assert.equal(f('busy', { retryAfter: null }), 'Too many tries. Try again later.');
    assert.equal(f('off'), 'This site\'s server doesn\'t send reminders right now.');
    assert.equal(f('offline'), 'You\'re offline. Try again when you\'re connected.');
    assert.equal(f('failed'), 'The server didn\'t answer. Try again in a moment.');
    assert.equal(f('large'), 'The server didn\'t answer. Try again in a moment.');
    assert.equal(f('storage'), 'Couldn\'t save this in your browser, so this device was removed from the server again.');
  });

  test('the other presses: storage has its own words for pause, resume and off; what the redraw shows says nothing', () => {
    const f = (cause, action) => failureText({ cause }, action);
    assert.equal(f('storage', 'pause'), 'Couldn\'t pause reminders. Try again in a moment; your storage may be full.');
    assert.equal(f('storage', 'resume'), 'Couldn\'t resume reminders. Try again in a moment; your storage may be full.');
    assert.equal(f('storage', 'off'), 'Couldn\'t turn reminders off. Try again in a moment; your storage may be full.');
    assert.equal(f('storage', 'save'), 'Couldn\'t save this in your browser. Try again in a moment; your storage may be full.');
    // a test or a list writes nothing: a read that failed is not a save that failed (review O27-1)
    assert.equal(f('storage', 'test'), 'Your browser\'s storage can\'t be read right now.');
    assert.equal(f('storage', 'list'), 'Your browser\'s storage can\'t be read right now.');
    assert.equal(testText({ status: 'failed', cause: 'storage' }), 'Your browser\'s storage can\'t be read right now.');
    assert.equal(f('offline', 'pause'), 'You\'re offline, so the server hasn\'t confirmed it yet.');
    assert.equal(f('failed', 'pause'), 'The server hasn\'t confirmed it yet.');
    assert.equal(f('refused', 'save'), 'The server didn\'t answer. Try again in a moment.', '403 words are the unlock\'s only');
    assert.equal(failureText({ cause: 'busy', retryAfter: 60 }, 'list'), 'Too many tries. Try again in 1 minute.');
    for (const cause of ['forgotten', 'locked', 'leaving', 'present']) assert.equal(f(cause, 'save'), '', cause);
  });

  test('a test says sent, why not, too many, or the daily limit', () => {
    assert.equal(testText({ status: 'ok', sent: true, error: null }), 'Sent. It should arrive in a few seconds.');
    assert.equal(testText({ status: 'ok', sent: false, error: { at: 1, reason: 'rejected', status: 403 } }), 'Not sent. ntfy refused the last message. Check your topic.');
    assert.equal(testText({ status: 'ok', sent: false, error: { at: 1, reason: 'other', status: null } }), 'Not sent. The last message couldn\'t be sent.');
    assert.equal(testText({ status: 'ok', sent: false, error: null }), 'Not sent.');
    assert.equal(testText({ status: 'failed', cause: 'busy', retryAfter: 240 }), 'Too many tests. Try again in 4 minutes.');
    assert.equal(testText({ status: 'failed', cause: 'limit', retryAfter: null }), 'The daily limit is reached. It starts again at 00:00 UTC.');
    assert.equal(testText({ status: 'failed', cause: 'offline' }), W.offline);
  });

  test('the server\'s lines, in order, singular and plural', () => {
    const base = { count: 12, lastSync: AT, expires: new Date(2027, 0, 25, 9).getTime(), sent: 3, dropped: { limit: 0, late: 0, failed: 0 }, lastError: null };
    assert.deepEqual(serverLines(base), [
      '12 reminders on the server, last sent to it Dec 26, 2026, 2:05 PM.', 'The server forgets this device on Jan 25, 2027, unless you open the app before.', 'Sent today (UTC): 3.',
    ]);
    assert.equal(serverLines({ ...base, count: 1 })[0], '1 reminder on the server, last sent to it Dec 26, 2026, 2:05 PM.');
    assert.equal(serverLines({ ...base, count: 1000 })[0], '1,000 reminders on the server, last sent to it Dec 26, 2026, 2:05 PM.');
    assert.equal(serverLines({ ...base, lastSync: null })[0], 'Nothing sent to the server yet.');
    assert.deepEqual(serverLines({ ...base, dropped: { limit: 2, late: 1, failed: 1 }, lastError: { at: AT, reason: 'busy', status: 429 } }).slice(3), [
      'Daily limit reached, 2 dropped.', '1 dropped: more than 6 hours late.', '1 couldn\'t be sent.', 'ntfy was too busy for the last message. (Dec 26, 2026, 2:05 PM)',
    ]);
  });

  test('each reason of the last error has its own sentence', () => {
    const line = (reason) => serverLines({ ...FAKE_STATUS, lastError: { at: AT, reason, status: null } }).at(-1).replace(' (Dec 26, 2026, 2:05 PM)', '');
    assert.equal(line('rejected'), 'ntfy refused the last message. Check your topic.');
    assert.equal(line('busy'), 'ntfy was too busy for the last message.');
    assert.equal(line('server'), 'ntfy had a problem with the last message.');
    assert.equal(line('network'), 'The server couldn\'t reach ntfy.');
    assert.equal(line('stopped'), 'The server stopped while sending the last message, so it may not have arrived.');
    assert.equal(line('other'), 'The last message couldn\'t be sent.');
  });

  test('what the app knows: the schedule\'s report, titles still held, and why a change is waiting', () => {
    const state = (more = {}) => ({ mode: 'on', waiting: false, cause: null, includeTitles: false, report: report(), ...more });
    assert.deepEqual(appLines(state()), []);
    assert.deepEqual(appLines(state({ report: report({ untitled: 1, over: 1, far: 1 }) })), [
      '1 reminder goes without its title: the list is too long.', 'Only the 1,000 soonest reminders are on the server; 1 later one follows as those pass.',
      '1 reminder more than 399 days ahead is sent to the server later.',
    ]);
    assert.deepEqual(appLines(state({ report: report({ untitled: 3, over: 40, far: 2 }) })), [
      '3 reminders go without their title: the list is too long.', 'Only the 1,000 soonest reminders are on the server; 40 later ones follow as those pass.',
      '2 reminders more than 399 days ahead are sent to the server later.',
    ]);
    assert.deepEqual(appLines(state({ report: report({ titles: true }) })), ['The server may still hold your titles.']);
    assert.deepEqual(appLines(state({ includeTitles: true, report: report({ titles: true }) })), []);
    assert.deepEqual(appLines(state({ waiting: true, cause: 'failed' })), ['The server doesn\'t have your latest changes yet.']);
    assert.deepEqual(appLines(state({ waiting: true, cause: null })), ['The server doesn\'t have your latest changes yet.']);
    assert.deepEqual(appLines(state({ waiting: true, cause: 'unreadable' })), ['Your saved tasks can\'t be read right now, so the server keeps the last schedule.']);
    assert.deepEqual(appLines(state({ waiting: true, cause: 'many' })), ['This server holds too many reminders, so your latest changes aren\'t on it.']);
    assert.deepEqual(appLines(state({ waiting: true, cause: 'large' })), ['The schedule is too large for the server, so your latest changes aren\'t on it.']);
    assert.deepEqual(appLines(state({ waiting: true, cause: 'off' })), ['This site\'s server doesn\'t send reminders right now.']);
    // paused: the report of a schedule is gone, and the Pause the server hasn't heard of is said
    assert.deepEqual(appLines(state({ mode: 'paused', report: report({ far: 2 }) })), []);
    assert.deepEqual(appLines(state({ mode: 'paused', waiting: true, cause: 'failed' })), ['Reminders are paused here, but the server hasn\'t confirmed it yet.']);
    assert.deepEqual(appLines(state({ mode: 'paused', waiting: true, cause: 'off' })), [
      'This site\'s server doesn\'t send reminders right now.', 'Reminders are paused here, but the server hasn\'t confirmed it yet.',
    ]);
  });

  test('16 bytes make a topic of 22 characters that the server takes', () => {
    const topic = topicOf(Uint8Array.from({ length: 16 }, (_, i) => 250 + (i % 6)));
    assert.equal(topic.length, 22);
    assert.match(topic, TOPIC_RE);
    assert.equal(topicOf(new Uint8Array(16)), 'AAAAAAAAAAAAAAAAAAAAAA');
    assert.equal(topicOf(Uint8Array.from({ length: 16 }, () => 255)), '_____________________w');
  });
});

// ---------- the tab ----------

/** The tab in a page, its controls found by their words. */
function setup(initial = {}, { show = true, answers = {}, question } = {}) {
  const w = createFakeUiDom({ live: true });
  const reminders = fakeReminders(initial);
  Object.assign(reminders.answers, answers);
  const asked = [];
  let answer = true;
  const tab = buildNotifications(w.doc, {
    reminders,
    question: question ?? ((doc, options) => { asked.push(options); return Promise.resolve(answer); }),
    random: (bytes) => bytes.fill(7),
  });
  w.doc.body.append(tab.element);
  if (show) tab.show();
  const root = tab.element;
  const buttons = () => root.byTag('button');
  const shown = (el) => { for (let n = el; n !== null; n = n.parent) if (n.hidden) return false; return true; };
  return {
    w,
    doc: w.doc,
    reminders,
    tab,
    root,
    asked,
    sayNo: () => { answer = false; },
    shown,
    /** A shown button by its text. */
    button: (text) => buttons().find((b) => b.textContent === text && shown(b)),
    /** The shown input of a labelled field. */
    input: (caption) => root.byTag('label').filter(shown).find((l) => l.byTag('span')[0]?.textContent === caption)?.byTag('input')[0],
    status: () => root.byClass('notify-status')[0].textContent,
    text: () => root.find((n) => n.tagName === 'P' || n.tagName === 'LI' || n.tagName === 'B' || n.tagName === 'H3' || n.tagName === 'SMALL').filter(shown).map((n) => n.textContent),
    rows: () => root.byClass('notify-device-row').filter(shown),
    heading: (text) => root.byTag('h3').find((h) => h.textContent === text),
    type: (input, value) => { input.focus(); input.value = value; input.fire('input'); },
    press: async (b) => { b.focus(); b.click(); await settle(); },
  };
}

const on = (more = {}) => ({ mode: 'on', topic: TOPIC, quiet: false, ...more });
const paused = (more = {}) => on({ mode: 'paused', ...more });
const DEVICES = Object.freeze([
  Object.freeze({ id: null, own: true, created: new Date(2026, 11, 1, 9).getTime(), lastSync: AT }),
  Object.freeze({ id: 'fedcba9876543210', own: false, created: new Date(2026, 10, 2, 9).getTime(), lastSync: null }),
]);

afterEach(() => mock.timers.reset());

describe('buildNotifications: what each mode shows', () => {
  test('preview (null): one line, no engine and every method does nothing', () => {
    const w = createFakeUiDom({ live: true });
    const tab = buildNotifications(w.doc, { reminders: null });
    assert.equal(tab.element.textContent, W.preview);
    tab.show();
    tab.hide();
    tab.dispose();
  });

  test('a bad argument is a TypeError naming buildNotifications', () => {
    const w = createFakeUiDom({ live: true });
    for (const reminders of [undefined, {}, { state() {} }]) assert.throws(() => buildNotifications(w.doc, { reminders }), /buildNotifications: reminders/);
    assert.throws(() => buildNotifications(w.doc, { reminders: fakeReminders(), question: 1 }), /buildNotifications: question/);
  });

  test('locked: the intro, the topic with Generate, the key and Unlock; no device control', () => {
    const t = setup();
    assert.ok(t.text().includes(W.intro));
    assert.ok(t.button('Generate') && t.button('Unlock'));
    for (const none of ['Pause', 'Resume', 'Save topic', 'Turn reminders off', 'Try again', 'Send test notification']) assert.equal(t.button(none), undefined, none);
    assert.equal(t.input('Access key').type, 'password');
    assert.equal(t.input('Access key').getAttribute('autocomplete'), 'off');
    assert.equal(t.input('ntfy topic').value, '');
    assert.equal(t.input('ntfy topic').getAttribute('aria-describedby').length > 0, true);
    assert.ok(!t.text().includes(W.forgotten));
    assert.deepEqual(t.reminders.calls, [], 'nothing is asked of a locked browser');
  });

  test('no <form>, and every button has type="button"', () => {
    for (const state of [{}, on(), { mode: 'leaving' }]) {
      const t = setup(state);
      assert.equal(t.root.byTag('form').length, 0);
      assert.notEqual(t.root.tagName, 'FORM');
      for (const b of t.root.byTag('button')) assert.equal(b.type, 'button', b.textContent);
    }
  });

  test('forgotten: the sentence stands above the fields', () => {
    const t = setup({ forgotten: true });
    assert.ok(t.text().includes('This device was forgotten. Enter your access key again.'));
  });

  test('on: the headline with Pause, the topic filled, the lead times, the all-day time, the titles switch, the devices and Turn off', async () => {
    const t = setup(on({ defaults: Object.freeze([60, 2880]), allDayTime: '08:30', includeTitles: true }), { answers: { devices: { status: 'ok', devices: DEVICES } } });
    await settle();
    assert.ok(t.text().includes('Reminders are on.'));
    assert.ok(t.button('Pause') && t.button('Save topic') && t.button('Send test notification') && t.button('Turn reminders off'));
    assert.equal(t.button('Unlock'), undefined);
    assert.equal(t.input('ntfy topic').value, TOPIC);
    assert.equal(t.input('All-day reminder time').value, '08:30');
    assert.equal(t.root.byTag('label').find((l) => l.className === 'switch').byTag('input')[0].checked, true);
    const picker = t.root.byClass('rem-box')[0];
    assert.equal(picker.byTag('input').find((i) => i.type === 'checkbox' && i.parent.textContent === '1 hour before').checked, true);
    assert.equal(picker.byClass('on').map((c) => c.textContent).join('|'), '2 days before×');
    assert.deepEqual(t.rows().map((r) => r.byTag('b')[0].textContent + ' / ' + r.byTag('small')[0].textContent), [
      'This device / Added Dec 1, 2026 · last sent Dec 26, 2026', 'Another device / Added Nov 2, 2026 · nothing sent yet',
    ]);
    assert.deepEqual(t.rows().map((r) => r.byTag('button')[0].getAttribute('aria-label')), ['Forget this device', 'Forget the device added Nov 2, 2026']);
  });

  test('the server\'s lines and the app\'s lines show under the headline', async () => {
    const t = setup(on({ waiting: true, cause: 'many' }), { answers: { status: { ...FAKE_STATUS, count: 4, lastSync: AT, sent: 1 } } });
    await settle();
    assert.ok(t.text().includes('4 reminders on the server, last sent to it Dec 26, 2026, 2:05 PM.'));
    assert.ok(t.text().includes('Sent today (UTC): 1.'));
    assert.ok(t.text().includes(W.full));
    t.reminders.set({ waiting: false, cause: null });
    assert.ok(!t.text().includes(W.full), 'a redraw takes the line away');
  });

  test('paused: the headline and Resume', () => {
    const t = setup(paused());
    assert.ok(t.text().includes('Paused.'));
    assert.ok(t.button('Resume'));
    assert.equal(t.button('Pause'), undefined);
  });

  test('leaving: the sentence and Try again, no Unlock and no device control', () => {
    const t = setup({ mode: 'leaving', topic: TOPIC });
    assert.ok(t.text().includes(W.leaving));
    assert.ok(t.button('Try again'));
    assert.equal(t.button('Unlock'), undefined);
    assert.equal(t.button('Turn reminders off'), undefined);
  });

  test('Try again pressed twice sends one Turn off', async () => {
    let release;
    const t = setup({ mode: 'leaving', topic: TOPIC }, { answers: { turnOff: () => new Promise((r) => { release = r; }) } });
    const button = t.button('Try again');
    await t.press(button);
    assert.equal(button.getAttribute('aria-disabled'), 'true');
    await t.press(button);
    assert.equal(t.reminders.named('turnOff').length, 1);
    release({ status: 'ok' });
    await settle();
    assert.equal(button.getAttribute('aria-disabled'), null);
  });

  test('unknown: the only line, and nothing is asked', async () => {
    const t = setup({ mode: 'unknown' });
    await settle();
    assert.deepEqual(t.text().filter((s) => s !== ''), [W.title, W.unknown]); // the empty status line aside
    assert.equal(t.root.byTag('button').filter(t.shown).length, 0);
    assert.deepEqual(t.reminders.calls, []);
  });
});

describe('buildNotifications: unlock', () => {
  test('a pasted topic and key are trimmed, sent once, and both fields are cleared when it worked', async () => {
    const t = setup();
    t.type(t.input('ntfy topic'), `  ${TOPIC}  `);
    t.type(t.input('Access key'), ` ${KEY}\n`);
    const key = t.input('Access key');
    const topic = t.input('ntfy topic');
    t.reminders.answers.unlock = () => { t.reminders.set(on()); return { status: 'ok' }; };
    await t.press(t.button('Unlock'));
    assert.deepEqual(t.reminders.named('unlock'), [['unlock', { key: KEY, topic: TOPIC }]]);
    assert.equal(key.value, '');
    assert.equal(topic.value, '');
    assert.equal(t.status(), W.unlocked);
    assert.equal(t.doc.activeElement, t.heading('Reminders'), 'Unlock is gone: the focus is on the section\'s heading');
    assert.ok(t.button('Pause'));
    assert.equal(t.reminders.named('status').length, 1);
    assert.equal(t.reminders.named('devices').length, 1);
  });

  test('a topic of a wrong shape or an empty key sends nothing and says which', async () => {
    const t = setup();
    for (const bad of ['', 'short', 'has a space in it-000', 'x'.repeat(65), 'dot.in-the-topic-0000']) {
      t.type(t.input('ntfy topic'), bad);
      t.type(t.input('Access key'), KEY);
      await t.press(t.button('Unlock'));
      assert.equal(t.status(), 'The topic needs 16 to 64 letters, digits, - or _.', bad);
      assert.equal(t.input('ntfy topic').getAttribute('aria-invalid'), 'true');
      assert.equal(t.doc.activeElement, t.input('ntfy topic'));
    }
    t.type(t.input('ntfy topic'), TOPIC);
    assert.equal(t.input('ntfy topic').getAttribute('aria-invalid'), null, 'typing takes the mark away');
    t.type(t.input('Access key'), '   ');
    await t.press(t.button('Unlock'));
    assert.equal(t.status(), 'Enter your access key.');
    assert.deepEqual(t.reminders.named('unlock'), []);
  });

  test('a refused key stays, to be corrected, with its sentence', async () => {
    const t = setup();
    t.reminders.answers.unlock = { status: 'failed', cause: 'refused' };
    t.type(t.input('ntfy topic'), TOPIC);
    t.type(t.input('Access key'), KEY);
    await t.press(t.button('Unlock'));
    assert.equal(t.status(), 'Not accepted. Check the access key.');
    assert.equal(t.input('Access key').value, KEY);
    assert.equal(t.input('ntfy topic').value, TOPIC);
    assert.equal(t.doc.activeElement, t.button('Unlock'));
  });

  test('one unlock at a time: the button says it works and a second press does nothing', async () => {
    const t = setup();
    let release;
    t.reminders.answers.unlock = () => new Promise((r) => { release = r; });
    t.type(t.input('ntfy topic'), TOPIC);
    t.type(t.input('Access key'), KEY);
    const button = t.button('Unlock');
    await t.press(button);
    assert.equal(button.getAttribute('aria-disabled'), 'true');
    assert.equal(button.getAttribute('title'), 'Working…');
    await t.press(button);
    assert.equal(t.reminders.named('unlock').length, 1);
    release({ status: 'failed', cause: 'offline' });
    await settle();
    assert.equal(button.getAttribute('aria-disabled'), null);
    assert.equal(t.status(), W.offline);
  });

  test('a redraw never replaces the key or the topic being typed, and never moves the focus', async () => {
    const t = setup();
    t.type(t.input('Access key'), 'half-a-ke');
    t.type(t.input('ntfy topic'), 'half-a-to');
    t.input('Access key').focus();
    t.reminders.set({ waiting: true });
    t.reminders.set({ forgotten: true });
    assert.equal(t.input('Access key').value, 'half-a-ke');
    assert.equal(t.input('ntfy topic').value, 'half-a-to');
    assert.equal(t.doc.activeElement, t.input('Access key'));
  });

  test('the key field is emptied when the tab is disposed (Settings closed) and when another tab unlocks', () => {
    const t = setup();
    const key = t.input('Access key');
    t.type(key, KEY);
    t.tab.dispose();
    assert.equal(key.value, '');
    assert.equal(t.reminders.listeners.size, 0);

    const u = setup();
    const other = u.input('Access key');
    u.type(other, KEY);
    u.reminders.set(on());
    assert.equal(other.value, '');
  });

  test('Generate fills the field with 22 characters that are a topic', () => {
    const t = setup();
    t.button('Generate').click();
    assert.equal(t.input('ntfy topic').value, 'BwcHBwcHBwcHBwcHBwcHBw');
    assert.match(t.input('ntfy topic').value, TOPIC_RE);
  });
});

describe('buildNotifications: the topic and the test', () => {
  test('the test is aria-disabled with its reason while the field differs from the stored topic, and sends nothing', async () => {
    const t = setup(on());
    const test = t.button('Send test notification');
    assert.equal(test.getAttribute('aria-disabled'), null);
    t.type(t.input('ntfy topic'), `${TOPIC}x`);
    assert.equal(test.getAttribute('aria-disabled'), 'true');
    assert.equal(test.getAttribute('title'), 'Save the topic first.');
    assert.equal(t.root.byTag('p').find((p) => p.id === test.getAttribute('aria-describedby')).textContent, 'Save the topic first.');
    await t.press(test);
    assert.deepEqual(t.reminders.named('test'), []);
    assert.equal(t.status(), 'Save the topic first.');
    t.type(t.input('ntfy topic'), ` ${TOPIC} `);
    assert.equal(test.getAttribute('aria-disabled'), null, 'spaces around it are no change');
    assert.equal(test.getAttribute('aria-describedby'), null);
  });

  test('a test\'s answer is said, and status is asked after it', async () => {
    const t = setup(on());
    await settle();
    t.reminders.answers.test = { status: 'ok', sent: true, error: null };
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 1000 });
    await t.press(t.button('Send test notification'));
    assert.equal(t.status(), W.testSent);
    assert.equal(t.reminders.named('status').length, 2);
  });

  test('Save topic: the trimmed topic is sent, the field shows it, and the test works again', async () => {
    const t = setup(on());
    const next = 'another-topic_0123456';
    t.reminders.answers.setTopic = (topic) => { t.reminders.set({ topic }); return { status: 'ok' }; };
    t.type(t.input('ntfy topic'), ` ${next} `);
    await t.press(t.button('Save topic'));
    assert.deepEqual(t.reminders.named('setTopic'), [['setTopic', next]]);
    assert.equal(t.input('ntfy topic').value, next);
    assert.equal(t.status(), 'Topic saved.');
    assert.equal(t.button('Send test notification').getAttribute('aria-disabled'), null);
  });

  test('a Save topic that fails keeps the typed text and says why', async () => {
    const t = setup(on());
    t.reminders.answers.setTopic = { status: 'failed', cause: 'offline' };
    t.type(t.input('ntfy topic'), 'another-topic_0123456');
    await t.press(t.button('Save topic'));
    assert.equal(t.input('ntfy topic').value, 'another-topic_0123456');
    assert.equal(t.status(), W.offline);
    t.type(t.input('ntfy topic'), 'bad topic');
    await t.press(t.button('Save topic'));
    assert.equal(t.status(), W.topicShape);
    assert.equal(t.reminders.named('setTopic').length, 1);
  });

  test('a redraw keeps the typed topic; an untouched field follows the stored one (another tab, a corrected answer)', () => {
    const t = setup(on());
    t.reminders.set({ topic: 'the-server-says-this-one' });
    assert.equal(t.input('ntfy topic').value, 'the-server-says-this-one');
    t.type(t.input('ntfy topic'), 'half-typed-topic-00000');
    t.reminders.set({ topic: 'yet-another-topic_000' });
    assert.equal(t.input('ntfy topic').value, 'half-typed-topic-00000');
    assert.equal(t.doc.activeElement, t.input('ntfy topic'));
    assert.equal(t.button('Send test notification').getAttribute('aria-disabled'), 'true');
  });

  test('the topic is emptied from the hidden field when the device goes, and on dispose', () => {
    const t = setup(on());
    const field = t.input('ntfy topic');
    t.reminders.set({ mode: 'locked', topic: null });
    assert.equal(field.value, '');
    const u = setup(on());
    const other = u.input('ntfy topic');
    u.tab.dispose();
    assert.equal(other.value, '');
  });
});

describe('buildNotifications: pause and resume', () => {
  test('the one button stays in place: Pause, then Resume, and the focus stays on it', async () => {
    const t = setup(on());
    const button = t.button('Pause');
    t.reminders.answers.pause = () => { t.reminders.set({ mode: 'paused', quiet: true }); return { status: 'ok' }; };
    await t.press(button);
    assert.equal(button.textContent, 'Resume');
    assert.equal(t.doc.activeElement, button);
    assert.ok(t.text().includes('Paused.'));
    assert.equal(t.status(), W.pausedNow);
    t.reminders.answers.resume = () => { t.reminders.set({ mode: 'on', quiet: false }); return { status: 'ok' }; };
    await t.press(button);
    assert.equal(button.textContent, 'Pause');
    assert.equal(t.status(), W.resumed);
    assert.equal(t.reminders.named('pause').length, 1);
    assert.equal(t.reminders.named('resume').length, 1);
  });

  test('a Pause the server hasn\'t confirmed says so, and the sentence goes when the empty schedule lands', async () => {
    const t = setup(on());
    t.reminders.answers.pause = () => { t.reminders.set({ mode: 'paused', waiting: true, cause: 'offline' }); return { status: 'failed', cause: 'offline' }; };
    await t.press(t.button('Pause'));
    assert.equal(t.status(), 'You\'re offline, so the server hasn\'t confirmed it yet.');
    assert.ok(t.text().includes('Reminders are paused here, but the server hasn\'t confirmed it yet.'));
    t.reminders.set({ waiting: false, cause: null, quiet: true });
    assert.equal(t.status(), '');
    assert.ok(!t.text().includes(W.pausedWaiting));
  });

  test('a Pause that answered after 30 s with the send still running keeps its sentence until quiet', async () => {
    const t = setup(on());
    t.reminders.answers.pause = () => { t.reminders.set({ mode: 'paused', running: true }); return { status: 'failed', cause: 'failed' }; };
    await t.press(t.button('Pause'));
    assert.equal(t.status(), W.pauseUnconfirmed);
    t.reminders.set({ report: report() });
    assert.equal(t.status(), W.pauseUnconfirmed);
    t.reminders.set({ running: false, quiet: true });
    assert.equal(t.status(), '');
  });

  test('the status asked after a press may fail too (offline, the server down): the press\'s sentence stays', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    const t = setup(on());
    await settle();
    mock.timers.tick(1);
    t.reminders.answers.pause = () => { t.reminders.set({ mode: 'paused', waiting: true, cause: 'offline' }); return { status: 'failed', cause: 'offline' }; };
    t.reminders.answers.status = { status: 'failed', cause: 'offline' };
    await t.press(t.button('Pause'));
    assert.equal(t.reminders.named('status').length, 2, 'asked at the opening and after the press');
    assert.equal(t.status(), W.pauseOffline);
  });

  test('a flag that can\'t be written: nothing changed, and the storage sentence stays', async () => {
    const t = setup(on());
    t.reminders.answers.pause = { status: 'failed', cause: 'storage' };
    await t.press(t.button('Pause'));
    assert.equal(t.status(), W.pauseStorage);
    assert.ok(t.button('Pause'));
    t.reminders.set({ report: report() });
    assert.equal(t.status(), W.pauseStorage);
    const u = setup(paused());
    u.reminders.answers.resume = { status: 'failed', cause: 'storage' };
    await u.press(u.button('Resume'));
    assert.equal(u.status(), W.resumeStorage);
  });
});

describe('buildNotifications: status and devices', () => {
  test('asked only while the tab is shown and the device is unlocked', async () => {
    const t = setup(on(), { show: false });
    await settle();
    t.reminders.set({ running: true });
    t.reminders.set({ running: false });
    await settle();
    assert.deepEqual(t.reminders.calls, []);
    t.tab.show();
    t.tab.show();
    await settle();
    assert.equal(t.reminders.named('status').length, 1);
    assert.equal(t.reminders.named('devices').length, 1);
    t.tab.hide();
    t.tab.show();
    await settle();
    assert.equal(t.reminders.named('status').length, 2, 'each opening asks');
    const locked = setup({ mode: 'leaving' });
    await settle();
    assert.deepEqual(locked.reminders.calls, []);
  });

  test('after a send that landed status is asked again, at most once a minute, and never by a timer', async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_800_000_000_000 });
    const t = setup(on());
    await settle();
    const landed = () => { t.reminders.set({ running: true }); t.reminders.set({ running: false }); };
    const asked = () => t.reminders.named('status').length;
    assert.equal(asked(), 1);
    mock.timers.tick(STATUS_AGAIN_MS - 1);
    landed();
    await settle();
    assert.equal(asked(), 1, 'within the minute');
    mock.timers.tick(1);
    landed();
    await settle();
    assert.equal(asked(), 2);
    mock.timers.tick(10 * STATUS_AGAIN_MS);
    await settle();
    assert.equal(asked(), 2, 'time alone asks nothing: no poll');
  });

  test('an opening during a send (an unlock\'s first one) asks again when it lands, within the minute', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    const t = setup();
    await settle();
    t.reminders.set(on({ running: true }));
    await settle();
    assert.equal(t.reminders.named('status').length, 1);
    t.reminders.set({ running: false });
    await settle();
    assert.equal(t.reminders.named('status').length, 2);
    const u = setup(on({ running: true }));
    await settle();
    u.reminders.set({ running: false });
    await settle();
    assert.equal(u.reminders.named('status').length, 2, 'the same for a tab opened during a send');
  });

  test('a send that failed (it is waiting) asks nothing', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    const t = setup(on());
    await settle();
    mock.timers.tick(STATUS_AGAIN_MS);
    t.reminders.set({ running: true });
    t.reminders.set({ running: false, waiting: true, cause: 'failed' });
    await settle();
    assert.equal(t.reminders.named('status').length, 1);
  });

  test('after a press here the landing asks at once, within the minute', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    const t = setup(paused());
    await settle();
    t.reminders.answers.resume = () => { t.reminders.set({ mode: 'on', running: true }); return { status: 'ok' }; };
    await t.press(t.button('Resume'));
    assert.equal(t.reminders.named('status').length, 1);
    t.reminders.set({ running: false });
    await settle();
    assert.equal(t.reminders.named('status').length, 2);
  });

  test('an answer for a device that is gone, and an answer older than a newer one, change nothing', async () => {
    const answers = [];
    const t = setup(on(), { answers: { status: () => new Promise((r) => answers.push(r)) } });
    t.tab.hide();
    t.tab.show();
    answers[1]({ ...FAKE_STATUS, count: 2, lastSync: AT });
    await settle();
    answers[0]({ ...FAKE_STATUS, count: 1, lastSync: AT });
    await settle();
    assert.ok(t.text().some((s) => s.startsWith('2 reminders on the server')), 'the newer one stays');
    t.tab.hide();
    t.tab.show();
    t.reminders.set({ mode: 'locked', topic: null });
    answers[2]({ ...FAKE_STATUS, count: 9, lastSync: AT });
    await settle();
    t.reminders.set(on({ running: false }));
    assert.ok(!t.text().some((s) => s.startsWith('9 reminders')), 'the old device\'s answer is dropped');
  });

  test('a list or status that fails says why and keeps what was there', async () => {
    const t = setup(on(), { answers: { devices: { status: 'ok', devices: DEVICES } } });
    await settle();
    t.reminders.answers.devices = { status: 'failed', cause: 'busy', retryAfter: 120 };
    t.tab.hide();
    t.tab.show();
    await settle();
    assert.equal(t.status(), 'Too many tries. Try again in 2 minutes.');
    assert.equal(t.rows().length, 2);
  });
});

describe('buildNotifications: the settings', () => {
  test('the lead times are written as the user changes them, and a failed write puts the stored list back', async () => {
    const t = setup(on({ defaults: Object.freeze([1440]) }));
    const box = t.root.byClass('rem-box')[0];
    const hour = box.byTag('input').find((i) => i.type === 'checkbox' && i.parent.textContent === '1 hour before');
    t.reminders.answers.change = ({ defaults }) => { t.reminders.set({ defaults: Object.freeze([...defaults]) }); return { status: 'ok' }; };
    hour.checked = true;
    hour.fire('change');
    await settle();
    assert.deepEqual(t.reminders.named('change'), [['change', { defaults: [60, 1440] }]]);
    t.reminders.answers.change = { status: 'failed', cause: 'storage' };
    hour.checked = false;
    hour.fire('change');
    await settle();
    assert.equal(hour.checked, true, 'the stored list is shown again');
    assert.equal(t.status(), W.saveStorage);
  });

  test('a custom lead time: added by the button, removed by its ×', async () => {
    const t = setup(on());
    const box = t.root.byClass('rem-box')[0];
    const amount = box.byTag('input').find((i) => i.type === 'number');
    t.reminders.answers.change = ({ defaults }) => { t.reminders.set({ defaults: Object.freeze([...defaults]) }); return { status: 'ok' }; };
    t.type(amount, '90');
    await t.press(box.byTag('button').find((b) => b.textContent === '＋ Add'));
    await t.press(box.byTag('button').find((b) => b.textContent === '×'));
    assert.deepEqual(t.reminders.named('change'), [['change', { defaults: [90] }], ['change', { defaults: [] }]]);
  });

  test('a lead time another tab removes under the focus leaves it on the Default lead times heading', () => {
    const t = setup(on({ defaults: Object.freeze([90]) }));
    t.root.byClass('rem-box')[0].byTag('button').find((b) => b.textContent === '×').focus();
    t.reminders.set({ defaults: Object.freeze([]) });
    assert.equal(t.doc.activeElement, t.heading('Default lead times'));
  });

  test('a redraw never replaces an amount being typed, nor a lead box being written', async () => {
    const t = setup(on());
    const amount = t.root.byClass('rem-box')[0].byTag('input').find((i) => i.type === 'number');
    t.type(amount, '45');
    t.reminders.set({ defaults: Object.freeze([60]) });
    assert.equal(amount.value, '45');
    assert.equal(t.doc.activeElement, amount);
  });

  test('the all-day time: written when changed; an empty value puts the stored one back and writes nothing', async () => {
    const t = setup(on({ allDayTime: '09:00' }));
    const input = t.input('All-day reminder time');
    assert.equal(input.type, 'time');
    input.value = '';
    input.fire('change');
    assert.equal(input.value, '09:00');
    assert.deepEqual(t.reminders.named('change'), []);
    input.value = '07:30:00';
    input.fire('change');
    await settle();
    assert.deepEqual(t.reminders.named('change'), [['change', { allDayTime: '07:30' }]]);
    t.reminders.answers.change = { status: 'failed', cause: 'storage' };
    t.reminders.set({ allDayTime: '07:30' });
    input.value = '10:00';
    input.fire('change');
    await settle();
    assert.equal(input.value, '07:30');
  });

  test('Include titles: off unless stored on, written on a change, back on a failure', async () => {
    const t = setup(on());
    const input = t.root.byTag('label').find((l) => l.className === 'switch').byTag('input')[0];
    assert.equal(input.checked, false);
    assert.equal(input.getAttribute('role'), 'switch');
    t.reminders.answers.change = { status: 'failed', cause: 'storage' };
    input.checked = true;
    input.fire('change');
    await settle();
    assert.deepEqual(t.reminders.named('change'), [['change', { includeTitles: true }]]);
    assert.equal(input.checked, false);
    assert.equal(t.status(), W.saveStorage);
  });
});

describe('buildNotifications: devices and turning off', () => {
  const open = async (more = {}) => {
    const t = setup(on(), { answers: { devices: { status: 'ok', devices: DEVICES } }, ...more });
    await settle();
    return t;
  };

  test('Forget asks first; no asks nothing of the engine', async () => {
    const t = await open();
    t.sayNo();
    await t.press(t.rows()[1].byTag('button')[0]);
    assert.equal(t.asked.length, 1);
    assert.equal(t.asked[0].title, 'Forget this device?');
    assert.equal(t.asked[0].text, 'Its data is deleted from the server.');
    assert.equal(t.asked[0].danger, true);
    assert.deepEqual(t.reminders.named('forget'), []);
  });

  test('Forget: the row goes, and the focus goes to the Devices heading', async () => {
    const t = await open();
    t.reminders.answers.forget = { status: 'ok', list: { status: 'ok', devices: [DEVICES[0]] } };
    await t.press(t.rows()[1].byTag('button')[0]);
    assert.deepEqual(t.reminders.named('forget'), [['forget', 'fedcba9876543210']]);
    assert.equal(t.rows().length, 1);
    assert.equal(t.status(), W.deviceForgotten);
    assert.equal(t.doc.activeElement, t.heading('Devices with this key'));
  });

  test('Forget done but the list not asked: the row goes all the same, with why', async () => {
    const t = await open();
    t.reminders.answers.forget = { status: 'ok', list: { status: 'failed', cause: 'off' } };
    await t.press(t.rows()[1].byTag('button')[0]);
    assert.equal(t.rows().length, 1);
    assert.equal(t.status(), W.off);
  });

  test('a Forget that fails keeps the rows and says why', async () => {
    const t = await open();
    t.reminders.answers.forget = { status: 'failed', cause: 'failed' };
    await t.press(t.rows()[1].byTag('button')[0]);
    assert.equal(t.rows().length, 2);
    assert.equal(t.status(), W.noAnswer);
  });

  test('this device\'s Forget is Turn off, with Turn off\'s question', async () => {
    const t = await open();
    await t.press(t.rows()[0].byTag('button')[0]);
    assert.equal(t.asked[0].title, 'Turn reminders off?');
    assert.equal(t.asked[0].text, W.turnOffText);
    assert.deepEqual(t.reminders.named('forget'), []);
    assert.equal(t.reminders.named('turnOff').length, 1);
  });

  test('Turn off asks first; yes turns off, and the focus goes to the heading', async () => {
    const t = await open();
    const off = t.button('Turn reminders off');
    assert.ok(off.className.split(' ').includes('danger-btn'));
    t.sayNo();
    await t.press(off);
    assert.deepEqual(t.reminders.named('turnOff'), []);
    const u = await open();
    u.reminders.answers.turnOff = () => { u.reminders.set({ mode: 'locked', topic: null }); return { status: 'ok' }; };
    await u.press(u.button('Turn reminders off'));
    assert.equal(u.reminders.named('turnOff').length, 1);
    assert.ok(u.button('Unlock'));
    assert.equal(u.doc.activeElement, u.heading('Reminders'));
  });

  test('a Turn off the server can\'t hear of leaves the leaving text and Try again', async () => {
    const t = await open();
    t.reminders.answers.turnOff = () => { t.reminders.set({ mode: 'leaving' }); return { status: 'failed', cause: 'offline' }; };
    await t.press(t.button('Turn reminders off'));
    assert.ok(t.text().includes(W.leaving));
    assert.equal(t.status(), W.offline);
    t.reminders.answers.turnOff = () => { t.reminders.set({ mode: 'locked', topic: null }); return { status: 'ok' }; };
    await t.press(t.button('Try again'));
    assert.equal(t.asked.length, 1, 'Try again asks no question');
    assert.equal(t.reminders.named('turnOff').length, 2);
    assert.ok(t.button('Unlock'));
    assert.equal(t.doc.activeElement, t.heading('Reminders'));
    assert.equal(t.status(), W.turnedOff);
  });

  test('one question at a time', async () => {
    const waiting = [];
    const t = await open({ question: () => new Promise((r) => waiting.push(r)) });
    await t.press(t.button('Turn reminders off'));
    await t.press(t.rows()[1].byTag('button')[0]);
    assert.equal(waiting.length, 1);
    waiting[0](false);
    await settle();
  });

  test('a press that answers after Settings closed changes nothing', async () => {
    const t = setup(on());
    let release;
    t.reminders.answers.setTopic = () => new Promise((r) => { release = r; });
    await t.press(t.button('Save topic'));
    t.tab.dispose();
    release({ status: 'failed', cause: 'offline' });
    await settle();
    assert.equal(t.status(), '');
  });
});

describe('buildNotifications: what worked is said, while it is true (review U27-1)', () => {
  const unlockAs = async (state) => {
    const t = setup();
    t.reminders.answers.unlock = () => { t.reminders.set(state); return { status: 'ok' }; };
    t.type(t.input('ntfy topic'), TOPIC);
    t.type(t.input('Access key'), KEY);
    await t.press(t.button('Unlock'));
    return t;
  };

  test('each press that worked, and the sentence goes when the mode moves on', async () => {
    const pausing = setup(on());
    pausing.reminders.answers.pause = () => { pausing.reminders.set({ mode: 'paused' }); return { status: 'ok' }; };
    await pausing.press(pausing.button('Pause'));
    assert.equal(pausing.status(), W.pausedNow);
    pausing.reminders.set({ report: report() });
    assert.equal(pausing.status(), W.pausedNow, 'the same mode keeps it');
    pausing.reminders.set({ mode: 'on' });
    assert.equal(pausing.status(), '');

    const resuming = setup(paused());
    resuming.reminders.answers.resume = () => { resuming.reminders.set({ mode: 'on' }); return { status: 'ok' }; };
    await resuming.press(resuming.button('Resume'));
    assert.equal(resuming.status(), W.resumed);
    resuming.reminders.set({ mode: 'paused' });
    assert.equal(resuming.status(), '');

    const unlocking = await unlockAs(on());
    assert.equal(unlocking.status(), W.unlocked);
    unlocking.reminders.set({ mode: 'paused' });
    assert.equal(unlocking.status(), '');
    const still = await unlockAs(paused()); // a device that was forgotten while paused: an unlock leaves `paused`
    assert.equal(still.status(), W.unlockedPaused);
    still.reminders.set({ mode: 'on' });
    assert.equal(still.status(), '');

    const off = setup(on());
    off.reminders.answers.turnOff = () => { off.reminders.set({ mode: 'locked', topic: null }); return { status: 'ok' }; };
    await off.press(off.button('Turn reminders off'));
    assert.equal(off.status(), W.turnedOff);
    off.reminders.set(on());
    assert.equal(off.status(), '');

    const forgetting = setup(on(), { answers: { devices: { status: 'ok', devices: DEVICES } } });
    await settle();
    forgetting.reminders.answers.forget = { status: 'ok', list: { status: 'ok', devices: [DEVICES[0]] } };
    await forgetting.press(forgetting.rows()[1].byTag('button')[0]);
    assert.equal(forgetting.status(), W.deviceForgotten);
    forgetting.reminders.set({ mode: 'locked', topic: null });
    assert.equal(forgetting.status(), '');
  });

  test('a Pause answered after another tab resumed says nothing', async () => {
    const t = setup(on());
    t.reminders.answers.pause = { status: 'ok' }; // the mode is `on` again when the answer comes
    await t.press(t.button('Pause'));
    assert.equal(t.status(), '');
  });
});

describe('buildNotifications: a Turn off the server has not heard (review U27-2)', () => {
  const failing = async (cause, mode) => {
    const t = setup(on());
    t.reminders.answers.turnOff = () => { t.reminders.set({ mode }); return { status: 'failed', cause }; };
    await t.press(t.button('Turn reminders off'));
    return t;
  };

  test('its sentence goes when the engine\'s own retry has deleted the device', async () => {
    for (const cause of ['offline', 'failed']) {
      const t = await failing(cause, 'leaving');
      assert.equal(t.status(), failureText({ cause }, 'off'));
      t.reminders.set({ waiting: true });
      assert.equal(t.status(), failureText({ cause }, 'off'), 'still leaving: it stays');
      t.reminders.set({ mode: 'locked', topic: null });
      assert.equal(t.status(), '', cause);
    }
  });

  test('a retry that landed before the answer leaves no sentence; a flag that could not be written keeps its own', async () => {
    const late = await failing('failed', 'locked');
    assert.equal(late.status(), '');
    const unwritten = await failing('storage', 'on');
    assert.equal(unwritten.status(), W.offStorage);
    unwritten.reminders.set({ report: report() });
    assert.equal(unwritten.status(), W.offStorage);
  });
});

describe('buildNotifications: the buttons are filled like the other tabs\' (review U27-3)', () => {
  test('section actions have no class of their own; Unlock is primary, Forget a small ghost, Turn off a ghost in danger', async () => {
    const locked = setup();
    assert.equal(locked.button('Generate').className, '');
    assert.equal(locked.button('Unlock').className, 'primary-btn');
    assert.equal(setup({ mode: 'leaving', topic: TOPIC }).button('Try again').className, '');
    const t = setup(on(), { answers: { devices: { status: 'ok', devices: DEVICES } } });
    await settle();
    for (const text of ['Pause', 'Generate', 'Save topic', 'Send test notification']) assert.equal(t.button(text).className, '', text);
    assert.equal(setup(paused()).button('Resume').className, '');
    assert.equal(t.rows()[1].byTag('button')[0].className, 'ghost-btn small');
    assert.equal(t.button('Turn reminders off').className, 'ghost-btn danger-btn');
  });
});
