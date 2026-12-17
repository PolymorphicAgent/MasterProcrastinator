// v1.1.3, R11 (LOOK-2): the Edit dialog opens at its final size. Its preview cards are built before showModal(), one per shown
// attachment and one for an icon, each with its caption and the file placeholder as its picture; the reads only fill pictures in. Before,
// the dialog opened 528 px high and grew to its full height, and re-centred, when the previews arrived (classic 1.0 showed it whole).
//
// The file reads are held with holdGets (files-view-support.js), so the dialog is looked at while every picture is still the placeholder, and
// again after they have been delivered and every picture is the real one. A frame sampler also records the dialog's box in every frame
// from the click on, so a dialog that moves for a moment and returns is caught too.
//
// Project choice: desktop, tablet and mobile run it (the dialog's box differs at 1440, 1024 and 390 px).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { seed } from '../../helpers/seed.js';
import { KNOWN, png, task } from './files-support.js';
import { getCounts, holdGets, releaseGets, watchFiles } from './files-view-support.js';
import { gotoClassic } from './ready.js';

guard();

const COLORS = [[200, 30, 30], [30, 200, 30], [30, 30, 200], [200, 200, 30]];
const record = (id, name, [r, g, b]) => ({ id, name, type: 'image/png', base64: png(8, 8, [r, g, b]).toString('base64') });
const FILES = [record('f_dsicon', 'icon.png', COLORS[0]), record('f_dsa1', 'one.png', COLORS[1]), record('f_dsa2', 'two.png', COLORS[2]), record('f_dsa3', 'three.png', COLORS[3])];
const TASK = task('t_dsize', 'Dialog size', {
  iconId: 'f_dsicon',
  attachments: [{ id: 'f_dsa1', name: 'one.png', type: 'image/png' }, { id: 'f_dsa2', name: 'two.png', type: 'image/png' }, { id: 'f_dsa3', name: 'three.png', type: 'image/png' }],
});

const box = (page) => page.locator('#itemDialog').evaluate((d) => {
  const r = d.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
});
const sources = (page) => page.locator('#attachmentPreview .preview-card img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('src')));

characterize((base) => {
  test('the dialog of a task with an icon and three attachments opens at the size it keeps once the previews have filled in', async ({ page }) => {
    await seed(page, { local: { ...KNOWN, 'hw.tasks': [TASK] }, files: FILES });
    await watchFiles(page);
    await gotoClassic(page, base);
    await expect(page.locator('#todoList .todo-item')).toHaveCount(1);
    await expect.poll(async () => { const c = await getCounts(page); return c.delivered === c.requested && c.requested >= 4; }).toBe(true); // the list's own reads are done
    const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);

    await holdGets(page);
    await page.evaluate(() => {
      window.__frames = [];
      const dialog = document.getElementById('itemDialog');
      const sample = () => {
        const r = dialog.getBoundingClientRect();
        if (dialog.open) window.__frames.push({ top: r.top, left: r.left, width: r.width, height: r.height, cards: document.querySelectorAll('#attachmentPreview .preview-card').length });
        window.__sampling = requestAnimationFrame(sample);
      };
      sample();
    });
    await page.locator('#todoList .todo-item').locator('.edit-btn').first().click();
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
    await expect.poll(async () => (await getCounts(page)).held).toBeGreaterThanOrEqual(1); // the first read is held: nothing has been filled in

    // the first frame the dialog is shown: its four cards (the icon, then each attachment), each with its caption and the placeholder
    await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount(4);
    await expect(page.locator('#attachmentPreview .preview-card div')).toHaveText(['Current icon', 'one.png', 'two.png', 'three.png']);
    expect(await sources(page)).toEqual([placeholder, placeholder, placeholder, placeholder]);
    await expect(page.locator('#attachmentPreview .preview-card .remove-attachment-btn')).toHaveCount(3); // the attachments have their cross already
    const first = await box(page);
    expect(first.height).toBeGreaterThan(0);

    await releaseGets(page);
    await expect.poll(async () => (await sources(page)).filter((s) => s.startsWith('blob:')).length).toBe(4); // every picture is the real one
    const filled = await box(page);
    await page.evaluate(() => cancelAnimationFrame(window.__sampling));
    const frames = await page.evaluate(() => window.__frames);

    for (const key of ['top', 'left', 'width', 'height']) expect(Math.abs(first[key] - filled[key]), `${key}: first ${first[key]}, filled ${filled[key]}`).toBeLessThanOrEqual(1);
    expect(frames.length).toBeGreaterThan(0);
    for (const f of frames) {
      expect(f.cards).toBe(4); // from the first frame on
      for (const key of ['top', 'left', 'width', 'height']) expect(Math.abs(f[key] - filled[key]), `a frame's ${key}: ${f[key]} against ${filled[key]}`).toBeLessThanOrEqual(1);
    }
  });

  test('a card whose record is missing keeps its place, with the placeholder and its caption and cross, and a task with no files shows no preview cards', async ({ page }) => {
    await seed(page, {
      local: { ...KNOWN, 'hw.tasks': [task('t_dsmiss', 'Dangling', { iconId: 'f_dsmissi', attachments: [{ id: 'f_dsmissa', name: 'ghost.txt', type: 'text/plain' }] }), task('t_dsnone', 'No files')] },
      files: [],
    });
    await watchFiles(page);
    await gotoClassic(page, base);
    await expect(page.locator('#todoList .todo-item')).toHaveCount(2);
    const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);
    await page.locator('#todoList .todo-item', { hasText: 'Dangling' }).locator('.edit-btn').first().click();
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
    await expect(page.locator('#attachmentPreview .preview-card div')).toHaveText(['Current icon', 'ghost.txt']);
    await expect.poll(async () => { const c = await getCounts(page); return c.delivered === c.requested && c.requested >= 4; }).toBe(true); // the dialog's two reads have come back with no record
    expect(await sources(page)).toEqual([placeholder, placeholder]);
    await expect(page.locator('#attachmentPreview .remove-attachment-btn')).toHaveCount(1);
    await page.locator('#cancelItemBtn').click();
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);

    await page.locator('#todoList .todo-item', { hasText: 'No files' }).locator('.edit-btn').first().click();
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
    await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount(0);
  });
});
