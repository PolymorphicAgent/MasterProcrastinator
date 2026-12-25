// The page's side of the service worker (roadmap section 7 v1.7.1; the brief's item 4): registers `/sw.js`, gets the server's build into it, says when
// another build waits or was taken, and retires it. The worker's own code is `sw.js`. No DOM, no storage but the worker's own `mp-` caches.
//
//   const worker = createWorker({ build, container, onOutdated, onTaken });   `container` defaults to `navigator.serviceWorker`
//   worker.start()       once, at `ready`: follows an existing registration, the page's controller and the channel. It registers nothing
//   worker.heard(last)   after each update check (`updates.state().last`)
//   worker.ready(last)   for a press of Reload, right after a check: resolves 'plain', 'waiting' or 'failed'
//   worker.takeOver()    after 'waiting': resolves true once that worker is active, false after TAKE_MS
//   worker.served()      whether the next load comes from a worker's kept build
//   worker.gone()        the tombstone told this page its worker is retired (`mp-retire`, v1.7.2): the page has none, registers none and calls neither
//                        callback again; `served()` is false and `ready()` 'plain'
//
// Without the API, or where `register()` rejects or gives undefined (a browser or a test that blocks it), this page has no worker: nothing throws and
// nothing is logged.
//
// Registered only after the page's first well-formed answer without `killSW`: registered at once, a page would undo `killSW` at every load. A page already
// served needs no registering. And only when that answer's build is the page's own (v1.7.2): another build's `/sw.js` may be the server's tombstone, which a
// `register()` brings back to life, and the reload that is due anyway registers.
//
// The server's build is fetched whenever the newest worker (the waiting one, else the active one) is of another one, on `same` too: a withdrawn build that
// waits is then replaced by the server's. The browser compares `/sw.js` with the newest worker, so nothing else would replace it.
//
// Retired (unregistered, and the `mp-` caches deleted; the page registers no more) are: `killSW`; a 404 for `/sw.js` while `version.json` answers another
// build; and a 404 for both while `/` answers ok: a host that has a page but no longer the app. A host that is down keeps its worker: the kept copy is then
// the way to the tasks.
//
// `onOutdated` is called for a waiting worker of another build, whatever the last check said, and for a worker of another build that became active without
// anyone asking (a first registration). `onTaken` is called once, when another build was taken because someone asked: a `controllerchange` (a controlled
// page), or the channel's message with `asked` (every tab).

/** The deadline of a look at `/sw.js` or `/`. */
export const PROBE_MS = 10_000;
/** How long one download of the server's build may take, on a slow phone. */
export const INSTALL_MS = 120_000;
/** How long a worker has to say its build. */
export const BUILD_MS = 3_000;
/** How long a worker has to become active after a takeover. */
export const TAKE_MS = 10_000;

const SCRIPT = '/sw.js';
const CHANNEL = 'mp-update'; // sw.js posts on it
const CACHE_PREFIX = 'mp-';

/** The registration's URL as Trusted Types want it. The policy makes this one URL only. */
function scriptURL() {
  const tt = globalThis.trustedTypes;
  if (tt === undefined || tt === null || typeof tt.createPolicy !== 'function') return () => SCRIPT;
  const policy = tt.createPolicy('mp-sw', {
    createScriptURL(url) {
      if (url !== SCRIPT) throw new TypeError('mp-sw: only /sw.js');
      return url;
    },
  });
  return () => policy.createScriptURL(SCRIPT);
}

/** `promise`'s value, or `late` once `ms` have passed or it rejects. Never rejects, and leaves no timer. */
function within(promise, ms, late) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(late), ms);
    const end = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
    promise.then(end, () => end(late));
  });
}

/** Resolves after one task: the browser's queued `updatefound` runs before it. A message, not a timer: a throttled clock does not hold it. */
const nextTask = () => new Promise((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    resolve();
  };
  port2.postMessage(null);
});

/** The response of `ask(signal)`, or null when it fails or takes longer than PROBE_MS. */
async function probe(ask) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_MS);
  try {
    return await ask(controller.signal);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const isDone = (w) => w.state === 'installed' || w.state === 'activating' || w.state === 'activated';

/** Resolves once `test()` holds, looked at again at each `statechange` of `w`. */
const untilState = (w, test) => new Promise((resolve) => {
  const look = () => {
    if (!test()) return;
    w.removeEventListener('statechange', look);
    resolve();
  };
  w.addEventListener('statechange', look);
  look();
});

export function createWorker({ build, container = globalThis.navigator?.serviceWorker, onOutdated, onTaken } = {}) {
  if (typeof build !== 'string' || build === '') throw new TypeError('createWorker: build must be a string');
  if (typeof onOutdated !== 'function') throw new TypeError('createWorker: onOutdated must be a function');
  if (typeof onTaken !== 'function') throw new TypeError('createWorker: onTaken must be a function');

  if (container === undefined || container === null) {
    return Object.freeze({
      start() {},
      heard: async () => {},
      ready: async () => 'plain',
      takeOver: async () => false,
      served: () => false,
      gone() {},
    });
  }

  let urlOf = null;
  let reg = null;
  let retired = false;
  /** This page registers no more: the browser refused, or an answer said `killSW`. */
  let barred = false;
  let taken = false;
  /** `gone()` was called. */
  let dropped = false;
  /** The worker the last fetch brought, and the answer that fetch was for. */
  let brought = null;
  let fetchedFor = null;
  /** The worker `ready()` answered 'waiting' for. */
  let target = null;
  /** The answer to act on next, or null. */
  let next = null;
  /** The end of what runs: every fetch, look and retire of this page is one after another. */
  let chain = Promise.resolve();
  /** worker -> its build, once it said it. */
  const builds = new WeakMap();
  const followed = new WeakSet();
  const noted = new WeakSet();

  const inTurn = (fn) => {
    const mine = chain.then(fn);
    chain = mine.catch(() => {});
    return mine;
  };

  const served = () => !retired && reg !== null && reg.active !== null;
  const newest = () => reg?.waiting ?? reg?.active ?? null;

  /** The build `w` says it has, or null when it doesn't answer. */
  async function buildOf(w) {
    if (builds.has(w)) return builds.get(w);
    const { port1, port2 } = new MessageChannel();
    const answer = new Promise((resolve) => {
      port1.onmessage = (e) => resolve(e.data);
      w.postMessage({ type: 'mp-build' }, [port2]);
    });
    const data = await within(answer, BUILD_MS, null);
    port1.close();
    if (data?.type !== 'mp-build' || typeof data.build !== 'string') return null;
    builds.set(w, data.build);
    return data.build;
  }

  /** A waiting worker of another build marks the tab, once each. */
  async function noteWaiting(w) {
    if (noted.has(w)) return;
    noted.add(w);
    const its = await buildOf(w);
    if (its !== build && reg !== null && reg.waiting === w && !retired) onOutdated();
  }

  /** A worker that installs marks the tab once it waits. */
  function noteInstall(w) {
    untilState(w, () => w.state !== 'installing').then(() => {
      if (w.state === 'installed') noteWaiting(w);
    });
  }

  function onFound(e) {
    const w = e.currentTarget.installing;
    if (w !== null) noteInstall(w);
  }

  /** The registration as it is now, another tab's too. */
  async function look() {
    if (retired) return;
    let found;
    try {
      found = (await container.getRegistration()) ?? null;
    } catch {
      found = null;
    }
    if (!retired) follow(found);
  }

  function follow(found) {
    reg = found;
    if (reg === null) return;
    if (!followed.has(reg)) {
      followed.add(reg);
      reg.addEventListener('updatefound', onFound);
    }
    if (reg.installing !== null) noteInstall(reg.installing); // its `updatefound` may be gone already
    if (reg.waiting !== null) noteWaiting(reg.waiting);
  }

  async function clearCaches() {
    try {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)));
    } catch {
      // what is left is deleted by the next worker's activation
    }
  }

  /** Unregister, then, only if that worked, delete the caches. */
  async function retire() {
    if (retired) return;
    try {
      if (reg !== null) await reg.unregister();
    } catch {
      return; // still served, by a worker that needs its caches; the next answer tries again
    }
    retired = true;
    await clearCaches();
  }

  async function register() {
    if (barred) return;
    let made;
    try {
      urlOf ??= scriptURL();
      made = await container.register(urlOf(), { scope: '/', updateViaCache: 'none' });
    } catch {
      made = undefined;
    }
    if (made === undefined || made === null) barred = true;
    else follow(made);
  }

  /** Get the server's build into the registration: a look at `/sw.js` (a 404 retires), then the browser's update, to the end of its install. */
  async function fetchBuild(last) {
    fetchedFor = last;
    brought = null;
    const res = await probe((signal) => fetch('/sw.js', { cache: 'no-store', credentials: 'omit', redirect: 'error', signal }));
    if (res !== null && res.status === 404) {
      await retire();
      return;
    }
    const at = reg;
    const activeBefore = at.active;
    let found = null; // { worker }: an install began
    const onUpdate = () => { found = { worker: at.installing }; };
    at.addEventListener('updatefound', onUpdate);
    const got = await within((async () => {
      await at.update();
      await nextTask();
      found ??= at.installing === null ? null : { worker: at.installing };
      while (at.installing !== null) {
        const w = at.installing;
        await untilState(w, () => w.state !== 'installing');
        await nextTask();
      }
      return true;
    })(), INSTALL_MS, false);
    at.removeEventListener('updatefound', onUpdate);
    if (!got) return; // rejected (the host is gone) or too slow: an install that ends later is noted as any other
    if (found !== null && found.worker !== null) brought = isDone(found.worker) ? found.worker : null;
    // An install too short to be seen: it brought what is there and was not.
    else if (at.active !== activeBefore) brought = at.active;
    // No install at all: `/sw.js` is byte for byte the newest worker's, so a waiting one is what the server gives.
    else if (found === null) brought = at.waiting;
  }

  /** No `version.json` on the host. Whether that means the app is gone: no `/sw.js` either, and a page. */
  async function lookAtHost() {
    const script = await probe((signal) => fetch('/sw.js', { cache: 'no-store', credentials: 'omit', redirect: 'error', signal }));
    if (script === null || script.status !== 404) return;
    const page = await probe((signal) => fetch('/', { cache: 'no-store', credentials: 'omit', redirect: 'error', signal }));
    if (page !== null && page.ok === true) await retire();
  }

  async function act(last) {
    if (last.killSW) {
      barred = true;
      await look();
      await retire();
      return;
    }
    if (retired) return;
    await look();
    if (retired) return; // gone() came during the look
    if (last.build === null) {
      if (last.gone && reg !== null) await lookAtHost();
      return;
    }
    if (reg === null) {
      if (last.build === build) await register(); // another build's /sw.js may be the tombstone
      return;
    }
    const w = newest();
    if (w !== null && (await buildOf(w)) === last.build) return;
    await fetchBuild(last);
  }

  /** Of the answers that come while another is acted on, the last one counts. */
  function heard(last) {
    next = last;
    return inTurn(async () => {
      const now = next;
      next = null;
      if (now !== null) await act(now);
    });
  }

  /** The table's rows for the server's build `want`: 'plain', 'waiting' or null. */
  async function rowOf(want) {
    if (!served()) return 'plain';
    if ((await buildOf(reg.active)) === want || reg.active === brought) return 'plain';
    const w = reg.waiting;
    if (w === null || ((await buildOf(w)) !== want && w !== brought)) return null;
    target = w;
    return 'waiting';
  }

  /** A `gone()` while this waited for a worker leaves nothing to take over. */
  const ready = (last) => inTurn(async () => {
    const row = await answerFor(last);
    return dropped ? 'plain' : row;
  });

  async function answerFor(last) {
    target = null;
    await look();
    if (!served()) return 'plain';
    const want = last?.build ?? null;
    if (want !== null) {
      const row = await rowOf(want);
      if (row !== null) return row;
      if (fetchedFor === last) return 'failed'; // that was this answer's fetch
      await fetchBuild(last);
      return (await rowOf(want)) ?? 'failed';
    }
    // No answer: what is here is all there is.
    const w = reg.waiting;
    if (w !== null && (await buildOf(w)) !== build) {
      target = w;
      return 'waiting';
    }
    return (await buildOf(reg.active)) === build ? 'failed' : 'plain';
  }

  async function takeOver() {
    const w = target ?? reg?.waiting ?? null;
    if (w === null) return false;
    const over = untilState(w, () => w.state === 'activated' || w.state === 'redundant').then(() => w.state === 'activated');
    w.postMessage({ type: 'mp-skip-waiting' });
    return within(over, TAKE_MS, false);
  }

  function take() {
    if (taken || dropped) return;
    taken = true;
    onTaken();
  }

  async function onController() {
    const w = container.controller;
    if (w === null || w === undefined) return;
    if ((await buildOf(w)) !== build) take();
  }

  async function onChannel(e) {
    const data = e.data;
    if (data === null || typeof data !== 'object' || data.type !== 'mp-activated') return;
    await look(); // another tab may have registered it
    if (dropped || data.build === build) return;
    if (data.asked === true) take();
    else onOutdated();
  }

  function start() {
    container.addEventListener('controllerchange', onController);
    if (typeof BroadcastChannel === 'function') new BroadcastChannel(CHANNEL).addEventListener('message', onChannel);
    look();
  }

  /** `reg` stays as it is: a `ready()` in the middle of its steps still reads it. */
  function gone() {
    dropped = true;
    retired = true; // no register(), update() or look after this
  }

  return Object.freeze({ start, heard, ready, takeOver, served, gone });
}
