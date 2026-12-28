// Send feedback (v1.9.0; roadmap section 7 v1.9.0 and the brief's Tests, "FB"): the form's entry points, what the report holds, Copy, Download, the draft, the
// secrets an error message must not carry, and that nothing is sent without a press of Send (v1.9.1; Send itself is feedback-send.spec.js'). The report's rules
// are in tests/unit/net-feedback.test.js, the form's in tests/unit/ui-feedback.test.js, the hook's in tests/unit/ui-components.test.js (FB8 is "Report this",
// from an error message).
//
// v2.0.0: the form is Settings' Feedback tab. FB11 is the page with no Settings, FB8b a task dialog on top and FB16 a Settings under another dialog: there the form
// has a dialog of its own.
//
// Only FB1 is `@smoke`: Firefox and WebKit stop at its toast (Playwright's permissions to read the clipboard are Chromium's). Chromium gets
// `clipboard-read` and `clipboard-write` in the tests that read it back; FB10 gets none.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   FB1   the text given to Copy built before the last input; no footer listener
//   FB2   no ⋯ item; the footer or ⋯ opening the old dialog; the tab click taking the focus into the form; the focus not back on the opener
//   FB3   another text for Download than the preview's; another type
//   FB4   the steps dropped at a switch to Idea; a check left out, Send's too
//   FB5   the details not ticked into the report; a noted error left out; the details kept when unticked; the preview's row squeezed
//   FB6   a request made while the form is used without a press of Send; a write to storage
//   FB7   the message kept as it came; the frames kept as they came
//   FB8   no hook set by main.js; no `back`; a theme's name kept, or the app's own sentences cut; a button while the form is open; the message behind the
//         draft; an Undo toast given the button
//   FB9   no draft; the draft stored
//   FB10  a success toast after a refused copy
//   FB11  the footer's button wired only at `ready`; a failed page with no dialog for the form
//   FB12  the preview not wrapping; a long word widening the dialog
//   FB13  the refusal line left below the email field; no scroll to it; no border on the refused field
//   FB14  no forced-colors rule for the footer's button
//   FB15  no Feedback tab, or after About; About keeping its button; a Close button in the tab; the draft lost at a change of tab or at Done
//   FB8b  Settings opened over a task dialog
//   FB16  Settings under another dialog switched to its tab instead of the form's dialog
//   FB16b the covered Feedback tab taken for a shown form (nothing to see at Report this); a second form beside it; the form not put back
//   FB17  Report this offered on the Feedback tab, or not on another tab; not switching the open Settings

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { snapshot } from '../../helpers/snapshot.js';
import { fakes, setFake } from '../classic/inline-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { SETTINGS_TABS } from '../../../src/ui/settings/dialog.js';
import { CREATED_NOT_SAVED, SEARCH_NOT_SAVED } from '../../../src/ui/sort.js';
import {
  blobTypes, cardOfApp, downloadOf, noWebGL, openEdit, scrollToTop, seedApp, seedList, seedSeen, stampOf, storeIdle, waitBooted, watchBlobTypes,
} from './support.js';

const BROKEN = 'FB11: this build does not start';
const FB7_PATH = '/__fb7.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard({
  allow: (testInfo) => {
    if (testInfo.title.startsWith('FB7. ')) return [{ match: /[\s\S]/, kind: 'page error', reason: 'FB7 throws errors made from stored values on purpose' }];
    if (testInfo.title.startsWith('FB11. ')) return [{ match: BROKEN, kind: 'page error', reason: 'FB11 makes main.js throw on purpose' }];
    return [];
  },
});

const STAMP = stampOf();
const NOTHING_WRITTEN = '(nothing written)';

const settingsOf = (page) => page.getByRole('dialog', { name: 'Settings', exact: true });
/** The form in its place, Settings' Feedback tab (there is none while the tab is not the one shown). */
const formOf = (page) => settingsOf(page).getByRole('tabpanel', { name: 'Feedback', exact: true });
/** The form's own dialog: a page with no Settings, and a Settings under another dialog. */
const dialogOf = (page) => page.getByRole('dialog', { name: 'Send feedback', exact: true });
const footerButton = (page) => page.locator('#feedback-button');
const textBox = (dialog) => dialog.getByRole('textbox', { name: /^(What happened\?|What's your idea\?)$/ });
const stepsBox = (dialog) => dialog.getByRole('textbox', { name: 'Steps to make it happen (optional)', exact: true });
const emailBox = (dialog) => dialog.getByRole('textbox', { name: 'Your email (optional, only to reply)', exact: true });
const detailsBox = (dialog) => dialog.getByRole('checkbox', { name: 'Include technical details', exact: true });
const preview = (dialog) => dialog.getByRole('region', { name: 'The report', exact: true });
/** A press of one of the form's buttons. */
const press = (form, name) => form.getByRole('button', { name, exact: true }).click();
/** Close Settings with Done, and the form in it. */
async function done(page) {
  await press(settingsOf(page), 'Done');
  await expect(settingsOf(page)).toHaveCount(0);
}
const reportText = (dialog) => dialog.locator('pre').textContent();

/** A known user's page at `/`, ready and with no first-load dialog. */
async function openReady(page) {
  await seedSeen(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}

async function openForm(page) {
  await footerButton(page).click();
  const form = formOf(page);
  await expect(form).toBeVisible();
  await expect(textBox(form)).toBeFocused();
  return form;
}

const clipboardOn = (context) => context.grantPermissions(['clipboard-read', 'clipboard-write']);
/** The clipboard's text with \n line ends: the Windows clipboard holds \r\n for each \n that was written to it. */
const readClipboard = (page) => page.evaluate(async () => (await navigator.clipboard.readText()).replaceAll('\r\n', '\n'));

/** An error event as a page's own uncaught one, without raising a page error (the matrix does the same). */
const dispatchError = (page, { message, name = 'TypeError', frames }) => page.evaluate(([m, n, lines]) => {
  const error = new Error(m);
  error.name = n;
  error.stack = `${n}: ${m}\n${lines.map((l) => `    at ${l.name} (${location.origin}/${l.path})`).join('\n')}`;
  window.dispatchEvent(new ErrorEvent('error', { error, message: `Uncaught ${n}: ${m}`, filename: `${location.origin}/${lines[0].path.split(':')[0]}` }));
}, [message, name, frames]);

test('FB1. the footer\'s button, a problem, Copy: the toast, and the clipboard holds the preview\'s text @smoke', async ({ page, context, browserName }) => {
  const chromium = browserName === 'chromium';
  if (chromium) await clipboardOn(context);
  await openReady(page);
  const dialog = await openForm(page);
  await textBox(dialog).fill('The list jumps when I open a card');
  await press(dialog, 'Show the report');
  await expect(preview(dialog)).toBeVisible();
  await textBox(dialog).press('End');
  await textBox(dialog).pressSequentially('!');
  const text = await reportText(dialog);
  expect(text).toContain('The list jumps when I open a card!');
  await press(dialog, 'Copy report');
  await expect(page.locator('.toast-text')).toHaveText('Report copied.');
  await expect(dialog).toBeVisible();
  if (chromium) expect(await readClipboard(page)).toBe(text);
});

test('FB2. each entry point by mouse and by keyboard, and the focus is back where it was', async ({ page }) => {
  await openReady(page);
  const form = formOf(page);
  const closed = async (focused) => {
    await page.keyboard.press('Escape');
    await expect(settingsOf(page)).toHaveCount(0);
    await expect(focused).toBeFocused();
  };
  const onTheTab = async () => {
    await expect(textBox(form)).toBeFocused();
    await expect(settingsOf(page).getByRole('tab', { name: 'Feedback', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(dialogOf(page), 'no dialog of its own').toHaveCount(0);
  };

  // the footer
  await footerButton(page).click();
  await onTheTab();
  await closed(footerButton(page));
  await footerButton(page).press('Enter');
  await onTheTab();
  await closed(footerButton(page));

  // ⋯, its last item
  const more = page.getByRole('button', { name: 'More options', exact: true });
  await scrollToTop(page);
  await more.click();
  const items = page.getByRole('menuitem');
  await expect(items.last()).toHaveText('Send feedback');
  await items.last().click();
  await onTheTab();
  await closed(more);
  await scrollToTop(page);
  await more.press('Enter');
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: 'Send feedback', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await onTheTab();
  await closed(more);

  // ⚙️ afterwards: the last tab again, and the focus on the tab, not in the form
  const gear = page.getByRole('button', { name: 'Open settings', exact: true });
  await gear.click();
  const tab = settingsOf(page).getByRole('tab', { name: 'Feedback', exact: true });
  await expect(tab).toBeFocused();
  await expect(textBox(form)).toBeVisible();
  // by the tab keys: the focus stays in the tab list
  await page.keyboard.press('ArrowUp');
  await expect(settingsOf(page).getByRole('tab', { name: 'Data', exact: true })).toBeFocused();
  await expect(form).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(tab).toBeFocused();
  await expect(textBox(form)).toBeVisible();
  await closed(gear);
});

test('FB3. Download: the name, the type and the bytes are the preview\'s', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 27, 9, 5, 7));
  await watchBlobTypes(page);
  await openReady(page);
  const dialog = await openForm(page);
  await textBox(dialog).fill('Ünï ✓ 🎉 a problem');
  await emailBox(dialog).fill('me@example.test');
  await press(dialog, 'Show the report');
  const text = await reportText(dialog);
  const file = await downloadOf(page, () => press(dialog, 'Download'));
  expect(file.name).toBe('master-procrastinator-feedback-2026-12-27.txt');
  expect(file.text).toBe(text);
  expect(Object.values(await blobTypes(page))).toEqual(['text/plain;charset=utf-8']);
  await expect(page.locator('.toast-text')).toHaveText(`Downloaded ${file.name}`);
  await expect(dialog).toBeVisible();
});

test('FB4. an idea; the steps come back; both checks', async ({ page }) => {
  await openReady(page);
  const dialog = await openForm(page);
  await stepsBox(dialog).fill('1. open the list');
  await press(dialog, 'Idea');
  await expect(dialog.getByRole('button', { name: 'Idea', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(stepsBox(dialog)).toHaveCount(0);
  await press(dialog, 'Show the report');
  await expect(preview(dialog)).toContainText(`The idea:\n${NOTHING_WRITTEN}`);

  await press(dialog, 'Copy report');
  await expect(dialog.getByRole('alert')).toHaveText('Write your idea first.');
  await expect(textBox(dialog)).toBeFocused();
  await expect(textBox(dialog)).toHaveAttribute('aria-invalid', 'true');
  expect(await page.locator('.toast-text').count(), 'no toast (read once: a toast that would leave by itself still counts)').toBe(0);
  await textBox(dialog).fill('a dark mode for the calendar');
  await expect(dialog.getByRole('alert')).toBeHidden();
  await expect(textBox(dialog)).not.toHaveAttribute('aria-invalid', 'true');
  await expect(preview(dialog)).toContainText('The idea:\na dark mode for the calendar');
  await expect(preview(dialog)).not.toContainText('Steps:');

  await emailBox(dialog).fill('nope@');
  await press(dialog, 'Download');
  await expect(dialog.getByRole('alert')).toHaveText('Check the email address, or leave it empty.');
  await expect(emailBox(dialog)).toBeFocused();
  await expect(emailBox(dialog)).toHaveAttribute('aria-invalid', 'true');
  // Changes on purpose in v1.9.1: Send, the third way out, checks the same.
  const posts = [];
  page.on('request', (r) => { if (r.method() === 'POST') posts.push(r.url()); });
  await press(dialog, 'Send');
  await expect(dialog.getByRole('alert')).toHaveText('Check the email address, or leave it empty.');
  await expect(emailBox(dialog)).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Send', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  expect(posts).toEqual([]);
  await emailBox(dialog).fill('');

  await press(dialog, 'Problem');
  await expect(stepsBox(dialog)).toHaveValue('1. open the list');
  await expect(preview(dialog)).toContainText('Steps:\n1. open the list');
});

test('FB5. ticked: the preview opens with the page\'s own details and the noted errors; unticked they go', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 27, 9, 5, 7));
  await openReady(page);
  await dispatchError(page, { message: 'item.nope is not a function', frames: [{ name: 'draw', path: 'src/ui/list.js:12:34' }] });
  await dispatchError(page, { message: 'item.nope is not a function', frames: [{ name: 'draw', path: 'src/ui/list.js:12:34' }] });
  const dialog = await openForm(page);
  await textBox(dialog).fill('something broke');
  await expect(preview(dialog)).toBeHidden();
  await expect(detailsBox(dialog)).not.toBeChecked();
  await detailsBox(dialog).check();
  await expect(preview(dialog)).toBeVisible();

  const own = await page.evaluate(() => ({
    major: /Chrome\/(\d+)/.exec(navigator.userAgent)[1],
    system: /Windows/.test(navigator.userAgent) ? 'Windows' : 'Linux', // the project's device is a Windows Chrome; the frames do not depend on it
    window: `${window.innerWidth}×${window.innerHeight} at ${Math.round(window.devicePixelRatio * 100) / 100}×`,
  }));
  const text = await reportText(dialog);
  expect(text).toContain(`Technical details:\nBuild: ${STAMP.version} (${STAMP.build})\nBrowser: Chrome ${own.major}\nSystem: ${own.system}\nWindow: ${own.window}\n`);
  expect(text).toContain('Recent uncaught errors:\n1. 09:05:07 TypeError: item.nope is not a function (2 times)\n   at draw (src/ui/list.js:12:34)');
  expect(text).not.toContain('Mozilla');
  // the report keeps its own box, however tall the form: it is never squeezed to a line
  expect(await preview(dialog).evaluate((el) => el.clientHeight)).toBeGreaterThan(150);

  await detailsBox(dialog).uncheck();
  await expect(preview(dialog)).not.toContainText('Technical details:');
  await expect(preview(dialog)).toContainText('something broke');
});

// Changes on purpose in v1.9.1: the form has a Send; nothing goes out without a press of it, as strictly as before.
test('FB6. nothing is sent without a press of Send and nothing is stored, from the opening to the closing', async ({ page, context }) => {
  await clipboardOn(context);
  await openReady(page);
  await storeIdle(page);
  const before = await snapshot(page);
  const requests = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('blob:')) requests.push({ url: r.url(), method: r.method(), body: r.postData() });
  });
  const dialog = await openForm(page);
  await textBox(dialog).fill('a problem');
  await stepsBox(dialog).fill('steps');
  await emailBox(dialog).fill('me@example.test');
  await detailsBox(dialog).check();
  await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  await press(dialog, 'Copy report');
  await expect(page.locator('.toast-text')).toHaveText('Report copied.');
  await downloadOf(page, () => press(dialog, 'Download'));
  await textBox(dialog).press('Enter');
  await emailBox(dialog).press('Enter');
  await done(page);
  await storeIdle(page);
  const strays = requests.filter((r) => !(new URL(r.url).pathname === '/version.json' && r.method === 'GET' && r.body === null && new URL(r.url).search === ''));
  expect(strays).toEqual([]);
  expect(await snapshot(page)).toEqual(before);
});

test('FB7. errors the browser makes from stored values reach the report without any of them', async ({ page }) => {
  const TOPIC = 'ntfyTopicLettersOnly'; // letters only, 20
  const TOKEN = 'e2eSecretToken_-'.repeat(3).slice(0, 43);
  const DEVICE_ID = 'abcdef0123456789';
  const TITLES = ['Zanzibarquokka pangolinvisit marmaladeshop', 'Xylophonemarmot']; // one is a single word
  const THEME = 'Quetzalcoatl Sunset';
  const MARKS = [...TITLES[0].split(' '), ...TITLES, 'Quetzalcoatl', 'Sunset', TOPIC, TOKEN, DEVICE_ID, 'e2eSecretToken'];

  const now = Date.now();
  const list = TITLES.map((title, i) => ({
    id: `t_fb7_${i}`, title, due: '', description: '', color: '', iconId: null, attachments: [], completed: false, createdAt: now, updatedAt: now, completedAt: null,
  }));
  await seedList(page, list, {
    local: {
      'mp.reminders': JSON.stringify({ enabled: true, paused: false, includeTitles: false, defaults: [], allDayTime: '09:00' }),
      'mp.reminders.device': JSON.stringify({ token: TOKEN, deviceId: DEVICE_ID, topic: TOPIC }),
      'hw.mp_custom_themes_v1': JSON.stringify([{ id: 'custom-fb7', name: THEME, vars: {}, particles: {} }]),
    },
  });
  // the reminders engine of a profile with a device sends its schedule: the test's server has reminders off, so the answer is the test's
  await page.route((url) => url.pathname.startsWith('/api/reminders/'), (route) => route.fulfill({ status: 204 }));
  // A same-origin module of the test's own, so the frames have an own address; every error is thrown uncaught, as one of the app's would be.
  await page.route((url) => url.pathname === FB7_PATH, (route) => route.fulfill({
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
  // a frame that names a property after the value: \`at Object.raised [as <title>] (…)\`
  asProperty: (v) => { const o = {}; o[v.title] = function raised() { null.x(); }; o[v.title](); },
};
export function raise(names, v) {
  for (const name of names) setTimeout(() => ops[name](v), 0);
}
`,
  }));
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);

  const batches = [['json', 'url', 'select', 'inOp', 'map'], ['zone', 'regex', 'topic', 'token', 'thrown'], ['theme', 'themeZone', 'asProperty']];
  const seen = [];
  for (const [i, names] of batches.entries()) {
    for (const [n, title] of TITLES.entries()) {
      const errors = [];
      const hear = (e) => errors.push(e);
      page.on('pageerror', hear);
      await page.evaluate(async ([path, ops, values]) => (await import(path)).raise(ops, values), [FB7_PATH, names, { title, topic: TOPIC, token: TOKEN, theme: THEME }]);
      await expect.poll(() => errors.length, { message: `batch ${i} of title ${n} raised` }).toBe(names.length);
      page.off('pageerror', hear);
      const dialog = await openForm(page);
      await textBox(dialog).fill('broke');
      await detailsBox(dialog).check();
      const text = await reportText(dialog);
      seen.push(text);
      for (const mark of MARKS) expect(text, `batch ${i}, title ${n}: ${mark}`).not.toContain(mark);
      expect(text).toContain('Recent uncaught errors:\n1. ');
      expect(text).toContain('__fb7.js:');
      await done(page);
    }
  }
  const all = seen.join('\n');
  // what is kept of them is there: the page did note these errors
  for (const kept of ['JSON that could not be read', 'not a valid URL', "Failed to execute 'querySelector' on 'Document'", 'message left out', 'A value that is not an error was thrown']) {
    expect(all, kept).toContain(kept);
  }
});

const errorToast = (page) => page.locator('.toast.toast-error');
const reportThis = (page) => page.locator('.toast').getByRole('button', { name: 'Report this', exact: true });
const prefill = (shown) => `The app showed: “${shown}”\n\nWhat I was doing: `;
const plainItem = (id, title) => ({
  id, title, due: '', description: '', color: '', iconId: null, attachments: [], completed: false, createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000, completedAt: null,
});
/** A toast raised by the app's own module (the page's instance, so main.js's hook answers it). */
const raiseToast = (page, text, kind = 'error') => page.evaluate(async ([t, k]) => {
  const { showToast } = await import('/src/ui/toasts.js');
  showToast(document, { text: t, kind: k });
}, [text, kind]);
/** Stop the page's clock, so a toast's 6 seconds can't run out under a slow run. */
const holdClock = async (page) => page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));

async function openList(page, config) {
  await page.clock.install();
  await seedList(page, [plainItem('t_a', 'Alpha'), plainItem('t_b', 'Bravo')]);
  await fakes(page, config);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
}
const boxOf = (page, title) => cardOfApp(page, title).first().getByRole('checkbox', { name: WORDS.markComplete(title), exact: true });

test('FB8. Report this on a refused action: the form starts with the message, and the focus goes back to the card\'s control, by mouse and by keyboard', async ({ page }) => {
  await openList(page, { lsFail: ['hw.tasks'] });
  const dialog = formOf(page);
  const box = boxOf(page, 'Bravo');

  await box.click();
  await expect(errorToast(page).locator('.toast-text')).toHaveText(WORDS.full);
  await holdClock(page);
  await reportThis(page).click();
  await expect(textBox(dialog)).toHaveValue(prefill(WORDS.full));
  await expect(textBox(dialog)).toBeFocused();
  expect(await textBox(dialog).evaluate((el) => el.selectionStart === el.value.length), 'the caret is at the end').toBe(true);
  await expect(dialog.getByRole('button', { name: 'Problem', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(detailsBox(dialog)).not.toBeChecked();
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(box, 'the toast\'s button is gone: the control that had the focus when the message came').toBeFocused();

  // by keyboard: Tab to the button, Enter, Esc
  await page.clock.resume();
  await press(await reopenDraft(page), 'Start over');
  await page.keyboard.press('Escape');
  await box.focus();
  await page.keyboard.press('Space');
  await expect(errorToast(page).locator('.toast-text')).toHaveText(WORDS.full);
  await holdClock(page);
  await expect(box).toBeFocused();
  const button = reportThis(page);
  for (let i = 0; i < 60 && !await button.evaluate((el) => el === document.activeElement); i += 1) await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(textBox(dialog)).toHaveValue(prefill(WORDS.full));
  await expect(textBox(dialog)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(box).toBeFocused();
});

/** The footer's button, the form it opens. */
async function reopenDraft(page) {
  await footerButton(page).click();
  const form = formOf(page);
  await expect(form).toBeVisible();
  return form;
}

test('FB8b. Report this over an open task dialog: the form opens in a dialog of its own, no Settings, and the task dialog keeps its text', async ({ page }) => {
  await openList(page, { lsFail: ['hw.tasks'] });
  const task = await openEdit(page, 'Alpha');
  const title = task.getByRole('textbox', { name: 'Title', exact: true });
  const save = task.getByRole('button', { name: 'Save', exact: true });
  await title.fill('Alpha edited');
  await save.click();
  await expect(task.locator('.toast-text')).toHaveText(WORDS.full);
  await holdClock(page);
  await reportThis(page).click();
  const dialog = dialogOf(page);
  await expect(textBox(dialog)).toHaveValue(prefill(WORDS.full));
  await expect(textBox(dialog)).toBeFocused();
  // Settings over a task dialog would put About's Reload and classic link in reach, and neither waits for the words typed below
  await expect(settingsOf(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(task).toBeVisible();
  await expect(title).toHaveValue('Alpha edited');
  await expect(save).toBeFocused();
});

test('FB8c. Report this from a message that moved into the open form: in front of what is there; none while the form is open, and none with Undo', async ({ page }) => {
  await openList(page, {});
  // a toast with Undo keeps its own button and gets no other
  await boxOf(page, 'Alpha').click();
  await expect(page.locator('.toast-text')).toHaveText(WORDS.completed('Alpha'));
  await expect(page.locator('.toast').getByRole('button')).toHaveText(['Undo']);

  await setFake(page, { lsFail: ['hw.tasks'] });
  await boxOf(page, 'Bravo').click();
  await expect(errorToast(page).locator('.toast-text')).toHaveText(WORDS.full);
  await holdClock(page);
  // by keyboard: on a short page the message lies over the footer's button
  await footerButton(page).press('Enter');
  const dialog = formOf(page);
  const host = settingsOf(page);
  await expect(textBox(dialog)).toBeFocused();
  await expect(host.locator('.toast-text'), 'the message moved into Settings').toHaveText(WORDS.full);
  await textBox(dialog).fill('my own words');
  await host.getByRole('button', { name: 'Report this', exact: true }).click();
  await expect(textBox(dialog)).toHaveValue(`${prefill(WORDS.full)}\n\nmy own words`);
  await expect(textBox(dialog)).toBeFocused();
  await expect(page.locator('.fb-form')).toHaveCount(1);

  // a message that comes while the form is showing has no button
  await raiseToast(page, 'Another message.');
  await expect(host.locator('.toast-text')).toHaveText('Another message.');
  await expect(page.locator('.toast').getByRole('button')).toHaveCount(0);
});

test('FB8d. a theme\'s name is taken out of the message; the two sentences that name the app\'s own switches stay', async ({ page }) => {
  await openList(page, {});
  await holdClock(page);
  const dialog = formOf(page);
  for (const [shown, wanted] of [
    ['Couldn\'t remove “Quetzalcoatl ”Sunset” here”.', 'Couldn\'t remove “…”.'],
    [CREATED_NOT_SAVED, CREATED_NOT_SAVED],
    [SEARCH_NOT_SAVED, SEARCH_NOT_SAVED],
  ]) {
    await raiseToast(page, shown);
    await expect(errorToast(page).locator('.toast-text')).toHaveText(shown);
    await reportThis(page).click();
    await expect(textBox(dialog)).toHaveValue(prefill(wanted));
    await textBox(dialog).fill(''); // an empty form leaves no draft for the next message
    await page.keyboard.press('Escape');
    await expect(settingsOf(page)).toHaveCount(0);
  }
});

test('FB9. a closed form\'s words come back until the page is reloaded', async ({ page }) => {
  await openReady(page);
  let dialog = await openForm(page);
  await textBox(dialog).fill('half a report');
  await stepsBox(dialog).fill('one step');
  await page.keyboard.press('Escape');
  await expect(settingsOf(page)).toHaveCount(0);
  dialog = await openForm(page);
  await expect(dialog.getByText('Your unfinished report is back.', { exact: true })).toBeVisible();
  await expect(textBox(dialog)).toHaveValue('half a report');
  await expect(stepsBox(dialog)).toHaveValue('one step');
  await done(page);

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  dialog = await openForm(page);
  await expect(textBox(dialog)).toHaveValue('');
  await expect(dialog.getByText('Your unfinished report is back.', { exact: true })).toBeHidden();

  await textBox(dialog).fill('again');
  await done(page);
  dialog = await openForm(page);
  await press(dialog, 'Start over');
  await expect(textBox(dialog)).toHaveValue('');
  await expect(textBox(dialog)).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Start over', exact: true })).toBeHidden();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /feedback/i.test(k) || String(localStorage.getItem(k)).includes('again')))).toEqual([]);
});

test('FB10. the clipboard refused: the sentence, the form stays open, Download works', async ({ page }) => {
  await openReady(page);
  const dialog = await openForm(page);
  await textBox(dialog).fill('broke');
  await press(dialog, 'Copy report');
  await expect(dialog.getByRole('alert')).toHaveText("The report couldn't be copied here. Download it instead.");
  expect(await page.locator('.toast-text').count(), 'no toast (read once: a toast that would leave by itself still counts)').toBe(0);
  await expect(dialog).toBeVisible();
  const file = await downloadOf(page, () => press(dialog, 'Download'));
  expect(file.text).toContain('broke');
  await expect(page.locator('.toast-text')).toHaveText(`Downloaded ${file.name}`);
});

// v2.0.0: such a page has no Settings, so the form is in a dialog of its own, as it was for every page before.
test('FB11. a page whose start fails still opens the form from the footer, in a dialog of its own', async ({ page }) => {
  await seedSeen(page);
  await page.route((url) => url.pathname === '/src/main.js', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const line = '  const adapters = createAdapters({ mode });';
    if (!body.includes(line)) throw new Error('main.js has no createAdapters line to break');
    await route.fulfill({ response, body: body.replace(line, `  throw new Error('${BROKEN}');\n${line}`) });
  });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('failed');
  await expect(page.locator('#boot-fallback')).toBeVisible();
  await footerButton(page).click();
  const dialog = dialogOf(page);
  await expect(textBox(dialog)).toBeFocused();
  await expect(settingsOf(page)).toHaveCount(0);
  await textBox(dialog).fill('the page does not start');
  await detailsBox(dialog).check();
  await expect(preview(dialog)).toContainText('Recent uncaught errors:\n1. ');
  await expect(preview(dialog)).toContainText('Error: message left out');
  await expect(preview(dialog)).not.toContainText('this build does not start');
  const file = await downloadOf(page, () => press(dialog, 'Download'));
  expect(file.text).toContain('the page does not start');
  // Close, ✕ and Esc each close it, the words are kept (changed since the download, which would drop them) and the focus is back on the footer's button
  await textBox(dialog).fill('the page does not start');
  await textBox(dialog).press('End');
  await textBox(dialog).pressSequentially('!');
  for (const close of [() => press(dialog.locator('.dlg-actions'), 'Close'), () => press(dialog.locator('.dlg-head'), 'Close'), () => page.keyboard.press('Escape')]) {
    await close();
    await expect(dialog).toHaveCount(0);
    await expect(footerButton(page)).toBeFocused();
    await footerButton(page).press('Enter');
    await expect(textBox(dialog)).toHaveValue('the page does not start!');
  }
});

test('FB12. 390 and 320 px: no sideways scroll, the tabs and every button in view, Tab goes round inside, in three themes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'the widths are set by the test: one run is enough');
  await seedApp(page, 'v1-classic-11-written');
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const word = 'x'.repeat(500);
  const backgrounds = new Set();
  for (const [width, theme] of [[390, 'midnight'], [320, 'soft-light'], [320, 'high-contrast']]) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate((id) => localStorage.setItem('hw.mp_active_theme_v1', id), theme);
    await page.reload();
    expect(await waitBooted(page)).toBe('ready');
    const dialog = await openForm(page);
    await textBox(dialog).fill(word);
    await detailsBox(dialog).check();
    await expect(preview(dialog)).toContainText(word);
    backgrounds.add(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
    const sizes = await page.evaluate(() => {
      const d = document.querySelector('dialog.mp-settings');
      return [document.documentElement, d, d.querySelector('.stabs'), d.querySelector('#settings-panel-feedback'), d.querySelector('pre')].map((e) => [e.scrollWidth, e.clientWidth]);
    });
    for (const [scroll, client] of sizes) expect(scroll, `${width} ${theme}`).toBeLessThanOrEqual(client);
    for (const name of SETTINGS_TABS.map((t) => t.label)) await expect(settingsOf(page).getByRole('tab', { name, exact: true }), `${width} ${theme}: ${name}`).toBeInViewport({ ratio: 1 });
    await expect(settingsOf(page).getByRole('button', { name: 'Done', exact: true })).toBeInViewport({ ratio: 1 });
    const buttons = dialog.getByRole('button');
    for (let i = 0; i < await buttons.count(); i++) {
      const button = buttons.nth(i);
      await button.scrollIntoViewIfNeeded();
      await expect(button, `${width} ${theme}: button ${i}`).toBeInViewport({ ratio: 1 });
    }
    await textBox(dialog).focus();
    const stops = new Set();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate(() => {
        const at = document.activeElement;
        return at.closest('dialog.mp-settings') === null ? null : `${at.tagName} ${at.getAttribute('aria-label') ?? at.textContent.slice(0, 20)}`;
      });
      expect(stop, `${width} ${theme}: Tab ${i} stays inside`).not.toBeNull();
      stops.add(stop);
    }
    expect([...stops], 'the preview is a stop').toContain('PRE The report');
    await page.keyboard.press('Escape');
    await expect(settingsOf(page)).toHaveCount(0);
  }
  expect(backgrounds.size, 'the three themes were painted').toBe(3);
});

test('FB13. a phone\'s and a short screen\'s heights: a refusal\'s line is in view and its field is marked, at an empty form and at a bad email', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'the sizes are set by the test: one run is enough');
  await openReady(page);
  for (const [width, height] of [[390, 844], [390, 664], [320, 568], [844, 390]]) {
    const size = `${width}×${height}`;
    await page.setViewportSize({ width, height });
    await page.reload();
    expect(await waitBooted(page)).toBe('ready');
    const dialog = await openForm(page);
    const alert = dialog.getByRole('alert');
    const borderOf = (field) => field.evaluate((e) => getComputedStyle(e).borderTopColor);

    await press(dialog, 'Copy report');
    await expect(alert).toHaveText('Write what happened first.');
    await expect(alert, `${size}, an empty form`).toBeInViewport({ ratio: 1 });
    await expect(textBox(dialog), `${size}, an empty form`).toBeInViewport();
    await expect(textBox(dialog)).toBeFocused();
    const danger = await alert.evaluate((e) => getComputedStyle(e).color);
    await expect.poll(() => borderOf(textBox(dialog)), `${size}: the refused text`).toBe(danger);

    await textBox(dialog).fill('it jumps');
    await emailBox(dialog).fill('nope@');
    await dialog.evaluate((e) => { e.scrollTop = 0; });
    await press(dialog, 'Download');
    await expect(alert).toHaveText('Check the email address, or leave it empty.');
    await expect(alert, `${size}, a bad email`).toBeInViewport({ ratio: 1 });
    await expect(emailBox(dialog), `${size}, a bad email`).toBeInViewport();
    await expect.poll(() => borderOf(emailBox(dialog)), `${size}: the refused email`).toBe(danger);
    await expect.poll(() => borderOf(textBox(dialog)), `${size}: the text is not marked`).not.toBe(danger);
  }
});

test('FB14. in forced colors the footer\'s Send feedback has the links\' color, not the text\'s', async ({ page }) => {
  await openReady(page);
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ forcedColors: 'active', colorScheme });
    const colorOf = (selector) => page.locator(selector).first().evaluate((e) => getComputedStyle(e).color);
    const link = await colorOf('.app-footer a');
    expect(link, `${colorScheme}: a link is set apart from the text`).not.toBe(await colorOf('.app-footer .sub'));
    await expect.poll(() => colorOf('#feedback-button'), colorScheme).toBe(link);
  }
});

test('FB15. the Feedback tab stands before About, About has no Send feedback, the form has no Close button, and leaving the tab or Done keeps what was typed', async ({ page }) => {
  await openReady(page);
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const settings = settingsOf(page);
  await expect(settings.getByRole('tab')).toHaveText(['General', 'Appearance', 'Notifications', 'Data', 'Feedback', 'About']);
  const form = formOf(page);
  const tab = (name) => settings.getByRole('tab', { name, exact: true });

  await tab('About').click();
  await expect(settings.locator('.about .md-doc')).toHaveCount(2);
  await expect(settings.locator('#settings-panel-about').getByRole('button', { name: 'Send feedback', exact: true })).toHaveCount(0);

  await tab('Feedback').click();
  await expect(tab('Feedback')).toBeFocused();
  await expect(form.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0);
  await expect(form.locator('.fb-actions button')).toHaveText(['Download', 'Copy report', 'Send']);
  await textBox(form).fill('typed in the tab');
  await tab('Data').click();
  await expect(form).toHaveCount(0);
  await tab('Feedback').click();
  await expect(textBox(form)).toHaveValue('typed in the tab');
  await expect(form.getByText('Your unfinished report is back.', { exact: true })).toBeVisible();
  await expect(page.locator('.fb-form'), 'one form').toHaveCount(1);
  await textBox(form).fill('and changed');
  await done(page);
  await expect(textBox(await openForm(page))).toHaveValue('and changed');
});

test('FB16. Settings under another dialog: the form opens in a dialog of its own on top, and both stay as they were', async ({ page }) => {
  await openReady(page);
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const settings = settingsOf(page);
  await settings.getByRole('tab', { name: 'Data', exact: true }).click();
  await page.evaluate(async () => {
    const { openDialog } = await import('/src/ui/dialogs.js');
    openDialog(document, { title: 'Over Settings', content: 'A question.', actions: [{ label: 'Fine', value: 'fine' }] });
  });
  const over = page.getByRole('dialog', { name: 'Over Settings', exact: true });
  await expect(over).toBeVisible();
  await raiseToast(page, 'It did not work.');
  await over.getByRole('button', { name: 'Report this', exact: true }).click();
  const dialog = dialogOf(page);
  await expect(textBox(dialog)).toHaveValue(prefill('It did not work.'));
  await expect(textBox(dialog)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(over).toBeVisible();
  await press(over, 'Fine');
  await expect(settings.getByRole('tab', { name: 'Data', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('FB16b. a dialog over the Feedback tab itself: Report this lends that same form to a dialog on top, and it goes back', async ({ page }) => {
  await openReady(page);
  await holdClock(page);
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const settings = settingsOf(page);
  const form = formOf(page);
  const tab = (name) => settings.getByRole('tab', { name, exact: true });
  await tab('General').click();
  await raiseToast(page, 'It did not work.'); // with Report this: no form is shown
  await tab('Feedback').click();
  await textBox(form).fill('my words');
  await detailsBox(form).check();
  await page.evaluate(async () => {
    const { openDialog } = await import('/src/ui/dialogs.js');
    openDialog(document, { title: 'Over Settings', content: 'A question.', actions: [{ label: 'Fine', value: 'fine' }] });
  });
  const over = page.getByRole('dialog', { name: 'Over Settings', exact: true });
  await over.getByRole('button', { name: 'Report this', exact: true }).click();
  const dialog = dialogOf(page);
  await expect(textBox(dialog)).toHaveValue(`${prefill('It did not work.')}\n\nmy words`);
  await expect(textBox(dialog)).toBeFocused();
  await expect(detailsBox(dialog)).toBeChecked();
  await expect(page.locator('.fb-form'), 'one form').toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(over).toBeVisible();
  await press(over, 'Fine');
  await expect(tab('Feedback')).toHaveAttribute('aria-selected', 'true');
  await expect(textBox(form)).toHaveValue(`${prefill('It did not work.')}\n\nmy words`);
  await expect(detailsBox(form)).toBeChecked();
});

test('FB17. an open Settings: Report this on another tab switches to the form; none while the tab is shown', async ({ page }) => {
  await openList(page, {});
  await holdClock(page);
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const settings = settingsOf(page);
  const form = formOf(page);
  const tab = (name) => settings.getByRole('tab', { name, exact: true });
  await tab('General').click();

  await raiseToast(page, 'It did not work.');
  await settings.getByRole('button', { name: 'Report this', exact: true }).click();
  await expect(tab('Feedback')).toHaveAttribute('aria-selected', 'true');
  await expect(textBox(form)).toHaveValue(prefill('It did not work.'));
  await expect(textBox(form)).toBeFocused();
  await expect(page.locator('dialog.mp-feedback')).toHaveCount(0);

  await raiseToast(page, 'Again.');
  await expect(settings.locator('.toast-text')).toHaveText('Again.');
  await expect(page.locator('.toast').getByRole('button')).toHaveCount(0);

  await tab('About').click();
  await raiseToast(page, 'Once more.');
  await expect(settings.getByRole('button', { name: 'Report this', exact: true })).toBeVisible();
});
