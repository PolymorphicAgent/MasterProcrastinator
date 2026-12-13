// The harness page of the sw tests (tests/e2e/sw/). Plain script, no module, no inline handler (the classic CSP).
//
// Everything the tests read is on window.__sw (a plain object, copied out by page.evaluate):
//   id, loadId     the page's name (?id=) and a fresh id per document, so a reload or a navigation is visible as a new loadId
//   supported      whether 'serviceWorker' is in navigator
//   controlledAtLoad / controlled()   whether a worker controlled the document when it loaded / controls it now
//   retires        every {type: 'mp-retire'} message received, with Date.now() and document.visibilityState at that moment
//   events         every visibilitychange, freeze and resume (and the load), with Date.now() and document.visibilityState
//   answered       how many times it answered mp-retire-handled
// Query options: ?answer=1 answers every mp-retire with mp-retire-handled (like the app that has booted will, v1.7.2);
// ?dialog=1 opens a <dialog> with showModal() once the document is ready.
// Helpers (async): register(url), update() (true, false, or 'rejected: <why>'), makeCaches(names), cacheNames(), registrations(), probe(url).
// recordOf(loadId) (sync) is the {retires, events} of a document of this tab, the current one or an earlier one: every load
// keeps its record in sessionStorage as it goes, so a test that was slow to ask can still read what a page saw before the
// tombstone navigated it (the new document has a new window.__sw). null when that load left none.
(function () {
  'use strict';
  var params = new URLSearchParams(location.search);
  var sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
  var rec = {
    id: params.get('id'),
    loadId: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2),
    supported: sw !== null,
    controlledAtLoad: sw !== null && sw.controller !== null,
    retires: [],
    events: [],
    answered: 0,
    controlled: function () { return sw !== null && sw.controller !== null; },
  };
  window.__sw = rec;

  // The records of this tab's loads (the last few), by loadId. Storage that throws (blocked, full) just means no earlier records.
  var STORE = 'mp.sw.records';
  function save() {
    try {
      var all = JSON.parse(sessionStorage.getItem(STORE) || '{}');
      all[rec.loadId] = { retires: rec.retires, events: rec.events };
      var ids = Object.keys(all);
      while (ids.length > 10) delete all[ids.shift()];
      sessionStorage.setItem(STORE, JSON.stringify(all));
    } catch (err) {}
  }
  rec.recordOf = function (loadId) {
    if (loadId === rec.loadId) return { retires: rec.retires, events: rec.events };
    try {
      return JSON.parse(sessionStorage.getItem(STORE) || '{}')[loadId] || null;
    } catch (err) {
      return null;
    }
  };

  function note(type) {
    rec.events.push({ type: type, at: Date.now(), visibility: document.visibilityState });
    save();
  }
  note('load');
  document.addEventListener('visibilitychange', function () { note('visibilitychange'); });
  document.addEventListener('freeze', function () { note('freeze'); });
  document.addEventListener('resume', function () { note('resume'); });

  if (sw !== null) {
    // Set now, while the script runs: a worker's messages to a page are queued until a handler is set.
    sw.onmessage = function (event) {
      var data = event.data;
      if (!data || data.type !== 'mp-retire') return;
      rec.retires.push({ at: Date.now(), visibility: document.visibilityState });
      save();
      if (params.get('answer') === '1') {
        var target = event.source && event.source.postMessage ? event.source : sw.controller;
        if (target) {
          target.postMessage({ type: 'mp-retire-handled' });
          rec.answered++;
        }
      }
    };
  }

  document.addEventListener('DOMContentLoaded', function () {
    var status = document.getElementById('status');
    status.textContent = 'page ' + rec.id + ' ' + rec.loadId;
    if (params.get('dialog') === '1') {
      document.getElementById('dlg').showModal();
      document.getElementById('dlgClose').addEventListener('click', function () { document.getElementById('dlg').close(); });
    }
  });

  rec.register = function (url) {
    return sw.register(url || '/sw.js').then(function (registration) {
      var worker = registration.installing || registration.waiting || registration.active;
      if (worker && worker.state === 'activated') return true;
      return new Promise(function (resolve) {
        if (!worker) return resolve(false);
        worker.addEventListener('statechange', function () {
          if (worker.state === 'activated') resolve(true);
          else if (worker.state === 'redundant') resolve(false);
        });
      });
    });
  };
  // true when the update check went through; false when there is no registration; the error's text when update() rejects. Firefox
  // rejects it once the new worker (the tombstone) has already unregistered itself before the update job could settle.
  rec.update = function () {
    return sw.getRegistration().then(function (registration) {
      if (!registration) return false;
      return registration.update().then(function () { return true; }, function (err) { return 'rejected: ' + err.message; });
    });
  };
  rec.makeCaches = function (names) {
    return Promise.all(names.map(function (name) {
      return caches.open(name).then(function (cache) { return cache.put('/cached-' + name, new Response('x')); });
    })).then(function () { return caches.keys(); });
  };
  rec.cacheNames = function () { return caches.keys(); };
  rec.registrations = function () {
    return sw.getRegistrations().then(function (list) { return list.length; });
  };
  // How long a same-origin request takes from this page (a controlled page's requests must not wait on a worker's activation).
  rec.probe = function (url) {
    var start = performance.now();
    return fetch(url, { cache: 'no-store' }).then(function (response) {
      return response.text().then(function () { return { status: response.status, ms: performance.now() - start }; });
    });
  };
})();
