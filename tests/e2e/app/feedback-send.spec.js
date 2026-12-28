// Send feedback's Send (v1.9.1; the brief's Tests, "FS"): what goes out on a press, each answer's line, and the form while a report is under way. `page.route`
// stands for the server here, but in FS8 and FS10, which start a real `mp-server` with a stand-in for Folio behind it (tests/helpers/fake-folio.js), and in
// FS9, which asks the shared server (feedback off). The route's own tests are tests/server/feedback-proxy.test.js, the form's rules are in
// tests/unit/ui-feedback.test.js and the request's in tests/unit/net-feedback-send.test.js. The rest of the form is feedback.spec.js.
//
// Desktop unless a test says otherwise (FS11 runs at every width); FS1 is `@smoke` (Firefox and WebKit too). Chromium gets `clipboard-read` and
// `clipboard-write` where Copy is read back.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   FS1   the report taken after the wait, or not the preview's; a field more in the body; the form or the draft kept after a sent report; the focus lost
//   FS2   two statuses' lines swapped; a second try; the form closed or emptied after a failure
//   FS3   Settings not busy while sending; its other tabs not held; no deadline
//   FS4   no wait for a young form; a wait to 3.0 s only
//   FS5   no 30 seconds; a failed send starting them
//   FS6   the details taken at the press; the draft dropped after a failure or kept after a success; a write to storage
//   FS7   the message or the frames kept as they came; a request of the form's besides the report
//   FS8   the key, the address or `app` not sent by the route; a refused connection answered as sent
//   FS9   the 404's line another's
//   FS10  the hidden field in the Tab order or the accessibility tree; its text sent as it is; a filled field sent as empty
//   FS11  a row of buttons that doesn't wrap; a primary button with no border in forced colors; the focus lost after a send; a send's line parted from the buttons

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { startFakeFolio } from '../../helpers/fake-folio.js';
import { allowOriginForTest, guard } from '../../helpers/guard.js';
import { REPO_ROOT, startServer } from '../../helpers/mpserver.js';
import { snapshot } from '../../helpers/snapshot.js';
import { REAL_URL } from '../../helpers/urls.js';
import { textOf } from '../../../src/net/feedback.js';
import { noWebGL, seedList, seedSeen, storeIdle, waitBooted } from './support.js';

const ROUTE = '/api/feedback';
const FS7_PATH = '/__fs7.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

const REFUSALS = Object.freeze({
  FS2: 'FS2 refuses the report and cuts the connection on purpose (page.route)',
  FS5: 'FS5 answers 503 to the first sends on purpose (page.route)',
  FS6: 'FS6 answers 503 to a send on purpose (page.route)',
  FS7: 'FS7 answers 503 so that the form sends again without the 30 seconds (page.route)',
  FS8: 'FS8 stops the stand-in for Folio on purpose: the real route answers 503',
  FS9: 'FS9 presses Send where feedback is off: the real server answers 404',
  FS11: 'FS11 answers 503 on purpose, for the line (page.route)',
});

guard({
  allow: (testInfo) => {
    const id = testInfo.title.split('. ')[0];
    const allowed = Object.hasOwn(REFUSALS, id) ? [{ match: /Failed to load resource/, kind: 'console.error', reason: REFUSALS[id] }] : [];
    if (id === 'FS7') allowed.push({ match: /[\s\S]/, kind: 'page error', reason: 'FS7 throws errors made from stored values on purpose' });
    return allowed;
  },
});

const desktop = (testInfo) => test.skip(['tablet', 'mobile'].includes(testInfo.project.name), 'desktop only: the widths are FS11\'s');

const settingsOf = (page) => page.getByRole('dialog', { name: 'Settings', exact: true });
/** The form in its place, Settings' Feedback tab. */
const formOf = (page) => settingsOf(page).getByRole('tabpanel', { name: 'Feedback', exact: true });
const footerButton = (page) => page.locator('#feedback-button');
const textBox = (form) => form.getByRole('textbox', { name: /^(What happened\?|What's your idea\?)$/ });
const stepsBox = (form) => form.getByRole('textbox', { name: 'Steps to make it happen (optional)', exact: true });
const emailBox = (form) => form.getByRole('textbox', { name: 'Your email (optional, only to reply)', exact: true });
const buttonOf = (form, name) => form.getByRole('button', { name, exact: true });
const press = (form, name) => buttonOf(form, name).click();
/** Close Settings with Done, and the form in it. */
async function done(page) {
  await press(settingsOf(page), 'Done');
  await expect(settingsOf(page)).toHaveCount(0);
}
const status = (form) => form.getByRole('status').and(form.locator('.fb-status'));
const detailsBox = (form) => form.getByRole('checkbox', { name: 'Include technical details', exact: true });
const sentToast = (page) => page.locator('.toast-text', { hasText: 'Report sent. Thank you!' });

/** The route, answered by the test: `answer()` gives what `route.fulfill` takes, 'abort', or 'hold' (never answered). Gives the requests it got. */
async function standFor(page, answer) {
  const requests = [];
  await page.route((url) => url.pathname === ROUTE, async (route) => {
    const request = route.request();
    requests.push({ method: request.method(), headers: await request.allHeaders(), body: request.postData() });
    const made = answer();
    if (made === 'hold') return;
    if (made === 'abort') await route.abort('connectionreset');
    else await route.fulfill(made);
  });
  return requests;
}

const json = (status, value, headers = {}) => ({ status, headers, contentType: 'application/json', body: JSON.stringify(value) });

async function openReady(page) {
  await seedSeen(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}

/** By keyboard, so the footer's button has the focus in every engine. */
async function openForm(page) {
  await footerButton(page).press('Enter');
  const form = formOf(page);
  await expect(form).toBeVisible();
  await expect(textBox(form)).toBeFocused();
  return form;
}

test('FS1. Send: the toast, the form emptied in its tab, the focus kept; the body is the report the preview showed and the envelope, nothing more @smoke', async ({ page }, testInfo) => {
  desktop(testInfo);
  const requests = await standFor(page, () => json(201, { ok: true, id: 'r_1' }));
  await openReady(page);
  const form = await openForm(page);
  await textBox(form).fill('The list jumps when I open a card ✓');
  await stepsBox(form).fill('1. open a card');
  await emailBox(form).fill('me@example.test');
  await form.getByRole('checkbox', { name: 'Include technical details', exact: true }).check();
  const shown = await form.locator('pre').textContent();
  await buttonOf(form, 'Send').press('Enter');
  await expect(page.locator('.toast-text')).toHaveText('Report sent. Thank you!');
  // the form stays, as one just opened
  for (const box of [textBox(form), stepsBox(form), emailBox(form)]) await expect(box).toHaveValue('');
  await expect(detailsBox(form)).not.toBeChecked();
  await expect(form.locator('pre')).toBeHidden();
  await expect(buttonOf(form, 'Send')).toBeFocused();
  await done(page);
  await expect(footerButton(page)).toBeFocused();

  expect(requests).toHaveLength(1);
  const [request] = requests;
  expect(request.method).toBe('POST');
  expect(request.headers['content-type']).toBe('application/json');
  expect(request.headers.cookie).toBeUndefined();
  const body = JSON.parse(request.body);
  expect(Object.keys(body)).toEqual(['v', 'kind', 'text', 'steps', 'email', 'details', 'website', 'elapsed']);
  const { v, website, elapsed, ...report } = body;
  expect(textOf(report)).toBe(shown);
  expect([v, website]).toEqual([1, '']);
  expect(elapsed).toBeGreaterThanOrEqual(3.2);
  expect(elapsed).toBeLessThan(60);

  // the draft is gone
  const again = await openForm(page);
  await expect(textBox(again)).toHaveValue('');
  await expect(again.getByText('Your unfinished report is back.', { exact: true })).toBeHidden();
});

const OFF = "This site doesn't take reports. Copy the report or download it instead.";
const UNDELIVERED = "The report couldn't be delivered. Try again later, or copy it or download it.";
const UNSURE = "It isn't certain that the report arrived. Try again later, or copy it or download it.";
const REFUSED = "The server didn't accept the report. Copy it or download it instead.";

test('FS2. each answer\'s line: the form stays with the text, Copy still works, and one request each', async ({ page, context }, testInfo) => {
  desktop(testInfo);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  let answer;
  const requests = await standFor(page, () => answer);
  await openReady(page);
  const form = await openForm(page);
  const rows = [
    ['404', json(404, { error: 'not found' }), OFF],
    ['405', json(405, { error: 'method not allowed' }), OFF],
    ['429', json(429, { error: 'too many requests' }, { 'Retry-After': '600' }), 'Too many reports from your network. Try again in 10 minutes, or copy the report or download it.'],
    ['429, hours', json(429, { error: 'too many requests' }, { 'Retry-After': '7200' }), 'Too many reports from your network. Try again in 2 hours, or copy the report or download it.'],
    ['503', json(503, { error: 'not delivered' }), UNDELIVERED],
    ['201 without an id', json(201, { ok: true }), UNDELIVERED],
    ['504', json(504, { error: 'no answer' }), UNSURE],
    ['500', json(500, { error: 'x' }), UNSURE],
    ['a lost connection', 'abort', UNSURE],
    ['400', json(400, { error: 'text' }), REFUSED],
    ['403', json(403, { error: 'x' }), REFUSED],
    ['413', json(413, { error: 'too large' }), REFUSED],
    ['415', json(415, { error: 'send application/json' }), REFUSED],
    ['offline', 'offline', "You're offline. Send it later, or copy the report or download it."],
  ];
  for (const [i, [name, made, line]] of rows.entries()) {
    const text = `row ${i}.`;
    await textBox(form).fill(text);
    answer = made;
    const before = requests.length;
    if (made === 'offline') await context.setOffline(true);
    await press(form, 'Send');
    await expect(form.getByRole('alert'), name).toHaveText(line);
    await expect(form.getByRole('alert'), name).toBeInViewport();
    expect(requests.length - before, `${name}: one request`).toBe(made === 'offline' ? 0 : 1);
    await expect(textBox(form), name).toHaveValue(text);
    await expect(form.locator('.fb-status'), name).toHaveText('');
    await expect(buttonOf(form, 'Send'), name).not.toHaveAttribute('aria-disabled', 'true');
    await press(form, 'Copy report');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()), name).toContain(text);
    await expect(form.getByRole('alert'), name).toBeHidden();
    if (made === 'offline') await context.setOffline(false);
  }
  expect(requests.length, 'never sent again by itself').toBe(rows.length - 1);
  await expect(form).toBeVisible();
});

test('FS3. a held answer: busy, Done, ✕, Esc, the other tabs and a second press wait; after 12 seconds it says that it isn\'t certain', async ({ page }, testInfo) => {
  desktop(testInfo);
  await page.clock.install();
  const requests = await standFor(page, () => 'hold');
  await openReady(page);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  const form = await openForm(page);
  await textBox(form).fill('held');
  await press(form, 'Send');
  await expect(status(form)).toHaveText('Sending…');
  await expect(buttonOf(form, 'Send')).toHaveAttribute('aria-disabled', 'true');
  expect(await status(form).evaluate((e) => e.closest('[aria-busy="true"]') === null), 'the Sending… line is in no busy element').toBe(true);
  await expect(buttonOf(form, 'Idea')).toHaveAttribute('aria-disabled', 'true');
  const settings = settingsOf(page);
  const tab = (name) => settings.getByRole('tab', { name, exact: true });
  for (const held of [buttonOf(settings, 'Done'), buttonOf(settings, 'Close'), tab('About'), tab('Data')]) await expect(held).toHaveAttribute('aria-disabled', 'true');
  await page.clock.runFor(3500);
  await expect.poll(() => requests.length).toBe(1);

  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await buttonOf(settings, 'Close').click({ force: true }); // ✕
  await buttonOf(settings, 'Done').click({ force: true });
  await tab('About').click({ force: true });
  await tab('Feedback').focus();
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowUp', 'Home', 'End']) await page.keyboard.press(key);
  await expect(tab('Feedback')).toHaveAttribute('aria-selected', 'true');
  await buttonOf(form, 'Send').click({ force: true });
  await buttonOf(form, 'Copy report').click({ force: true });
  await page.clock.runFor(11_000);
  await expect(form).toBeVisible();
  await expect(status(form)).toHaveText('Sending…');
  await expect(form.getByRole('alert')).toBeHidden();
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(requests).toHaveLength(1);

  await page.clock.runFor(1500);
  await expect(form.getByRole('alert')).toHaveText(UNSURE);
  await expect(buttonOf(form, 'Send')).not.toHaveAttribute('aria-disabled', 'true');
  await expect(status(form)).toHaveText('');
  await expect(textBox(form)).toHaveValue('held');
  expect(requests).toHaveLength(1);
  await done(page);
});

/** Stop the page's clock, so nothing waited for passes by itself (`page.clock.install()` came before the page). */
const holdClock = async (page) => page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));

test('FS4. "Report this" and Send at once: the request comes when the form is 3.2 seconds old, with an elapsed over 3', async ({ page }, testInfo) => {
  desktop(testInfo);
  await page.clock.install();
  const requests = await standFor(page, () => json(201, { ok: true, id: 'r_4' }));
  await openReady(page);
  await page.evaluate(async () => {
    const { showToast } = await import('/src/ui/toasts.js');
    showToast(document, { text: 'The list could not be saved.', kind: 'error' });
  });
  await holdClock(page);
  await page.locator('.toast').getByRole('button', { name: 'Report this', exact: true }).click();
  const form = formOf(page);
  await expect(textBox(form)).toHaveValue(/The app showed/);
  await press(form, 'Send');
  await expect(status(form)).toHaveText('Sending…');
  await page.clock.runFor(3100);
  await expect(status(form)).toHaveText('Sending…');
  expect(requests, 'nothing goes out before 3.2 s').toHaveLength(0);
  await page.clock.runFor(100);
  await expect.poll(() => requests.length).toBe(1);
  await expect(sentToast(page)).toBeVisible();
  const { elapsed } = JSON.parse(requests[0].body);
  expect(elapsed).toBeGreaterThan(3);
  expect(elapsed).toBe(3.2);
});

test('FS5. 30 seconds after a sent report the next can\'t be sent, and a failed send doesn\'t start them', async ({ page }, testInfo) => {
  desktop(testInfo);
  await page.clock.install();
  let answer = json(503, { error: 'not delivered' });
  const requests = await standFor(page, () => answer);
  await openReady(page);
  await holdClock(page);
  let form = await openForm(page);
  await textBox(form).fill('first');
  await page.clock.runFor(4000);
  await press(form, 'Send');
  await expect(form.getByRole('alert')).toHaveText(UNDELIVERED);
  await press(form, 'Send'); // at once: nothing was sent, so nothing to wait for
  await expect.poll(() => requests.length, { message: 'a failed send starts no wait' }).toBe(2);
  await expect(buttonOf(form, 'Send')).not.toHaveAttribute('aria-disabled', 'true');
  answer = json(201, { ok: true, id: 'r_5' });
  await press(form, 'Send');
  await expect(sentToast(page)).toBeVisible();
  await expect(textBox(form)).toHaveValue('');
  expect(requests).toHaveLength(3);

  await textBox(form).fill('second');
  await press(form, 'Send');
  await expect(form.getByRole('alert')).toHaveText('You just sent a report. Wait 30 seconds.');
  await expect(buttonOf(form, 'Send')).not.toHaveAttribute('aria-disabled', 'true');
  await done(page); // closing Settings doesn't end the 30 seconds
  form = await openForm(page);
  await expect(textBox(form)).toHaveValue('second');
  await page.clock.runFor(29_000);
  await press(form, 'Send');
  await expect(form.getByRole('alert')).toHaveText('You just sent a report. Wait 1 second.');
  expect(requests, 'nothing was sent within the 30 seconds').toHaveLength(3);
  await page.clock.runFor(1000);
  await press(form, 'Send');
  await expect(sentToast(page)).toBeVisible();
  expect(requests).toHaveLength(4);
});

/** An uncaught error as an event (no page error is raised), with a frame of the page's own address: the log notes it. */
const noteError = (page, message) => page.evaluate((text) => {
  const error = new TypeError(text);
  error.stack = `TypeError: ${text}\n    at draw (${location.origin}/src/ui/list.js:12:34)`;
  window.dispatchEvent(new ErrorEvent('error', { error, message: `Uncaught TypeError: ${text}`, filename: `${location.origin}/src/ui/list.js` }));
}, message);

test('FS6. the body holds no error noted after the form opened; the draft after a failure, a success and a reload; a send writes nothing', async ({ page }, testInfo) => {
  desktop(testInfo);
  let answer = json(503, { error: 'not delivered' });
  const requests = await standFor(page, () => answer);
  await openReady(page);
  await storeIdle(page);
  const before = await snapshot(page);
  await noteError(page, 'item.early is not a function');
  let form = await openForm(page);
  await noteError(page, 'item.late is not a function');
  await textBox(form).fill('kept after a failure');
  await detailsBox(form).check();
  await press(form, 'Send');
  await expect(form.getByRole('alert')).toHaveText(UNDELIVERED);
  const body = requests[0].body;
  expect(body).toContain('item.early');
  expect(body).not.toContain('item.late');
  await storeIdle(page);
  expect(await snapshot(page), 'a failed send writes nothing').toEqual(before);

  // the draft after a failure
  await done(page);
  form = await openForm(page);
  await expect(textBox(form)).toHaveValue('kept after a failure');
  await expect(form.getByText('Your unfinished report is back.', { exact: true })).toBeVisible();

  // ... after a success
  answer = json(201, { ok: true, id: 'r_6' });
  await press(form, 'Send');
  await expect(sentToast(page)).toBeVisible();
  await storeIdle(page);
  expect(await snapshot(page), 'a sent report writes nothing').toEqual(before);
  await expect(textBox(form)).toHaveValue('');
  await done(page);
  form = await openForm(page);
  await expect(textBox(form)).toHaveValue('');
  await expect(form.getByText('Your unfinished report is back.', { exact: true })).toBeHidden();

  // ... and after a reload: it lives in memory only
  await textBox(form).fill('lost with the page');
  await done(page);
  form = await openForm(page);
  await expect(textBox(form)).toHaveValue('lost with the page');
  await done(page);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  form = await openForm(page);
  await expect(textBox(form)).toHaveValue('');
  expect(requests).toHaveLength(2);
});

test('FS7. errors the browser makes from stored values are sent without any of them, and nothing else goes out', async ({ page }, testInfo) => {
  desktop(testInfo);
  const TOPIC = 'ntfyTopicLettersOnly'; // letters only, 20
  const TOKEN = 'e2eSecretToken_-'.repeat(3).slice(0, 43);
  const DEVICE_ID = 'abcdef0123456789';
  const TITLES = ['Zanzibarquokka pangolinvisit marmaladeshop', 'Xylophonemarmot'];
  const THEME = 'Quetzalcoatl Sunset';
  const MARKS = [...TITLES[0].split(' '), ...TITLES, 'Quetzalcoatl', 'Sunset', TOPIC, TOKEN, DEVICE_ID, 'e2eSecretToken'];

  const now = Date.now();
  const list = TITLES.map((title, i) => ({
    id: `t_fs7_${i}`, title, due: '', description: '', color: '', iconId: null, attachments: [], completed: false, createdAt: now, updatedAt: now, completedAt: null,
  }));
  await seedList(page, list, {
    local: {
      'mp.reminders': JSON.stringify({ enabled: true, paused: false, includeTitles: false, defaults: [], allDayTime: '09:00' }),
      'mp.reminders.device': JSON.stringify({ token: TOKEN, deviceId: DEVICE_ID, topic: TOPIC }),
      'hw.mp_custom_themes_v1': JSON.stringify([{ id: 'custom-fs7', name: THEME, vars: {}, particles: {} }]),
    },
  });
  // the reminders engine of a profile with a device sends its schedule: the test's server has reminders off, so the answer is the test's
  let scheduled = 0;
  await page.route((url) => url.pathname.startsWith('/api/reminders/'), (route) => {
    scheduled += 1;
    return route.fulfill({ status: 204 });
  });
  // FB7's errors (feedback.spec.js): a same-origin module of the test's own throws each uncaught, as one of the app's would be.
  await page.route((url) => url.pathname === FS7_PATH, (route) => route.fulfill({
    contentType: 'text/javascript; charset=utf-8',
    body: `
export const ops = {
  json: (v) => JSON.parse(v.title),
  url: (v) => new URL(v.title),
  select: (v) => document.querySelector('##' + v.title),
  inOp: (v) => 'due' in v.title,
  map: (v) => new Map([v.title]),
  zone: (v) => new Intl.DateTimeFormat('en', { timeZone: v.title }),
  regex: (v) => new RegExp('(' + v.title),
  topic: (v) => 'x' in v.topic,
  token: (v) => 'x' in v.token,
  thrown: (v) => { throw v.title; },
  theme: (v) => JSON.parse(v.theme),
  themeZone: (v) => new Intl.DateTimeFormat('en', { timeZone: v.theme }),
  asProperty: (v) => { const o = {}; o[v.title] = function raised() { null.x(); }; o[v.title](); },
};
// a task of its own by a message, which the page's fake clock leaves alone (a fake timer's throw would only be logged)
export function raise(names, v) {
  for (const name of names) {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => ops[name](v);
    port2.postMessage(0);
  }
}
`,
  }));
  const requests = await standFor(page, () => json(503, { error: 'not delivered' }));
  await page.clock.install();
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect.poll(() => scheduled, { message: 'the load\'s schedule is sent' }).toBeGreaterThan(0);
  await storeIdle(page);
  await page.evaluate(async (path) => { await import(path); }, FS7_PATH);

  // every request from here on
  const all = [];
  page.on('request', (r) => { if (!r.url().startsWith('blob:')) all.push(r); });
  const batches = [['json', 'url', 'select', 'inOp', 'map'], ['zone', 'regex', 'topic', 'token', 'thrown'], ['theme', 'themeZone', 'asProperty']];
  for (const [i, names] of batches.entries()) {
    for (const [n, title] of TITLES.entries()) {
      const errors = [];
      const hear = (e) => errors.push(e);
      page.on('pageerror', hear);
      await page.evaluate(async ([path, ops, values]) => (await import(path)).raise(ops, values), [FS7_PATH, names, { title, topic: TOPIC, token: TOKEN, theme: THEME }]);
      await expect.poll(() => errors.length, { message: `batch ${i} of title ${n} raised` }).toBe(names.length);
      page.off('pageerror', hear);
      const form = await openForm(page);
      await textBox(form).fill('broke');
      await detailsBox(form).check();
      await page.clock.runFor(3500); // the form is old enough: nothing to wait for
      const before = requests.length;
      await press(form, 'Send');
      await expect(form.getByRole('alert')).toHaveText(UNDELIVERED);
      expect(requests.length - before).toBe(1);
      const { body, headers } = requests.at(-1);
      expect(body).toContain('__fs7.js:'); // the noted errors are in the report
      expect(headers.cookie).toBeUndefined();
      expect(headers.authorization).toBeUndefined();
      const sent = `${body}\n${JSON.stringify(headers)}`;
      for (const mark of MARKS) expect(sent, `batch ${i}, title ${n}: ${mark}`).not.toContain(mark);
      await done(page);
    }
  }
  const others = [];
  for (const r of all) {
    const url = new URL(r.url());
    for (const mark of MARKS) expect(`${r.url()}\n${JSON.stringify(await r.allHeaders())}`).not.toContain(mark);
    if (url.pathname !== ROUTE && url.pathname !== '/version.json') others.push(`${r.method()} ${url.pathname}`);
  }
  expect(others).toEqual([]);
});

/** A real `mp-server` of this checkout with a stand-in for Folio behind its route, and the page on it (FS8, FS10). */
const withFolio = test.extend({
  site: async ({}, use, testInfo) => { // eslint-disable-line no-empty-pattern
    const key = randomBytes(32).toString('hex');
    const folio = await startFakeFolio({ key });
    let srv = null;
    try {
      srv = await startServer({ dev: true, env: { FEEDBACK_PROXY_KEY: key, FEEDBACK_URL: folio.url, CSP_MODE: 'enforce', MP_KEYS: '' } });
      expect(fs.realpathSync(srv.root), 'the server serves this checkout').toBe(fs.realpathSync(REPO_ROOT));
      allowOriginForTest(testInfo, srv.url);
      await use({ srv, folio, key });
    } finally {
      await srv?.stop();
      await folio.stop();
    }
  },
  baseURL: async ({ site }, use) => { await use(site.srv.url); },
});

withFolio('FS8. through a real server: the report arrives at Folio with the key, the address and the app; with Folio stopped, the line', async ({ page, site }, testInfo) => {
  desktop(testInfo);
  await page.clock.install();
  await openReady(page);
  const form = await openForm(page);
  await textBox(form).fill('through the real route');
  await page.clock.runFor(3500);
  await press(form, 'Send');
  await expect(sentToast(page)).toBeVisible();
  await expect(textBox(form)).toHaveValue('');
  expect(site.folio.requests).toHaveLength(1);
  const [request] = site.folio.requests;
  expect(request.path).toBe('/api/feedback/mp');
  expect(request.headers['x-mp-proxy-key']).toBe(site.key);
  expect(request.headers['x-mp-client-address']).toBe('127.0.0.1');
  expect(JSON.parse(request.body)).toMatchObject({ app: 'mp', kind: 'problem', text: 'through the real route' });
  expect(site.folio.reports.map((r) => [r.app, r.text])).toEqual([['mp', 'through the real route']]);

  await page.clock.runFor(31_000);
  await site.folio.stop();
  await textBox(form).fill('Folio is away');
  await page.clock.runFor(3500);
  await press(form, 'Send');
  await expect(form.getByRole('alert')).toHaveText(UNDELIVERED);
  await expect(textBox(form)).toHaveValue('Folio is away');
  expect(site.folio.reports).toHaveLength(1);
});

test('FS9. where feedback is off, Send says that this site takes no reports', async ({ page }, testInfo) => {
  desktop(testInfo);
  await openReady(page);
  const form = await openForm(page);
  await textBox(form).fill('nobody takes this');
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === ROUTE);
  await press(form, 'Send');
  expect((await answered).status()).toBe(404);
  await expect(form.getByRole('alert')).toHaveText(OFF);
  await expect(textBox(form)).toHaveValue('nobody takes this');
});

withFolio('FS10. the hidden field is out of sight and of reach; filled by a script, only "filled" goes out, nothing reaches Folio and the form doesn\'t say sent', async ({ page, site }, testInfo) => {
  desktop(testInfo);
  await openReady(page);
  const form = await openForm(page);
  const hidden = form.locator('input[name="website"]');
  await expect(hidden).toHaveCount(1);
  await expect(hidden).toHaveAttribute('tabindex', '-1');
  await expect(hidden).toHaveAttribute('aria-hidden', 'true');
  await expect(hidden).toHaveAttribute('autocomplete', 'off');
  const seen = await hidden.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return { width: box.width, height: box.height, position: style.position, clip: style.clipPath };
  });
  expect(seen.width, 'out of sight').toBeLessThanOrEqual(1);
  expect(seen.height).toBeLessThanOrEqual(1);
  expect(seen.position).toBe('absolute');
  expect(seen.clip).toBe('inset(50%)');
  await expect(form.getByRole('textbox'), 'not in the accessibility tree: the three fields only').toHaveCount(3);

  const places = [];
  for (let i = 0; i < 24; i += 1) {
    await page.keyboard.press('Tab');
    places.push(await page.evaluate(() => document.activeElement.getAttribute('name')));
  }
  expect(places.filter((name) => name === 'website'), 'never focused by the Tab ring').toEqual([]);

  const MARK = 'https://spam.example.test/QUOKKAMARK';
  await textBox(form).fill('a bot wrote this');
  await hidden.evaluate((el, mark) => { el.value = mark; }, MARK);
  const sent = page.waitForRequest((r) => new URL(r.url()).pathname === ROUTE);
  await press(form, 'Send');
  const body = (await sent).postData();
  expect(body).toContain('"website":"filled"');
  expect(body).not.toContain('QUOKKAMARK');
  await expect(form.getByRole('alert')).toHaveText(UNDELIVERED);
  await expect(sentToast(page)).toHaveCount(0);
  await expect(textBox(form)).toHaveValue('a bot wrote this');
  expect(site.folio.requests, 'nothing reaches Folio').toEqual([]);
});

/** The buttons at the form's end, as FS11 checks them. */
const FOOTER = ['Download', 'Copy report', 'Send'];

/** By keyboard alone: from the text, Tab until the named button of the form's row has the focus. */
async function tabTo(page, name) {
  for (let i = 0; i < 30; i += 1) {
    if (await page.evaluate((label) => document.activeElement.textContent === label && document.activeElement.closest('.fb-actions') !== null, name)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${name}`);
}

test('FS11. at every width and at 320 px: the three buttons and the line in view, no sideways scroll, the keyboard alone, forced colors', async ({ page }) => {
  const requests = await standFor(page, () => json(503, { error: 'not delivered' }));
  await openReady(page);
  for (const width of [null, 320]) {
    if (width !== null) await page.setViewportSize({ width, height: 640 });
    const what = width === null ? 'the project\'s width' : `${width} px`;
    const form = await openForm(page);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(`by the keyboard at ${what}`);
    const before = requests.length;
    await tabTo(page, 'Send');
    await page.keyboard.press('Enter');
    await expect(form.getByRole('alert'), what).toHaveText(UNDELIVERED);
    expect(requests.length - before).toBe(1);
    await expect(buttonOf(form, 'Send'), `${what}: the focus stays on Send`).toBeFocused();
    await expect(form.getByRole('alert'), what).toBeInViewport({ ratio: 1 });
    for (const name of FOOTER) await expect(buttonOf(form, name), `${what}: ${name}`).toBeInViewport({ ratio: 1 });
    await expect(buttonOf(settingsOf(page), 'Done'), `${what}: Done`).toBeInViewport({ ratio: 1 });
    const sideways = await settingsOf(page).evaluate((el) => {
      const panel = el.querySelector('#settings-panel-feedback');
      const box = el.getBoundingClientRect();
      return { page: document.documentElement.scrollWidth - window.innerWidth, body: panel.scrollWidth - panel.clientWidth, left: box.left, right: window.innerWidth - box.right };
    });
    expect(sideways.page, `${what}: the page`).toBeLessThanOrEqual(0);
    expect(sideways.body, `${what}: the tab's panel`).toBeLessThanOrEqual(0);
    expect(Math.min(sideways.left, sideways.right), `${what}: the dialog stays on the screen`).toBeGreaterThanOrEqual(0);

    await page.emulateMedia({ forcedColors: 'active' });
    for (const name of FOOTER) {
      const edge = await buttonOf(form, name).evaluate((el) => {
        const style = getComputedStyle(el);
        return { style: style.borderTopStyle, width: parseFloat(style.borderTopWidth), color: style.borderTopColor };
      });
      expect(edge.style, `${what}, forced colors: ${name} has an edge`).toBe('solid');
      expect(edge.width).toBeGreaterThanOrEqual(1);
      expect(edge.color).not.toBe('rgba(0, 0, 0, 0)');
      await expect(buttonOf(form, name)).toBeInViewport({ ratio: 1 });
    }
    await expect(form.getByRole('alert'), `${what}, forced colors`).toBeInViewport({ ratio: 1 });
    await page.emulateMedia({ forcedColors: 'none' });

    await page.keyboard.press('Escape');
    await expect(settingsOf(page)).toHaveCount(0);
    await expect(footerButton(page), `${what}: the focus is back`).toBeFocused();
  }
});
