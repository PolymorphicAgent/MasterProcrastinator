// Nothing in the shell moves while it loads (U7, roadmap section 6 "Load"; v1.3.2): the boxes of the header, its buttons, the strip, the toolbar and
// its buttons are recorded on every animation frame from document start, across the title's typing animation, the module's start (src/main.js is
// held back 500 ms so frames are painted before it runs), the fill of the counts at ready and, in preview, the Reset button's appearance. Every
// sample must hold the first sample's boxes. Both tests are @timing: they run in the second pass, on one worker (the window is real time).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   (a) an init script that adds 1 px of padding to `.b-strip` 1 s after DOMContentLoaded (proves the recorder sees a late move)
//   (b) `.b-strip` without its `min-height` (the empty strip's fill at ready moves the toolbar at 390 px, if it does there)
//   (c) `.preview-banner-actions` without its `min-height` (test 2 fails in mobile when Reset appears)
//   (d) `.title-slot { width: auto; }` with `.app-header { justify-content: flex-start; }`: the header's buttons move while the title types
//   (e) item 7's `:has()` rule dropped: test 1 fails by the banner's height (the samples with `mode === null` sit lower than the later ones)

import { test, expect } from '../../helpers/isolation.js';
import { guard } from '../../helpers/guard.js';
import { PREVIEW_URL, REAL_URL } from '../../helpers/urls.js';
import { movesOf, recordMoves, seedApp, waitBooted } from './support.js';

guard();

const EPS = 0.01;

/** Assert the samples are a real record of the window and that no recorded box moved; the message names the box, the frame's time and the difference. */
function expectNoMovement(samples, mode) {
  expect(samples.length, 'the recorder took too few frames').toBeGreaterThanOrEqual(60);
  const first = samples[0];
  const last = samples[samples.length - 1];
  expect(first.title, 'the window began after the title had typed').toBeLessThan(last.title);
  const bootIndex = samples.findIndex((s) => s.boot === 'booting');
  const readyIndex = samples.findIndex((s) => s.boot === 'ready');
  expect(bootIndex, 'no frame was painted while booting').toBeGreaterThanOrEqual(0);
  expect(readyIndex, 'no frame was painted after ready').toBeGreaterThan(bootIndex);
  const beforeModule = samples.findIndex((s) => s.mode === null);
  expect(beforeModule, 'no frame was painted before main.js ran').toBeGreaterThanOrEqual(0);
  const afterModule = samples.findIndex((s) => s.mode === mode);
  expect(afterModule, `no frame was painted with the page's mode (${mode})`).toBeGreaterThan(beforeModule);

  for (const sample of samples) {
    expect(sample.boxes.length, `the number of recorded boxes changed at ${sample.t.toFixed(0)} ms`).toBe(first.boxes.length);
    sample.boxes.forEach((box, i) => {
      const was = first.boxes[i];
      expect(box[0], `box ${i} changed selector`).toBe(was[0]);
      ['x', 'y', 'width', 'height'].forEach((name, k) => {
        const diff = box[2 + k] - was[2 + k];
        expect(Math.abs(diff), `${box[0]}[${box[1]}] ${name} moved by ${diff.toFixed(3)} px at ${sample.t.toFixed(0)} ms (boot ${sample.boot}, mode ${sample.mode})`).toBeLessThanOrEqual(EPS);
      });
    });
  }
}

test('1. the real page does not move while it loads @timing', async ({ page }) => {
  await seedApp(page, 'v1-classic-shared-files');
  await recordMoves(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  expectNoMovement(await movesOf(page), 'real');
});

test('2. the preview page does not move while it loads @timing', async ({ page, context, isolation }) => {
  await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);
  const p = await context.newPage();
  await recordMoves(p);
  await p.goto(PREVIEW_URL);
  expect(await waitBooted(p)).toBe('ready');
  expectNoMovement(await movesOf(p), 'preview');
});
