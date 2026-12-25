// The page's boot script (roadmap section 3; v1.3.9, the switch-over; D26). A plain script (not a module), the first element of the page's <head> after the
// meta tags: it runs before the module, the stylesheets and the fallback, so a browser that chose classic is sent to /v1/ before the new app loads or
// writes anything, and a page whose module never starts still has a way out (v1.7.2).
//
// The version choice, `leaves()`: unless the load is a `?v2` load (a parameter named `v2`, any value: "Try the new version" in classic and the /v1/ page's
// link), a browser whose `mp.classic` is exactly '1' ("Always open classic" in Settings > About, or "Stay on 1.1" in the classic version) goes to the
// classic version with `location.replace('v1/')`: relative (B17), `replace` so Back never returns to a bouncing page, no query and no hash carried. The
// leaving marker (`data-mp-leaving` on <html>) is set first; the module's boot reads it and does nothing (src/main.js, `start()`). A `?v2` load stays where
// it is, and the address keeps `?v2`, so a reload of it stays in the new app too. A throwing `getItem` (storage blocked) means no navigation.
//
// Offline (v1.7.1): where it would leave, a browser that says it has no connection stays in the new app, which the service worker opens from its kept copy;
// classic is never kept, so /v1/ would be the browser's error page. The marker `data-mp-classic-offline` on <html> has src/main.js say so at `ready`. Nothing
// navigates later, when the connection is back: the page may be in use.
//
// The ways out (v1.7.2), only where the page stays and the browser has service workers. src/main.js says how the boot went, on `window`: `mp-boot` (every
// module has run, the shell is there) and `mp-boot-failed` (its start threw after that). Failed: 8 s without `mp-boot`, an error of the page's own scripts
// before it, or `mp-boot-failed`.
//
//   - `mp-retire` from the server's tombstone (a rollback; server/lib/tombstone.mjs). The tombstone never navigates a page that answered, so an answer is a
//     promise to reload. A booted page hands over to the app (`mp-retire` on `window`; src/main.js reloads when it is safe) and answers. One that isn't
//     answers only once it holds the guard: it hands over at `mp-boot`, or reloads by itself when it has failed. Without the guard it says nothing and the
//     tombstone's navigate is its way out, unless it boots after all: then it is as any booted page, which must not be navigated.
//   - The watchdog: a page that failed looks once for a newer build and has it take over, then reloads. With none it does nothing, and it does nothing in a
//     page that no worker controls.
//
// The guard, `sessionStorage` 'mp.bootReload', allows one reload by this script until a boot succeeds, so it can never loop. It must read back: a storage
// that throws or keeps nothing gives no reload. A page that is reloading is leaving: it sets the marker, so a module that comes late doesn't start, and it
// hears nothing more.
//
// It reads one key of `localStorage` with one `getItem` and touches the guard with the literal calls below: core-greps.test.js allows exactly these, in this
// file. No element, no log, no name added to the page.
(function () {
  /** How long the page has to boot. */
  const BOOT_MS = 8_000;
  /** How long a new build may take to install. */
  const INSTALL_MS = 120_000;
  /** How long it has to take over. */
  const TAKE_MS = 10_000;

  /** The version choice: true when the page leaves for classic. */
  function leaves() {
    try {
      if (new URLSearchParams(location.search).has('v2')) return false;
      if (localStorage.getItem('mp.classic') !== '1') return false;
      if (navigator.onLine === false) {
        document.documentElement.setAttribute('data-mp-classic-offline', '');
        return false;
      }
      document.documentElement.setAttribute('data-mp-leaving', '');
      location.replace('v1/');
      return true;
    } catch {
      return false;
    }
  }

  /** Resolves once `test()` holds, looked at again at each `statechange` of `worker`, or after `ms`. */
  function until(worker, test, ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(end, ms);
      function end() {
        clearTimeout(timer);
        worker.removeEventListener('statechange', look);
        resolve();
      }
      function look() {
        if (test()) end();
      }
      worker.addEventListener('statechange', look);
      look();
    });
  }

  function watch(container) {
    let booted = false;
    let failed = false;
    /** The guard is this page's own. */
    let mine = false;
    /** An `mp-retire` came, from `sender`; `told` once it was answered. */
    let asked = false;
    let sender = null;
    let told = false;
    let leaving = false;

    function take() {
      if (mine) return true;
      try {
        if (sessionStorage.getItem('mp.bootReload') !== null) return false;
        sessionStorage.setItem('mp.bootReload', '1');
        mine = sessionStorage.getItem('mp.bootReload') === '1';
      } catch {}
      return mine;
    }

    function clear() {
      mine = false;
      try {
        if (sessionStorage.getItem('mp.bootReload') !== null) sessionStorage.removeItem('mp.bootReload');
      } catch {}
    }

    function reload() {
      if (leaving || !take()) return;
      leaving = true;
      document.documentElement.setAttribute('data-mp-leaving', '');
      location.reload();
    }

    /** After an `mp-retire` the kept copy is gone: offline, a reload would only bring the browser's error page. */
    function reloadOnline() {
      if (booted) return;
      if (navigator.onLine === false) window.addEventListener('online', reloadOnline, { once: true });
      else reload();
    }

    function answer() {
      told = true;
      try {
        sender.postMessage({ type: 'mp-retire-handled' });
      } catch {}
    }

    /** The app first: were the answer to fail, the tab is marked outdated all the same. */
    function handOver() {
      window.dispatchEvent(new Event('mp-retire'));
    }

    container.onmessage = (e) => {
      if (leaving || e.data?.type !== 'mp-retire') return;
      const first = !told;
      asked = true;
      sender = e.source ?? container.controller;
      if (booted) {
        if (first) handOver();
        answer();
      } else if (take()) {
        answer();
        if (failed && first) reloadOnline();
      }
    };

    function fail() {
      if (booted || failed || leaving) return;
      failed = true;
      clearTimeout(timer);
      if (told) reloadOnline();
      else newer().catch(() => {});
    }

    /** The watchdog: get the server's newest build in and let it take over, then reload into it. */
    async function newer() {
      const over = () => booted || told || leaving; // the page is in use, or on another way out
      // No controller: the page came from the network (a hard refresh, say), so what waits is no newer than it and may be the very build that failed here.
      // An ordinary refresh opens the kept build, and the watchdog works there.
      if (!container.controller) return;
      const registration = await container.getRegistration();
      if (!registration) return;
      await registration.update().catch(() => {}); // offline: a new build may wait already
      const coming = registration.installing;
      if (coming) await until(coming, () => coming.state !== 'installing', INSTALL_MS);
      const worker = registration.waiting;
      if (!worker || over()) return;
      worker.postMessage({ type: 'mp-skip-waiting' });
      await until(worker, () => worker.state === 'activated' || worker.state === 'redundant', TAKE_MS);
      if (worker.state === 'activated' && !over()) reload();
    }

    /** The window's own errors and a module script's; an image or a stylesheet that doesn't load is not a failed boot. */
    function onError(e) {
      if (e.target === window || (e.target?.tagName === 'SCRIPT' && e.target.type === 'module')) fail();
    }

    const timer = setTimeout(fail, BOOT_MS);
    window.addEventListener('error', onError, true);
    window.addEventListener('mp-boot', () => {
      if (leaving) return;
      booted = true;
      failed = false; // slow, but it made it
      clearTimeout(timer);
      window.removeEventListener('error', onError, true);
      clear();
      if (!asked) return;
      handOver();
      if (!told) answer(); // it had no guard to answer with
    });
    window.addEventListener('mp-boot-failed', () => {
      booted = false;
      fail();
    });
  }

  if (leaves()) return;
  try {
    if ('serviceWorker' in navigator) watch(navigator.serviceWorker);
  } catch {}
})();
