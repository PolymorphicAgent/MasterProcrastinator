// The console guard (roadmap §6). Call `guard()` once at the top of a spec file (or inside a test.describe block):
// every test in that scope then fails if the page produces
//   - a console error (console.error, and the browser's own errors such as a failed resource load),
//   - an uncaught page error,
//   - a request or a WebSocket to a host other than classic's CDN hosts (allowed until v1.1.1, over https only) or the
//     page's own origin: the scheme, host and port of the project's baseURL (another port on 127.0.0.1 is foreign).
// From v1.1.1 it also fails on `securitypolicyviolation` events and on any other-origin request.
//
//   guard();                                                              // nothing allowed
//   guard({ allow: [{ match: /setSize/, reason: 'B5: particles.js throws without WebGL' }] });
//   guard({ allow: (testInfo) => testInfo.project.name === 'nowebgl' ? [{ match: 'setSize', reason: 'B5' }] : [] });
//
// An allowance silences only the problems whose text matches (a string is a substring, a RegExp is tested), and every
// allowance needs a reason (its B-id, or why the message is expected). Allowances live in the spec that needs them;
// this file lists only what is allowed everywhere (GLOBAL_ALLOW), so specs built in parallel never edit it.

import { test } from '@playwright/test';

/** Hosts classic loads from today. v1.1.1 vendors them and empties this list. */
export const ALLOWED_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

/** scheme://host:port of a URL, with ws and wss counted as http and https; null for any other kind of URL. */
export function originOf(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const scheme = { 'http:': 'http', 'ws:': 'http', 'https:': 'https', 'wss:': 'https' }[u.protocol];
  if (!scheme) return null;
  return `${scheme}://${u.hostname}:${u.port || (scheme === 'https' ? '443' : '80')}`;
}

/** The origin a guard created without `origin` assumes: the e2e server (playwright.config.js sets MP_PORT for the workers). */
function defaultOrigin() {
  return process.env.MP_PORT ? `http://127.0.0.1:${process.env.MP_PORT}` : null;
}

/**
 * What the guard's afterEach does with a finished test that has `problemCount` problems: 'pass', 'throw' or 'warn'.
 * A test that is expected to fail (test.fail()) and whose body passed is not turned into a failure by the guard, because
 * Playwright then reports "Expected to fail, but passed", which is how a fixed bug shows up. The problems are attached
 * as an annotation and logged instead. Everything else with problems throws.
 */
export function afterEachAction({ status, expectedStatus }, problemCount) {
  if (status === 'skipped' || problemCount === 0) return 'pass';
  return expectedStatus === 'failed' && status === 'passed' ? 'warn' : 'throw';
}

/** Messages allowed in every spec, each with its reason. */
export const GLOBAL_ALLOW = [
  {
    match: /GPU stall due to ReadPixels|GL Driver Message \(OpenGL, Performance/,
    reason: "headless Chromium's GPU driver performance warning for WebGL (software rendering); not an app problem",
  },
];

function checkAllowance(a) {
  if (!a || (typeof a.match !== 'string' && !(a.match instanceof RegExp))) {
    throw new Error('guard: each allowance needs a `match` (string or RegExp)');
  }
  if (typeof a.reason !== 'string' || a.reason.trim() === '') {
    throw new Error(`guard: the allowance for ${String(a.match)} needs a \`reason\` (its B-id, or why it is expected)`);
  }
  return a;
}

function matches(allowance, text) {
  return typeof allowance.match === 'string' ? text.includes(allowance.match) : allowance.match.test(text);
}

/**
 * The guard itself, without Playwright's hooks. `attach(context)` starts listening to a browser context (every page in
 * it, and its service workers), `problems()` is what was not allowed, `assertClean()` throws if there is any.
 */
export function createGuard({ allow = [], allowedHosts = ALLOWED_HOSTS, origin = defaultOrigin() } = {}) {
  const ownOrigin = origin ? originOf(origin) : null; // without the page's origin no local request is allowed
  const specific = allow.map(checkAllowance);
  const all = [...GLOBAL_ALLOW, ...specific];
  const used = new Set();
  const found = [];

  function report(kind, text) {
    const hit = all.find((a) => matches(a, text));
    if (hit) {
      used.add(hit);
      return;
    }
    found.push({ kind, text });
  }

  function onRequest(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return;
    }
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return; // data:, blob:, about:, chrome-error:
    if (ownOrigin && originOf(url) === ownOrigin) return;
    if (['https:', 'wss:'].includes(u.protocol) && allowedHosts.includes(u.hostname)) return; // the CDN hosts, over https
    report('request', url); // a WebSocket is reported as a request too: its URL is what matters
  }

  function watchPage(page) {
    page.on('websocket', (ws) => onRequest(ws.url()));
  }

  const handle = {
    attach(context) {
      for (const page of context.pages?.() ?? []) watchPage(page);
      context.on('page', watchPage);
      context.on('console', (msg) => {
        if (msg.type() === 'error') report('console.error', msg.text());
      });
      context.on('weberror', (webError) => {
        const err = webError.error();
        report('page error', err ? `${err.name}: ${err.message}` : 'unknown page error');
      });
      context.on('request', (req) => onRequest(req.url()));
      return handle;
    },
    /** Feed a problem by hand (used by the unit tests and by helpers). */
    reportConsoleError: (text) => report('console.error', text),
    reportPageError: (text) => report('page error', text),
    reportRequest: onRequest,
    problems: () => found.map((p) => ({ ...p })),
    /** Allowances (not the global ones) that silenced nothing. */
    unusedAllowances: () => specific.filter((a) => !used.has(a)),
    /** What assertClean throws with; '' when nothing went wrong. */
    summary() {
      if (found.length === 0) return '';
      const lines = found.map((p) => `  - ${p.kind}: ${p.text}`).join('\n');
      return `Console guard: ${found.length} problem(s) in the page.\n${lines}`;
    },
    assertClean() {
      if (found.length > 0) throw new Error(handle.summary());
    },
  };
  return handle;
}

/**
 * Register the guard for the tests in this scope. `allow` is an array of { match, reason }, or a function that returns
 * one from the test's TestInfo (e.g. to allow something only in one project).
 */
export function guard(options = {}) {
  const handles = new WeakMap();
  test.beforeEach(async ({ context }, testInfo) => {
    const allow = typeof options.allow === 'function' ? options.allow(testInfo) : options.allow ?? [];
    handles.set(testInfo, createGuard({ allow, origin: testInfo.project.use.baseURL }).attach(context));
  });
  test.afterEach(async ({}, testInfo) => {
    const handle = handles.get(testInfo);
    if (!handle) return;
    const action = afterEachAction(testInfo, handle.problems().length);
    if (action === 'throw') handle.assertClean();
    if (action === 'warn') {
      // expected to fail and the body passed: let Playwright report "Expected to fail, but passed" (R12)
      testInfo.annotations.push({ type: 'guard', description: handle.summary() });
      console.warn(`${testInfo.title}: expected to fail and passed; the guard also saw\n${handle.summary()}`);
    }
  });
}
