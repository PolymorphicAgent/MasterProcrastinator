// The version choice's boot script (roadmap section 3; v1.3.9, the switch-over; D26). A plain script (not a module), the first element of the page's
// <head> after the meta tags: it runs before the module, the stylesheets and the fallback, so a browser that chose classic is sent to /v1/ before the new
// app loads anything or writes anything.
//
// The rule: unless the load is a `?v2` load (a parameter named `v2`, any value: "Try the new version" in classic and the /v1/ page's link), a browser whose
// `mp.classic` is exactly '1' ("Always open classic" in Settings > About, or "Stay on 1.1" in the classic version) goes to the classic version with
// `location.replace('v1/')`: relative (B17), `replace` so Back never returns to a bouncing page, no query and no hash carried. The leaving marker
// (`data-mp-leaving` on <html>) is set first; the module's boot reads it and does nothing (src/main.js, `start()`). A `?v2` load stays where it is, and the
// address keeps `?v2`, so a reload of it stays in the new app too.
//
// It reads one key with one `getItem` and nothing else: no other key, no write, no element, no `innerHTML`, no timer, no log, and no name added to the
// page (the IIFE). A throwing `getItem` (storage blocked) means no navigation. core-greps.test.js allows exactly this file to name `localStorage`, and
// only for `getItem('mp.classic')`.
//
// Later additions (roadmap 7, v1.7.1 and v1.7.2): "online only", a watchdog, the retire listener and a `sessionStorage` guard.
(function () {
  try {
    if (new URLSearchParams(location.search).has('v2')) return;
    if (localStorage.getItem('mp.classic') !== '1') return;
    document.documentElement.setAttribute('data-mp-leaving', '');
    location.replace('v1/');
  } catch {}
})();
