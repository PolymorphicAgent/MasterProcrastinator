// Playwright configuration (roadmap §6). Run it with `npm run test:e2e`, or `npx playwright test <files>` for a subset.
// How specs use the projects, tags, the guard, seeding and fixtures: tests/helpers/README.md.
//
// Playwright evaluates this file again in every worker process. The free port is therefore chosen once, in the runner,
// and handed to the workers through process.env.MP_PORT (workers inherit the runner's environment when they start),
// so that baseURL is the same everywhere. MP_PORT set by the caller is used as it is.

import { defineConfig, devices } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workersFor } from './tests/helpers/workers.js';
import { passOf, selectFor } from './tests/helpers/passes.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

function pickPort() {
  if (process.env.MP_PORT) {
    const n = Number(process.env.MP_PORT);
    if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`MP_PORT must be a port number, got ${JSON.stringify(process.env.MP_PORT)}`);
    return n;
  }
  const script = "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close();});";
  const port = Number(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }).trim());
  process.env.MP_PORT = String(port); // the workers started after this inherit it
  return port;
}

const PORT = pickPort();
const BASE_URL = `http://127.0.0.1:${PORT}`;

// Three passes (tests/helpers/passes.js): the normal one skips tests tagged @timing and @matrix; `MP_E2E_PASS=timing` runs only the @timing
// ones, on one worker (tests/run-e2e.mjs does both, one after the other); `MP_E2E_PASS=matrix` runs only the @matrix ones (tests/run-matrix.mjs).
// Every test of the sw project (tests/e2e/sw/, real-time waits for a service worker's 10 s) carries @timing, and so do the firefox and webkit
// cases of the same files (they also carry @smoke); the touch and no-movement tests will too (roadmap §6).
// `@matrix`: the screenshot matrix (roadmap §6) runs only through `npm run test:matrix`. It asserts nothing a test run needs; it makes the PNGs of
// the parent's look review in Finalize, so `npm test` skips it.
const PASS = passOf();

// Workers: MP_WORKERS if set (a positive integer, else the config throws), otherwise half the logical CPUs, at least 1;
// the timing pass is always 1. The rules are in tests/helpers/workers.js. Never pass --workers: set MP_WORKERS. A new
// machine sizes MP_WORKERS first (it tests the free RAM and CPUs: docs/agents/new-machine.md, section 4, and `npm run doctor`); concurrent suites
// share the machine, so the sum of their MP_WORKERS stays within its budget. tests/run-e2e.mjs prints the count.
const { workers: WORKERS } = workersFor();

// Software WebGL, so the particle background works in headless Chromium whatever the GPU situation.
const WEBGL_ARGS = ['--enable-unsafe-swiftshader'];

const desktopChrome = devices['Desktop Chrome'];

// Service workers run only in the sw project and in the files under tests/e2e/sw/ (v1.1.5): the other chromium projects don't
// run that folder. firefox and webkit do scan it (their @smoke tombstone cases), and each file there sets
// test.use({ serviceWorkers: 'allow' }) itself, because their own `use` keeps the config's 'block'.
const NOT_SW = /[\\/]e2e[\\/]sw[\\/]/;

// Each project filters by title (tags are part of it). A project-level grep replaces the config-level one rather than adding to it, so every
// project states its own: `selectFor(pass, tag)` gives it (for forcedark, nowebgl and the smoke projects, `tag` is the one they also require).
function select(tag) {
  return selectFor(PASS, tag);
}

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.js',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: WORKERS,
  // Generous on purpose: eight workers on one machine make a two-tab test with a context teardown take 30 s now and then,
  // and a timeout inside a test.fail() is reported as a failure of the run (found in the v1.1.0 integration runs). The
  // limits catch a hang, not a slow assertion.
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // list only: an HTML report would be overwritten by concurrent runs. --output still sets the artifacts folder.
  reporter: [['list']],
  globalSetup: './tests/global-setup.js',
  use: {
    baseURL: BASE_URL,
    // The browser's language is pinned (v1.1.6), so a machine set to another one (the owner's Windows and WSL sessions, a
    // colleague's) formats dates and numbers as the tests expect. The time zone is not pinned: a test that depends on it
    // fixes its own clock. tests/e2e/classic/smoke-locale.spec.js checks that the pin reaches every engine.
    locale: 'en-US',
    serviceWorkers: 'block', // the sw project and the files under tests/e2e/sw/ (v1.1.5) are the only places that allow them
    trace: 'retain-on-failure',
  },
  webServer: {
    // --host: an ambient HOST (set by some dev tools) must not move the bind away from the baseURL above.
    command: `node server/mp-server.mjs --dev --host 127.0.0.1 --port ${PORT}`,
    cwd: ROOT,
    // Playwright merges this over the runner's environment, so a CSP_MODE in the shell (the emergency switch, report-only)
    // can't change the policy the whole run is checked under. HOST and PORT are pinned by --host and --port above.
    // MP_KEYS empty (v1.8.2): the shared server has reminders off whatever the shell holds, so /api/reminders answers 404 there.
    // The two FEEDBACK_ settings empty (v1.9.1): feedback is off there too, so /api/feedback answers 404 and no test can
    // send a report to a real service.
    env: { CSP_MODE: 'enforce', MP_KEYS: '', FEEDBACK_PROXY_KEY: '', FEEDBACK_URL: '' },
    url: `${BASE_URL}/`,
    reuseExistingServer: false,
    timeout: 30_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
  projects: [
    // Every spec runs in desktop, tablet and mobile.
    {
      name: 'desktop',
      ...select(),
      testIgnore: NOT_SW,
      use: { ...desktopChrome, viewport: { width: 1440, height: 900 }, launchOptions: { args: WEBGL_ARGS } },
    },
    {
      name: 'tablet',
      ...select(),
      testIgnore: NOT_SW,
      use: { ...desktopChrome, viewport: { width: 1024, height: 768 }, launchOptions: { args: WEBGL_ARGS } },
    },
    {
      name: 'mobile',
      ...select(),
      testIgnore: NOT_SW,
      use: {
        ...desktopChrome,
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        launchOptions: { args: WEBGL_ARGS },
      },
    },
    // The special projects run only the tests tagged for them (@forcedark, @nowebgl, and @smoke in firefox and webkit); see tests/helpers/README.md.
    {
      // Chromium's Force Dark Mode (the new headless, i.e. the full chromium build).
      name: 'forcedark',
      ...select('@forcedark'),
      testIgnore: NOT_SW,
      use: {
        ...desktopChrome,
        channel: 'chromium',
        viewport: { width: 1440, height: 900 },
        launchOptions: { args: [...WEBGL_ARGS, '--enable-features=WebContentsForceDark'] },
      },
    },
    {
      // WebGL switched off on purpose (--disable-3d-apis): canvas.getContext('webgl') returns null.
      name: 'nowebgl',
      ...select('@nowebgl'),
      testIgnore: NOT_SW,
      use: { ...desktopChrome, viewport: { width: 1440, height: 900 }, launchOptions: { args: ['--disable-3d-apis'] } },
    },
    {
      // Service workers (v1.1.5): the tombstone's tests, in Chromium, each on its own mp-server (tests/helpers/swserver.js). Only
      // tests/e2e/sw/ runs here, and every test there carries @timing, so the second pass (one worker) runs them. Real time
      // throughout: a worker's timers ignore the page's clock. Pages Playwright drives are always 'visible' (it turns focus
      // emulation on), so the frozen and hidden cases open their pages through tests/helpers/rawchrome.js instead.
      name: 'sw',
      testMatch: /[\\/]e2e[\\/]sw[\\/].*\.spec\.js$/,
      ...select(),
      use: { ...desktopChrome, serviceWorkers: 'allow', viewport: { width: 1440, height: 900 }, launchOptions: { args: WEBGL_ARGS } },
    },
    {
      // Firefox and WebKit run only the @smoke tests (v1.1.1): the CSP and the dialogs in the other engines. WebGL is whatever
      // the headless engine has; since B5's fix, classic loads without it. See tests/helpers/README.md.
      name: 'firefox',
      ...select('@smoke'),
      use: { ...devices['Desktop Firefox'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'webkit',
      ...select('@smoke'),
      use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } },
    },
  ],
});
