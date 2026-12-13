// v1.1.4, item 13 (B14): the particle count and Max, as the owner specified. `particleSettingsOf` (js/store.js) reads both stored
// strings at load (loadLocal's synchronous part, before the first scene is made): the count is the stored decimal integer string, else
// 5,000; Max is the stored one, else the larger of 10,000 and the count; both are capped at 1,000,000 and the count is clamped to Max.
// A load writes nothing. A typed value that is not a whole number of 0 or more goes back to the current value and writes nothing; a
// count above Max becomes Max, a Max above 1,000,000 becomes 1,000,000. A Max below the count writes Max and then the count. The
// settings work without WebGL (@nowebgl: the state, the fields and the stored values; the scene tests need a renderer).
// A Storage spy of the context counts every write of every page; the seed's own writes are dropped from the record.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { knownUser } from '../../helpers/classic-version.js';
import { waitForLoaded } from './ready.js';

guard();

async function spy(context) {
  const writes = [];
  await context.exposeBinding('__maxSpy', (_source, op, key) => { writes.push(`${op} ${key}`); });
  await context.addInitScript(() => {
    for (const name of ['setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[name];
      Storage.prototype[name] = function (...args) {
        try { window.__maxSpy(name, name === 'clear' ? '' : String(args[0])); } catch (e) { /* the page must not notice the spy */ }
        return original.apply(this, args);
      };
    }
  });
  return writes;
}

/** Seed a returning user with these settings, load classic, and wait until the load has finished. Returns the context's write list. */
async function boot(page, context, local = {}) {
  const writes = await spy(context);
  await seed(page, { local: { ...knownUser(), ...local } });
  writes.length = 0; // the seed's own writes
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  return writes;
}

async function openSettings(page) {
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
}

const ui = (page) => page.evaluate(() => ({
  count: document.getElementById('particleCount').value,
  max: document.getElementById('particleMax').value,
  countMax: document.getElementById('particleCount').max,
  state: [state.particlesCount, state.particlesMax],
}));
/** The scene's particle count, or null when there is no scene (no WebGL, or the particles are off). */
const scene = (page) => page.evaluate(() => (typeof particles !== 'undefined' && particles ? particles.geometry.attributes.position.count : null));
const stored = (page) => readLocal(page, ['hw.particlesCount', 'hw.particlesMax']);
const hasRenderer = (page) => page.evaluate(() => renderer !== null);
const typeInto = async (page, id, text) => {
  await page.locator(id).fill(text);
  await page.locator(id).press('Tab');
};

test.describe('the load', () => {
  test('with nothing stored: 5,000 particles and Max 10,000, and nothing is written', { tag: '@nowebgl' }, async ({ page, context }) => {
    const writes = await boot(page, context);
    expect(await ui(page)).toEqual({ count: '5000', max: '10000', countMax: '10000', state: [5000, 10000] });
    if (await hasRenderer(page)) expect(await scene(page)).toBe(5000);
    expect(writes).toEqual([]);
  });

  test('a stored 0 loads 0 particles with no error, and survives a reload', { tag: '@nowebgl' }, async ({ page, context }) => {
    const writes = await boot(page, context, { 'hw.particlesCount': '0' });
    expect(await ui(page)).toMatchObject({ count: '0', state: [0, 10000] });
    if (await hasRenderer(page)) {
      await page.waitForFunction(() => typeof particles !== 'undefined' && !!particles);
      expect(await scene(page)).toBe(0);
    }
    await page.reload();
    await waitForLoaded(page);
    expect(await ui(page)).toMatchObject({ count: '0', state: [0, 10000] });
    expect(writes).toEqual([]);
    expect((await stored(page))['hw.particlesCount']).toBe('0');
  });

  test('Max shows the larger of 10,000 and the stored count, with nothing written', { tag: '@nowebgl' }, async ({ page, context }) => {
    const writes = await boot(page, context, { 'hw.particlesCount': '20000' });
    expect(await ui(page)).toMatchObject({ count: '20000', max: '20000', state: [20000, 20000] });
    expect(writes).toEqual([]);
    expect((await stored(page))['hw.particlesMax']).toBeUndefined();
  });

  test('a stored count above a stored Max loads clamped to Max, and nothing is written', { tag: '@nowebgl' }, async ({ page, context }) => {
    const writes = await boot(page, context, { 'hw.particlesCount': '900', 'hw.particlesMax': '400' });
    expect(await ui(page)).toMatchObject({ count: '400', max: '400', state: [400, 400] });
    if (await hasRenderer(page)) expect(await scene(page)).toBe(400);
    expect(writes).toEqual([]);
    expect(await stored(page)).toEqual({ 'hw.particlesCount': '900', 'hw.particlesMax': '400' }); // the stored strings are left as they are
  });

  for (const [name, count, max, expected] of [
    ['a negative count', '-5', null, [5000, 10000]],
    ['a count with a fraction', '2.7', null, [5000, 10000]],
    ['a count with letters after the digits', '12abc', null, [5000, 10000]],
    ['text', 'abc', null, [5000, 10000]],
    ['an empty count', '', null, [5000, 10000]],
    ['a negative Max', null, '-1', [5000, 10000]],
    ['a Max that is text', null, 'lots', [5000, 10000]],
    ['a Max above the cap', '5000', '5000000', [5000, 1000000]],
  ]) {
    test(`${name} reads as the default (§4.5), and nothing is written`, { tag: '@nowebgl' }, async ({ page, context }) => {
      const local = {};
      if (count !== null) local['hw.particlesCount'] = count;
      if (max !== null) local['hw.particlesMax'] = max;
      const writes = await boot(page, context, local);
      expect((await ui(page)).state).toEqual(expected);
      expect(writes).toEqual([]);
    });
  }

  test('a stored count above the cap loads capped at 1,000,000, with no page error', { tag: '@nowebgl' }, async ({ page, context }, testInfo) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
    const started = Date.now();
    const writes = await boot(page, context, { 'hw.particlesCount': '99999999999', 'hw.particlesMax': '99999999999' });
    expect(await ui(page)).toMatchObject({ count: '1000000', max: '1000000', state: [1000000, 1000000] });
    if (await hasRenderer(page)) {
      // a million points in software WebGL can starve the workers: assert the scene once, then switch the particles off
      await page.waitForFunction(() => typeof particles !== 'undefined' && !!particles, null, { timeout: 45_000 });
      expect(await scene(page)).toBe(1000000);
      testInfo.annotations.push({ type: 'load', description: `1,000,000 particles: the load to the first scene took ${Date.now() - started} ms` });
      await page.evaluate(() => { const t = document.getElementById('particlesToggle'); t.checked = false; t.dispatchEvent(new Event('change', { bubbles: true })); });
      await page.waitForFunction(() => particles === null);
    }
    expect(errors).toEqual([]);
    expect(writes.filter((w) => !/hw\.particles$/.test(w))).toEqual([]);
  });
});

test.describe('typing', () => {
  test('a count above Max becomes Max, in the field, the state, the scene and storage', { tag: '@nowebgl' }, async ({ page, context }) => {
    const writes = await boot(page, context, { 'hw.particlesMax': '300' });
    await openSettings(page);
    await typeInto(page, '#particleCount', '20000');
    expect(await ui(page)).toMatchObject({ count: '300', state: [300, 300] });
    if (await hasRenderer(page)) expect(await scene(page)).toBe(300);
    expect((await stored(page))['hw.particlesCount']).toBe('300');
    expect(writes).toEqual(['setItem hw.particlesCount']);
  });

  test('a Max above 1,000,000 becomes 1,000,000 (the count is not touched)', { tag: '@nowebgl' }, async ({ page, context }) => {
    const writes = await boot(page, context);
    await openSettings(page);
    await typeInto(page, '#particleMax', '5000000');
    expect(await ui(page)).toMatchObject({ max: '1000000', countMax: '1000000', state: [5000, 1000000] });
    expect((await stored(page))['hw.particlesMax']).toBe('1000000');
    expect(writes).toEqual(['setItem hw.particlesMax']);
  });

  test('raising Max writes only Max, and the scene is not rebuilt', { tag: '@nowebgl' }, async ({ page, context }) => {
    const writes = await boot(page, context);
    await openSettings(page);
    if (await hasRenderer(page)) await page.evaluate(() => { window.__geometry = geometry; });
    await typeInto(page, '#particleMax', '50000');
    expect(await ui(page)).toMatchObject({ max: '50000', countMax: '50000', state: [5000, 50000] });
    expect(writes).toEqual(['setItem hw.particlesMax']);
    if (await hasRenderer(page)) expect(await page.evaluate(() => geometry === window.__geometry)).toBe(true);
  });

  test('lowering Max below the count writes Max and then the count, and the scene has Max particles', { tag: '@nowebgl' }, async ({ page, context }) => {
    const writes = await boot(page, context);
    await openSettings(page);
    await typeInto(page, '#particleMax', '300');
    expect(await ui(page)).toMatchObject({ count: '300', max: '300', countMax: '300', state: [300, 300] });
    if (await hasRenderer(page)) expect(await scene(page)).toBe(300);
    expect(writes).toEqual(['setItem hw.particlesMax', 'setItem hw.particlesCount']);
    expect(await stored(page)).toEqual({ 'hw.particlesCount': '300', 'hw.particlesMax': '300' });
    await page.reload();
    await waitForLoaded(page);
    expect(await ui(page)).toMatchObject({ count: '300', max: '300' });
  });

  test('Max 0 is a Max: the count becomes 0', { tag: '@nowebgl' }, async ({ page, context }) => {
    await boot(page, context);
    await openSettings(page);
    await typeInto(page, '#particleMax', '0');
    expect(await ui(page)).toMatchObject({ count: '0', max: '0', state: [0, 0] });
    if (await hasRenderer(page)) expect(await scene(page)).toBe(0);
  });

  for (const [id, current] of [['#particleCount', '1500'], ['#particleMax', '9000']]) {
    for (const bad of ['', '-3', '12.5']) {
      test(`${id} with ${JSON.stringify(bad)} goes back to ${current} and writes nothing`, { tag: '@nowebgl' }, async ({ page, context }) => {
        const writes = await boot(page, context, { 'hw.particlesCount': '1500', 'hw.particlesMax': '9000' });
        await openSettings(page);
        const geometryBefore = (await hasRenderer(page)) ? await page.evaluate(() => { window.__geometry = geometry; return true; }) : false;
        await page.locator(id).evaluate((el, text) => { el.value = text; el.dispatchEvent(new Event('change', { bubbles: true })); }, bad);
        expect(await page.locator(id).inputValue()).toBe(current);
        expect(await ui(page)).toMatchObject({ state: [1500, 9000] });
        expect(writes).toEqual([]);
        if (geometryBefore) expect(await page.evaluate(() => geometry === window.__geometry)).toBe(true);
      });
    }
  }

  test('Reset gives the smaller of 5,000 and Max', { tag: '@nowebgl' }, async ({ page, context }) => {
    const writes = await boot(page, context, { 'hw.particlesCount': '80', 'hw.particlesMax': '2000' });
    await openSettings(page);
    await page.locator('#particle-reset').click();
    expect(await ui(page)).toMatchObject({ count: '2000', state: [2000, 2000] });
    expect(writes).toEqual(['setItem hw.particlesCount']);
    expect((await stored(page))['hw.particlesCount']).toBe('2000');
    await typeInto(page, '#particleMax', '50000');
    await page.locator('#particle-reset').click();
    expect(await ui(page)).toMatchObject({ count: '5000', state: [5000, 50000] });
    if (await hasRenderer(page)) expect(await scene(page)).toBe(5000);
  });

  test('the count field\'s max follows Max', { tag: '@nowebgl' }, async ({ page, context }) => {
    await boot(page, context);
    await openSettings(page);
    expect(await page.locator('#particleCount').getAttribute('max')).toBe('10000');
    await typeInto(page, '#particleMax', '250');
    expect(await page.locator('#particleCount').getAttribute('max')).toBe('250');
    expect(await page.locator('#particleCount').getAttribute('min')).toBe('0');
    expect(await page.locator('#particleCount').getAttribute('step')).toBe('1');
    expect(await page.locator('#particleMax').getAttribute('max')).toBe('1000000');
  });

  test('the Max field hides with the particles off, as the count does', async ({ page, context }) => {
    await boot(page, context);
    await openSettings(page);
    await expect(page.locator('#particleMax')).toBeVisible();
    await page.locator('label.styled-checkbox', { has: page.locator('#particlesToggle') }).click();
    await expect(page.locator('#particleMax')).toBeHidden();
    await expect(page.locator('#particleCount')).toBeHidden();
  });
});
