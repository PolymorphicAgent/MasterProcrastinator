// Master Procrastinator: the service worker (v1.7.1). It keeps one whole, checked build of the app's own files, so the app opens
// without a connection, and it serves that build until a newer one is taken. A classic script.
//
// Hand-written but for the block between the two marker lines, which tools/stamp.mjs writes (server/lib/swblock.mjs is its
// format). No importScripts, no storage but caches, no clients.claim(), no log, no timer, and nothing is cached at run time.
'use strict';

// <mp-precache>
var PRECACHE = null;
// </mp-precache>

// A hash of the headers the server sends the app (server/lib/headers.mjs). The kept page keeps the headers of its install and
// `build` covers no server file, so a changed policy changes this line, which changes `build`, which reaches every browser.
// tests/unit/sw.test.js fails until it is updated.
var HEADERS = '4c1f96d63cb2e3a8';

// The channel on which a new worker says it is active, to every tab, controlled or not.
var CHANNEL = 'mp-update';

// The headers kept with a file. Content-Encoding and Content-Length are not true of the stored bytes, and a Report-Only policy
// is never kept: CSP_MODE and the edge's settings are not in `build`, so it would outlast its cause.
var KEPT_HEADERS = ['Content-Type', 'Content-Security-Policy', 'X-Content-Type-Options', 'Referrer-Policy', 'Cross-Origin-Opener-Policy', 'Permissions-Policy'];

// Cloudflare's Web Analytics beacon, which the edge injects into HTML, in its three spellings (server/lib/swblock.mjs has the
// same; the unit test compares them).
var BEACON = String.raw`<script\b[^>]*\ssrc=(["'])https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js[^"']*\1[^>]*>\s*<\/script>`;
var BEACON_FORMS = [BEACON, BEACON + '\\r?\\n', '\\r?\\n' + BEACON];

// True once a page asked this worker to take over: an older tab reloads only for a build somebody asked for.
var asked = false;

// The paths of the block's list, made at the first request.
var paths = null;

function hex(buffer) {
  return Array.prototype.map.call(new Uint8Array(buffer), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
}

function digest(bytes) {
  return self.crypto.subtle.digest('SHA-256', bytes).then(hex);
}

function at(url) {
  return new URL(url, self.location.href).href;
}

// The form of `bytes` without the beacon whose hash is `want`, or null. What is stored is then byte for byte the stamped file.
function withoutBeacon(bytes, want) {
  // Not latin1: in a browser that is windows-1252 and changes bytes. A file that isn't UTF-8 rejects.
  var text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  return BEACON_FORMS.reduce(function (done, form) {
    return done.then(function (found) {
      if (found) return found;
      var out = new TextEncoder().encode(text.replace(new RegExp(form, 'g'), ''));
      return digest(out).then(function (got) { return got === want ? out : null; });
    });
  }, Promise.resolve(null));
}

// The bytes to keep for `entry`: what was delivered, if its hash is the list's; for index.html alone, also what is left of it
// without the beacon. Anything else rejects.
function checked(entry, bytes) {
  return digest(bytes).then(function (got) {
    if (got === entry.sha256) return bytes;
    var bad = new Error('a file of the build does not match its hash');
    if (entry.url !== 'index.html') throw bad;
    return withoutBeacon(bytes, entry.sha256).then(function (found) {
      if (!found) throw bad;
      return found;
    });
  });
}

function download(entry) {
  // The query keeps the request from any cache on the way; the block's own build, so an edge can't answer with another one.
  return fetch(at(entry.url) + '?b=' + PRECACHE.build, { cache: 'reload', credentials: 'omit', redirect: 'error' }).then(function (response) {
    if (!response.ok || response.type !== 'basic') throw new Error('a file of the build was not delivered');
    var headers = new Headers();
    KEPT_HEADERS.forEach(function (name) {
      var value = response.headers.get(name);
      if (value !== null) headers.set(name, value);
    });
    // The page is kept only with an enforced policy, or the policy would be off for as long as the page is kept.
    if (entry.url === 'index.html' && !headers.has('Content-Security-Policy')) throw new Error('the page came without its policy');
    return response.arrayBuffer().then(function (buffer) {
      return checked(entry, new Uint8Array(buffer));
    }).then(function (bytes) {
      return { url: entry.url, bytes: bytes, headers: headers };
    });
  });
}

// Everything is fetched and checked in memory before anything is stored. A failed install never empties a cache it did not
// make: after a rollback the name can be the active worker's own.
function install() {
  if (!PRECACHE) return Promise.reject(new Error('this sw.js was never stamped'));
  var name = PRECACHE.cache;
  return Promise.all(PRECACHE.files.map(download)).then(function (files) {
    return self.caches.has(name).then(function (had) {
      return self.caches.open(name).then(function (cache) {
        return Promise.allSettled(files.map(function (file) {
          return Promise.resolve().then(function () {
            return cache.put(at(file.url), new Response(file.bytes, { status: 200, headers: file.headers }));
          });
        })).then(function (results) {
          var failed = results.find(function (r) { return r.status === 'rejected'; });
          if (!failed) return undefined;
          if (had) throw failed.reason;
          return self.caches.delete(name).then(function () { throw failed.reason; });
        });
      });
    });
  });
}

// Every other mp- cache goes, unless a newer worker is installing or waiting: one of them could be its own, and the next
// activation clears it.
function clearOld() {
  return self.caches.keys().then(function (names) {
    if (self.registration.installing || self.registration.waiting) return undefined;
    var old = names.filter(function (name) { return name.indexOf('mp-') === 0 && name !== PRECACHE.cache; });
    return Promise.all(old.map(function (name) { return self.caches.delete(name); }));
  });
}

function announce() {
  if (typeof BroadcastChannel !== 'function') return;
  var channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ type: 'mp-activated', build: PRECACHE.build, asked: asked });
  channel.close();
}

self.addEventListener('install', function (event) {
  event.waitUntil(install());
});

self.addEventListener('activate', function (event) {
  if (!PRECACHE) return;
  // A cache that can't be deleted now is deleted at a later activation; the tabs are told either way.
  event.waitUntil(clearOld().catch(function () {}).then(announce));
});

self.addEventListener('message', function (event) {
  var data = event.data;
  if (!data) return;
  if (data.type === 'mp-skip-waiting') {
    // Frozen: v1.7.2's src/boot/classic.js posts it.
    asked = true;
    event.waitUntil(self.skipWaiting());
  } else if (data.type === 'mp-build' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ type: 'mp-build', build: PRECACHE ? PRECACHE.build : null });
  }
});

// A request left alone gets no respondWith: the browser does what it would without a worker.
self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (!PRECACHE || request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  var path = url.pathname;
  // Network only: the version check, the worker itself, the API and classic.
  if (path === '/version.json' || path === '/sw.js' || path === '/v1' || path.indexOf('/v1/') === 0 || path.indexOf('/api/') === 0) return;
  if (request.mode === 'navigate') {
    if (path === '/') path = '/index.html';
  } else if (url.search !== '') {
    return;
  }
  if (!paths) paths = new Set(PRECACHE.files.map(function (file) { return new URL(file.url, self.location.href).pathname; }));
  if (!paths.has(path)) return;
  // caches.match and not caches.open: after a retire nothing may make the cache again.
  event.respondWith(self.caches.match(url.origin + path, { cacheName: PRECACHE.cache }).catch(function () {}).then(function (hit) {
    return hit || fetch(request);
  }));
});
