// The console guard in a real browser: it must see a console error, an uncaught page error, a request to an unlisted
// host, a WebSocket and a request to another local port (this is the "it can't silently pass everything" test), and its
// Playwright hooks must stay quiet for a clean test. The logic is unit-tested in tests/unit/guard.test.js; this is the
// wiring.
//
// The cases that need the guard to find a problem assert on a createGuard() instance's problems and don't use
// test.fail(): since R12 the hook doesn't throw for a test.fail() whose body passed (Playwright reports the unexpected
// pass instead), so a test.fail() here would prove nothing.

import { expect, test } from '@playwright/test';
import { createGuard, guard } from '../../helpers/guard.js';
import { SEED_URL } from '../../helpers/urls.js';

test.describe('createGuard on a real context', () => {
  test('sees a console error, a page error and a foreign request', async ({ page, context, baseURL }) => {
    const g = createGuard({ origin: baseURL }).attach(context);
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

  // The failed connection also logs a console error; only the guard's 'request' problems are looked at here.
  const requests = (g) => g.problems().filter((p) => p.kind === 'request').map((p) => p.text);

  test('sees a WebSocket to an unlisted host, on a page that exists and on one opened later', async ({ page, context, baseURL }) => {
    const g = createGuard({ origin: baseURL }).attach(context); // `page` already exists here
    await page.setContent('<p>ws</p>');
    await page.evaluate(() => { new WebSocket('ws://ws-one.example:9/socket').addEventListener('error', () => {}); });
    await expect.poll(() => requests(g)).toEqual(['ws://ws-one.example:9/socket']);

    const later = await context.newPage();
    await later.setContent('<p>ws</p>');
    await later.evaluate(() => { new WebSocket('ws://ws-two.example:9/socket').addEventListener('error', () => {}); });
    await expect.poll(() => requests(g)).toEqual(['ws://ws-one.example:9/socket', 'ws://ws-two.example:9/socket']);
    expect(() => g.assertClean()).toThrow('ws://ws-two.example');
  });

  test("sees a fetch to another port on 127.0.0.1, and allows the page's own origin", async ({ page, context, baseURL }) => {
    const own = new URL(baseURL);
    const otherPort = String(Number(own.port) === 9 ? 10 : 9); // nothing listens there; the route answers
    const g = createGuard({ origin: baseURL }).attach(context);
    await page.route(`http://127.0.0.1:${otherPort}/**`, (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: 'x' }));
    await page.route(`**${SEED_URL}`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' }));
    await page.goto(SEED_URL);
    await page.evaluate(async (port) => {
      await fetch(location.href); // the page's own origin: fine
      await fetch(`http://127.0.0.1:${port}/other`);
    }, otherPort);
    await expect.poll(() => g.problems().map((p) => p.text)).toEqual([`http://127.0.0.1:${otherPort}/other`]);
    expect(g.problems()[0].kind).toBe('request');
  });

  test('stays quiet for a clean page, logs, warnings, data: images and local requests', async ({ page, context, baseURL }) => {
    const g = createGuard({ origin: baseURL }).attach(context);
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

  test('an allowance silences only its match, in the browser too', async ({ page, context, baseURL }) => {
    const g = createGuard({ origin: baseURL, allow: [{ match: 'allowed one', reason: 'test' }] }).attach(context);
    await page.setContent('<p>x</p>');
    await page.evaluate(() => { console.error('allowed one'); console.error('a different one'); });
    await expect.poll(() => g.problems().length).toBe(1);
    expect(g.problems()[0].text).toBe('a different one');
  });

  test('an allowance function of the project: only the project it names is silenced', async ({ page, context, baseURL }, testInfo) => {
    const allow = testInfo.project.name === 'desktop' ? [{ match: 'desktop only', reason: 'only in desktop' }] : [];
    const g = createGuard({ origin: baseURL, allow }).attach(context);
    await page.setContent('<p>x</p>');
    await page.evaluate(() => console.error('desktop only'));
    await expect.poll(() => g.problems().length).toBe(testInfo.project.name === 'desktop' ? 0 : 1);
  });
});

test.describe('guard() in the hooks: a clean test passes, and a declared message is allowed', () => {
  guard({ allow: [{ match: /declared by the spec/, reason: 'this test expects that message' }] });

  test('a clean test passes', async ({ page }) => {
    await page.setContent('<p>clean</p>');
    await page.evaluate(() => console.log('fine'));
  });

  test('the declared message passes', async ({ page }) => {
    await page.setContent('<p>x</p>');
    await page.evaluate(() => console.error('declared by the spec'));
  });
});
