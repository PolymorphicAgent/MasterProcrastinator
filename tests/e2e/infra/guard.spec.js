// The console guard in a real browser: it must see a console error, an uncaught page error, a request to an unlisted
// host, a WebSocket and a request to another local port (this is the "it can't silently pass everything" test), and its
// Playwright hooks must stay quiet for a clean test. The logic is unit-tested in tests/unit/guard.test.js; this is the
// wiring.
//
// The cases that need the guard to find a problem assert on a createGuard() instance's problems and don't use
// test.fail(): since R12 the hook doesn't throw for a test.fail() whose body passed (Playwright reports the unexpected
// pass instead), so a test.fail() here would prove nothing.

import { expect, test } from '@playwright/test';
import { allowOriginForTest, createGuard, guard, originsForTest } from '../../helpers/guard.js';
import { CLASSIC_URL, SEED_URL } from '../../helpers/urls.js';

test.describe('createGuard on a real context', () => {
  test('sees a console error, a page error and a foreign request', async ({ page, context, baseURL }) => {
    const g = createGuard({ origin: baseURL }).attach(context);
    await g.ready;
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
    const g = createGuard({ origin: baseURL }).attach(context);
    await g.ready;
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
    await g.ready;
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
    await g.ready;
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
    await g.ready;
    await page.setContent('<p>x</p>');
    await page.evaluate(() => { console.error('allowed one'); console.error('a different one'); });
    await expect.poll(() => g.problems().length).toBe(1);
    expect(g.problems()[0].text).toBe('a different one');
  });

  test('an allowance function of the project: only the project it names is silenced', async ({ page, context, baseURL }, testInfo) => {
    const allow = testInfo.project.name === 'desktop' ? [{ match: 'desktop only', reason: 'only in desktop' }] : [];
    const g = createGuard({ origin: baseURL, allow }).attach(context);
    await g.ready;
    await page.setContent('<p>x</p>');
    await page.evaluate(() => console.error('desktop only'));
    await expect.poll(() => g.problems().length).toBe(testInfo.project.name === 'desktop' ? 0 : 1);
  });
});

// v1.1.1: the guard fails on a securitypolicyviolation in any frame or popup, and on any request to another origin, the
// CDN hosts classic used to load from included. The violations come from the real server's classic CSP (classic's page at
// CLASSIC_URL is served with it), so these tests also prove that the dev server sends the policy. They run in every engine
// (@smoke): Firefox and WebKit don't log a violation to the console the way Chromium does, so the guard's init script and
// its console.error line are what carries it there.
test.describe('the guard and the CSP (v1.1.1)', () => {
  const violations = (g) => g.problems().filter((p) => p.kind === 'csp violation').map((p) => p.text);

  test('a planted inline script under the classic CSP is a problem', { tag: '@smoke' }, async ({ page, context, baseURL }) => {
    const g = createGuard({ origin: baseURL }).attach(context);
    await g.ready;
    await page.goto(CLASSIC_URL);
    await expect(page.locator('#newItemBtn')).toBeVisible();
    expect(g.problems()).toEqual([]); // classic itself is clean (the same guard, nothing planted yet)

    const ran = await page.evaluate(() => {
      const s = document.createElement('script');
      s.textContent = 'window.__planted = 1';
      document.head.append(s);
      return window.__planted ?? null;
    });
    expect(ran).toBeNull(); // the CSP did its job
    await expect.poll(() => violations(g).length).toBe(1);
    // Changes on purpose at the switch-over (v1.3.9): classic's page is /v1/ now, so the violation names that document.
    expect(violations(g)[0]).toMatch(/^CSP violation: script-src-elem blocked inline \(document http:\/\/127\.0\.0\.1:\d+\/v1\/,/);
    expect(() => g.assertClean()).toThrow(/csp violation: CSP violation: script-src-elem blocked inline/);
  });

  test('a planted inline script in an iframe and in a popup is a problem too, and an allowance for it silences only that', { tag: '@smoke' }, async ({ page, context, baseURL }) => {
    const g = createGuard({ origin: baseURL }).attach(context);
    await g.ready;
    await page.goto(CLASSIC_URL);
    await expect(page.locator('#newItemBtn')).toBeVisible();

    // An iframe whose srcdoc document inherits the page's policy, and a blob: popup (which does too).
    await page.evaluate(() => {
      const f = document.createElement('iframe');
      f.srcdoc = '<p>frame</p><script>window.__planted = 1</script>';
      document.body.append(f);
    });
    await expect.poll(() => violations(g).length).toBe(1);

    // A link with target=_blank, as the app opens its files. (A popup made by window.open(blob:) can be created before the init
    // script is in its first document, in Chromium and Firefox, so its event may be missed; the engine's own console message
    // is still seen, which is why the guard has both channels. The test uses the path that carries the event everywhere.)
    const popupPromise = page.waitForEvent('popup');
    await page.evaluate(() => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['<!doctype html><p>popup</p><script>window.__planted = 1</script>'], { type: 'text/html' }));
      a.target = '_blank';
      a.click();
    });
    const popup = await popupPromise;
    await popup.waitForLoadState();
    await expect.poll(() => violations(g).length).toBe(2);
    expect(violations(g).every((t) => t.includes('script-src-elem blocked inline'))).toBe(true);

    // An allowance silences that violation (the event's line, and the engine's own message about it: its wording differs in
    // each engine), and nothing else: an image the policy refuses is still a problem.
    const inlineScript = /CSP violation: script-src-elem blocked inline|inline script|Refused to execute a script/;
    const allowed = createGuard({ origin: baseURL, allow: [{ match: inlineScript, kind: ['console.error', 'csp violation'], reason: 'test: planted on purpose' }] }).attach(context);
    await allowed.ready;
    await page.evaluate(() => {
      const f = document.createElement('iframe');
      f.srcdoc = '<script>window.__planted = 2</script>';
      document.body.append(f);
    });
    await expect.poll(() => g.problems().length).toBeGreaterThan(2); // the strict guard hears the third script as well
    await page.evaluate(() => {
      const i = new Image();
      i.src = 'https://evil.example/not-allowed.png'; // img-src stops it before any request, and the event is what is reported
    });
    await expect.poll(() => allowed.problems().filter((p) => p.kind === 'csp violation').length).toBe(1);
    expect(allowed.problems().find((p) => p.kind === 'csp violation').text).toContain('img-src blocked https://evil.example/not-allowed.png');
    expect(allowed.problems().some((p) => inlineScript.test(p.text))).toBe(false);
  });

  test('a request to https://cdn.jsdelivr.net/ (or another CDN host classic used to load from) fails a test', async ({ page, context, baseURL }) => {
    const g = createGuard({ origin: baseURL }).attach(context);
    await g.ready;
    // A page without a CSP, and a route that answers: nothing leaves the machine, and the request is still seen.
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
    await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await page.route('https://fonts.gstatic.com/**', (route) => route.fulfill({ status: 200, contentType: 'font/woff2', body: '' }));
    await page.route(`**${SEED_URL}`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' }));
    await page.goto(SEED_URL);
    await page.evaluate(async () => {
      await fetch('https://cdn.jsdelivr.net/', { mode: 'no-cors' });
      await fetch('https://fonts.googleapis.com/css2?family=Inter', { mode: 'no-cors' });
      await fetch('https://fonts.gstatic.com/s/inter/x.woff2', { mode: 'no-cors' });
    });
    expect(g.problems().map((p) => p.text)).toEqual([
      'https://cdn.jsdelivr.net/',
      'https://fonts.googleapis.com/css2?family=Inter',
      'https://fonts.gstatic.com/s/inter/x.woff2',
    ]);
    expect(g.problems().every((p) => p.kind === 'request')).toBe(true);
    expect(() => g.assertClean()).toThrow(/request: https:\/\/cdn\.jsdelivr\.net\//);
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

// v1.1.5: a test's own fixture server (swserver.js) is another origin than the project's baseURL. The fixture registers it with
// allowOriginForTest(testInfo, origin); the guard reads the registration when a request arrives, lets that origin through and
// silences nothing else; another port stays foreign; the registration ends with the test. (The routes answer for the origins, so
// nothing listens there, and the request is still seen by the guard.)
test.describe.serial('allowOriginForTest in a real browser (v1.1.5)', () => {
  const FIXTURE = 'http://127.0.0.1:9';
  const OTHER = 'http://127.0.0.1:10'; // another port of the same host
  const ok = (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: 'x' });
  /** A guard wired as guard() wires it: the registered origins are asked for per request. */
  const wired = (context, baseURL, testInfo, extra = {}) => createGuard({ origin: baseURL, allowedOrigins: () => originsForTest(testInfo), ...extra }).attach(context);

  test('a registered origin is let through, another port of the same host stays foreign, and a registration made after the guard attached counts', async ({ page, context, baseURL }, testInfo) => {
    const g = wired(context, baseURL, testInfo);
    await g.ready;
    await page.route(`${FIXTURE}/**`, ok);
    await page.route(`${OTHER}/**`, ok);
    await page.route(`**${SEED_URL}`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' }));
    await page.goto(SEED_URL);
    await page.evaluate(async (url) => { await fetch(url); }, `${FIXTURE}/before-registration`);
    expect(g.problems().map((p) => p.text)).toEqual([`${FIXTURE}/before-registration`]); // not registered yet: foreign

    allowOriginForTest(testInfo, FIXTURE);
    await page.evaluate(async ([fixture, other]) => {
      await fetch(`${fixture}/after-registration`);
      await fetch(`${other}/never-registered`);
    }, [FIXTURE, OTHER]);
    expect(g.problems().map((p) => p.text)).toEqual([`${FIXTURE}/before-registration`, `${OTHER}/never-registered`]);
  });

  test('it silences nothing else: a console error and a CSP violation of a page still fail, with the origin registered', async ({ page, context, baseURL }, testInfo) => {
    allowOriginForTest(testInfo, baseURL); // the origin of the page being tested: its own requests were never the problem
    const g = wired(context, baseURL, testInfo);
    await g.ready;
    await page.goto(CLASSIC_URL);
    await expect(page.locator('#newItemBtn')).toBeVisible();
    await page.evaluate(() => console.error('boom from a page on the registered origin'));
    await page.evaluate(() => {
      const s = document.createElement('script');
      s.textContent = 'window.__planted = 1';
      document.head.append(s);
    });
    await expect.poll(() => g.problems().map((p) => p.kind).sort()).toEqual(['console.error', 'console.error', 'csp violation']);
    expect(g.problems().some((p) => p.text.includes('boom from a page on the registered origin'))).toBe(true);
  });

  let remembered = null;
  test('the registration ends with the test (part 1: register)', async ({}, testInfo) => {
    allowOriginForTest(testInfo, FIXTURE);
    expect(originsForTest(testInfo)).toEqual([FIXTURE]);
    remembered = testInfo;
  });

  test('the registration ends with the test (part 2: the next test starts with none, and the same origin is foreign again)', async ({ page, context, baseURL }, testInfo) => {
    expect(remembered).not.toBeNull();
    expect(testInfo).not.toBe(remembered);
    expect(originsForTest(testInfo)).toEqual([]);
    const g = wired(context, baseURL, testInfo);
    await g.ready;
    await page.route(`${FIXTURE}/**`, ok);
    await page.route(`**${SEED_URL}`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' }));
    await page.goto(SEED_URL);
    await page.evaluate(async (url) => { await fetch(url); }, `${FIXTURE}/next-test`);
    expect(g.problems().map((p) => p.text)).toEqual([`${FIXTURE}/next-test`]);
  });
});

test.describe('guard() in the hooks lets a registered origin through (v1.1.5)', () => {
  guard();

  test('a test registers its own server origin after the beforeEach has run: its requests do not fail the test', async ({ page }, testInfo) => {
    const OWN = 'http://127.0.0.1:11';
    await page.route(`${OWN}/**`, (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: 'x' }));
    await page.route(`**${SEED_URL}`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' }));
    await page.goto(SEED_URL);
    allowOriginForTest(testInfo, OWN);
    const text = await page.evaluate(async (url) => (await fetch(url)).text(), `${OWN}/ok`);
    expect(text).toBe('x');
  });
});
