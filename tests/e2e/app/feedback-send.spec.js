// Send feedback's Send (v1.9.1; the brief's Tests, "FS"): what goes out on a press, each answer's line, and the form while a report is under way. `page.route`
// stands for the server here (the route's own tests are tests/server/feedback-proxy.test.js); the form's rules are in tests/unit/ui-feedback.test.js and the
// request's in tests/unit/net-feedback-send.test.js. The rest of the form is feedback.spec.js.
//
// Desktop unless a test says otherwise; FS1 is `@smoke` (Firefox and WebKit too). Chromium gets `clipboard-read` and `clipboard-write` where Copy is read back.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   FS1   the report taken after the wait, or not the preview's; a field more in the body; the draft kept after a sent report; no focus back
//   FS2   two statuses' lines swapped; a second try; the form closed or emptied after a failure
//   FS3   the dialog not busy while sending; no deadline

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { textOf } from '../../../src/net/feedback.js';
import { noWebGL, seedSeen, waitBooted } from './support.js';

const ROUTE = '/api/feedback';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard({
  allow: (testInfo) => (testInfo.title.startsWith('FS2. ')
    ? [{ match: /Failed to load resource/, kind: 'console.error', reason: 'FS2 refuses the report and cuts the connection on purpose (page.route)' }]
    : []),
});

const desktop = (testInfo) => test.skip(['tablet', 'mobile'].includes(testInfo.project.name), 'desktop only: the widths are FS11\'s');

const dialogOf = (page) => page.getByRole('dialog', { name: 'Send feedback', exact: true });
const footerButton = (page) => page.locator('#feedback-button');
const textBox = (dialog) => dialog.getByRole('textbox', { name: /^(What happened\?|What's your idea\?)$/ });
const stepsBox = (dialog) => dialog.getByRole('textbox', { name: 'Steps to make it happen (optional)', exact: true });
const emailBox = (dialog) => dialog.getByRole('textbox', { name: 'Your email (optional, only to reply)', exact: true });
/** A button of the form; `Close` is the action bar's (the head's ✕ has the same name). */
const buttonOf = (dialog, name) => (name === 'Close' ? dialog.locator('.dlg-actions') : dialog).getByRole('button', { name, exact: true });
const press = (dialog, name) => buttonOf(dialog, name).click();
const status = (dialog) => dialog.getByRole('status').and(dialog.locator('.fb-status'));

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
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await expect(textBox(dialog)).toBeFocused();
  return dialog;
}

test('FS1. Send: the toast, the form gone, the focus back; the body is the report the preview showed and the envelope, nothing more @smoke', async ({ page }, testInfo) => {
  desktop(testInfo);
  const requests = await standFor(page, () => json(201, { ok: true, id: 'r_1' }));
  await openReady(page);
  const dialog = await openForm(page);
  await textBox(dialog).fill('The list jumps when I open a card ✓');
  await stepsBox(dialog).fill('1. open a card');
  await emailBox(dialog).fill('me@example.test');
  await dialog.getByRole('checkbox', { name: 'Include technical details', exact: true }).check();
  const shown = await dialog.locator('pre').textContent();
  await press(dialog, 'Send');
  await expect(page.locator('.toast-text')).toHaveText('Report sent. Thank you!');
  await expect(dialog).toHaveCount(0);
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
  const dialog = await openForm(page);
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
    await textBox(dialog).fill(text);
    answer = made;
    const before = requests.length;
    if (made === 'offline') await context.setOffline(true);
    await press(dialog, 'Send');
    await expect(dialog.getByRole('alert'), name).toHaveText(line);
    await expect(dialog.getByRole('alert'), name).toBeInViewport();
    expect(requests.length - before, `${name}: one request`).toBe(made === 'offline' ? 0 : 1);
    await expect(textBox(dialog), name).toHaveValue(text);
    await expect(dialog.locator('.fb-status'), name).toHaveText('');
    await expect(dialog, name).not.toHaveAttribute('aria-busy', 'true');
    await press(dialog, 'Copy report');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()), name).toContain(text);
    await expect(dialog.getByRole('alert'), name).toBeHidden();
    if (made === 'offline') await context.setOffline(false);
  }
  expect(requests.length, 'never sent again by itself').toBe(rows.length - 1);
  await expect(dialog).toBeVisible();
});

test('FS3. a held answer: busy, Close, ✕, Esc and a second press wait; after 12 seconds it says that it isn\'t certain', async ({ page }, testInfo) => {
  desktop(testInfo);
  await page.clock.install();
  const requests = await standFor(page, () => 'hold');
  await openReady(page);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  const dialog = await openForm(page);
  await textBox(dialog).fill('held');
  await press(dialog, 'Send');
  await expect(status(dialog)).toHaveText('Sending…');
  await expect(dialog).toHaveAttribute('aria-busy', 'true');
  await page.clock.runFor(3500);
  await expect.poll(() => requests.length).toBe(1);

  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click({ force: true }); // ✕
  await buttonOf(dialog, 'Close').click({ force: true });
  await buttonOf(dialog, 'Send').click({ force: true });
  await buttonOf(dialog, 'Copy report').click({ force: true });
  await page.clock.runFor(11_000);
  await expect(dialog).toBeVisible();
  await expect(status(dialog)).toHaveText('Sending…');
  await expect(dialog.getByRole('alert')).toBeHidden();
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(requests).toHaveLength(1);

  await page.clock.runFor(1500);
  await expect(dialog.getByRole('alert')).toHaveText(UNSURE);
  await expect(dialog).not.toHaveAttribute('aria-busy', 'true');
  await expect(status(dialog)).toHaveText('');
  await expect(textBox(dialog)).toHaveValue('held');
  expect(requests).toHaveLength(1);
  await buttonOf(dialog, 'Close').click();
  await expect(dialog).toHaveCount(0);
});
