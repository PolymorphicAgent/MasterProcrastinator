// The built-in tombstone: the service worker the server answers at /sw.js when the site has no sw.js file (roadmap §7 v1.1.5
// and §2.9, brief item 8). No side effects when imported.
//
// FROZEN. A rollback (§2.9) deploys an older checkpoint commit exactly as it is, so the copy of this worker inside every
// checkpoint commit from CP-1 on can never be fixed once it has shipped. Its protocol is read by the app (v1.7.2's retire
// listener in src/boot/classic.js): the message types below, the 10 s deadline, the /v1/ exclusion and "never claims" must
// not change. tests/unit/tombstone.test.js runs this source in a vm context and covers every branch; tests/e2e/sw/ runs it in
// real browsers.
//
// The source is a constant string (not a function) so that a dev fault mode (v1.7.2) can serve it in place of a real sw.js
// without starting anything. Plain ES2017, no backticks, no dollar-brace and no backslash inside it: it sits in a template
// literal here, and it must stay byte-for-byte what is written below.

export const TOMBSTONE_JS = `// Master Procrastinator: the retiring service worker (the tombstone).
// Served by mp-server at /sw.js when the site has no sw.js file. Installed workers update to it and unregister themselves.
'use strict';

var RETIRE = 'mp-retire';
var HANDLED = 'mp-retire-handled';
var WAIT_MS = 10000;

// Ids of the clients that answered mp-retire-handled: the running app reloads itself, so they are left alone.
var answered = new Set();

// Run one step on its own: whatever it throws or rejects with, the steps after it still run.
function attempt(step) {
  try {
    return Promise.resolve(step()).then(function () {}, function () {});
  } catch (err) {
    return Promise.resolve();
  }
}

// The window clients this worker controls (never includeUncontrolled: a page it never controlled is never touched).
function windowClients() {
  try {
    return Promise.resolve(self.clients.matchAll({ type: 'window' })).then(
      function (list) { return list || []; },
      function () { return []; }
    );
  } catch (err) {
    return Promise.resolve([]);
  }
}

// The path of a client's URL; null when it is not a URL we can read (such a client is left alone).
function pathOf(client) {
  try {
    return new URL(client.url).pathname;
  } catch (err) {
    return null;
  }
}

// /v1/ pages are network-only and may be in the middle of a save: never messaged, never navigated.
function outsideV1(client) {
  var path = pathOf(client);
  return path !== null && path.indexOf('/v1/') !== 0;
}

function deleteCaches() {
  return self.caches.keys().then(function (names) {
    return Promise.all(names.map(function (name) {
      return attempt(function () { return self.caches.delete(name); });
    }));
  });
}

function tellClients() {
  return windowClients().then(function (list) {
    list.filter(outsideV1).forEach(function (client) {
      try {
        client.postMessage({ type: RETIRE });
      } catch (err) {}
    });
  });
}

// After the wait: only a visible page that has not answered (an app that failed to boot, in front of the user) is navigated.
// A hidden or frozen page is left alone: it gets mp-retire when it resumes, and a manual reload reaches the server.
function navigateStragglers() {
  return windowClients().then(function (list) {
    return Promise.all(list.map(function (client) {
      if (answered.has(client.id) || !outsideV1(client) || client.visibilityState !== 'visible') return Promise.resolve();
      // Its own URL without the fragment: navigating to the same URL with a fragment, even an empty one (/x#), is a
      // same-document fragment navigation that reloads nothing, so a page stuck at /#x would stay stuck.
      return attempt(function () { return client.navigate(client.url.split('#')[0]); });
    }));
  });
}

function retire() {
  return attempt(deleteCaches)
    .then(function () { return attempt(function () { return self.registration.unregister(); }); })
    .then(function () { return attempt(tellClients); })
    .then(function () { return new Promise(function (resolve) { setTimeout(resolve, WAIT_MS); }); })
    .then(function () { return attempt(navigateStragglers); });
}

// Exactly three listeners, all added when the script first runs. No fetch listener: a worker without one is skipped by
// requests, so a controlled page's requests never wait on this activation (it lasts about 10 s).
self.addEventListener('install', function () {
  attempt(function () { return self.skipWaiting(); });
});

// No clients.claim(): pages the old worker controlled become this worker's clients by themselves, and a page it never
// controlled is never touched.
self.addEventListener('activate', function (event) {
  event.waitUntil(retire());
});

self.addEventListener('message', function (event) {
  var data = event.data;
  if (data && data.type === HANDLED && event.source && event.source.id) answered.add(event.source.id);
});
`;
