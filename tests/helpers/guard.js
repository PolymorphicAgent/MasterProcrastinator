// The console guard (roadmap §6). Call `guard()` once at the top of a spec file (or inside a test.describe block):
// every test in that scope then fails if the page produces
//   - a console error (console.error, and the browser's own errors such as a failed resource load),
//   - an uncaught page error,
//   - a request to a host other than classic's CDN hosts (allowed until v1.1.1) or the local server.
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

/** The local server, under any of its names. */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];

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
export function createGuard({ allow = [], allowedHosts = ALLOWED_HOSTS } = {}) {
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
    if (LOCAL_HOSTS.includes(u.hostname) || allowedHosts.includes(u.hostname)) return;
    report('request', url);
  }

  const handle = {
    attach(context) {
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
    assertClean() {
      if (found.length === 0) return;
      const lines = found.map((p) => `  - ${p.kind}: ${p.text}`).join('\n');
      throw new Error(`Console guard: ${found.length} problem(s) in the page.\n${lines}`);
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
    handles.set(testInfo, createGuard({ allow }).attach(context));
  });
  test.afterEach(async ({}, testInfo) => {
    const handle = handles.get(testInfo);
    if (!handle || testInfo.status === 'skipped') return;
    handle.assertClean();
  });
}
