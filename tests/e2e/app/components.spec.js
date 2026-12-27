// The new app's components at `/` (v1.3.2, brief item 22): the dialog and the confirm (src/ui/dialogs.js), the toast (toasts.js), the menu
// (menus.js) and the styled select (select.js + styles/forms.css). Real-mode tests on a fresh profile, after ready; each drives the page's own
// modules through `import('/src/ui/x.js')` in page.evaluate (the page's own instances, under the new-app CSP with Trusted Types) and real input
// (page.keyboard, locator.click()). Handles a later step needs are kept on `window.__t`. A toast test installs `page.clock` before the goto and
// pauses it after ready, so time moves only by runFor. Every test calls guard() (no allowance): a page error, a console error or a CSP violation
// fails it. These are not preview tests, so no isolation fixture: nothing here touches storage.
//
// Playwright's WebKit: a Tab from a page button may skip buttons, and a closed <select> may not change on ArrowDown; those two steps run reduced
// with an `untestable` annotation.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   D2  `summary` left out of the trap's candidates (the summary is never reached); every radio a candidate (the group is visited three times)
//   D5  the Escape keydown not prevented (the second Esc closes it: a close event is counted)
//   C1  `initialFocus` defaulting to the confirm button
//   D8  `closes` ignored (the first click closes the dialog)
//   D11 setBusy preventing only `cancel`, not the Escape keydown (the second Esc closes it: a close event is counted)
//   T1  TOAST_MS 6000 for every toast
//   T2  no Ctrl+Z route (the key step fails); no focus return (the last step finds <body>)
//   T4  no pause on focusin
//   T5  no move of a shown toast into a dialog at open (the click on its Undo fails)
//   T6  no `mp-moved` listener in toasts.js (Firefox and WebKit: the toast stays after the time left)
//   T7  `width: max-content` dropped from .toast (the toast is 195 px wide at 390 px)
//   M1  the arrows skipping disabled items; the reason span inside the button; preventDefault on Tab; Space activating on keydown; onSelect
//       before the anchor's focus; Esc without preventDefault (M4 fails)
//   M5  the mark back as a flex sibling of the label span (Beta's label moves right); the unchecked mark not kept (labels differ)
//   M3  closing on every scroll (End closes it)
//   T8  the Ctrl+Z guard reduced to ctrl or meta (Shift, Alt, repeat each fail it); T9 the toast's title fallback dropped
//   D10 the `.dlg-head h2[tabindex="-1"]:focus-visible { outline: none }` rule dropped (the title shows the focus ring at open)
//   D9  the dialog's title-below fallback dropped
//   D12 (v1.3.8, item 11b) setBusy(false) clearing every `aria-disabled` (a disabled action is clickable again); the click handler not checking the action's
//       own disabled state; `hidden` not applied (Export now shows at open); the description node not set (no `aria-describedby`); setAction not repainting
//   M6  the scroll rule `t === doc` only (a dialog body's scroll leaves the menu open); closing on every scroll (the side element's scroll
//       closes it); `hadFocus && (resize || scroll)` dropped (the focus is on <body>)
//   M4  the trap handling a Tab inside the menu (the focus goes to the dialog's first element)
//   S1  `appearance: none` dropped
//   S2  forms.css's forced-colors block dropped

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { noWebGL, seedSeen, untestable, waitBooted } from './support.js';

// v1.3.4: no WebGL in this spec (tests/unit/app-webgl.test.js): the particle field is not its subject, a fake clock would step a running
// field once per frame, and every test here then also shows that a page without WebGL logs and throws nothing (guard()).
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

/**
 * A fresh profile with the seen keys (no first-load dialog opens over the test's own, v1.3.3) at `/`, waited until ready. With `clock`, the page's
 * clock is installed before the goto and paused after ready (after the seed, whose page runs on the real clock).
 */
async function openReady(page, { clock = false } = {}) {
  await seedSeen(page);
  if (clock) await page.clock.install({ time: new Date('2026-12-04T12:00:00Z') });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  if (clock) await page.clock.pauseAt(new Date('2026-12-04T12:01:00Z'));
}

/** The label of the focused element: its aria-label, else its text, else its tag. */
const focusedName = (page) => page.evaluate(() => {
  const a = document.activeElement;
  return a.getAttribute('aria-label') ?? (a.textContent.trim() || a.tagName);
});

/** Is the focus inside `selector`? */
const focusInside = (page, selector) => page.evaluate((s) => document.querySelector(s)?.contains(document.activeElement) === true, selector);

test.describe('dialogs', () => {
  test('D1 the dialog opens modal, labelled and described, and gives the focus back @smoke', async ({ page }) => {
    await openReady(page);
    await page.locator('#theme-button').focus();
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const d = openDialog(document, {
        title: 'Hello', content: 'Some text', actions: [{ label: 'No', value: 'no' }, { label: 'Yes', value: 'yes', kind: 'primary' }],
      });
      window.__t = { d };
    });
    const dlg = page.locator('dialog.mp-dialog');
    await expect(dlg).toBeVisible();
    expect(await dlg.evaluate((el) => el.open && el.matches(':modal'))).toBe(true);
    await expect(dlg).toHaveAccessibleName('Hello');
    await expect(dlg).toHaveAccessibleDescription('Some text');
    await expect(dlg.getByRole('button', { name: 'No', exact: true })).toBeFocused();
    await dlg.getByRole('button', { name: 'Yes', exact: true }).click();
    await expect(dlg).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.d.result)).toBe('yes');
    await expect(page.locator('#theme-button')).toBeFocused();
  });

  test('D2 the trap: Tab and Shift+Tab stay inside, in DOM order, wrapping; summary and radio groups', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      window.__t = { d: openDialog(document, { title: 'Trap', content: 'x', actions: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] }) };
    });
    const dlg = page.locator('dialog.mp-dialog');
    const order = ['Close', 'A', 'B']; // DOM order: the cross is in the head, the actions at the foot
    expect(await focusedName(page)).toBe('A');
    let at = 1;
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab');
      at = (at + 1) % 3;
      expect(await focusedName(page)).toBe(order[at]);
      expect(await focusInside(page, 'dialog.mp-dialog')).toBe(true);
    }
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Shift+Tab');
      at = (at + 2) % 3;
      expect(await focusedName(page)).toBe(order[at]);
      expect(await focusInside(page, 'dialog.mp-dialog')).toBe(true);
    }
    await page.evaluate(() => window.__t.d.close());
    await expect(dlg).toHaveCount(0);

    // Nothing focusable but the title: Tab keeps the title focused.
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      window.__t = { d: openDialog(document, { title: 'Only title', closeButton: false }) };
    });
    expect(await page.evaluate(() => document.activeElement.tagName)).toBe('H2');
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement.tagName)).toBe('H2');
      await page.keyboard.press('Shift+Tab');
      expect(await page.evaluate(() => document.activeElement.tagName)).toBe('H2');
    }
    await page.evaluate(() => window.__t.d.close());

    // A <details><summary> and a group of three radios (one name, the second checked): the summary once, the radio group once (the checked one).
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.id = 'sum';
      summary.textContent = 'More';
      const para = document.createElement('p');
      para.textContent = 'inside';
      details.append(summary, para);
      const group = document.createElement('div');
      for (const n of [1, 2, 3]) {
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'r';
        radio.id = `r${n}`;
        radio.checked = n === 2;
        group.append(radio);
      }
      window.__t = { d: openDialog(document, { title: 'Mixed', content: [details, group], closeButton: false }) };
    });
    const visited = [];
    visited.push(await page.evaluate(() => document.activeElement.id));
    for (let i = 0; i < 7; i++) {
      await page.keyboard.press('Tab');
      visited.push(await page.evaluate(() => document.activeElement.id));
    }
    expect(visited).toEqual(['sum', 'r2', 'sum', 'r2', 'sum', 'r2', 'sum', 'r2']);
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Shift+Tab');
      visited.push(await page.evaluate(() => document.activeElement.id));
    }
    expect(visited.slice(8)).toEqual(['sum', 'r2', 'sum', 'r2']);
  });

  test('D3 Esc resolves dismiss and gives the focus back; a removed opener throws nothing', async ({ page }) => {
    await openReady(page);
    await page.locator('#theme-button').focus();
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      window.__t = { d: openDialog(document, { title: 'Esc', content: 'x', actions: [{ label: 'OK', value: 'ok' }] }) };
    });
    await expect(page.locator('dialog.mp-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.mp-dialog')).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.d.result)).toBe('dismiss');
    await expect(page.locator('#theme-button')).toBeFocused();

    // The opener is removed while the dialog is open: the close throws nothing (guard() fails the test on a page error).
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const opener = document.createElement('button');
      opener.id = 'temp-opener';
      opener.textContent = 'temp';
      document.body.append(opener);
      opener.focus();
      window.__t = { d: openDialog(document, { title: 'Gone', content: 'x', actions: [{ label: 'OK', value: 'ok' }] }) };
      opener.remove();
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.mp-dialog')).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.d.result)).toBe('dismiss');
  });

  test('D4 the page behind a dialog is inert', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      window.__t = { d: openDialog(document, { title: 'Modal', content: 'x', actions: [{ label: 'OK', value: 'ok' }] }) };
    });
    await expect(page.locator('dialog.mp-dialog')).toBeVisible();
    expect(await page.evaluate(() => {
      const r = document.querySelector('#more-button').getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id === 'more-button';
    })).toBe(false);
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      expect(await focusInside(page, 'dialog.mp-dialog')).toBe(true);
    }
  });

  test('D5 a non-dismissible dialog stays open; a close request without a key opens it again; only its action settles it', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const d = openDialog(document, { title: 'Question', content: 'x', dismissible: false, initialFocus: 'title', actions: [{ label: 'Go', value: 'go' }] });
      window.__t = { d, closes: 0, settled: false };
      d.element.addEventListener('close', () => { window.__t.closes++; });
      d.result.then(() => { window.__t.settled = true; });
    });
    const dlg = page.locator('dialog.mp-dialog');
    await expect(dlg.getByRole('button', { name: 'Close' })).toHaveCount(0);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape');
      await expect(dlg).toBeVisible();
      expect(await focusInside(page, 'dialog.mp-dialog')).toBe(true);
    }
    // The keydown's default is prevented, so the dialog never sees a close request: not even one that it reopens from.
    expect(await page.evaluate(() => window.__t.closes)).toBe(0);
    await page.evaluate(() => window.__t.d.element.close()); // the stand-in for a back gesture
    await expect(dlg).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement.tagName)).toBe('H2');
    expect(await page.evaluate(() => window.__t.settled)).toBe(false);
    await dlg.getByRole('button', { name: 'Go', exact: true }).click();
    await expect(dlg).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.d.result)).toBe('go');
  });

  test('D11 a focused heading in the middle of a dialog: Tab goes to the first control after it, Shift+Tab to the last before it (U24-1)', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const button = (text) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        return b;
      };
      const heading = (text) => {
        const h = document.createElement('h3');
        h.tabIndex = -1;
        h.textContent = text;
        return h;
      };
      const content = [heading('Top'), button('First'), button('Second'), heading('Middle'), button('Third'), button('Fourth'), heading('End')];
      window.__t = { d: openDialog(document, { title: 'Headings', content, actions: [{ label: 'Done', value: 'done' }] }) };
    });
    const dlg = page.locator('dialog.mp-dialog');
    const from = async (heading, key, expected) => {
      await dlg.getByRole('heading', { name: heading, exact: true }).focus();
      await page.keyboard.press(key);
      expect(await focusedName(page), `${key} from ${heading}`).toBe(expected);
    };
    await from('Middle', 'Tab', 'Third');
    await from('Middle', 'Shift+Tab', 'Second');
    await from('Top', 'Tab', 'First');
    await from('Top', 'Shift+Tab', 'Close'); // only the cross stands before it
    await from('End', 'Tab', 'Done');
    await from('End', 'Shift+Tab', 'Fourth');
    await from('Headings', 'Tab', 'Close'); // the dialog's own title
    await from('Headings', 'Shift+Tab', 'Done'); // nothing stands before it: wrap to the last
    await page.evaluate(() => window.__t.d.close());
    await expect(dlg).toHaveCount(0);
  });

  test('D10 a title that holds the first focus shows no focus ring; a control does after Tab', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      openDialog(document, { title: 'Question', content: 'x', initialFocus: 'title', actions: [{ label: 'Go', value: 'go' }] });
    });
    const dlg = page.locator('dialog.mp-dialog');
    const title = dlg.getByRole('heading', { name: 'Question' });
    await expect(title).toBeFocused();
    const outline = (loc) => loc.evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(await outline(title), 'the focused title has no outline').toBe('none');
    await page.keyboard.press('Tab');
    await expect(dlg.getByRole('button', { name: 'Close' })).toBeFocused();
    expect(await outline(dlg.getByRole('button', { name: 'Close' })), 'the focused cross keeps its ring').toBe('solid');
    await page.keyboard.press('Tab');
    await expect(dlg.getByRole('button', { name: 'Go', exact: true })).toBeFocused();
    expect(await outline(dlg.getByRole('button', { name: 'Go', exact: true }))).toBe('solid');
  });

  test('D6 nested: a confirm over a dialog traps Tab, Esc closes only the confirm and the focus returns to the button', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog, confirmDialog } = await import('/src/ui/dialogs.js');
      const ask = document.createElement('button');
      ask.id = 'ask';
      ask.type = 'button';
      ask.textContent = 'Ask';
      ask.addEventListener('click', () => {
        window.__t.answer = confirmDialog(document, { title: 'Sure?', text: 'Really?' });
      });
      window.__t = { first: openDialog(document, { title: 'First', content: ask, actions: [{ label: 'Done', value: 'done' }] }) };
    });
    await page.locator('#ask').click();
    await expect(page.locator('dialog.mp-confirm')).toBeVisible();
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('Tab');
      expect(await focusInside(page, 'dialog.mp-confirm')).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.mp-confirm')).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.answer)).toBe(false);
    await expect(page.locator('#ask')).toBeFocused();
    await expect(page.locator('dialog.mp-dialog')).toBeVisible();
    expect(await page.locator('dialog').count()).toBe(1);
    await page.evaluate(() => window.__t.first.close());
  });

  test('D9 a closing dialog whose opener is gone gives the focus to the title of the dialog below (FX2-8) @smoke', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const ask = document.createElement('button');
      ask.id = 'ask9';
      ask.type = 'button';
      ask.textContent = 'Ask';
      ask.addEventListener('click', () => {
        window.__t.top = openDialog(document, { title: 'Top', content: 'x', actions: [{ label: 'OK', value: 'ok' }] });
        ask.remove(); // the opener of the top dialog is gone before it closes
      });
      window.__t = { below: openDialog(document, { title: 'Below', content: ask, actions: [{ label: 'Done', value: 'done' }] }) };
    });
    await page.locator('#ask9').click();
    await expect(page.locator('dialog.mp-dialog')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.mp-dialog')).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Below', exact: true })).toBeFocused();
    await page.evaluate(() => window.__t.below.close());
  });

  test('D9b a click that does not focus its button (Safari, WebKit on Windows) still gets the focus back on close @smoke', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const b = document.createElement('button');
      b.id = 'ask10';
      b.type = 'button';
      b.textContent = 'Ask';
      document.body.append(b);
      b.addEventListener('mousedown', (e) => e.preventDefault()); // the button takes no focus on a click, as in Safari
      b.addEventListener('click', () => {
        window.__t = { d: openDialog(document, { title: 'Ten', content: 'x', actions: [{ label: 'OK', value: 'ok' }] }) };
      });
    });
    await page.evaluate(() => document.activeElement?.blur());
    await page.locator('#ask10').click();
    await expect(page.locator('dialog.mp-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.mp-dialog')).toHaveCount(0);
    await expect(page.locator('#ask10')).toBeFocused();
  });

  test('D7 text only: titles, content, labels, notes and toast text are never parsed as HTML @smoke', async ({ page }) => {
    await openReady(page, { clock: true });
    const img = '<img src=x onerror="window.__x=1">';
    const bold = '<b>x</b>';
    await page.evaluate(async ([a, b]) => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const { showToast } = await import('/src/ui/toasts.js');
      window.__t = { d: openDialog(document, { title: a, content: [b, a], note: a, actions: [{ label: b, value: 'x' }, { label: a, value: 'y' }] }) };
      showToast(document, { text: b, action: { label: a, run() {} } });
    }, [img, bold]);
    const dlg = page.locator('dialog.mp-dialog');
    await expect(dlg).toBeVisible();
    expect(await page.evaluate(() => document.querySelector('dialog h2').textContent)).toBe(img);
    expect(await page.evaluate(() => [...document.querySelectorAll('dialog .dlg-body p')].map((p) => p.textContent))).toEqual([bold, img]);
    expect(await page.evaluate(() => document.querySelector('dialog .dlg-note').textContent)).toBe(img);
    expect(await page.evaluate(() => [...document.querySelectorAll('dialog .dlg-actions button')].map((x) => x.textContent))).toEqual([bold, img]);
    expect(await page.evaluate(() => document.querySelector('dialog .toast .toast-text').textContent)).toBe(bold);
    expect(await page.evaluate(() => document.querySelector('dialog .toast-action').textContent)).toBe(img);
    expect(await page.evaluate(() => document.querySelectorAll('dialog img, dialog b').length)).toBe(0);
    expect(await page.evaluate(() => window.__x)).toBeUndefined();
    await page.evaluate(() => window.__t.d.close());
  });

  test('C1 the confirm: the safe answer has the focus; confirm, Esc, danger and a title focus @smoke', async ({ page }) => {
    await openReady(page);
    const ask = (options) => page.evaluate(async (o) => {
      const { confirmDialog } = await import('/src/ui/dialogs.js');
      window.__t = { r: 'pending' };
      confirmDialog(document, { title: 'Delete it?', text: 'Gone for good.', ...o }).then((v) => { window.__t.r = v; });
    }, options);
    const dlg = page.locator('dialog.mp-confirm');
    const answer = () => page.evaluate(() => window.__t.r);

    await ask({ confirmLabel: 'Delete' });
    await expect(dlg.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await page.keyboard.press('Enter'); // a key the user was already typing: Cancel answers
    await expect(dlg).toHaveCount(0);
    expect(await answer()).toBe(false);

    await ask({ confirmLabel: 'Delete' });
    await dlg.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(dlg).toHaveCount(0);
    expect(await answer()).toBe(true);

    await ask({});
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
    expect(await answer()).toBe(false);

    await ask({ danger: true, confirmLabel: 'Delete' });
    await expect(dlg.getByRole('button', { name: 'Delete', exact: true })).toHaveClass(/danger-btn/);
    await page.keyboard.press('Escape');

    await ask({ initialFocus: 'title' });
    await expect(dlg.getByRole('heading', { name: 'Delete it?' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
  });

  test('D8 an action that keeps the dialog open calls onAction with the handle; a note is the first thing in the actions row', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const calls = [];
      const d = openDialog(document, {
        title: 'Keep open',
        content: 'x',
        note: 'Ctrl+Enter to save',
        actions: [{ label: 'Export', value: 'export', closes: false }, { label: 'Done', value: 'done', kind: 'primary' }],
        onAction: (value, handle) => { calls.push([value, handle === d]); },
      });
      window.__t = { d, calls, settled: false };
      d.result.then(() => { window.__t.settled = true; });
    });
    const dlg = page.locator('dialog.mp-dialog');
    await expect(dlg.locator('.dlg-actions > :first-child')).toHaveText('Ctrl+Enter to save');
    expect(await dlg.locator('.dlg-actions > :first-child').evaluate((el) => el.tagName === 'SPAN' && el.classList.contains('dlg-note'))).toBe(true);
    await dlg.getByRole('button', { name: 'Export', exact: true }).click();
    await dlg.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(dlg).toBeVisible();
    expect(await page.evaluate(() => window.__t.calls)).toEqual([['export', true], ['export', true]]);
    expect(await page.evaluate(() => window.__t.settled)).toBe(false);
    await page.evaluate(() => window.__t.d.close('done'));
    await expect(dlg).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.d.result)).toBe('done');
  });

  test('D11 setBusy: aria-busy, aria-disabled and ignored clicks, the dialog behaves as non-dismissible, close() from code still closes, off restores it all (v1.3.7)', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const calls = [];
      const d = openDialog(document, {
        title: 'Saving',
        content: 'x',
        actions: [{ label: 'Save', value: 'save', kind: 'primary', closes: false }, { label: 'Done', value: 'done' }],
        initialFocus: 'save',
        onAction: (value) => { calls.push(value); },
      });
      window.__t = { d, calls, closes: 0, settled: false };
      d.element.addEventListener('close', () => { window.__t.closes++; });
      d.result.then(() => { window.__t.settled = true; });
    });
    const dlg = page.locator('dialog.mp-dialog');
    const save = dlg.getByRole('button', { name: 'Save', exact: true });
    const done = dlg.getByRole('button', { name: 'Done', exact: true });
    const x = dlg.getByRole('button', { name: 'Close', exact: true });
    const press = (loc) => loc.evaluate((el) => el.click()); // a plain click: Playwright's own click waits for an enabled button
    const busyState = () => page.evaluate(() => ({
      busy: window.__t.d.element.getAttribute('aria-busy'),
      save: document.querySelector('dialog.mp-dialog .dlg-actions button.primary-btn').getAttribute('aria-disabled'),
      done: [...document.querySelectorAll('dialog.mp-dialog .dlg-actions button')].at(-1).getAttribute('aria-disabled'),
      x: document.querySelector('dialog.mp-dialog .dlg-head button').getAttribute('aria-disabled'),
      disabled: [...document.querySelectorAll('dialog.mp-dialog button')].some((b) => b.disabled),
      focus: document.activeElement?.textContent,
    }));

    // Off by default: nothing is marked.
    expect(await busyState()).toEqual({ busy: null, save: null, done: null, x: null, disabled: false, focus: 'Save' });

    // On: marked, none of them `disabled` (the focused Save keeps the focus), every click ignored.
    await page.evaluate(() => window.__t.d.setBusy(true));
    expect(await busyState()).toEqual({ busy: 'true', save: 'true', done: 'true', x: 'true', disabled: false, focus: 'Save' });
    await press(save);
    await press(done);
    await press(x);
    await expect(dlg).toBeVisible();
    expect(await page.evaluate(() => ({ calls: window.__t.calls, settled: window.__t.settled }))).toEqual({ calls: [], settled: false });

    // Esc three times (Chromium lets the first two close requests be cancelled, the third closes the dialog unless the keydown is prevented): the dialog
    // stays open and never sees a close request (the keydown is prevented, as for a non-dismissible dialog).
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape');
      await expect(dlg).toBeVisible();
    }
    expect(await page.evaluate(() => window.__t.closes)).toBe(0);
    // A `cancel` event from another source than the key (a close request) is ignored: it is prevented and the dialog stays.
    expect(await page.evaluate(() => {
      const e = new Event('cancel', { cancelable: true });
      window.__t.d.element.dispatchEvent(e);
      return e.defaultPrevented;
    })).toBe(true);
    await expect(dlg).toBeVisible();
    expect(await page.evaluate(() => window.__t.settled)).toBe(false);
    // A close request without a key (an Android back gesture) opens it again.
    await page.evaluate(() => window.__t.d.element.close());
    await expect(dlg).toBeVisible();
    expect(await page.evaluate(() => window.__t.settled)).toBe(false);

    // Off: restored, the dialog dismissible again.
    await page.evaluate(() => window.__t.d.setBusy(false));
    expect(await busyState()).toMatchObject({ busy: null, save: null, done: null, x: null, disabled: false });
    await press(save);
    expect(await page.evaluate(() => window.__t.calls)).toEqual(['save']);
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.d.result)).toBe('dismiss');

    // A bad argument is a TypeError naming setBusy, never the value; close() from code closes a busy dialog.
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const d = openDialog(document, { title: 'Again', content: 'x', actions: [{ label: 'Go', value: 'go' }] });
      let message = null;
      try { d.setBusy('SECRET'); } catch (e) { message = `${e.name}: ${e.message}`; }
      window.__t = { d, message };
      d.setBusy(true);
    });
    const message = await page.evaluate(() => window.__t.message);
    expect(message).toMatch(/^TypeError: setBusy: /);
    expect(message).not.toContain('SECRET');
    await expect(dlg).toBeVisible();
    await page.evaluate(() => window.__t.d.close('code'));
    await expect(dlg).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.d.result)).toBe('code');
  });

  test('D12 an action can be disabled with a reason, hidden and changed after open; setBusy(false) restores each action\'s own state (v1.3.8, item 11b)', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const calls = [];
      const d = openDialog(document, {
        title: 'Import',
        content: 'x',
        actions: [
          { label: 'Cancel', value: 'cancel' },
          { label: 'Replace', value: 'replace', kind: 'danger', closes: false, disabled: true, reason: 'The file is too big.' },
          { label: 'Merge', value: 'merge', kind: 'primary', closes: false },
          { label: 'Export now', value: 'export', closes: false, hidden: true },
          { label: 'Done', value: 'done', hidden: true },
        ],
        initialFocus: 'merge',
        onAction: (value) => { calls.push(value); },
      });
      window.__t = { d, calls };
    });
    const dlg = page.locator('dialog.mp-dialog');
    const button = (name) => dlg.locator('.dlg-actions button', { hasText: name });
    const press = (name) => button(name).evaluate((el) => el.click()); // a plain click: Playwright's own click waits for an enabled button
    const state = (name) => button(name).evaluate((el) => {
      const ref = el.getAttribute('aria-describedby');
      return {
        ariaDisabled: el.getAttribute('aria-disabled'),
        title: el.getAttribute('title'),
        described: ref === null ? null : document.getElementById(ref)?.textContent ?? '(no node)',
        describedHidden: ref === null ? null : document.getElementById(ref)?.hidden,
        describedOutside: ref === null ? null : !el.contains(document.getElementById(ref)),
        disabledAttr: el.disabled,
        hidden: el.hidden,
      };
    });

    // At open: Replace is disabled with its reason (aria-disabled, title, a hidden description outside the button, never the disabled attribute); the two
    // hidden actions are not shown.
    expect(await state('Replace')).toEqual({
      ariaDisabled: 'true', title: 'The file is too big.', described: 'The file is too big.', describedHidden: true, describedOutside: true, disabledAttr: false, hidden: false,
    });
    expect(await state('Merge')).toMatchObject({ ariaDisabled: null, title: null, described: null, hidden: false });
    await expect(button('Replace')).toHaveAccessibleDescription('The file is too big.');
    await expect(button('Export now')).toBeHidden();
    await expect(button('Done')).toBeHidden();
    expect((await state('Export now')).hidden).toBe(true);

    // A disabled action ignores clicks and Enter, and keeps the focus.
    await button('Replace').focus();
    await press('Replace');
    await page.keyboard.press('Enter');
    await expect(button('Replace')).toBeFocused();
    expect(await page.evaluate(() => window.__t.calls)).toEqual([]);

    // The Tab order holds neither hidden action; the disabled one is in it.
    const seen = new Set();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      seen.add(await page.evaluate(() => document.activeElement.textContent));
    }
    expect([...seen].sort()).toEqual(['Cancel', 'Merge', 'Replace', '✕'].sort());

    // setBusy: every action marked; off, each action goes back to its own state (Replace stays disabled with its reason, Merge is enabled again).
    await page.evaluate(() => window.__t.d.setBusy(true));
    expect((await state('Merge')).ariaDisabled).toBe('true');
    expect((await state('Replace')).ariaDisabled).toBe('true');
    await press('Merge');
    expect(await page.evaluate(() => window.__t.calls)).toEqual([]);
    await page.evaluate(() => window.__t.d.setBusy(false));
    expect(await state('Merge')).toMatchObject({ ariaDisabled: null, title: null, described: null });
    expect(await state('Replace')).toMatchObject({ ariaDisabled: 'true', title: 'The file is too big.', described: 'The file is too big.' });
    await press('Replace');
    expect(await page.evaluate(() => window.__t.calls)).toEqual([]);
    await press('Merge');
    expect(await page.evaluate(() => window.__t.calls)).toEqual(['merge']);

    // An action disabled while the dialog is busy stays disabled after it.
    await page.evaluate(() => {
      window.__t.d.setBusy(true);
      window.__t.d.setAction('merge', { disabled: true, reason: 'Already merging.' });
      window.__t.d.setBusy(false);
    });
    expect(await state('Merge')).toMatchObject({ ariaDisabled: 'true', title: 'Already merging.', described: 'Already merging.' });

    // setAction: show a hidden action, enable a disabled one (title and description go), disable again with a new reason, hide again.
    await page.evaluate(() => {
      window.__t.d.setAction('export', { hidden: false });
      window.__t.d.setAction('replace', { disabled: false });
      window.__t.d.setAction('merge', { disabled: false });
    });
    await expect(button('Export now')).toBeVisible();
    expect(await state('Replace')).toMatchObject({ ariaDisabled: null, title: null, described: null });
    await press('Export now');
    await press('Replace');
    expect(await page.evaluate(() => window.__t.calls)).toEqual(['merge', 'export', 'replace']);
    await page.evaluate(() => {
      window.__t.d.setAction('replace', { disabled: true, reason: 'Wait.' });
      window.__t.d.setAction('export', { hidden: true });
    });
    expect(await state('Replace')).toMatchObject({ ariaDisabled: 'true', title: 'Wait.', described: 'Wait.' });
    await expect(button('Export now')).toBeHidden();
    // an action that closes: shown by setAction, it closes the dialog with its value
    await page.evaluate(() => window.__t.d.setAction('done', { hidden: false }));
    await button('Done').click();
    await expect(dlg).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.d.result)).toBe('done');

    // Bad arguments are TypeErrors naming the function and the field, never the value.
    const messages = await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const out = [];
      const attempt = (fn) => { try { fn(); out.push(null); } catch (e) { out.push(`${e.name}: ${e.message}`); } };
      attempt(() => openDialog(document, { title: 't', actions: [{ label: 'a', value: 'a', disabled: true }] }));
      attempt(() => openDialog(document, { title: 't', actions: [{ label: 'a', value: 'a', disabled: true, reason: '' }] }));
      attempt(() => openDialog(document, { title: 't', actions: [{ label: 'a', value: 'a', disabled: 'SECRET' }] }));
      attempt(() => openDialog(document, { title: 't', actions: [{ label: 'a', value: 'a', hidden: 'SECRET' }] }));
      attempt(() => openDialog(document, { title: 't', actions: [{ label: 'a', value: 'a', reason: 5 }] }));
      const d = openDialog(document, { title: 'Again', content: 'x', actions: [{ label: 'Go', value: 'go' }] });
      attempt(() => d.setAction('SECRET', { hidden: true }));
      attempt(() => d.setAction(5, { hidden: true }));
      attempt(() => d.setAction('go', null));
      attempt(() => d.setAction('go', { disabled: true }));
      attempt(() => d.setAction('go', { disabled: 'SECRET', reason: 'r' }));
      attempt(() => d.setAction('go', { hidden: 'SECRET' }));
      attempt(() => d.setAction('go', { reason: 5 }));
      attempt(() => d.setAction('go', { disabled: true, reason: '' }));
      out.push(d.element.querySelector('button.primary-btn, .dlg-actions button').getAttribute('aria-disabled'));
      window.__t = { d };
      return out;
    });
    expect(messages.slice(0, 5)).toEqual([
      'TypeError: openDialog: actions[0].reason must be a non-empty string when the action is disabled',
      'TypeError: openDialog: actions[0].reason must be a non-empty string when the action is disabled',
      'TypeError: openDialog: actions[0].disabled must be a boolean',
      'TypeError: openDialog: actions[0].hidden must be a boolean',
      'TypeError: openDialog: actions[0].reason must be a string',
    ]);
    expect(messages.slice(5, 13)).toEqual([
      'TypeError: setAction: value must be the value of an action of this dialog',
      'TypeError: setAction: value must be the value of an action of this dialog',
      'TypeError: setAction: the change must be an object',
      'TypeError: setAction: change.reason must be a non-empty string when the action is disabled',
      'TypeError: setAction: change.disabled must be a boolean',
      'TypeError: setAction: change.hidden must be a boolean',
      'TypeError: setAction: change.reason must be a string',
      'TypeError: setAction: change.reason must be a non-empty string when the action is disabled',
    ]);
    expect(messages.join('\n')).not.toContain('SECRET');
    expect(messages[13]).toBeNull(); // a refused change left the action as it was
    await page.evaluate(() => window.__t.d.close());
    await expect(dlg).toHaveCount(0);
  });
});

test.describe('toasts', () => {
  const show = (page, options) => page.evaluate(async (o) => {
    const { showToast } = await import('/src/ui/toasts.js');
    const t = showToast(document, {
      text: o.text,
      timeoutMs: o.timeoutMs,
      action: o.action ? { label: o.action, undo: o.undo !== false, run: () => { window.__t.runs = (window.__t.runs ?? 0) + 1; } } : null,
    });
    window.__t = { ...window.__t, t, closed: 'pending' };
    t.closed.then((v) => { window.__t.closed = v; });
  }, options);
  const closedOf = (page) => page.evaluate(() => window.__t.closed);
  const toast = (page) => page.locator('#toasts .toast');

  test('T1 a toast ends after 3200 ms', async ({ page }) => {
    await openReady(page, { clock: true });
    await show(page, { text: 'Hello' });
    await expect(toast(page)).toHaveCount(1);
    await expect(toast(page)).toHaveText('Hello');
    await page.clock.runFor(3199);
    await expect(toast(page)).toHaveCount(1);
    await page.clock.runFor(1);
    await expect(toast(page)).toHaveCount(0);
    expect(await closedOf(page)).toBe('timeout');
  });

  test('T2 Undo: 6000 ms, a click, the keyboard route and the focus return @smoke', async ({ page }) => {
    await openReady(page, { clock: true });
    // It lasts 6000 ms.
    await show(page, { text: 'Deleted', action: 'Undo' });
    await page.clock.runFor(5999);
    await expect(toast(page)).toHaveCount(1);
    await page.clock.runFor(1);
    await expect(toast(page)).toHaveCount(0);
    expect(await closedOf(page)).toBe('timeout');

    // A click runs it once, removes the toast, resolves 'action'; the same toast cannot run it twice.
    await show(page, { text: 'Deleted', action: 'Undo' });
    const undo = toast(page).getByRole('button', { name: 'Undo', exact: true });
    await expect(undo).toHaveAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
    await page.evaluate(() => { window.__t.button = document.querySelector('#toasts .toast-action'); });
    await undo.click();
    await expect(toast(page)).toHaveCount(0);
    expect(await closedOf(page)).toBe('action');
    await page.evaluate(() => window.__t.button.click());
    expect(await page.evaluate(() => window.__t.runs)).toBe(1);

    // Ctrl+Z with the focus on a page button.
    await page.evaluate(() => { window.__t.runs = 0; });
    await page.locator('#theme-button').focus();
    await show(page, { text: 'Deleted', action: 'Undo' });
    await page.keyboard.press('Control+z');
    await expect(toast(page)).toHaveCount(0);
    expect(await closedOf(page)).toBe('action');
    expect(await page.evaluate(() => window.__t.runs)).toBe(1);

    // In an editable field the key is the field's own: the toast stays and the action is not run.
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.type = 'text';
      input.id = 'scratch-input';
      input.setAttribute('aria-label', 'scratch');
      document.body.append(input);
      window.__t.runs = 0;
    });
    await page.locator('#scratch-input').focus();
    await show(page, { text: 'Deleted', action: 'Undo' });
    await page.keyboard.press('Control+z');
    await expect(toast(page)).toHaveCount(1);
    expect(await page.evaluate(() => window.__t.runs ?? 0)).toBe(0);
    await page.evaluate(() => window.__t.t.close());
    await page.evaluate(() => document.querySelector('#scratch-input').remove());

    // The focus moves to Undo (as a Tab would), Enter runs it: the focus is back on the page button, not <body>.
    await page.locator('#theme-button').focus();
    await show(page, { text: 'Deleted', action: 'Undo' });
    await toast(page).getByRole('button', { name: 'Undo', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(toast(page)).toHaveCount(0);
    await expect(page.locator('#theme-button')).toBeFocused();
  });

  test('T3 one toast at a time: a new one replaces the one shown', async ({ page }) => {
    await openReady(page, { clock: true });
    await page.evaluate(async () => {
      const { showToast } = await import('/src/ui/toasts.js');
      const first = showToast(document, { text: 'one' });
      first.closed.then((v) => { window.__t.firstClosed = v; });
      window.__t = { first };
      showToast(document, { text: 'two' });
    });
    await expect(toast(page)).toHaveCount(1);
    await expect(toast(page)).toHaveText('two');
    await expect.poll(() => page.evaluate(() => window.__t.firstClosed)).toBe('replaced');
  });

  test('T4 the timer pauses under the pointer and while the focus is inside', async ({ page }) => {
    await openReady(page, { clock: true });
    // The pointer: 1000 ms pass, the mouse goes over the toast, 20 s pass (it stays), the mouse leaves, the time left is 2200 ms.
    await page.mouse.move(2, 2);
    await show(page, { text: 'Hover me' });
    await page.clock.runFor(1000);
    const box = await toast(page).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.clock.runFor(20000);
    await expect(toast(page)).toHaveCount(1);
    await page.mouse.move(2, 2);
    await page.clock.runFor(2199);
    await expect(toast(page)).toHaveCount(1);
    await page.clock.runFor(1);
    await expect(toast(page)).toHaveCount(0);
    expect(await closedOf(page)).toBe('timeout');

    // The focus: the same with the focus on its Undo button.
    await show(page, { text: 'Focus me', action: 'Undo' });
    await page.clock.runFor(1000);
    await toast(page).getByRole('button', { name: 'Undo', exact: true }).focus();
    await page.clock.runFor(20000);
    await expect(toast(page)).toHaveCount(1);
    await page.evaluate(() => document.activeElement.blur());
    await page.clock.runFor(4999);
    await expect(toast(page)).toHaveCount(1);
    await page.clock.runFor(1);
    await expect(toast(page)).toHaveCount(0);
  });

  test('T5 in a dialog: the toast is shown there, moves out at close and in at open, keeping its time left', async ({ page }) => {
    await openReady(page, { clock: true });
    const dlgToast = page.locator('dialog.mp-dialog .toast-host .toast');
    const open = () => page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      window.__t.d = openDialog(document, { title: 'Host', content: 'x', actions: [{ label: 'OK', value: 'ok' }] });
    });
    await page.evaluate(() => { window.__t = {}; });

    // A toast shown while a dialog is open lives in the dialog's host, above the backdrop, and its Undo is clickable.
    await open();
    await show(page, { text: 'In dialog', action: 'Undo' });
    await expect(dlgToast).toHaveCount(1);
    await expect(dlgToast).toBeVisible();
    await dlgToast.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(dlgToast).toHaveCount(0);
    expect(await closedOf(page)).toBe('action');
    await page.mouse.move(2, 2); // a pointer left over the next toast's place would pause its timer (T4)

    // When the dialog closes the toast goes to #toasts with its time left.
    await show(page, { text: 'Leaves', action: 'Undo' });
    await page.clock.runFor(1000);
    await page.evaluate(() => window.__t.d.close());
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(toast(page)).toHaveCount(1);
    await page.clock.runFor(4999);
    await expect(toast(page)).toHaveCount(1);
    await page.clock.runFor(1);
    await expect(toast(page)).toHaveCount(0);

    // A toast shown first and a dialog opened after it: the toast moves into the dialog's host with its time left, and is clickable.
    await show(page, { text: 'Arrives', action: 'Undo' });
    await page.clock.runFor(1000);
    await open();
    await expect(dlgToast).toHaveCount(1);
    await expect(toast(page)).toHaveCount(0);
    await page.clock.runFor(4999);
    await expect(dlgToast).toHaveCount(1);
    await dlgToast.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(dlgToast).toHaveCount(0);
    expect(await closedOf(page)).toBe('action');
    await page.evaluate(() => window.__t.d.close());
  });

  test('T6 a focused toast that moves out of a closing dialog times out with its time left (FX2-1) @smoke', async ({ page }) => {
    await openReady(page, { clock: true });
    await page.mouse.move(2, 2);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      window.__t = { d: openDialog(document, { title: 'Host', content: 'x', actions: [{ label: 'OK', value: 'ok' }] }) };
    });
    await show(page, { text: 'Leaves focused', action: 'Undo' });
    await page.clock.runFor(1000);
    // The keyboard user is on Undo inside the dialog, then presses Esc: the toast moves out and loses the focus with no focusout (Firefox, WebKit).
    await page.locator('dialog.mp-dialog .toast-action').focus();
    await page.clock.runFor(20000);
    await expect(page.locator('dialog.mp-dialog .toast')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(toast(page)).toHaveCount(1);
    expect(await page.evaluate(() => document.querySelector('#toasts .toast').contains(document.activeElement))).toBe(false);
    await page.clock.runFor(4999);
    await expect(toast(page)).toHaveCount(1);
    await page.clock.runFor(1);
    await expect(toast(page)).toHaveCount(0);
    expect(await closedOf(page)).toBe('timeout');
  });

  test('T7 a toast on a phone is as wide as its text, up to 92vw, not 50vw (FX2-2)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openReady(page, { clock: true });
    await page.mouse.move(2, 2);
    await show(page, { text: 'Task deleted: a long enough title', action: 'Undo' });
    const box = await toast(page).boundingBox();
    expect(box.width).toBeGreaterThan(390 * 0.5 + 40); // shrink-to-fit under left: 50% would give exactly 195
    expect(box.width).toBeLessThanOrEqual(390 * 0.92 + 0.5);
    expect(box.height).toBeLessThan(70); // one line of text, not a wrapped column
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    // A text too long for one line wraps at the cap and stays on screen.
    await show(page, { text: 'x'.repeat(30) + ' word '.repeat(30), action: 'Undo' });
    const big = await toast(page).boundingBox();
    expect(big.width).toBeLessThanOrEqual(390 * 0.92 + 0.5);
    expect(big.width).toBeGreaterThan(390 * 0.9 - 2);
  });
  test('T8 the keyboard route is Ctrl+Z only: Ctrl+Shift+Z, Alt+Ctrl+Z and a held Ctrl+Z leave the toast and run nothing (FX2-8) @smoke', async ({ page }) => {
    await openReady(page);
    await page.locator('#theme-button').focus();
    await show(page, { text: 'Deleted', action: 'Undo', timeoutMs: Infinity });
    const runs = () => page.evaluate(() => window.__t.runs ?? 0);
    await page.evaluate(() => {
      addEventListener('keydown', (e) => { if (e.ctrlKey && e.repeat && e.key === 'z') window.__t.sawRepeat = true; }, true);
    });
    await page.keyboard.press('Control+Shift+z'); // redo, not undo
    await page.keyboard.press('Alt+Control+z');
    await expect(toast(page)).toHaveCount(1);
    expect(await runs()).toBe(0);
    // A held key: the first keydown is a plain z (nothing), then Control joins and the next keydown is an auto-repeat with Control down.
    await page.keyboard.down('z');
    await page.keyboard.down('Control');
    await page.keyboard.down('z');
    expect(await page.evaluate(() => window.__t.sawRepeat)).toBe(true); // the step really sent a repeating Ctrl+Z
    await page.keyboard.up('z');
    await page.keyboard.up('Control');
    await expect(toast(page)).toHaveCount(1);
    expect(await runs()).toBe(0);
    // The plain Ctrl+Z still works on the same toast.
    await page.keyboard.press('Control+z');
    await expect(toast(page)).toHaveCount(0);
    expect(await closedOf(page)).toBe('action');
    expect(await runs()).toBe(1);
  });

  test('T9 a toast closed by Enter on its Undo, whose opener is gone, gives the focus to the title of the dialog it is in (FX2-8) @smoke', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const b = document.createElement('button');
      b.id = 'gone9';
      b.type = 'button';
      b.textContent = 'Gone';
      window.__t = { d: openDialog(document, { title: 'Host9', content: b, actions: [{ label: 'OK', value: 'ok' }] }) };
      b.focus();
    });
    await show(page, { text: 'Deleted', action: 'Undo', timeoutMs: Infinity });
    await page.evaluate(() => document.querySelector('#gone9').remove()); // the toast's opener is gone
    await page.locator('dialog.mp-dialog .toast-action').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('dialog.mp-dialog .toast')).toHaveCount(0);
    expect(await closedOf(page)).toBe('action');
    await expect(page.getByRole('heading', { name: 'Host9', exact: true })).toBeFocused();
    await page.evaluate(() => window.__t.d.close());
  });
});

test.describe('menus', () => {
  /** Three buttons in a row at the end of the body: #pre, #anchor, #post; the menu of M1 hangs on #anchor. */
  async function addAnchors(page) {
    await page.evaluate(() => {
      const row = document.createElement('div');
      row.id = 'row';
      for (const id of ['pre', 'anchor', 'post']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.id = id;
        b.textContent = id;
        row.append(b);
      }
      document.body.append(row);
      window.__t = { sel: [], reasons: [], anchorClicks: 0 };
      document.querySelector('#anchor').addEventListener('click', () => { window.__t.anchorClicks++; });
    });
  }
  const openM1 = (page, focus = 'first') => page.evaluate(async (f) => {
    const { openMenu } = await import('/src/ui/menus.js');
    const { openDialog } = await import('/src/ui/dialogs.js');
    const anchor = document.querySelector('#anchor');
    const rec = (label) => () => { window.__t.sel.push(label); };
    openMenu(document, anchor, [
      { heading: 'Group' },
      { label: 'First', onSelect: rec('First') },
      { label: 'Second', disabled: true, reason: 'It is off right now', onSelect: rec('Second') },
      { label: 'Third', onSelect: rec('Third') },
      '-',
      { label: 'Remove', danger: true, onSelect: rec('Remove') },
      { label: 'Dialog', onSelect: () => { window.__t.focusedAnchor = document.activeElement === anchor; window.__t.dlg = openDialog(document, { title: 'x' }); } },
    ], { focus: f, onClose: (r) => window.__t.reasons.push(r) });
  }, focus);
  const item = (page, name) => page.getByRole('menuitem', { name, exact: true });

  test('M1 the keyboard: focus, disabled items, wrapping, Home and End, groups, Enter, Space, Esc, Tab and the focus order @smoke', async ({ page, browserName }, testInfo) => {
    await openReady(page);
    await addAnchors(page);
    await openM1(page);
    await expect(item(page, 'First')).toBeFocused();
    await expect(page.locator('#anchor')).toHaveAttribute('aria-expanded', 'true');

    await page.keyboard.press('ArrowDown');
    const second = item(page, 'Second');
    await expect(second).toBeFocused();
    await expect(second).toHaveAccessibleDescription('It is off right now');
    await expect(second).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
    await expect(page.locator('.menu')).toHaveCount(1);
    expect(await page.evaluate(() => window.__t.sel)).toEqual([]);
    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'Third')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'Remove')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'Dialog')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'First')).toBeFocused(); // wraps to the first
    await page.keyboard.press('ArrowUp');
    await expect(item(page, 'Dialog')).toBeFocused(); // wraps to the last
    await page.keyboard.press('Home');
    await expect(item(page, 'First')).toBeFocused();
    await page.keyboard.press('End');
    await expect(item(page, 'Dialog')).toBeFocused();

    // The three items after the heading are in a group named by it; the separator ends the group.
    const group = page.getByRole('group', { name: 'Group', exact: true });
    await expect(group.getByRole('menuitem')).toHaveCount(3);
    await expect(group.getByRole('menuitem', { name: 'Remove' })).toHaveCount(0);

    // Enter activates: onSelect once, the menu gone, the focus on the anchor.
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await expect(page.locator('.menu')).toHaveCount(0);
    await expect(page.locator('#anchor')).toBeFocused();
    expect(await page.evaluate(() => window.__t.sel)).toEqual(['First']);

    // Space activates on keyup; once the key is released the menu is gone, the anchor is collapsed, and the anchor was not clicked again.
    await openM1(page);
    await page.keyboard.press('Space');
    await expect(page.locator('.menu')).toHaveCount(0);
    await expect(page.locator('#anchor')).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => window.__t.sel)).toEqual(['First', 'First']);
    expect(await page.evaluate(() => window.__t.anchorClicks)).toBe(0);

    // Esc closes with the focus on the anchor.
    await openM1(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('.menu')).toHaveCount(0);
    await expect(page.locator('#anchor')).toBeFocused();

    // Tab closes the menu and the browser moves on from the anchor; Shift+Tab goes the other way.
    for (const [key, id] of [['Tab', 'post'], ['Shift+Tab', 'pre']]) {
      await openM1(page);
      await page.keyboard.press(key);
      await expect(page.locator('.menu')).toHaveCount(0);
      const landed = await page.evaluate(() => document.activeElement.id);
      if (landed === id) {
        await expect(page.locator(`#${id}`)).toBeFocused();
      } else {
        expect(browserName, `${key} landed on ${landed}`).toBe('webkit');
        expect(await page.evaluate(() => document.querySelector('.menu')?.contains(document.activeElement) ?? false)).toBe(false);
        untestable(testInfo, "Playwright's WebKit Tab order skips buttons: the step checked only that the menu is closed and the focus is outside it");
      }
    }

    // An item whose onSelect opens a dialog: the anchor already has the focus then, so the dialog's close gives it back.
    await openM1(page);
    await item(page, 'Dialog').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('dialog.mp-dialog')).toBeVisible();
    expect(await page.evaluate(() => window.__t.focusedAnchor)).toBe(true);
    await page.locator('dialog.mp-dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(page.locator('#anchor')).toBeFocused();
  });

  test('M2 pointer: a click outside closes, a second menu replaces the first, an item is clickable', async ({ page }) => {
    await openReady(page);
    await addAnchors(page);
    await openM1(page);
    await page.mouse.click(3, 3);
    await expect(page.locator('.menu')).toHaveCount(0);
    await expect(page.locator('#anchor')).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => window.__t.reasons)).toEqual(['outside']);

    await openM1(page);
    await page.evaluate(async () => {
      const { openMenu } = await import('/src/ui/menus.js');
      openMenu(document, document.querySelector('#pre'), [{ label: 'Other', onSelect: () => { window.__t.sel.push('Other'); } }], { onClose: (r) => window.__t.reasons.push(`pre:${r}`) });
    });
    await expect(page.locator('.menu')).toHaveCount(1);
    expect(await page.evaluate(() => window.__t.reasons)).toEqual(['outside', 'replaced']);
    await expect(page.locator('#anchor')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#pre')).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('menuitem', { name: 'Other', exact: true }).click();
    await expect(page.locator('.menu')).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.sel)).toEqual(['Other']);
  });

  test('M3 position: above near the bottom, inside near the right edge, a long menu scrolls and stays open, a page scroll closes it', async ({ page }) => {
    await openReady(page);
    await page.evaluate(() => {
      const tall = document.createElement('div');
      tall.style.height = '3000px';
      document.body.append(tall);
      window.__t = { reasons: [] };
      const make = (id, css) => {
        const b = document.createElement('button');
        b.id = id;
        b.type = 'button';
        b.textContent = id;
        b.style.cssText = `position:fixed;${css}`;
        document.body.append(b);
      };
      make('low', 'bottom:10px;left:50px');
      make('edge', 'right:5px;top:120px');
      make('top', 'top:20px;left:20px');
    });
    const openAt = (anchor, count) => page.evaluate(async ([id, n]) => {
      const { openMenu } = await import('/src/ui/menus.js');
      const items = Array.from({ length: n }, (_, i) => ({ label: `Item ${i + 1}`, onSelect() {} }));
      openMenu(document, document.querySelector(`#${id}`), items, { onClose: (r) => window.__t.reasons.push(r) });
    }, [anchor, count]);

    await openAt('low', 3);
    let m = await page.locator('.menu').boundingBox();
    let a = await page.locator('#low').boundingBox();
    expect(m.y + m.height).toBeLessThanOrEqual(a.y);
    await page.keyboard.press('Escape');

    await openAt('edge', 3);
    m = await page.locator('.menu').boundingBox();
    const width = await page.evaluate(() => innerWidth);
    expect(m.x + m.width).toBeLessThanOrEqual(width - 8 + 0.5);
    expect(m.x).toBeGreaterThanOrEqual(8 - 0.5);
    await page.keyboard.press('Escape');

    // The resize event arrives with a later frame: take it (and one more frame) before the menu opens, or it would close the menu ('resize').
    await page.evaluate(() => { window.__t.resized = new Promise((resolve) => addEventListener('resize', resolve, { once: true })); });
    await page.setViewportSize({ width: 600, height: 400 });
    await page.evaluate(() => window.__t.resized);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await openAt('top', 40);
    const menu = page.locator('.menu');
    await page.keyboard.press('End');
    await expect(page.getByRole('menuitem', { name: 'Item 40', exact: true })).toBeFocused();
    await expect(menu).toHaveCount(1);
    expect(await menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    m = await menu.boundingBox();
    await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2);
    await page.mouse.wheel(0, -60); // up: the menu scrolls, the page doesn't
    // A scroll event is delivered with the next frame: two frames later the wheel's scroll has been seen by the page.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(menu).toHaveCount(1);
    await page.evaluate(() => window.scrollTo(0, 200));
    await expect(menu).toHaveCount(0);
    expect(await page.evaluate(() => window.__t.reasons.at(-1))).toBe('scroll');
  });

  test('M5 a checkable menu: the label stays where an unchecked one is, the mark is not part of the name (FX2-7) @smoke', async ({ page }) => {
    await openReady(page);
    await addAnchors(page);
    await page.evaluate(async () => {
      const { openMenu } = await import('/src/ui/menus.js');
      openMenu(document, document.querySelector('#anchor'), [
        { label: 'Alpha', checked: false, onSelect() {} },
        { label: 'Beta', checked: true, onSelect() {} },
        { label: 'Gamma', checked: false, hint: 'G', onSelect() {} },
        { label: 'Plain', onSelect() {} },
      ]);
    });
    const names = ['Alpha', 'Beta', 'Gamma'];
    const labelX = (name) => page.getByRole('menuitemcheckbox', { name: new RegExp(`^${name}\\b`) }).locator('span').filter({ hasText: name }).first().evaluate((el) => el.getBoundingClientRect().x);
    await expect(page.getByRole('menuitemcheckbox', { name: 'Beta', exact: true })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemcheckbox', { name: 'Alpha', exact: true })).toHaveAttribute('aria-checked', 'false');
    const xs = [];
    for (const name of names) xs.push(await labelX(name));
    expect(xs[1], `checked ${xs[1]} against unchecked ${xs[0]}`).toBeCloseTo(xs[0], 0);
    expect(xs[2], `with a hint ${xs[2]} against ${xs[0]}`).toBeCloseTo(xs[0], 0);
    // The label starts at the item's left padding, not at the right edge; the hint stays at the right.
    const box = await page.getByRole('menuitemcheckbox', { name: 'Beta', exact: true }).boundingBox();
    expect(xs[1] - box.x).toBeLessThan(40);
    const hint = await page.locator('.menu .hint').boundingBox();
    expect(hint.x + hint.width).toBeGreaterThan(box.x + box.width - 20);
    // Only the checked item shows its mark.
    const shown = await page.evaluate(() => [...document.querySelectorAll('.menu .check-mark')].map((m) => getComputedStyle(m).visibility));
    expect(shown).toEqual(['hidden', 'visible', 'hidden']);
    await page.keyboard.press('Escape');
  });

  test('M4 in a dialog: the menu is inside it, Esc closes only the menu, Tab moves on to the dialog\'s next element', async ({ page, browserName }, testInfo) => {
    await openReady(page);
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const { openMenu } = await import('/src/ui/menus.js');
      const more = document.createElement('button');
      more.id = 'dmore';
      more.type = 'button';
      more.textContent = 'More';
      const after = document.createElement('button');
      after.id = 'dafter';
      after.type = 'button';
      after.textContent = 'After';
      more.addEventListener('click', () => {
        openMenu(document, more, [{ label: 'One', onSelect() {} }, { label: 'Two', onSelect() {} }]);
      });
      const row = document.createElement('div');
      row.append(more, after);
      window.__t = { d: openDialog(document, { title: 'Menu host', content: row, actions: [{ label: 'OK', value: 'ok' }] }) };
    });
    const dlg = page.locator('dialog.mp-dialog');
    await page.locator('#dmore').click();
    await expect(dlg.locator('.menu')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.menu')).toHaveCount(0);
    await expect(dlg).toBeVisible();
    await expect(page.locator('#dmore')).toBeFocused();

    await page.keyboard.press('Enter'); // the keyboard opens it again
    await expect(dlg.locator('.menu')).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(page.locator('.menu')).toHaveCount(0);
    await expect(dlg).toBeVisible();
    const landed = await page.evaluate(() => document.activeElement.id);
    if (landed === 'dafter') {
      await expect(page.locator('#dafter')).toBeFocused();
    } else {
      expect(browserName, `Tab landed on ${landed}`).toBe('webkit');
      expect(await focusInside(page, 'dialog.mp-dialog')).toBe(true);
      untestable(testInfo, "Playwright's WebKit Tab order skips buttons: the step checked only that the menu is closed and the focus is inside the dialog");
    }
    expect(await page.evaluate(() => document.activeElement.closest('.menu') === null)).toBe(true);
    await page.evaluate(() => window.__t.d.close());
  });
  test('M6 a scroll closes the menu only when it holds the anchor, and a resize or scroll close gives the anchor the focus (FX2-8) @smoke', async ({ page }) => {
    await openReady(page);
    await page.evaluate(async () => {
      const side = document.createElement('div');
      side.id = 'side';
      side.style.cssText = 'height:60px;overflow:auto;width:200px';
      const filler = document.createElement('div');
      filler.style.height = '600px';
      side.append(filler);
      const a1 = document.createElement('button');
      a1.id = 'a1';
      a1.type = 'button';
      a1.textContent = 'A1';
      document.body.append(side, a1);
      window.__t = { reasons: [] };
    });
    const frames = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const openFor = (id) => page.evaluate(async (anchorId) => {
      const { openMenu } = await import('/src/ui/menus.js');
      openMenu(document, document.querySelector(`#${anchorId}`), [{ label: 'One', onSelect() {} }, { label: 'Two', onSelect() {} }],
        { onClose: (r) => window.__t.reasons.push(r) });
    }, id);
    const reasons = () => page.evaluate(() => window.__t.reasons);

    // An element that does not hold the anchor scrolls: the menu stays.
    await openFor('a1');
    await expect(page.locator('.menu')).toHaveCount(1);
    await page.evaluate(() => { document.querySelector('#side').scrollTop = 120; });
    await frames();
    expect(await page.evaluate(() => document.querySelector('#side').scrollTop)).toBeGreaterThan(0);
    await expect(page.locator('.menu')).toHaveCount(1);
    expect(await reasons()).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('.menu')).toHaveCount(0);

    // An element that holds the anchor (a scrolling dialog body) scrolls: the menu closes and the anchor has the focus.
    await page.evaluate(async () => {
      const { openDialog } = await import('/src/ui/dialogs.js');
      const more = document.createElement('button');
      more.id = 'a2';
      more.type = 'button';
      more.textContent = 'More';
      const tall = document.createElement('div');
      tall.style.height = '3000px';
      window.__t.reasons = [];
      window.__t.d = openDialog(document, { title: 'Scrolling', content: [more, tall], actions: [{ label: 'OK', value: 'ok' }] });
    });
    await page.locator('#a2').focus();
    await openFor('a2');
    await expect(page.locator('dialog .menu')).toHaveCount(1);
    expect(await page.evaluate(() => document.activeElement.closest('.menu') !== null)).toBe(true);
    await page.evaluate(() => { document.querySelector('.dlg-body').scrollTop = 150; });
    await expect(page.locator('.menu')).toHaveCount(0);
    expect(await reasons()).toEqual(['scroll']);
    await expect(page.locator('#a2')).toBeFocused();
    await page.evaluate(() => window.__t.d.close());

    // A resize closes it too, and the focus (which was in the menu) goes to the anchor.
    await page.evaluate(() => { window.__t.reasons = []; });
    await page.locator('#a1').focus();
    await openFor('a1');
    await expect(page.locator('.menu')).toHaveCount(1);
    await page.setViewportSize({ width: 700, height: 500 });
    await expect(page.locator('.menu')).toHaveCount(0);
    expect(await reasons()).toEqual(['resize']);
    await expect(page.locator('#a1')).toBeFocused();
  });
});

test.describe('select', () => {
  const addSelect = (page) => page.evaluate(async () => {
    const { createSelect } = await import('/src/ui/select.js');
    const calls = [];
    const select = createSelect(document, {
      options: [{ value: 'a', label: '<b>x</b>' }, { value: 'b', label: 'Second' }, { value: 'c', label: 'Third' }],
      label: 'Pick one',
      onChange: (v) => calls.push(v),
    });
    select.id = 'pick';
    document.body.append(select);
    window.__t = { calls };
  });

  test('S1 the select: drawn chevron, hover, the keyboard and text-only options @smoke', async ({ page, browserName }, testInfo) => {
    await openReady(page);
    await addSelect(page);
    const select = page.locator('#pick');
    await expect(select).toHaveAccessibleName('Pick one');
    expect(await select.evaluate((el) => getComputedStyle(el).appearance)).toBe('none');
    const image = await select.evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(image.match(/linear-gradient/g)?.length).toBe(2);
    expect(await select.evaluate((el) => [...el.options].map((o) => o.textContent))).toEqual(['<b>x</b>', 'Second', 'Third']);
    expect(await select.evaluate((el) => el.querySelectorAll('b').length)).toBe(0);

    await select.scrollIntoViewIfNeeded();
    await page.mouse.move(2, 2);
    const before = await select.evaluate((el) => getComputedStyle(el).borderTopColor);
    await select.hover();
    const hovered = await select.evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(hovered).not.toBe(before);

    await select.focus();
    await page.keyboard.press('ArrowDown');
    let changed = await page.evaluate(() => window.__t.calls);
    if (changed.length === 0 && browserName === 'webkit') {
      await select.selectOption('b');
      changed = await page.evaluate(() => window.__t.calls);
      untestable(testInfo, "Playwright's WebKit: a closed select does not change on ArrowDown, so the value was changed with selectOption");
    }
    expect(changed).toEqual(['b']);
    expect(await select.inputValue()).toBe('b');
  });

  test('S2 under forced colors the native arrow comes back and the progress fills keep their colors', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'forced-colors emulation is Chromium only');
    await openReady(page);
    await addSelect(page);
    await page.emulateMedia({ forcedColors: 'active' });
    const select = page.locator('#pick');
    expect(await select.evaluate((el) => getComputedStyle(el).appearance)).not.toBe('none');
    expect(await select.evaluate((el) => getComputedStyle(el).backgroundImage)).toBe('none');
    expect(await page.locator('#progress-fill').evaluate((el) => getComputedStyle(el).forcedColorAdjust)).toBe('none');
  });
});
