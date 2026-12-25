// Pages that Playwright does not drive: a Chromium that Playwright launched (so it has Playwright's flags, and no network of
// its own), with its pages made and driven over a plain DevTools connection (v1.1.5, for the sw project's frozen-page case).
//
// Why: Playwright switches Emulation.setFocusEmulationEnabled on in every page it drives, and with it on a page is always
// 'visible' and Page.setWebLifecycleState('frozen') does nothing (checked on Chromium 1248: the same CDP calls on a page that
// nobody emulates give 'hidden' and a real freeze). The tombstone's rule "a hidden or frozen page is left alone" can only be
// tested on such a page. The pages live in their own browser context, which Playwright does not know and so does not attach to.
//
//   const raw = await launchRawChrome();                     // new headless (channel 'chromium'): a background tab is 'hidden'
//   const ctx = await raw.newContext();
//   const g = createGuard({ origin: url });                  // console errors, page errors, requests and CSP violations count
//   const a = await ctx.newPage(`${url}/tests/harness/sw-page.html?id=A`, { guard: g });   // resolves once it has loaded
//   (newPage also takes `initScript`, a source that runs in every document of the tab before the page's own scripts)
//   await a.evaluate('window.__sw.register("/sw.js")');      // an expression; promises are awaited; the value comes back by value
//   const b = await ctx.newPage(...);                        // a new tab in front: `a` is hidden now
//   await a.freeze();  await a.resume();                     // Page.setWebLifecycleState (a frozen page can't answer evaluate)
//   g.assertClean();                                         // at the end, as the guard's afterEach does
//   await raw.close();                                       // always, in a finally
//
// The context's service workers can be watched too: `await ctx.watchWorkers(g)` feeds their console errors, exceptions and
// requests to `g`, the way Playwright's guard feeds them for its own contexts.
//
//   await ctx.watchWorkers(g);                               // before the page that registers a worker
//
// Every call has a timeout (a stalled start fails at once and says which step stalled), and the browser is closed by Playwright
// if the worker dies.

import { chromium } from '@playwright/test';
import net from 'node:net';
import { VIOLATION_REPORTER_SOURCE } from './guard.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `promise`, or an error that names what stalled when it has not settled in `ms` (a stall then fails at once, not at the test's own timeout). */
export function within(ms, label, promise) {
  let timer;
  const stalled = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} did not finish in ${ms / 1000} s`)), ms);
  });
  return Promise.race([promise, stalled]).finally(() => clearTimeout(timer));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** A DevTools websocket with request/response matching and event listeners (flat sessions). */
async function connect(url, openTimeoutMs = 10_000) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`DevTools connection did not open in ${openTimeoutMs / 1000} s`));
    }, openTimeoutMs);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('DevTools connection failed')); }, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const handlers = new Set();
  ws.addEventListener('message', (message) => {
    const data = JSON.parse(message.data);
    if (data.id !== undefined && pending.has(data.id)) {
      const { resolve, reject, method } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(`${method}: ${data.error.message}`));
      else resolve(data.result ?? {});
    } else if (data.method) {
      for (const h of handlers) h(data);
    }
  });
  return {
    send(method, params = {}, sessionId, timeoutMs = 15_000) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method}: no answer in ${timeoutMs / 1000} s`));
        }, timeoutMs);
        pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); }, method });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
    on(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    close: () => ws.close(),
  };
}

/** The text of a console API call: its arguments, as the page logged them. */
function consoleText(args = []) {
  return args.map((a) => (a.value !== undefined ? String(a.value) : (a.description ?? a.type ?? ''))).join(' ');
}

function makePage(conn, sessionId, targetId) {
  const listeners = { console: [], pageerror: [], request: [] };
  const emit = (name, value) => listeners[name].forEach((fn) => fn(value));
  conn.on((event) => {
    if (event.sessionId !== sessionId) return;
    const p = event.params;
    if (event.method === 'Runtime.consoleAPICalled') emit('console', { type: p.type === 'warning' ? 'warning' : p.type, text: consoleText(p.args) });
    else if (event.method === 'Runtime.exceptionThrown') emit('pageerror', p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    else if (event.method === 'Log.entryAdded') {
      // the browser's own messages (a failed resource load, a CSP block): Playwright shows them as console errors too
      if (p.entry.level === 'error') emit('console', { type: 'error', text: p.entry.text + (p.entry.url ? ` ${p.entry.url}` : '') });
    } else if (event.method === 'Network.requestWillBeSent') emit('request', p.request.url);
  });
  const send = (method, params, timeoutMs) => conn.send(method, params, sessionId, timeoutMs);

  const page = {
    targetId,
    send,
    on: (name, fn) => listeners[name].push(fn),
    /** Evaluate an expression in the page and return its value (promises are awaited). Throws on an exception in the page. */
    async evaluate(expression, timeoutMs) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, timeoutMs);
      if (r.exceptionDetails) throw new Error(`evaluate failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    },
    async navigate(url) {
      await send('Page.navigate', { url });
      await page.loaded();
    },
    async reload() {
      await send('Page.reload');
      await page.loaded();
    },
    /** Wait until the document is complete, and window.__sw (the harness page) exists, if the page is one. */
    async loaded(timeoutMs = 15_000) {
      const end = Date.now() + timeoutMs;
      for (;;) {
        try {
          if ((await page.evaluate('document.readyState', 2000)) === 'complete') return;
        } catch {
          // the old document is going away, or the new one has no context yet
        }
        if (Date.now() > end) throw new Error('the page did not load');
        await sleep(50);
      }
    },
    freeze: () => send('Page.setWebLifecycleState', { state: 'frozen' }),
    resume: () => send('Page.setWebLifecycleState', { state: 'active' }),
    bringToFront: () => send('Page.bringToFront'),
  };
  return page;
}

/**
 * Feed a guard (createGuard in guard.js) from a raw page: console errors (the browser's own included), page errors, requests
 * and, through the guard's init script, CSP violations. newPage({ guard }) does it before the first navigation.
 */
function attachGuard(page, g) {
  page.on('console', ({ type, text }) => g.reportConsole(type, text));
  page.on('pageerror', (text) => g.reportPageError(text));
  page.on('request', (url) => g.reportRequest(url));
}

/** Launch Chromium (new headless, so a background tab is hidden) with a DevTools port, and connect to it. */
export async function launchRawChrome({ channel = 'chromium' } = {}) {
  let browser;
  let port;
  for (let attempt = 0; !browser; attempt++) {
    port = await freePort();
    try {
      browser = await chromium.launch({ channel, args: [`--remote-debugging-port=${port}`], timeout: 30_000 });
    } catch (err) {
      if (attempt >= 2 || /Timeout \d+ms exceeded/.test(String(err.message))) throw err; // else the port was taken between the check and the launch: try another
    }
  }
  let browserWsUrl;
  const portEnd = Date.now() + 20_000;
  while (!browserWsUrl && Date.now() < portEnd) {
    try {
      browserWsUrl = (await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) })).json()).webSocketDebuggerUrl;
    } catch {
      await sleep(100); // not listening yet, or the answer stalled: try again until the deadline
    }
  }
  if (!browserWsUrl) {
    await browser.close();
    throw new Error('the browser did not open its DevTools port in 20 s');
  }
  let conn;
  try {
    conn = await connect(browserWsUrl);
  } catch (err) {
    await browser.close();
    throw err;
  }

  return {
    browser,
    port,
    /** A browser context Playwright knows nothing about (it detaches from its targets), so nothing is emulated in its pages. */
    async newContext() {
      const { browserContextId } = await conn.send('Target.createBrowserContext', { disposeOnDetach: true });
      return {
        /**
         * Feed the context's service workers to a guard: their console errors, exceptions and requests. A worker starts paused
         * (waitForDebuggerOnStart) and is let go once it is wired, so the error of its first evaluation is not missed. Call it
         * before the page that registers the worker. Only this browser's service workers are attached (the filter), only those
         * of this context are fed, and any other that appears is resumed untouched.
         */
        async watchWorkers(guard) {
          conn.on((event) => {
            if (event.method !== 'Target.attachedToTarget') return;
            const { sessionId, targetInfo, waitingForDebugger } = event.params;
            const resume = () => conn.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
            if (targetInfo.type !== 'service_worker' || targetInfo.browserContextId !== browserContextId) {
              if (waitingForDebugger) resume();
              return;
            }
            const worker = makePage(conn, sessionId, targetInfo.targetId);
            attachGuard(worker, guard);
            Promise.all([worker.send('Runtime.enable'), worker.send('Log.enable'), worker.send('Network.enable')]).then(
              () => (waitingForDebugger ? resume() : undefined),
              () => resume(), // the worker is gone already
            );
          });
          await conn.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'service_worker', exclude: false }, { exclude: true }] });
        },
        /**
         * Open a page in a new tab in front; resolves when it has loaded. A new tab hides the one before it. `guard` is fed from the start.
         * `initScript` (source text) runs in every document of the tab before the page's scripts, a reload's too.
         */
        async newPage(url, { guard, initScript } = {}) {
          const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank', browserContextId });
          const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
          const page = makePage(conn, sessionId, targetId);
          await Promise.all([conn.send('Page.enable', {}, sessionId), conn.send('Runtime.enable', {}, sessionId), conn.send('Log.enable', {}, sessionId), conn.send('Network.enable', {}, sessionId)]);
          await conn.send('Page.addScriptToEvaluateOnNewDocument', { source: VIOLATION_REPORTER_SOURCE }, sessionId);
          if (initScript) await conn.send('Page.addScriptToEvaluateOnNewDocument', { source: initScript }, sessionId);
          if (guard) attachGuard(page, guard);
          await page.navigate(url);
          return page;
        },
      };
    },
    async close() {
      try {
        conn.close();
      } finally {
        await within(20_000, 'closing Chromium', browser.close()); // Playwright kills a browser that outlives the worker
      }
    },
  };
}
