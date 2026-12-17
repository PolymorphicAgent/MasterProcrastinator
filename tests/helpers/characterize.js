// The characterization run (v1.3.0; roadmap §6, "Entry URLs"). A characterized spec wraps its tests in
// `characterize((base, dir) => { ...tests... })`: the body runs once per entry of CHARACTERIZATION_URLS, in a describe titled
// `at <base>`, so a test is `at / › ...` and `at /v1/ › ...`. `base` is the URL the test must load classic at (pass it to every
// navigation: `page.goto(base)`, `gotoClassic(page, base)`, `boot(page, { base })`, ...) and `dir` the folder of that classic
// on disk (`classicPathIn(dir, ...)`).
// No helper reads a "current base": a forgotten one would run the root twice and let the /v1/ run prove nothing. So each test
// is watched instead: every main-frame navigation of every page of its context is recorded, and after a passing test
// `entryProblems` (entry-check.js) fails it if classic was loaded at another URL than its base, or never at its base.
// A skipped, failed or `test.fail()` test is not judged again. There is no `watchEntries` for a context of a test's own:
// no characterized spec opens one (tests/unit/characterization-set.test.js fails a file that calls `newContext(`).
// Playwright only; the pure part is entry-check.js.

import { test } from '@playwright/test';
import { CHARACTERIZATION_URLS } from './urls.js';
import { classicDirOf, entryProblems } from './entry-check.js';

export { classicDirOf };

/** Watch every page of `context` (those it has and those it opens), pushing each main-frame navigation URL onto `into`. */
function watchNavigations(context, into) {
  const watch = (page) => {
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) into.push(frame.url());
    });
  };
  for (const page of context.pages()) watch(page);
  context.on('page', watch);
}

/** Run `body(base, dir)` once for each entry of CHARACTERIZATION_URLS, with the entry check around every test. */
export function characterize(body) {
  for (const base of CHARACTERIZATION_URLS) {
    test.describe(`at ${base}`, () => {
      const navigations = new Map(); // by test: a worker runs one test at a time, but the key keeps a hook from mixing two up

      test.beforeEach(({ context }, testInfo) => {
        const seen = [];
        navigations.set(testInfo, seen);
        watchNavigations(context, seen);
      });

      test.afterEach(({ baseURL }, testInfo) => {
        const seen = navigations.get(testInfo) ?? [];
        navigations.delete(testInfo);
        if (testInfo.status !== 'passed' || testInfo.expectedStatus !== 'passed') return;
        if (!baseURL) throw new Error('characterize: the project has no baseURL, so the entry check has no origin');
        const problems = entryProblems(seen, base, new URL(baseURL).origin);
        if (problems.length) throw new Error(`the entry check failed:\n  ${problems.join('\n  ')}`);
      });

      body(base, classicDirOf(base));
    });
  }
}
