// The performance target of roadmap §7 (v2.0.0): the new app renders 500 items in under 200 ms. Desktop only, tagged @timing (the second pass, one worker),
// without WebGL (file-level `noWebGL`, tests/unit/app-webgl.test.js), `guard()` with no allowance.
//
// **What "render" is:** from the event that makes the list build 500 cards (the `input` that clears a search with no match) to the end of a forced layout.
// The list draws synchronously in that event, so the cards are all there when it returns, and reading a box then makes the browser do style and layout.
// Paint is not in it.
//
// **The gate and the number.** One warm-up, then five samples. The test fails only if the **fastest** of the five is 200 ms or more (as markdown-perf does:
// a loaded machine only makes a sample slower). The target's real judgement is the **median on a quiet machine** (a 1-minute load under 4): the test prints it,
// with the load, and whoever runs the release writes it into the version's Log. The time from the navigation to the first full draw of the 500 cards is
// printed too, with no gate.
//
// Mutation it must fail on (shown once in a scratch copy, never committed): a busy wait of 1 ms per card in `cardModel`.

import os from 'node:os';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { noWebGL, seedList, waitBooted } from './support.js';

const ITEMS = 500;
const SAMPLES = 5;
const LIMIT_MS = 200;
const DAY_MS = 86_400_000;

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

/** `ms` as the stored date of that local day. */
function dayString(ms) {
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * 500 items as a long-time user's list might hold them, all of them in the Active section: tasks with and without a date (some with a time), half with a
 * description of bold text and a link, a few events ahead, several colors.
 */
function items(now) {
  return Array.from({ length: ITEMS }, (_, i) => {
    const event = i % 10 === 9;
    const due = event || i % 3 !== 0 ? dayString(now + (2 + (i % 40)) * DAY_MS) : '';
    return {
      id: `t_perf${i}`,
      title: `Item number ${i}`,
      due,
      description: i % 2 === 0 ? `Some **bold** text, a [link](https://example.org/${i}) and a second line.\n- one\n- two` : '',
      color: ['#6d28d9', '#0ea5e9', '#16a34a', '#dc2626'][i % 4],
      iconId: null,
      attachments: [],
      completed: false,
      createdAt: now - i * 60_000,
      ...(event ? { kind: 'event', dueTime: '10:00', endTime: '11:00', location: `Room ${i}` } : i % 7 === 0 && due !== '' ? { dueTime: '17:30' } : {}),
    };
  });
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const round = (ms) => Math.round(ms * 10) / 10;

test(`500 items are drawn and laid out in under ${LIMIT_MS} ms (the fastest of ${SAMPLES}) @timing`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the target is measured on the desktop project');
  await seedList(page, items(Date.now()));
  // When the 500th card is in the page: the time since the navigation, after a forced layout.
  await page.addInitScript((count) => {
    const observer = new MutationObserver(() => {
      if (document.querySelectorAll('#list .card').length < count) return;
      observer.disconnect();
      document.documentElement.getBoundingClientRect();
      window.__fullDraw = performance.now();
    });
    observer.observe(document, { childList: true, subtree: true });
  }, ITEMS);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const firstDraw = await (await page.waitForFunction(() => window.__fullDraw)).jsonValue();
  const cards = page.locator('#list .card');
  await expect(cards).toHaveCount(ITEMS);

  await page.locator('#more-button').click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  const search = page.getByRole('searchbox', { name: 'Search tasks', exact: true });

  const samples = [];
  for (let run = 0; run <= SAMPLES; run += 1) {
    await search.fill('no item has this text');
    await expect(cards).toHaveCount(0);
    const sample = await page.evaluate(async () => {
      // Two frames, so what the search left to lay out and paint is done before the clock starts.
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const input = document.querySelector('#search-input');
      input.value = '';
      const start = performance.now();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const height = document.querySelector('#list').getBoundingClientRect().height;
      const ms = performance.now() - start;
      return { ms, height, cards: document.querySelectorAll('#list .card').length };
    });
    expect(sample.cards, 'the event built every card before it returned').toBe(ITEMS);
    expect(sample.height, 'and they were laid out').toBeGreaterThan(ITEMS * 20);
    if (run > 0) samples.push(sample.ms); // the first one is the warm-up
  }

  const report = `500 items: median ${round(median(samples))} ms, fastest ${round(Math.min(...samples))} ms, samples ${samples.map(round).join(', ')}; `
    + `first full draw ${round(firstDraw)} ms after the navigation; 1-minute load ${round(os.loadavg()[0])} on ${os.cpus().length} CPUs`;
  testInfo.annotations.push({ type: 'perf', description: report });
  console.log(`perf: ${report}`);
  expect(Math.min(...samples), report).toBeLessThan(LIMIT_MS);
});
