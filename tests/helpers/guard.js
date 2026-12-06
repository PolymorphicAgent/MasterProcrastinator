// The console guard (roadmap §6). Call `guard()` once at the top of a spec file (or inside a test.describe block):
// every test in that scope then fails if the page produces
//   - a console error (console.error, and the browser's own errors such as a failed resource load),
//   - an uncaught page error,
//   - a request or a WebSocket to any origin but the page's own: the scheme, host and port of the project's baseURL
//     (another port on 127.0.0.1 is foreign, and since v1.1.1 so are the CDN hosts classic used to load from),
//   - a `securitypolicyviolation` event in any frame or popup of the context (v1.1.1). An init script listens in every
//     document and reports each event through console.error with a fixed prefix (VIOLATION_PREFIX), which the guard
//     turns into a problem of kind 'csp violation'. The event is engine-neutral, so it is what the guard relies on. Every
//     engine also logs its own message as a console error, so a violation is usually two problems and an allowance
//     for it must match both texts and name both kinds (see tests/helpers/README.md).
//
//   guard();                                                              // nothing allowed
//   guard({ allow: [{
//     // the first alternative is Chromium's own console message (the other engines word it differently, and it names no
//     // document, so it can't be narrowed); the second is the guard's line for the event, scoped to a blob: document
//     match: /Executing inline script violates|CSP violation: script-src-elem blocked inline \(document blob[:,]/,
//     kind: ['console.error', 'csp violation'],
//     reason: 'B21: the fixture opens as a page (a blob: document) and the CSP blocks its inline script',
//   }] });
//   guard({ allow: (testInfo) => testInfo.project.name === 'mobile' ? [{ match: 'some text', reason: 'why it is expected' }] : [] });
//
// An allowance silences only the problems whose text matches (a string is a substring, a RegExp is tested) and whose kind
// it is for. `kind` is one of the problem kinds below or a list of them; without it an allowance is for console errors and
// page errors only, so a text meant for a console message can never silence a foreign request or a CSP violation.
// Every allowance needs a reason (its B-id, or why the message is expected). Allowances live in the spec that needs them;
// this file lists only what is allowed everywhere (GLOBAL_ALLOW), so specs built in parallel never edit it.
//
// A test's own fixture server (tests/helpers/swserver.js, on its own port) is a different origin from the project's baseURL.
// The fixture registers it for that test with allowOriginForTest(testInfo, origin): the guard then lets that origin's requests
// through, and silences nothing else (no console message, page error or violation of a page on it is hidden). The guard reads
// the registration when a request arrives, so it doesn't matter whether the fixture or the guard's beforeEach ran first. The
// registration ends with the test (the returned function ends it earlier); another port stays foreign.

import { test } from '@playwright/test';

/** Prefix of the console.error line that the init script writes for a securitypolicyviolation event; the rest is JSON. */
export const VIOLATION_PREFIX = '__mp_csp_violation__ ';

/**
 * Runs in every document of the context (an init script: the browser injects it before the page's own scripts, so the CSP
 * does not block it). The handler is registered on `window` in the capture phase, where an event fired at the document
 * or at any element arrives (Firefox fires the event of a srcdoc frame so that a listener on `document` misses it). console.error is captured now, so a page that replaces it later cannot hide a violation.
 */
function reportViolations(prefix) {
  const marker = Symbol.for('mp.cspViolationReporter');
  if (window[marker]) return; // two guards on one context install the script twice; one listener is enough, both guards hear it
  Object.defineProperty(window, marker, { value: true });
  const log = console.error.bind(console);
  window.addEventListener(
    'securitypolicyviolation',
    (e) => {
      let line;
      try {
        line = prefix + JSON.stringify({
          directive: e.effectiveDirective || e.violatedDirective,
          blocked: e.blockedURI,
          document: e.documentURI,
          disposition: e.disposition,
          sample: String(e.sample || '').slice(0, 60),
        });
      } catch {
        line = prefix + '{}';
      }
      log(line);
    },
    true,
  );
}

/**
 * The source of the init script above, ready to be injected by hand: for a page that Playwright does not drive (the raw CDP
 * pages of tests/helpers/rawchrome.js), where `context.addInitScript` does not reach.
 */
export const VIOLATION_REPORTER_SOURCE = `(${reportViolations.toString()})(${JSON.stringify(VIOLATION_PREFIX)})`;

/** The readable text of a violation line (what allowances match): `CSP violation: <directive> blocked <uri> ...`. */
export function describeViolation(consoleText) {
  let v;
  try {
    v = JSON.parse(consoleText.slice(VIOLATION_PREFIX.length));
  } catch {
    return `CSP violation: ${consoleText.slice(VIOLATION_PREFIX.length)}`;
  }
  const sample = v.sample ? `, sample ${JSON.stringify(v.sample)}` : '';
  return `CSP violation: ${v.directive} blocked ${v.blocked} (document ${v.document}, ${v.disposition}${sample})`;
}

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

/** testInfo -> the origins registered for that test (see allowOriginForTest). A WeakMap: a finished test's entry goes with it. */
const testOrigins = new WeakMap();

/**
 * Let the page's requests to `origin` through the guard for this test only: the origin of a server the test itself started
 * (swserver.js). Returns a function that ends the registration. It is an origin, not a text allowance: it hides no console
 * message, page error or CSP violation. Throws for something that is not an http(s) origin.
 */
export function allowOriginForTest(testInfo, origin) {
  const key = originOf(origin);
  if (!key || !/^https?:\/\//.test(String(origin))) throw new Error(`allowOriginForTest: not an http or https origin: ${String(origin)}`);
  const set = testOrigins.get(testInfo) ?? new Set();
  testOrigins.set(testInfo, set);
  set.add(key);
  return () => { set.delete(key); };
}

/** The origins registered for a test right now (what guard() hands to createGuard's `allowedOrigins`). */
export function originsForTest(testInfo) {
  return [...(testOrigins.get(testInfo) ?? [])];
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

/** The kinds of problem the guard reports: the names `report()` uses, and what an allowance's `kind` is chosen from. */
export const PROBLEM_KINDS = ['console.error', 'page error', 'request', 'csp violation'];

/** The kinds an allowance without a `kind` is for. */
const DEFAULT_KINDS = ['console.error', 'page error'];

/** Messages allowed in every spec, each with its reason. */
export const GLOBAL_ALLOW = [
  {
    kind: 'console.error',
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
  if (a.kind !== undefined) {
    const kinds = Array.isArray(a.kind) ? a.kind : [a.kind];
    const bad = kinds.filter((k) => !PROBLEM_KINDS.includes(k));
    if (kinds.length === 0 || bad.length > 0) {
      throw new Error(
        `guard: the allowance for ${String(a.match)} has an unknown \`kind\` (${bad.length ? bad.map(String).join(', ') : 'an empty list'}); use one of ${PROBLEM_KINDS.join(', ')}, or a list of them`,
      );
    }
  }
  return a;
}

function matches(allowance, kind, text) {
  const kinds = allowance.kind === undefined ? DEFAULT_KINDS : [].concat(allowance.kind);
  if (!kinds.includes(kind)) return false;
  return typeof allowance.match === 'string' ? text.includes(allowance.match) : allowance.match.test(text);
}

/**
 * The guard itself, without Playwright's hooks. `attach(context)` starts listening to a browser context (every page in
 * it, and its service workers), `problems()` is what was not allowed, `assertClean()` throws if there is any.
 * `allowedOrigins()` is asked for more origins (scheme://host:port) each time a request arrives, so a registration made
 * after attach() counts (allowOriginForTest).
 */
export function createGuard({ allow = [], origin = defaultOrigin(), allowedOrigins = () => [] } = {}) {
  const ownOrigin = origin ? originOf(origin) : null; // without the page's origin no local request is allowed
  const specific = allow.map(checkAllowance);
  const all = [...GLOBAL_ALLOW, ...specific];
  const used = new Set();
  const found = [];

  function report(kind, text) {
    const hit = all.find((a) => matches(a, kind, text));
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
    if (ownOrigin && originOf(url) === ownOrigin) return; // the page's own origin
    if (allowedOrigins().includes(originOf(url))) return; // a server this test started itself (swserver.js)
    report('request', url); // a WebSocket is reported as a request too: its URL is what matters
  }

  function onConsole(msg) {
    const text = msg.text();
    if (text.startsWith(VIOLATION_PREFIX)) report('csp violation', describeViolation(text));
    else if (msg.type() === 'error') report('console.error', text);
  }

  function watchPage(page) {
    page.on('websocket', (ws) => onRequest(ws.url()));
  }

  const handle = {
    /** Settles when the violation reporter is installed in the context. `guard()` awaits it; a spec that attaches by hand does too. */
    ready: Promise.resolve(),
    attach(context) {
      for (const page of context.pages?.() ?? []) watchPage(page);
      context.on('page', watchPage);
      context.on('console', onConsole);
      // Every document, in every frame and popup, loaded from now on. (The unit tests' fake context has no addInitScript.)
      if (typeof context.addInitScript === 'function') handle.ready = Promise.resolve(context.addInitScript(reportViolations, VIOLATION_PREFIX));
      context.on('weberror', (webError) => {
        const err = webError.error();
        report('page error', err ? `${err.name}: ${err.message}` : 'unknown page error');
      });
      context.on('request', (req) => onRequest(req.url()));
      return handle;
    },
    /** Feed a problem by hand (used by the unit tests and by helpers). */
    reportConsole: (type, text) => onConsole({ type: () => type, text: () => text }),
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
 * Register the guard for the tests in this scope. `allow` is an array of { match, reason, kind? }, or a function that returns
 * one from the test's TestInfo (e.g. to allow something only in one project).
 */
export function guard(options = {}) {
  const handles = new WeakMap();
  test.beforeEach(async ({ context }, testInfo) => {
    const allow = typeof options.allow === 'function' ? options.allow(testInfo) : options.allow ?? [];
    const handle = createGuard({ allow, origin: testInfo.project.use.baseURL, allowedOrigins: () => originsForTest(testInfo) }).attach(context);
    handles.set(testInfo, handle);
    await handle.ready; // no document may load before the violation reporter is in place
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
