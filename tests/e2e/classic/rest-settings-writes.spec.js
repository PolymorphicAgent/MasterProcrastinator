// v1.1.2, brief item 11: the other classic keys are written only when they change, each by its own handler and by nothing else:
// `hw.sort` by the sort menu, `hw.particles` by its toggle (which no longer writes hw.tasks), `hw.autosaveAttachments` by nothing (v1.1.4, B7:
// the checkbox is gone, and the stored key is left alone),
// `hw.particlesCount` by the amount field and Reset, `hw.particlesMax` by the Max field (v1.1.4, B14), `mp.classic` by the version
// radios (A12; version-choice.spec.js; since the switch-over, v1.3.9, also by the "Try the new version" links' click handler), the active theme as in item 7 (rest-themes.spec.js). A load writes none of
// them, whatever they hold or lack: the widgets show the stored values before IndexedDB opens, so they never write a default.
// B27 (the sort menu after a reload) is checked in tasks-order.spec.js and rest-drag.spec.js.
//
// A spy on Storage.prototype reports every write of every page through context.exposeBinding (the same spy as
// store-no-writes.spec.js); the seed's own writes are dropped from the record.
//
// Project choice: desktop, tablet and mobile run everything. Not @forcedark / @nowebgl: nothing here depends on painting; the
// particle toggle needs WebGL for the scene but its stored value does not (look-particles covers the scene).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { seedSealed, storedRaw, task, waitForLoaded } from './store-support.js';

guard();

/** Install the spy in the context; returns the list that fills with "op key" for every write of every page. */
async function spy(context) {
  const writes = [];
  await context.exposeBinding('__settingsSpy', (_source, op, key) => { writes.push(`${op} ${key}`); });
  await context.addInitScript(() => {
    for (const name of ['setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[name];
      Storage.prototype[name] = function (...args) {
        try { window.__settingsSpy(name, name === 'clear' ? '' : String(args[0])); } catch (e) { /* the page must not notice the spy */ }
        return original.apply(this, args);
      };
    }
  });
  return writes;
}

const LIST = () => [task('t_sw1', 'Alpha'), task('t_sw2', 'Beta', { completed: true })];

async function boot(page, context, local = {}) {
  const writes = await spy(context);
  await seedSealed(page, LIST(), { local });
  writes.length = 0; // the seed's own writes
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await expect(page.locator('.todo-item')).toHaveCount(2);
  return writes;
}

async function openSettings(page) {
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
}

const labelOf = (page, id) => page.locator('label.styled-checkbox', { has: page.locator(`#${id}`) });

test('a load with every setting stored writes nothing, and the widgets show what is stored', async ({ page, context }) => {
  const writes = await boot(page, context, { 'hw.sort': 'dueDesc', 'hw.particles': '0', 'hw.particlesCount': '250', 'hw.particlesMax': '9000', 'mp.classic': '1', 'hw.autosaveAttachments': '0' });
  expect(writes).toEqual([]);
  await expect(page.locator('#sortSelect')).toHaveValue('dueDesc');
  await expect(page.locator('#particlesToggle')).not.toBeChecked();
  await expect(page.locator('#particleCount')).toHaveValue('250');
  await expect(page.locator('#particleMax')).toHaveValue('9000');
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#classicStay')).toBeChecked();
  await expect(page.locator('fieldset.choice-field legend')).toHaveText('When I open todo.polimorph.dev in this browser:'); // the patched words (v1.3.9)
  await expect(page.locator('fieldset.choice-field label')).toHaveText(['Open the new version', 'Stay on 1.1']);
  await page.locator('#closeSettingsBtn').click();
  expect(writes).toEqual([]); // opening and closing Settings writes nothing either
});

test('a load with no setting stored writes no default for any of them', async ({ page, context }) => {
  const writes = await boot(page, context);
  expect(writes).toEqual([]);
  for (const key of ['hw.sort', 'hw.particles', 'hw.particlesCount', 'hw.particlesMax', 'mp.classic', 'hw.autosaveAttachments']) expect(await storedRaw(page, key), key).toBeUndefined();
});

test('the sort menu writes hw.sort when it changes, and only that', async ({ page, context }) => {
  const writes = await boot(page, context);
  await page.selectOption('#sortSelect', 'title');
  expect(writes).toEqual(['setItem hw.sort']);
  expect(await storedRaw(page, 'hw.sort')).toBe('title');
  await page.selectOption('#sortSelect', 'title'); // not a change: no event, no write
  expect(writes).toEqual(['setItem hw.sort']);
  await page.selectOption('#sortSelect', 'manual');
  expect(writes).toEqual(['setItem hw.sort', 'setItem hw.sort']);
  expect(await storedRaw(page, 'hw.sort')).toBe('manual');
});

test('the particles toggle writes hw.particles and no hw.tasks, in either direction', async ({ page, context }) => {
  const writes = await boot(page, context);
  await openSettings(page);
  await labelOf(page, 'particlesToggle').click();
  expect(writes).toEqual(['setItem hw.particles']);
  expect(await storedRaw(page, 'hw.particles')).toBe('0');
  await labelOf(page, 'particlesToggle').click();
  expect(writes).toEqual(['setItem hw.particles', 'setItem hw.particles']);
  expect(await storedRaw(page, 'hw.particles')).toBe('1');
});

test('the checkbox and its state are gone, and nothing writes or removes hw.autosaveAttachments: a stored value stays through a load and every settings action (B7)', async ({ page, context }) => {
  const writes = await boot(page, context, { 'hw.autosaveAttachments': '0' });
  expect(await page.locator('#autosaveAttachmentsToggle').count()).toBe(0); // the checkbox is gone
  expect(await page.evaluate(() => 'autosaveAttachments' in state)).toBe(false);
  await openSettings(page);
  await page.selectOption('#sortSelect', 'dueAsc');
  await labelOf(page, 'particlesToggle').click();
  await labelOf(page, 'particlesToggle').click();
  await page.locator('#particleCount').fill('120');
  await page.locator('#particleCount').blur();
  await page.locator('#particle-reset').click();
  await page.locator('#closeSettingsBtn').click();
  expect(writes.filter((w) => /autosave/.test(w))).toEqual([]);
  expect(await storedRaw(page, 'hw.autosaveAttachments')).toBe('0');
});

test('the particle amount writes hw.particlesCount when typed and on Reset, and nothing else', async ({ page, context }) => {
  const writes = await boot(page, context);
  await openSettings(page);
  const input = page.locator('#particleCount');
  await input.fill('120');
  await input.blur(); // the change event
  await expect.poll(() => storedRaw(page, 'hw.particlesCount')).toBe('120');
  expect(writes).toEqual(['setItem hw.particlesCount']);
  await page.locator('#particle-reset').click();
  await expect.poll(() => storedRaw(page, 'hw.particlesCount')).toBe('5000'); // changes on purpose in v1.1.4 (B14): Reset gives 5,000
  expect(writes).toEqual(['setItem hw.particlesCount', 'setItem hw.particlesCount']);
});

test('the Max field writes hw.particlesMax when typed; below the count it writes the count too, and nothing else', async ({ page, context }) => {
  const writes = await boot(page, context, { 'hw.particlesCount': '250' });
  await openSettings(page);
  const max = page.locator('#particleMax');
  await max.fill('20000');
  await max.blur();
  await expect.poll(() => storedRaw(page, 'hw.particlesMax')).toBe('20000');
  expect(writes).toEqual(['setItem hw.particlesMax']); // raising Max writes only Max
  await max.fill('100');
  await max.blur();
  await expect.poll(() => storedRaw(page, 'hw.particlesMax')).toBe('100');
  expect(await storedRaw(page, 'hw.particlesCount')).toBe('100'); // the count is clamped to Max and written
  expect(writes).toEqual(['setItem hw.particlesMax', 'setItem hw.particlesMax', 'setItem hw.particlesCount']);
});

test('none of these writes touches the task list or its seal', async ({ page, context }) => {
  const writes = await boot(page, context);
  const before = await storedRaw(page);
  const seal = await storedRaw(page, 'hw.tasksSeal');
  await page.selectOption('#sortSelect', 'dueAsc');
  await openSettings(page);
  await labelOf(page, 'particlesToggle').click();
  expect(writes.filter((w) => /hw\.tasks/.test(w))).toEqual([]);
  expect(await storedRaw(page)).toBe(before);
  expect(await storedRaw(page, 'hw.tasksSeal')).toBe(seal);
});
