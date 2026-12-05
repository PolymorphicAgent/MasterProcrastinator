// The console guard in a real browser: it must see a console error, an uncaught page error and a request to an
// unlisted host (this is the "it can't silently pass everything" test), and its Playwright hooks must fail a test.
// The logic is unit-tested in tests/unit/guard.test.js; this is the wiring.

import { expect, test } from '@playwright/test';
import { createGuard, guard } from '../../helpers/guard.js';
import { SEED_URL } from '../../helpers/urls.js';

test.describe('createGuard on a real context', () => {
  test('sees a console error, a page error and a foreign request', async ({ page, context }) => {
    const g = createGuard().attach(context);
    await page.route('https://evil.example/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: '' }));
    await page.setContent('<p>guard</p>');
    await page.evaluate(() => console.error('boom from the page'));
    await page.evaluate(() => setTimeout(() => { throw new Error('late uncaught'); }, 0));
    await page.evaluate(() => { const i = new Image(); i.src = 'https://evil.example/pixel.png'; });
    await expect.poll(() => g.problems().map((p) => p.kind).sort()).toEqual(['console.error', 'page error', 'request']);
    const text = g.problems().map((p) => p.text).join('\n');
    expect(text).toContain('boom from the page');
    expect(text).toContain('late uncaught');
    expect(text).toContain('https://evil.example/pixel.png');
    expect(() => g.assertClean()).toThrow(/3 problem/);
  });

  test('stays quiet for a clean page, logs, warnings, data: images and local requests', async ({ page, context }) => {
    const g = createGuard().attach(context);
    await page.route(`**${SEED_URL}`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' }));
    await page.goto(SEED_URL);
    await page.evaluate(() => {
      console.log('hello');
      console.warn('careful');
      const i = new Image();
      i.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
    });
    await page.waitForTimeout(100);
    g.assertClean();
  });

  test('an allowance silences only its match, in the browser too', async ({ page, context }) => {
    const g = createGuard({ allow: [{ match: 'allowed one', reason: 'test' }] }).attach(context);
    await page.setContent('<p>x</p>');
    await page.evaluate(() => { console.error('allowed one'); console.error('a different one'); });
    await expect.poll(() => g.problems().length).toBe(1);
    expect(g.problems()[0].text).toBe('a different one');
  });
});

test.describe('guard() fails the test on a console error', () => {
  guard();

  test('a clean test passes', async ({ page }) => {
    await page.setContent('<p>clean</p>');
    await page.evaluate(() => console.log('fine'));
  });

  test('a console error fails it (expected failure)', async ({ page }) => {
    test.fail();
    await page.setContent('<p>x</p>');
    await page.evaluate(() => console.error('the guard must catch this'));
  });

  test('an uncaught page error fails it (expected failure)', async ({ page }) => {
    test.fail();
    await page.setContent('<p>x</p>');
    await page.evaluate(() => setTimeout(() => { throw new Error('uncaught, caught by the guard'); }, 0));
    await page.waitForTimeout(200);
  });

  test('a request to an unlisted host fails it (expected failure)', async ({ page }) => {
    test.fail();
    await page.route('https://evil.example/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: '' }));
    await page.setContent('<p>x</p>');
    await page.evaluate(() => { const i = new Image(); i.src = 'https://evil.example/p.png'; });
    await page.waitForTimeout(300);
  });
});

test.describe('guard({ allow }) declared by the spec', () => {
  guard({ allow: [{ match: /declared by the spec/, reason: 'this test expects that message' }] });

  test('the declared message passes', async ({ page }) => {
    await page.setContent('<p>x</p>');
    await page.evaluate(() => console.error('declared by the spec'));
  });

  test('another message still fails (expected failure)', async ({ page }) => {
    test.fail();
    await page.setContent('<p>x</p>');
    await page.evaluate(() => console.error('not declared'));
  });
});

test.describe('guard({ allow }) as a function of the project', () => {
  guard({ allow: (info) => (info.project.name === 'desktop' ? [{ match: 'desktop only', reason: 'only in desktop' }] : []) });

  test('allowed in desktop, a failure elsewhere', async ({ page }, testInfo) => {
    test.fail(testInfo.project.name !== 'desktop');
    await page.setContent('<p>x</p>');
    await page.evaluate(() => console.error('desktop only'));
  });
});
