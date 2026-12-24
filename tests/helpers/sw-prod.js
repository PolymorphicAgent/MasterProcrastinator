// The service worker's production case (v1.7.1, brief item 7): the same steps for `npm run test:sw-prod` (tests/run-sw-prod.mjs)
// and for the e2e production case. Node only and no test runner in it, so a failure is a thrown Error that names its step.
//
//   await swProdSteps({ context, page, version, build, stop })
//     context, page  a Playwright context that allows service workers and whose baseURL is a running production server's
//                    origin, and a page of it that has loaded nothing yet
//     version, build what that server's tree is stamped with
//     stop           stops that server: the last load must have nowhere to go but the worker
//
// The steps: the first load registers a worker after its first check, which installs and leaves that page uncontrolled; a reload
// is controlled; then, with the server stopped and the browser offline, a reload opens the app from the kept files. No console
// error (a CSP violation is one) and no page error on the way.

import { REAL_URL } from './urls.js';

const WAIT_MS = 30_000;

/** The page as plain data, or null while the app is still booting. */
const stateOf = (page) => page.evaluate(async () => {
  const status = document.documentElement.dataset.mpBoot;
  if (status === undefined || status === 'booting') return null;
  const { build } = await (await import('/src/main.js')).boot;
  const registration = await navigator.serviceWorker.getRegistration();
  return {
    status,
    build,
    controlled: navigator.serviceWorker.controller !== null,
    active: registration?.active?.state ?? null,
    caches: (await caches.keys()).sort(),
  };
});

/** The first state that `ok` accepts, or an Error naming `step` with the last state seen. */
async function waitFor(page, step, ok) {
  const end = Date.now() + WAIT_MS;
  let last = null;
  for (;;) {
    try {
      const state = await stateOf(page);
      if (state !== null) {
        last = state;
        if (ok(state)) return state;
      }
    } catch {
      // a load is in flight: ask again
    }
    if (Date.now() > end) throw new Error(`${step}: not within ${WAIT_MS / 1000} s; the page: ${JSON.stringify(last)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function load(step, go) {
  try {
    await go();
  } catch (err) {
    throw new Error(`${step}: the page did not load (${String(err.message).split('\n')[0]})`);
  }
}

export async function swProdSteps({ context, page, version, build, stop }) {
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  const ready = (state) => state.status === 'ready' && state.build === build;

  const first = 'the first load';
  await load(first, () => page.goto(REAL_URL));
  const installed = await waitFor(page, `${first} registers a worker that installs`, (s) => ready(s) && s.active === 'activated');
  if (installed.controlled) throw new Error(`${first}: the page is controlled already`);
  const cache = `mp-${version}-${build}`;
  if (installed.caches.join() !== cache) throw new Error(`${first}: the caches are [${installed.caches.join(', ')}], expected ${cache}`);

  const second = 'the reload';
  await load(second, () => page.reload());
  await waitFor(page, `${second} is controlled by the worker`, (s) => ready(s) && s.controlled);

  const third = 'the offline reload';
  await context.setOffline(true);
  await stop();
  await load(third, () => page.reload());
  await waitFor(page, `${third} opens the app`, (s) => ready(s) && s.controlled);

  if (errors.length) throw new Error(`console or page errors: ${errors.slice(0, 3).join(' | ')}`);
}
