// v1.2.1, item 19: classic over v2 data (coexistence, from classic's side). Classic 1.1 is the live rollback floor, so it must load
// every shape v2 data can have in storage: each seedable v2 fixture is seeded, classic loads it under the console guard, shows one card
// per object entry of `hw.tasks`, and writes nothing (every `localStorage` string after the load equals the one seeded, and no key
// came or went). A crash on a v2 shape found here is a classic bug the owner is told of (Standing instructions), not a surprise at the
// switch-over. v2's own side of forward compatibility is v1.2.4's.
//
// No WebGL (`noWebGL`): the pages need none and it keeps the load light, as in the store specs.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { withCurrentVersion } from '../../helpers/classic-version.js';
import { sealOf } from '../../helpers/seal.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { noWebGL } from './store-support.js';

guard();

const SEEDABLE = ['v2-classic-edited', 'v2-events', 'v2-themes', 'v2-future', 'v2-future-values', 'v2-perm-items', 'v2-task-dates'];

const readFixture = (name) => withCurrentVersion(JSON.parse(fs.readFileSync(new URL(`../../fixtures/${name}.json`, import.meta.url), 'utf8')));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The strings `seed()` stores: a string as it is, anything else as JSON.stringify gives it. */
const seededStrings = (local) => Object.fromEntries(Object.entries(local)
  .filter(([, v]) => v !== undefined && v !== null)
  .map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));

for (const name of SEEDABLE) {
  test(`${name}: classic loads it, shows one card per object entry of hw.tasks, and writes nothing`, async ({ page }) => {
    const fx = readFixture(name);
    const list = fx.local['hw.tasks'];
    expect(Array.isArray(list), 'the fixture is seedable: hw.tasks is an array').toBe(true);
    const seeded = seededStrings(fx.local);
    expect(seeded['hw.tasksSeal'], 'the fixture\'s seal is the seal of the string seed() stores').toBe(sealOf(seeded['hw.tasks']));
    expect(fx.files, 'a seedable v2 fixture has no files').toBeUndefined();

    await noWebGL(page);
    await seed(page, { local: fx.local });
    await gotoClassic(page);

    const expected = list.filter(isObj).length;
    await expect(page.locator('#todoList > li, #completedList > li')).toHaveCount(expected);
    expect(await page.locator('#todoList > li').count() + await page.locator('#completedList > li').count()).toBe(expected);

    // nothing written: the same keys with the same strings (the seal, the marker and the lists included)
    expect(await readLocal(page)).toEqual(seeded);
  });
}
