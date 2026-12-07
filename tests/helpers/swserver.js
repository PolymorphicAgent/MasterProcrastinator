// The per-test server of the sw project (roadmap §6, v1.1.5 brief item 13): a Playwright `test` extended with a `swServer`
// fixture, and a `baseURL` that is its URL, so a spec navigates with relative /tests/harness/sw-... URLs.
//
//   import { test, expect } from '../../helpers/swserver.js';
//   test('...', async ({ page, swServer }) => {
//     await swServer.fault('dummy-sw', true);              // the POST to /__dev/fault, from the Node side
//     await page.goto('/tests/harness/sw-page.html');      // swServer.url + the path
//     await swServer.restart({ script: olderCommitServer }); // the same port, a different server
//   });
//
// `swServer` is its own `mp-server --dev` on a free port (port 0 once, then the same port for every restart within the test:
// Windows may hold a port for a moment, so a start on a known port retries on EADDRINUSE), started from THIS checkout's
// server/ (it checks the root the server prints), stopped when the test ends however it ends, with a backstop that kills it
// if the worker process exits first. It offers:
//   url          exactly http://127.0.0.1:<port>
//   fault(mode, on)   POST /__dev/fault with the X-MP-Dev header; throws unless the answer is 204
//   restart({ dev, root, script })   stop and start again on the same port. `script` defaults to this checkout's
//                server/mp-server.mjs (v1.7.2's real rollback passes the server of an older commit); the printed-root check compares
//                with `root` when given, else with the folder that contains the script's server/ folder. `dev` defaults to true.
//   stop()       stop it (the test teardown does it too)
//   port, root, output(), stderr(), alive()   what the child printed and whether it runs
//
// It never touches `serviceWorkers` (the project and the file decide; §6 also gives this fixture to tests in other projects that
// use /__dev/fault, whose pages must stay uncontrolled), and it registers its origin with the console guard for this test
// (allowOriginForTest), which is how a page on a port other than the project's baseURL is not a "foreign origin".

import { test as base, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { allowOriginForTest } from './guard.js';
import { REPO_ROOT, SERVER_SCRIPT, startServer } from './mpserver.js';
import { within } from './rawchrome.js';

export { expect };

const WIN = process.platform === 'win32';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const FAULT_TIMEOUT_MS = 10_000;

function canonical(p) {
  let real = p;
  try {
    real = fs.realpathSync.native(p);
  } catch {
    // keep the path as given
  }
  real = path.resolve(real);
  return WIN ? real.toLowerCase() : real;
}

// The backstop: the servers of this worker that are still running when the worker process exits.
const live = new Set();
let backstopInstalled = false;
function installBackstop() {
  if (backstopInstalled) return;
  backstopInstalled = true;
  process.on('exit', () => {
    for (const child of live) {
      try {
        child.kill();
      } catch {
        // already gone
      }
    }
  });
}

/** Start mp-server on `port` (0: any); on a known port a start that hits EADDRINUSE is tried again for a while. */
async function startOnPort(options, port, retryMs) {
  const end = Date.now() + retryMs;
  for (;;) {
    try {
      return await startServer({ ...options, port });
    } catch (err) {
      if (port === 0 || !/EADDRINUSE/.test(String(err.message)) || Date.now() > end) throw err;
      await sleep(200);
    }
  }
}

/**
 * Make a swServer for one test. Exported for tests of the fixture itself; specs use `test` below.
 *   retryMs: how long a restart on the known port may wait for it (EADDRINUSE).
 */
export function createSwServer({ retryMs = 15_000 } = {}) {
  installBackstop();
  let current = null;
  let port = 0;
  let stopped = false;

  const api = {
    get url() {
      return `http://127.0.0.1:${port}`;
    },
    get port() {
      return port;
    },
    get root() {
      return current?.root ?? null;
    },
    output: () => current?.output() ?? '',
    stderr: () => current?.stderr() ?? '',
    alive: () => current !== null && current.child.exitCode === null && current.child.signalCode === null,

    async fault(mode, on) {
      // A stalled server fails here, with this message, and not at the test's own timeout. The one signal covers the body too.
      const signal = AbortSignal.timeout(FAULT_TIMEOUT_MS);
      let res;
      try {
        res = await fetch(`${api.url}/__dev/fault`, {
          method: 'POST',
          headers: { 'X-MP-Dev': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, on }),
          signal,
        });
        await res.arrayBuffer();
      } catch (err) {
        if (signal.aborted) throw new Error(`/__dev/fault ${JSON.stringify({ mode, on })} got no answer in ${FAULT_TIMEOUT_MS / 1000} s`);
        throw err;
      }
      if (res.status !== 204) throw new Error(`/__dev/fault ${JSON.stringify({ mode, on })} answered ${res.status}, expected 204`);
    },

    async stop() {
      const srv = current;
      current = null;
      if (!srv) return;
      try {
        await within(15_000, 'stopping mp-server', srv.stop());
      } finally {
        live.delete(srv.child); // a server that would not stop is killed by the backstop when the worker exits
      }
    },

    async restart({ dev = true, root, script = SERVER_SCRIPT } = {}) {
      await api.stop();
      if (stopped) throw new Error('swServer: the test has ended');
      const srv = await startOnPort({ dev, root, script }, port, retryMs);
      live.add(srv.child);
      const expected = canonical(root ? path.resolve(root) : path.resolve(path.dirname(script), '..'));
      if (canonical(srv.root) !== expected) {
        const printed = srv.root;
        await srv.stop();
        live.delete(srv.child);
        throw new Error(`swServer: the server printed root ${printed}, expected ${expected}`);
      }
      if (port !== 0 && srv.port !== port) {
        const got = srv.port;
        await srv.stop();
        live.delete(srv.child);
        throw new Error(`swServer: the server listens on ${got}, expected the test's port ${port}`);
      }
      current = srv;
      port = srv.port;
      return api;
    },

    /** Called by the fixture when the test ends. */
    async teardown() {
      stopped = true;
      await api.stop();
    },
  };
  return api;
}

export const test = base.extend({
  swServer: async ({}, use, testInfo) => {
    const server = createSwServer();
    try {
      await server.restart({ dev: true, root: undefined, script: SERVER_SCRIPT });
      if (canonical(server.root) !== canonical(REPO_ROOT)) throw new Error(`swServer: the server serves ${server.root}, not this checkout (${REPO_ROOT})`);
      allowOriginForTest(testInfo, server.url);
      await use(server);
    } finally {
      await server.teardown();
    }
  },
  // The page's own origin is the fixture server's, so relative URLs in a spec reach it.
  baseURL: async ({ swServer }, use) => {
    await use(swServer.url);
  },
});
