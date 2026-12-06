// The @smoke subset (v1.1.1): what must hold in every engine, so it runs in firefox and webkit (which run only @smoke) as well
// as in the Chromium projects. It replaces CP-1's manual Safari and Firefox list:
//   - classic loads under the CSP with no violation and no console or page error (the guard, in every test here);
//   - Settings and the item dialog open, and close with Esc and with their buttons (classic's Cancel closes through its own
//     handler: `preventDefault()`, then `close()`, and its X buttons are `type="button"`); a real `<form method="dialog">`
//     submit button, built on classic's page, closes its dialog with its value, which the policy's `form-action 'none'`
//     must not block (the one test here that exercises that directive);
//   - a task added through the dialog survives a reload;
//   - an image attachment's thumbnail shows (a blob: URL under `img-src`);
//   - the vendored fonts load.
// Headless Firefox and WebKit may have no WebGL: since B5 that is a normal load, and nothing here needs it.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { addTask, boot, card, png, waitForApp } from './files-support.js';
import { seed } from '../../helpers/seed.js';
import { knownUser } from '../../helpers/classic-version.js';
import { press } from './mobile-click.js';

guard();

const SMOKE = { tag: '@smoke' };

test('classic loads under the CSP: the policy is on the document, the app is up, nothing is reported', SMOKE, async ({ page }) => {
  await seed(page, { local: knownUser() });
  const response = await page.goto(CLASSIC_URL);
  await waitForApp(page);

  const csp = response.headers()['content-security-policy'];
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("form-action 'none'");
  await expect(page).toHaveTitle('Master Procrastinator');
  await expect(page.locator('.typing-title')).toHaveText('Master Procrastinator');
  await expect(page.locator('#newItemBtn')).toBeVisible();
  // three.js (vendored) is there, whether or not this engine gave it a WebGL context.
  expect(await page.evaluate(() => typeof THREE !== 'undefined' && THREE.REVISION)).toBe('149');
  // the guard (every test here) fails the test on a violation, a console error, a page error or a foreign request
});

// Settings has a third "Close" button at the bottom, but the HTML parser drops the nested theme-editor <form> and its end tag
// ends the settings form early (B1), so that button has no form (`button.form === null`) and does nothing, in every engine and
// with or without the CSP. It is not tested here; v1.1.4's fix of B1 puts it back inside the form.
test('Settings opens, and closes with Esc and with its X', SMOKE, async ({ page }) => {
  await boot(page);
  const dialog = page.locator('#settingsModal');
  for (const close of [
    () => page.keyboard.press('Escape'),
    () => press(page, '#closeSettingsBtn'),
  ]) {
    await press(page, '#settingsBtn');
    await expect(dialog).toHaveJSProperty('open', true);
    await close();
    await expect(dialog).toHaveJSProperty('open', false);
  }
});

test('the item dialog opens, and closes with Esc, with its X and with Cancel', SMOKE, async ({ page }) => {
  await boot(page);
  const dialog = page.locator('#itemDialog');
  for (const close of [
    () => page.keyboard.press('Escape'),
    () => press(page, '#closeDialogBtn'),
    () => press(page, '#cancelItemBtn'), // closes through its click handler (preventDefault, then close()), not by submitting the form
  ]) {
    await press(page, '#newItemBtn');
    await expect(dialog).toHaveJSProperty('open', true);
    await expect(page.locator('#dialogTitle')).toHaveText('New Task');
    await close();
    await expect(dialog).toHaveJSProperty('open', false);
  }
  await expect(page.locator('.todo-item')).toHaveCount(0); // nothing was saved by closing
});

// Classic's own buttons never submit a dialog form (Cancel's handler prevents it, the X buttons are type="button", and Save's
// submit is handled by the page's own submit listener), so this builds the real thing with DOM calls: a modal <dialog> with a
// <form method="dialog"> whose submit button has a value. Clicking it must close the dialog with that returnValue, and the
// guard (every test here) fails the test if `form-action 'none'` reports a violation in any engine.
test('a form method="dialog" submit button closes its dialog with its value under form-action none', SMOKE, async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.id = 'smokeFormDialog';
    const form = document.createElement('form');
    form.method = 'dialog';
    const button = document.createElement('button');
    button.id = 'smokeFormDialogBtn';
    button.value = 'x';
    button.textContent = 'OK';
    form.append(button);
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  });
  const dialog = page.locator('#smokeFormDialog');
  await expect(dialog).toHaveJSProperty('open', true);
  await press(page, '#smokeFormDialogBtn');
  await expect(dialog).toHaveJSProperty('open', false);
  await expect(dialog).toHaveJSProperty('returnValue', 'x');
});

test('a task added through the dialog is still there after a reload', SMOKE, async ({ page }) => {
  await boot(page);
  await addTask(page, { title: 'Smoke task', due: '2031-05-06', description: 'kept' });
  await expect(card(page, 'Smoke task')).toBeVisible();
  await page.reload();
  await waitForApp(page);
  await expect(card(page, 'Smoke task')).toBeVisible();
  await expect(page.locator('#todoList .todo-item')).toHaveCount(1);
});

// Playwright's WebKit build on Windows cannot store a Blob in IndexedDB: a bare `put({ blob })` on a page of any site fails with
// "UnknownError: Error preparing Blob/File data to be stored in object store" (an ArrayBuffer is stored fine; Firefox and Chromium
// store the Blob). That is the engine, not classic, but classic keeps every attachment as a Blob in IndexedDB, so the app's own
// thumbnail path cannot run there. A probe tells; in WebKit without that ability the test checks the part that is the CSP's
// business (a blob: image under img-src, drawn by an <img> of the page) and says what it could not check. Anywhere else the
// probe failing is a failure. Listed under "Untestable here" in the progress file: the real thumbnail path in Safari.
async function canStoreBlob(page) {
  return page.evaluate(async () => {
    try {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('mp-smoke-probe', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const ok = await new Promise((resolve) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put({ id: 'p', blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }) });
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => resolve(false);
      });
      db.close();
      indexedDB.deleteDatabase('mp-smoke-probe');
      return ok;
    } catch {
      return false;
    }
  });
}

test("an image attachment's thumbnail shows (a blob: URL under img-src), also after a reload", SMOKE, async ({ page }, testInfo) => {
  await boot(page);
  if (!(await canStoreBlob(page))) {
    expect(testInfo.project.name, 'only WebKit on Windows is known to be unable to store a Blob in IndexedDB').toBe('webkit');
    testInfo.annotations.push({ type: 'untestable', description: "WebKit: IndexedDB cannot store a Blob here (engine), so only the blob: image under img-src is checked, not classic's own thumbnail path" });
    const drawn = await page.evaluate(
      (b64) =>
        new Promise((resolve) => {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const img = new Image();
          img.onload = () => resolve({ ok: true, width: img.naturalWidth, src: img.src.slice(0, 5) });
          img.onerror = () => resolve({ ok: false });
          img.src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
        }),
      png(8, 8, [0, 0, 255]).toString('base64'),
    );
    expect(drawn).toEqual({ ok: true, width: 8, src: 'blob:' });
    return;
  }
  await addTask(page, { title: 'With image', files: [{ name: 'blue.png', mimeType: 'image/png', buffer: png(8, 8, [0, 0, 255]) }] });
  const thumb = () => card(page, 'With image').locator('.attachment-pill img');
  for (let round = 0; round < 2; round++) {
    await expect(thumb()).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => thumb().evaluate((img) => img.complete && img.naturalWidth), { message: 'the image decoded' }).toBe(8);
    if (round === 0) {
      await page.reload();
      await waitForApp(page);
    }
  }
});

test('the vendored fonts load: Share Tech Mono and Inter 400, and every font request is a local file', SMOKE, async ({ page }) => {
  const fontRequests = [];
  page.on('request', (r) => { if (/\.woff2(\?|$)/.test(r.url())) fontRequests.push(r.url()); });
  await seed(page, { local: knownUser() });
  await page.goto(CLASSIC_URL);
  await waitForApp(page);
  const state = await page.evaluate(async () => {
    // Classic's body stack starts with system-ui, so nothing asks for Inter until the page does: ask for it.
    await document.fonts.load('400 16px Inter');
    await document.fonts.ready;
    const loaded = (family) => [...document.fonts].filter((f) => f.family.replace(/["']/g, '') === family && f.status === 'loaded').map((f) => f.weight);
    return {
      shareTechMono: document.fonts.check('16px "Share Tech Mono"'),
      inter400: document.fonts.check('400 16px Inter'),
      sharedLoaded: loaded('Share Tech Mono'),
      interLoaded: loaded('Inter'),
      title: getComputedStyle(document.querySelector('.typing-title')).fontFamily,
    };
  });
  expect(state.shareTechMono).toBe(true);
  expect(state.inter400).toBe(true);
  expect(state.sharedLoaded.length).toBeGreaterThan(0); // check() is also true for a family that has no faces: a loaded face is the proof
  expect(state.interLoaded).toContain('400');
  expect(state.title).toContain('Share Tech Mono');
  expect(fontRequests.length).toBeGreaterThan(1);
  for (const url of fontRequests) expect(new URL(url).pathname).toMatch(/^\/vendor\/@fontsource\//);
});
