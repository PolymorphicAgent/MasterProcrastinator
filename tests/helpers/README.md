# Test helpers

How to write a spec against classic without reading the helpers' code. The rules come from roadmap §6.

## Running things

| Command | What it runs |
|---|---|
| `npm test` | unit, server, then e2e |
| `npm run test:unit` | `node --test "tests/unit/**/*.test.js"` (no browser, no server) |
| `npm run test:server` | `node --test "tests/server/**/*.test.js"` (real `mp-server` processes on free ports) |
| `npm run test:e2e` | Playwright, all projects, then the `@timing` pass (see below). Extra arguments go through, except a worker count (`--workers`, `-j`), which exits 2 (use `MP_WORKERS`): `npm run test:e2e -- tests/e2e/classic/smoke.spec.js --project=desktop --output=C:/tmp/my-run` |
| `npm run test:matrix` | the `@matrix` screenshot tests only (desktop, tablet and mobile): 1560 PNGs in `test-results-matrix/` for the look review; `npm test` never runs it (below, and "The new app's pages") |
| `npx playwright test <files> [--project=...] [--output=<dir>]` | the same without the timing pass: use this for your own spec |
| `npm run serve` | `mp-server --dev` on port 8080, for looking at the app by hand |

- **The timing pass alone** is `MP_E2E_PASS=timing npx playwright test [<files>] --output=<dir>` (the config makes it one worker; PowerShell:
  `$env:MP_E2E_PASS='timing'`). `node tests/run-e2e.mjs` (`npm run test:e2e`) ignores that variable, because it sets and clears it itself,
  and runs both passes, the normal one first; when that fails it does not start the timing pass, so run the timing pass alone as above.
- **Ports.** The config picks one free port per run (or uses `MP_PORT`) and starts `mp-server --dev` on it. It never
  reuses a running server. Never bind 8080, 8090 or 8191 from a test. Specs use relative URLs (`baseURL` is set), never a
  port.
- **Several runs at once** (several worktrees, or several spec authors): give each its own `--output=<dir>`. The reporter
  is `list`, so no HTML report gets overwritten. Concurrent runs also share the machine's workers (see Load).
- **Load.** The worker count is `MP_WORKERS` (a positive integer, else the config throws); unset, half the logical CPUs, at least 1. The timing pass is always one worker. Don't add `--workers` or `-j` (`run-e2e.mjs` refuses them, exit 2): set `MP_WORKERS=4` (Git Bash), `$env:MP_WORKERS=4` (PowerShell; it lasts for the session, `Remove-Item Env:MP_WORKERS` ends it) or `set "MP_WORKERS=4"` (cmd.exe; with the quotes, so no trailing space is stored). A new machine sizes it first (`docs/agents/new-machine.md`). Concurrent runs share the machine: the sum of their `MP_WORKERS` stays within its budget. `tests/helpers/workers.js` (`workersFor({ env, cpus })`, `checkE2eArgs(args)`) does it, tested by `tests/unit/workers.test.js`.
- A global setup checks the `X-MP-Root` header of the server against this worktree and stops the run with a clear message
  when another tree answers.

## Projects, and how a spec opts in

| Project | Browser setup | Runs |
|---|---|---|
| `desktop` | 1440x900 | every spec outside `tests/e2e/sw/` |
| `tablet` | 1024x768 | every spec outside `tests/e2e/sw/` |
| `mobile` | 390x844, touch, mobile emulation (CDP touch from `helpers/touch.js`, v1.3.5) | every spec outside `tests/e2e/sw/` |
| `forcedark` | the full `chromium` channel with `--enable-features=WebContentsForceDark`, under the default light preference (forced dark acts only there) | specs tagged `@forcedark` |
| `nowebgl` | `--disable-3d-apis`: `canvas.getContext('webgl')` returns `null` | specs tagged `@nowebgl` |
| `sw` | Desktop Chrome 1440x900 with `serviceWorkers: 'allow'` (v1.1.5) | only `tests/e2e/sw/`, every test tagged `@timing` |
| `firefox` | Desktop Firefox, 1440x900 (v1.1.1) | tests tagged `@smoke` |
| `webkit` | Desktop Safari (WebKit), 1440x900 (v1.1.1) | tests tagged `@smoke` |

`firefox` and `webkit` also run the `@smoke` cases of `tests/e2e/sw/` (the tombstone's main case). Every other project ignores `tests/e2e/sw/` except `sw`, and `sw` runs nothing else. Service workers are blocked in every project but `sw` and in files under `tests/e2e/sw/` that call `test.use({ serviceWorkers: 'allow' })`.

Tags are **additive**: a test tagged `@nowebgl` runs in desktop, tablet and mobile as well as in nowebgl. A test that
makes sense in one project only skips itself elsewhere:

```js
test('without WebGL the particle controls say so', { tag: '@nowebgl' }, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'nowebgl', 'only meaningful without WebGL');
  ...
});
```

**`@smoke`** is the small set that must hold in every engine: classic loads under the CSP without a violation or an error, the
Settings and item dialogs open and close (Esc and their close buttons: Settings' X, the item dialog's X and Cancel; none of these
submits a dialog form: the X buttons are `type="button"` and Cancel's click handler calls `preventDefault()` and then `close()`),
a real `<form method="dialog">` submit button closes its dialog with its value (the one test that builds such a form, with DOM
calls on classic's page, so that `form-action 'none'` is exercised in every engine), a task added through the dialog
survives a reload, an image attachment's thumbnail shows (a `blob:` URL under `img-src`), the vendored fonts load, and the guard
and the blocked-network load work. Tags are additive, so it runs in `desktop`, `tablet` and `mobile` too (and in `nowebgl` when
also tagged `@nowebgl`, as the blocked-network test is), as well as in `firefox` and `webkit`. Headless
Firefox and WebKit may have no WebGL; since B5 that is a normal load. A check that cannot run in an engine for a reason
outside our code is handled in one of two ways, and either way it gets an entry under "Untestable here" in the version's progress
file:

- skip it in that project with its reason: `test.skip(testInfo.project.name === 'webkit', '...')`;
- or run a reduced check there and add an annotation: `testInfo.annotations.push({ type: 'untestable', description: '...' })`.
  The WebKit thumbnail test in `smoke-engines.spec.js` does this (WebKit on Windows cannot store a Blob in IndexedDB, so it
  checks a `blob:` image under `img-src` instead of classic's own thumbnail path), and so does `blocked-network.spec.js`: it
  probes WebGL on its own scratch canvas and requires a renderer and drawn pixels wherever the probe succeeds, and accepts a
  missing renderer only in an engine whose probe also fails (firefox, webkit), with the annotation.

Run one engine with `npx playwright test --project=firefox --output=<dir>`.

Tag a whole group with `test.describe('...', { tag: '@forcedark' }, () => { ... })`. Tags go through the `tag` option (or
`@forcedark` at the end of the title); the project filters match against the full title.

**Timing-sensitive tests** (the `sw` project's tests, the no-movement test and `perf.spec.js`'s render of 500 items; the touch tests of `pointer-drag.spec.js` run in the `mobile` project and step their frames with `page.clock`, so they are not `@timing`) get the tag `@timing`. The normal
pass skips them, and `npm run test:e2e` then runs them alone, on one worker, in a second pass. `@timing` combines with the
other tags (`{ tag: ['@timing', '@forcedark'] }`). To run only them yourself: set `MP_E2E_PASS=timing`.

The WebGL in the three normal projects is software WebGL (`--enable-unsafe-swiftshader`), so the particle background works
in headless Chromium. In `nowebgl` classic has no renderer (`renderer === null`): since v1.1.1 (B5) `js/globals.js` probes for
WebGL on a scratch canvas before it asks three.js for a renderer, so three.js never logs its `THREE.WebGLRenderer: ...`
errors, and `particles.js` does nothing that needs a renderer. A load without WebGL is a normal load: no console output, no
page error, no allowance, the particle controls work as settings and there is no background. `bugs-b05.spec.js` covers it,
including the check that the stored keys and values of a load (a known user's, and a first visit's) are the same in every
project, and a load where the probe succeeds and the renderer then fails (an init script makes every WebGL context after the
probe `null`): classic carries on without the background. That one test has an allowance, for three.js's own console error,
scoped to it by title; nothing else in the spec has one.

**Clicking classic on the mobile project (B26, fixed in v1.1.4).** Classic fits the 390 px screen, so every spec clicks for real
(`locator.click()`) in every project, and no spec dispatches a click: a click that Playwright refuses ("intercepts pointer
events", "not visible") is a layout bug to fix in the page, not a click to dispatch. A control that is inert on purpose (the
`loading` class makes the list's controls inert until `state.loaded`, as `sync-load` tests) is clicked with
`page.evaluate(() => el.click())`, with a comment that says so. The theme tiles are inside Settings, so a test opens Settings
(`#settingsBtn`) before it clicks one. `layout-widths.spec.js` measures the layout at 390, 360, 320, 768, 979 and 981 px
(`setViewportSize`; each test skips itself outside its project), and `bugs-b26.spec.js` taps the header buttons.

**Checking that no file was deleted.** `countFileDeletions(page)` in `tests/e2e/classic/file-deletes.js` wraps classic's
`deleteFileById` after the page has loaded and returns an async function that gives the ids it was called with so far.
`deleteTask` decides synchronously which files to delete, so reading it right after the click needs no fixed wait.

## The console guard (`guard.js`)

Call it once at the top of a spec file, or inside a `test.describe` to scope it:

```js
import { guard } from '../../helpers/guard.js';
guard();   // every test in the file fails on a console error, a page error, a CSP violation, or a request to another origin
```

It fails a test on:

- a console error (`console.error`, and the browser's own errors, such as a failed resource load);
- an uncaught page error;
- a request, or a WebSocket, to any origin but the page's own: the scheme, host and port of the project's `baseURL`. Since
  v1.1.1 no host is allowed (classic loads nothing from the network), so `https://cdn.jsdelivr.net/` and the Google Fonts hosts
  are problems like any other. Another port on 127.0.0.1, or `localhost` when the page is on `127.0.0.1`, is a foreign request.
  `data:`, `blob:` and `about:` are ignored;
- a `securitypolicyviolation` event in any frame or popup of the context (v1.1.1; every test runs under classic's CSP, so a
  blocked inline script, image or request is a failure). An init script (`context.addInitScript`) listens on `window` in every
  document and writes a `console.error` line with a fixed prefix; the guard turns it into a problem of kind `csp violation`
  with a text such as `CSP violation: script-src-elem blocked inline (document http://127.0.0.1:5000/, enforce, sample "...")`.
  The engine's own message about the same violation (its wording differs in Chromium, Firefox and WebKit) is a console error
  too, so a violation is usually **two** problems, and an allowance for it must match both texts and name both kinds (one regular
  expression with an alternative for each, and `kind: ['console.error', 'csp violation']`: see `bugs-b21.spec.js`). A popup made
  with `window.open(blob:)` can be created before the init script is in its first document (Chromium, Firefox), so only the
  engine's own message reports it; a link with
  `target=_blank` carries the event. `createGuard(...).attach(context)` starts the init script: `await handle.ready` before the
  first navigation (`guard()` does it in its hook).

Warnings and logs are not problems. Headless Chromium's GPU performance warning is allowed everywhere (`GLOBAL_ALLOW` in
`guard.js`, with its reason). **Do not edit `guard.js` to allow anything else.** Declare it in your spec, with its reason:

```js
// a CSP violation: two texts (the engine's, the guard's), so two alternatives and two kinds (this is bugs-b21.spec.js's allowance)
guard({ allow: [{
  match: /Executing inline script violates|CSP violation: script-src-elem blocked inline \(document blob[:,]/,
  kind: ['console.error', 'csp violation'],
  reason: 'B21: the fixture opens as a page (a blob: document) and the CSP blocks its inline script',
}] });

// only in one project (the message and the B-id here are made up):
guard({ allow: (testInfo) => (testInfo.project.name === 'nowebgl' ? [{ match: 'some message', reason: 'B99: only without WebGL' }] : []) });
```

- `match` is a substring (string) or a `RegExp`, tested against the message, the page error (`Name: message`) or the request
  URL, and only for the kinds the allowance is for. An allowance silences only what it matches, and every allowance needs a
  `reason` (its B-id).
- `kind` (optional) says which problems an allowance is for: one of `console.error`, `page error`, `request`,
  `csp violation`, or a list of them (`guard.js` exports them as `PROBLEM_KINDS`; an unknown kind throws when the guard is
  created). Without it an allowance is for console errors and page errors only, so a text meant for a console message can't
  silence a foreign request or a CSP violation. `GLOBAL_ALLOW`'s entries name their kind too.
- In the B21 example the first alternative is Chromium's own console message. It names no document, so it can't be narrowed, and
  the other engines word it differently. The second is the guard's line for the event, scoped to a `blob:` document: Chromium
  reports that document's `documentURI` as just `blob`, so the pattern accepts `blob:` and `blob,`. An inline-script violation on
  classic's own page (an `http:` document) is still a problem.
- A bug test that is a `test.fail()` fails on its assertion. If the page also logs the bug's console error, allow that
  message in the spec, so the failure comes from the assertion and not from the guard.
- A guard problem never turns a `test.fail()` whose body passed into a failure: the guard then attaches the problems as an
  annotation and logs them, and Playwright reports "Expected to fail, but passed", which is how a fixed bug must show.
  Everything else with a problem throws.
- **Tracing.** Playwright's trace recorder can report a `connect-src` violation for the revoked blob: URL of an image that failed to load (an SVG that
  isn't one). A spec that loads such images turns tracing off (`test.use({ trace: 'off' })`); it never allows the report. Two do: `untrusted-svg-error.spec.js` and, since v1.1.4 (item 25), `untrusted-broken-image.spec.js` (a stored PNG that doesn't decode: its `<img>` gets a `blob:` URL and fires `error`, which is the page's design). Without the recorder Chromium
  and Firefox report nothing (WebKit too, in the review; its Playwright build on Windows can't store the Blob the spec seeds), so such a spec also proves that nothing fetches the rasterizer's URL. The config's `trace: 'retain-on-failure'`
  records every test, which is why only a spec that turns it off is free of the report.
- **Deleting allowances.** The version that fixes a bug in one app deletes, in its fix commit, the allowances in `tests/e2e/`
  that cite only that B-id for that app, and narrows any that also cite another open bug. A whole-word search finds them:
  `grep -rnw B25 tests/e2e`. An allowance for a `/__dev/ref/` copy of an older commit names the ref in its reason (for example
  "B17, live1.0") and is kept. The guard's own tests (`tests/e2e/infra/guard.spec.js`, `tests/unit/guard.test.js`) and the
  examples in this README are not allowances. The review checks that every remaining hit is a kept one, because a leftover
  allowance can hide a regression.
- `guard.js` also exports `GLOBAL_ALLOW` (the allowances for every spec), `PROBLEM_KINDS` (the kinds an allowance's `kind` is chosen from),
  `VIOLATION_PREFIX`, `describeViolation(line)`, `originOf(url)` and `afterEachAction(...)`. They are the guard's own parts, used by `tests/unit/guard.test.js`; a spec needs only `guard` and
  `createGuard`.
- A second browser context (a second tab pair, multi-tab tests) is not covered by `guard()`. Use
  `createGuard({ allow, origin: baseURL }).attach(context)` and call `.assertClean()` yourself at the end. (Another page in the
  test's own context is covered, WebSockets included.)
- **A test's own fixture server (v1.1.5).** `allowOriginForTest(testInfo, origin)` lets requests to one more origin through (the
  `swServer` fixture's server, which is not the project's `baseURL`). It is an origin, not a text allowance: it returns a
  function that ends the registration, it is read at request time, and it ends with the test. `originsForTest(testInfo)` lists
  the origins registered. `createGuard({ allowedOrigins })` takes a function that returns them, `handle.reportConsole(type, text)`
  feeds the guard a message from a page Playwright does not drive, and `VIOLATION_REPORTER_SOURCE` is the init script that
  reports a `securitypolicyviolation` in such a page (`rawchrome.js` uses all three). Nothing else is allowed this way.
- Every spec must call `guard()` at its top level or in every top-level `test.describe`, and a spec that opens its own context
  (`newContext`, `browser.newPage`, `launch`, `launchPersistentContext`) must call `createGuard(`:
  `tests/unit/specs-guard.test.js` fails otherwise. `tests/e2e/infra/guard.spec.js` tests the guard itself and attaches its own.

## Seeding and reading storage (`seed.js`)

```js
import { seed, readLocal, readFiles } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';

await seed(page, {
  local: {
    'hw.tasks': [ /* task objects */ ],              // non-strings are JSON.stringify'd; null or undefined skips the key
    noFirstVisit: 'true',                            // classic stores the string "true"
    lastLoadedVersion: classicVersion(),                 // classic's VERSION object, as JSON (classic-version.js; the literal would go stale)
  },
  files: [{ id: 'f_1', name: 'a.txt', type: 'text/plain', text: 'hello' }],   // or base64 / bytes / dataURL
});
await page.goto(CLASSIC_URL);                        // classic boots on the seeded data
```

- Without `noFirstVisit` the first-visit About dialog opens; without `lastLoadedVersion` (but with `noFirstVisit`) the version notes open once and the
  version is recorded (B4 is fixed since v1.1.4: classic used to throw at start-up). That is the legacy-user case from CLAUDE.md (a fixture of its own).
  `version-notes-support.js` (`tests/e2e/classic/`) no longer stubs the notes (v1.1.6 ships `version-readmes/1.1.md`): `watchVersionNotes(page)` records
  every request for the current `VERSION`'s notes (`version-readmes/<major>.<minor>.md`) and lets it through, so a test sees the real file; `notesPath()`
  is the title the dialog shows and `notesHeading()` its first heading. A test of the notes' error path routes its own failure (`look-about.spec.js`).
  `release-notes.spec.js` is the release's spec: the notes once for a stored 1.0, for no `lastLoadedVersion` and never at a first visit, and the first
  1.1 load over storage that classic 1.0 wrote (a `Storage` spy from the first script on: only `hw.tasksSeal` and `lastLoadedVersion` are written, a reload writes nothing).
  `tests/helpers/js-code.js` (`stripComments`) reads classic's source for the unit tests of what `js/` writes (`classic-settings.test.js`,
  `classic-paths.test.js`): comments blanked, strings kept.
- `seed` writes to `localStorage` and to IndexedDB `masterProcrastinator` v1, store `files` (`{ id, blob, name, type }`,
  `keyPath: 'id'`). It runs on a blank same-origin page and leaves classic's own boot to you. A file's `addedAt` is stored only when given
  (v1.7.3): the new app's records carry it, classic's don't, and the cleanup of unused files reads it.
- `readLocal(page, keys?)` returns the raw localStorage strings; `readFiles(page)` returns
  `[{ id, name, type, size, base64 }]` sorted by id. Both need the page on the app's origin (after `seed` or `goto`).
- `readFiles` retries a blob read that fails with a `NotReadableError` (v1.1.1; it happened once when two suites ran at
  once, most likely a short lock on a fresh blob file; classic was not involved). It reads the whole store again in a new
  transaction, at most 3 attempts, 100 ms apart. If all 3 fail it throws an error that says so ("failed with
  NotReadableError in all 3 attempts"); any other error is thrown at once. The message (v1.1.4, item 23) also names the record whose read failed and carries two probes, so that its evidence can tell a broken blob from a
  page that can no longer read any blob: whether a fresh `Blob` reads in the same page (`blob.text()`, never `arrayBuffer`, which the failure may be
  on) and whether the same record reads in a new page of the same context (closed again, with a deadline). Each probe reports its own error by name
  and never hides the original one. `tests/e2e/infra/seed.spec.js` covers all three
  cases by making `Blob.prototype.arrayBuffer` reject from an init script, and `tests/e2e/helpers/read-files.spec.js` the message (the folder is outside
  `e2e/infra/`, which v1.1.5 owned): first with the failure in the test's page only, then in every page of the context with `Blob.prototype.text` failing too. It also counts the `getAll` calls on the `files`
  store (a delta around `readFiles`): 2 after one failure, 3 after three, 1 after an error that is not retried. That tells a
  retry that reads the store again in a new transaction from one that reuses the first result.
- A fresh test starts with empty storage (Playwright gives each test a new context), so you rarely need `clear`.
- Seed once and then `page.reload()` to test persistence: `seed` itself is not an init script and doesn't run again.

## Readiness, two tabs and the store (v1.1.2)

- **Readiness.** `waitForLoaded(page)` and `gotoClassic(page)` (`tests/e2e/classic/ready.js`) wait for classic's first render and for
  `state.loaded === true`: since v1.1.2 a render no longer means the app has loaded, and the commit of `js/store.js` refuses every
  mutation until it has. `waitForApp` of `tasks-support.js` and `files-support.js` wait for the same. A spec that does
  `page.goto(CLASSIC_URL)` or `page.reload()` itself waits with one of them. The tests of the time before the load has finished (B23's)
  do not use it for that step. Under a paused clock (`page.clock.pauseAt`) Playwright's `waitForFunction` polls with
  `requestAnimationFrame`, which the clock holds back: poll from the test side with `expect.poll(() => page.evaluate(...))`.
- **Pages with no WebGL in the two-page specs.** Software WebGL (SwiftShader) on every page is what makes a two-page test slow when the
  eight workers share the machine: in the mobile project a spec of two or three pages took 20 s to 2 min instead of 1 to 3 s, and the
  context teardown passed the 60 s limit (measured while building v1.1.2: 39 two-page tests, 155 s and 4 timeouts with WebGL, 16 s and
  none without, on the same machine). `noWebGL(page)` in `store-support.js` makes a probe for a webgl context find none, so classic runs
  as in the `nowebgl` project (no particle background, nothing else different). `seedSealed` and `openClassic` call it, so every page of
  the store, sync and rest specs has no WebGL; `bugs-b19`, `bugs-b23` and `store-no-writes` call it for their extra pages. Classic 1.0
  (`openLive1`) can't have it: it has no such path and its boot signs include the particle scene. A new two-page spec uses these helpers,
  or calls `noWebGL` before the page's first navigation; `store-two-tabs.spec.js` has a test that shows the helpers do it.
- **Two pages in one context** share localStorage and IndexedDB. To keep a tab stale on purpose, add an init script that stops its
  `storage` events in the capture phase (`holdStale` in `tests/e2e/classic/store-support.js`): its in-memory list then stays old while
  its localStorage updates. Before a stale tab acts, wait in it, with no swallowed timeout, until its localStorage holds the other
  tab's write. Read results where the write happened (in the writing tab, or in a fresh page after a close), never after a wait that
  swallows its timeout.
- **Taking in another tab's write.** A 1.1 writer's two writes (the seal, then the list) arrive as two `storage` events, and a first read can
  see a mismatch that the 250 ms re-read settles. `listenStorage(page)` records the keys of a page's `storage` events after classic's own
  listener has run; `heardKey(page, key)` waits for one, and `settledOnStored(page)` waits until the seal decision is over and the tab's last
  sealed list is the stored one (what to wait for before asserting that an adoption was held back or has happened). `memoryTitles(page)` reads
  `state.tasks`, `spyWrites(page)` / `spiedWrites(page)` count a page's own writes to localStorage from now on, `startDrag(page, title)` /
  `endDrag(...)` dispatch a drag's start and end on a card, `PNG_1X1` is a small image for a preview or a thumbnail.
- **A commit after a dialog (the settle, R1).** Chromium and WebKit update a tab's localStorage from other tabs' writes only after the tab's
  current task (the dialog included) has returned: a write that the other tab made while a `confirm`, `alert` or `prompt` was open reaches
  the page after the dialog's task, in WebKit up to tens of milliseconds after it (about 15 ms measured). A read in the dialog's task, or
  in the next one (a `setTimeout(0)`), sees the old list with its old seal, matches it, and the commit overwrites the other tab's write with
  no warning. Firefox reads fresh. So every dialog of classic goes through `storeDialog` (`js/store.js`), which records when it closed, and
  no commit reads storage within 250 ms of that (`SETTLE_MS`): `tasksCommit` and `themesCommit` queue it (the busy state shows) and
  it runs when the 250 ms are over. A commit with no dialog in the 250 ms before it is still synchronous. **A test that reads the result of
  a commit that follows a dialog in the same task as the click waits for it**: `expect.poll(() => storedTitles(page))`, or `done`
  (`commitThemeSave(edited, id, resolve)` in a promise), never a fixed sleep and never a raised timeout; a commit made just after an
  earlier dialog (an alert of a failed write, a prompt) is queued too. (The Put back question is no browser dialog and starts no settle: see the next entry.) On a paused clock `page.clock.runFor(250)` ends the settle,
  and `storeSettleLeft()` (0 when it is over) is what to poll on a running one. `store-settle.spec.js` has the two-page tests: the other
  tab writes a sealed list in the dialog handler (`answerDuring`), at once or about 300 ms before the answer, and its write must survive. Under
  the mutation `SETTLE_MS = 0` every one of them fails in Chromium; the delete test is `@smoke` and runs in firefox and webkit.
  The dialog's cross can't be set up in Playwright's WebKit on Windows (a Blob can't be stored in IndexedDB there), so it runs in the Chromium projects only.
- **The Put back question (R2, R3).** It is `#putBackDialog`, a `<dialog>` of the page, and **a test answers it by clicking its buttons**,
  never through `page.on('dialog')`: `expectQuestion(page)` waits for it (the exact words, both buttons), `answerQuestion(page, true)` clicks
  "Put back" and `answerQuestion(page, false)` clicks "Keep the other tab's list" (a real `locator.click()` in every project since v1.1.4, B26: the
  dialog is a `<dialog>` inside the viewport at 390 px; a click that Playwright refuses is a layout bug) and waits for it to close. `watchDialogs(page)` records (and dismisses) the browser dialogs of a page: a Put back test asserts
  that its list stays empty, because a `confirm()` there would be answered by Chrome itself in a background tab. `countQuestions(page)`
  (after the load) and `questionsAsked(page)` count how many times the question opened ("no second question"). Nothing is written while the
  question is open, so a test that wants to see that lets time pass (`waitForTimeout(2000)`, the one place where a fixed wait is the
  point) and compares `spiedWrites(page)` and the stored string. To make a tab not hear another tab's write while its question is open
  (what the answer's own fresh read is for), a test ignores `storage` events from the moment it sets
  `window.__holdStorage` (`holdLater` before the first navigation and `hold`; since v1.1.4 both are in `store-support.js`, not in `store-putback.spec.js`).
  **The rule is the events' (v1.1.4, B29)**, so a test of it controls which events a tab gets and when. A tab that is busy, frozen or behind a browser
  dialog gets its events in a batch, late: `recordLater(page)` (an init script, before the first navigation) adds a `storage` listener that comes before the
  page's own and, once `startRecording(page)` has set `window.__recording`, stops each *trusted* event (`stopImmediatePropagation`: at the target
  `stopPropagation` would not stop the page's listener) and records its `key`, `oldValue` and `newValue`; `recordedKeys(page)` lists them and
  `replayRecorded(page)` hands them all over at once, in order, in one synchronous `evaluate`, each as `new StorageEvent('storage', { key, oldValue,
  newValue, storageArea: localStorage })`, which is untrusted, so the recorder lets it through. A *gap* (events that never arrive: a bfcache restore, a
  frozen tab) is `holdLater` and `hold`, then a dispatched `visibilitychange`; the question then closes after about 250 ms (a re-check), so the
  assertions poll. `store-putback-events.spec.js` has the sequences (C4 with the recorder and with a real `alert`, C5 to C9, C12, the third case, a 1.1 write
  during a decision); the third case needs a page with no app (`plainOriginPage`) writing the marker and then the seal of a load. A test of a string that
  no event announced waits 250 ms (the held answer), so it polls the adopted titles and then checks `spiedWrites`. On a **paused clock** (`store-between-writes.spec.js`) a locator click can't run (its actionability
  check waits for `requestAnimationFrame`), so the test looks and clicks from the page: `document.getElementById('putBackDialog').open`, then
  `document.getElementById('putBackKeepBtn').click()`. Esc doesn't answer the question (its `cancel` is prevented, and a dialog that closes
  anyway opens again in a later task). Its first focus is the title, so a test that types a key right after it opens (`press('Enter')`,
  `press('Space')`) expects the question to stay open; a third tab's load, as the tests of "a third tab loads between the two answers"
  do it, is `openClassic(context)` after `listenStorage(page)`, then `heardKey(page, 'hw.tasksSeal')` so the tab has taken in the reseal
  before the next step (the load changes `hw.tasksSealBroken` and reseals the old tab's string; that is no answer). The answer is a normal task: no dialog before it, so no settle after it, and the mutations that
  waited run in the click's own task.
- **What the load misses (R4) and an error in it (R5).** `sync-load-errors.spec.js` makes a slow load (an item with inline data and an
  `indexedDB.open` that never settles, on `page.clock.install()`), has another tab write a sealed list during it, and moves the clock
  past the 5 s timeout: the tab then shows and holds that list (events before `state.loaded` are dropped, `storeResync()` takes it in), and an
  old tab's write followed by "Put back" keeps it. A tab shown again does the same (a dispatched `visibilitychange`). For R5 a task with
  `due: 5` or `description: 5` loads and shows with no date or description, and a first render that throws once (an init script makes
  `Date.prototype.toLocaleDateString` throw once; the guard allows that one message in that one test) leaves a page that works: this load's
  first render is the one that throws, so the test waits for `state.loaded` and not for `waitForLoaded`, which also waits for the progress bar.
- **The notice's rows (R6).** `sync-notice-rows.spec.js`: the unreadable notice has its "Export raw data" button, the button gets focus, then
  the page's fake clock passes the 5 s open timeout and the `files` entry arrives; the button must still have focus (and be the same
  element). `setNotice`, `clearNotice` and `renderNotice(id)` are called through `page.evaluate` for the update-in-place and clear-one-row cases.
  v1.1.3 R7: a `setNotice` with the text and the label an entry already has changes nothing in its row. The test is in `inline-readonly.spec.js`: a `MutationObserver` on `#notice`
  (subtree, child list, character data, attributes) is set up in the page, three keystrokes go into the filter with `pressSequentially`, and it must have recorded nothing; a new cause
  then changes the one row's text in place (`state.inlineCauses.add(...)` and `render()` through `page.evaluate`).
- **Icons, odd attachment shapes, unreadable actions and the submit guard (R8 to R13).** `files-inline-icon.spec.js`: an item with an `iconId` holds no
  inline icon. The first put of the page fails (an init script added after `seed()`, counting `IDBObjectStore.prototype.put` calls), then a new icon is
  chosen and saved and the page reloaded; the second test seeds an item with both fields and spies on `Storage.prototype.setItem` from the
  page's first script on (an init script, so the load's own writes show). `files-odd-shapes.spec.js`: Export next to `attachments` of `[null]`,
  `{x:1}` and `[5]`, and an adopted list whose attachments have no `id` (the pills have no ✕, `removeAttachment(task, undefined)` is called through
  `page.evaluate` and a commit with no dialog before it runs at once, so a removal shows in the next read). `sync-unreadable-actions.spec.js`: Export
  and Save while `hw.tasks` is unreadable; the "nothing happens" half uses `settle(page, 400)` from `bugs1-support.js`. `tasks-submit-once.spec.js`:
  a second `submit` event (dispatched, or `requestSubmit()`) while Save is disabled; the Enter test dispatches classic's keypress and the click in one
  step (Enter is only classic's handler clicking Save), and it also passes without the handler's guard, because the disabled button alone stops a click.
- **File storage down.** `sync-load.spec.js` makes `indexedDB.open` fail or never settle with an init script added after `seed()`, and puts the
  page on `page.clock.install()` so that the 5 s timeout is moved with `fastForward`. The cross of an Edit-dialog preview card (built before any read, so a card of an attachment with an id has its cross
  while storage is down) is a file action too: its test would accept a confirm, and expects one alert, no confirm, and nothing removed or queued.
- **A page with no app** for writes that no classic code makes (an old tab, another origin's script): `plainOriginPage(context)` in
  `store-support.js` is a stylesheet loaded as a document, so `writeKey(page, key, value)` is a plain `localStorage.setItem` there.
- **Classic 1.0 as the old writer**: `openLive1(context)` opens `/__dev/ref/live1.0/` and waits for its own boot signs (it has no
  `state.loaded`). Its render, `visibilitychange`, unload and 20-minute tick write its in-memory list, unsealed.
- **Classic 1.0 over 1.1-written data** (`compat-live1.spec.js`, v1.1.6, with `tests/fixtures/v1-classic-11-written.json`): the
  fixture is what 1.1 leaves in storage written as 1.0's own `JSON.stringify` (so 1.0's rewrite is the same string and the seal still
  matches), with `t0` (the instant the context clock starts at: `context.clock.install({ time: t0 })` before any page) and five
  pending deletions D, P, R, S, F relative to it. `openLive1(context, { spy, before, boot })` takes three options: `spy: true` adds
  `STORAGE_SPY` as an init script before the first navigation, so `spyLog(page)` lists every `setItem` and `removeItem` of the page
  as `{ op, key, value }` **from its first script on** (`spyWrites` is installed after the load and misses 1.0's load-time save);
  `before(page)` runs before the navigation (`page.on('request')`, `page.on('pageerror')`); `boot: false` skips the wait for the
  boot signs, for a 1.0 that does not start. The spec's own helpers compare **all** of storage (`stateOf`: every key and every
  IndexedDB record, bytes included) with the seed except what a writer may change (`expectStorage`, `changedKeys`), and
  assert the spy's write of each key the writer owns. A page that is being closed cannot report its spy (see the next bullet), so
  `beforeunload` is proved twice: by the dispatched event under the spy, and by a sentinel in `hw.tasks` that the real close
  writes back. A 1.0 behaviour is changed for a mutation run by a `page.route` over `/live1.0/js/<file>` in a scratch copy.
- **A `Storage` spy** reports through `context.exposeBinding` (see `store-no-writes.spec.js`). The binding calls of a page that is being
  *closed* do not reach the test (a write in `beforeunload` under `page.close()` is not reported): a close is judged by comparing all of
  storage afterwards, and a navigation away (`about:blank`) shows the writes of the unload handlers.
- **Seals in tests.** `tests/helpers/seal.js` has `sealOf(text)` and `sealedLocal(list)`, a second implementation, independent of
  `js/store.js`, checked against `tests/fixtures/seal-vectors.json` by `tests/unit/store.test.js`. `seedSealed(page, list)` in
  `store-support.js` seeds a known user with a sealed list.
- **Stamps and clocks.** `within(page, action)` and `expectStamp(value, win)` (`tasks-support.js`) bracket an action with the page's
  `Date.now()` before and after, so a stamp (`updatedAt`, `completedAt`, `createdAt`) written by it lies in `[before, after]`; no test
  needs a fake clock for a stamp. `rest-stamps.spec.js` covers each stamp rule.
- **Drag in tests (B22).** Drag is off in a filtered view and in a sorted active list, so a spec that needs a drag to move something
  keeps the filter empty and the sort manual. `rest-drag.spec.js` dispatches `dragstart` on a handle, `dragover` and `drop` on a list
  (with a `DataTransfer` from `page.evaluateHandle`) and `dragend`, which is how a disabled drag is shown to move nothing; a real mouse
  drag is `dragCard` (`tasks-support.js`). It dispatches the events on the mobile project, since v1.1.4 for an engine reason: classic fits the screen now (B26),
  and Playwright's `dragTo` finds the handle and the target there and moves nothing, with no error (Chromium's mobile emulation doesn't turn mouse movements
  into an HTML5 drag). `rest-drag.spec.js` skips its mouse-drag test there for the same reason. A card dispatched `dragstart` gets `.dragging` only
  when the drag is allowed.
- **Theme saves.** B1's fix (v1.1.4) made the editor reachable: `bugs-b01.spec.js` and `settings-theme-preview.spec.js` click through it (Save, Export, Import
  through the file chooser with the name prompt, Reset to Current, the bottom Close). `rest-themes.spec.js` still calls `commitThemeSave(edited, targetId, done)`,
  `commitThemeImport(theme, done)` and `handleThemeImport({ target: { files: [file] } })` through `page.evaluate`, with a second tab held stale
  (`openClassic(context, { stale: true })`), because a click can't hold one tab stale; each handler also has one click-through. Dialogs are recorded with
  `answer(page, ...)`. These cores are what the handlers call. Since R1 they obey the settle: with no dialog in the 250 ms before, they run at once and return
  the saved id (or `null`); after a dialog (an alert of a failed write, a prompt) the commit waits, the function returns `undefined`, and
  `done(id)` is called when it has run. A test that makes a second save right after a dialog passes
  `new Promise((resolve) => commitThemeSave(edited, id, resolve))` and awaits it (`themesCommit(apply, done)` works the same way).
- **A full disk.** `bugs-b20.spec.js` replaces `Storage.prototype.setItem` in the page with one that throws `QuotaExceededError` (for every
  key or for chosen keys), and `rest-settings-writes.spec.js` spies on every write (a spy like `store-no-writes.spec.js`'s).
- **Unit tests of the storage layer** load `js/store.js` into a `vm` context with `tests/helpers/store-vm.js`: a Map-backed `localStorage`
  that logs every write (and can make chosen ones throw), `confirm`, `alert` and `prompt` that record (`promptAnswers` gives the answers), the
  Put back question as `s.questions` (each opening, with the list shown then; `s.questionOpen()`, and `s.answer(true|false)` clicks a button;
  `putBackAnswers: true` or `[..]` answers at once, inside the opening, for a test that is not about what happens while it is open), a
  manual clock (`advance(ms)` runs the 250 ms re-read and the settle after a dialog; `performance.now()` in the context reads it) and
  stubbed `storeUI` hooks. A test of a draw that throws (`store-draw.test.js`) replaces `storeUI.render` with `s.run("storeUI.render = () => { events.push('render'); throw new Error('...'); }")`:
  the error comes out of a timer, so the test runs the timers with `s.advance(ms)` inside a try (the file's `advanceCollect` collects every error that a timer
  throws). `store-settle.test.js` also greps `js/` and fails on any `confirm(`, `alert(` or `prompt(` that doesn't go through `storeDialog`. Compare values that come out of the context through `s.plain(...)`.
  **Other tabs' writes and their events (v1.1.4, B29).** `s.other(writes, { deliver })` stands for another tab: `writes` is a list of `[key, value]` pairs written in
  order to the fake storage without touching `s.log` (a `null` value removes the key; `['clear']` clears it). Each write records one `storage` event for a key whose
  value changed (`key`, `oldValue`, `newValue` as at that write; a `setItem` of an unchanged value records none; `clear()` is one event with a null key). `deliver` says when the
  events reach the tab: `'after'` (the default) after all of the group's writes, so the tab looks only after both writes of a 1.1 tab, `'each'` right after its own write (the usual
  order in a browser: a seal event is read before its list lands, which the third case's false positives need) and `'hold'`, kept until `s.release()` hands every held
  event over in order (a batch after a browser dialog, or a busy tab). Handing an event over does what the page's listener does: `storeNoteEvent(e)`, then `storeSync()` for `hw.tasks`,
  `hw.tasksSeal` and a null key, and nothing for another key (the marker). A write through `s.storage.map` stays silent (a gap), and `storeSync()` alone is a look with no
  event. g2 compares a stamp with `Date.now()` at the time the question opened, which the manual clock doesn't move: a test makes its stamp `s.run('storeAsked.at') + 1`, read after the
  question opens, and the g1 and g3 tests use tasks without stamps (`t()` gives none).

## Deferred deletion, the queue and the file deadlines (v1.1.3)

`mp.pendingDeletes` is `[{id, notBefore}]`, `notBefore` = the time of the action + 24 h (frozen, roadmap 4.8). An action that stops using a file
appends one entry per freed id in its `done`, for a `'written'` commit only; `processDueDeletes()` (`js/utils.js`) deletes the due ones on load and
in the 20-minute tick. `tests/e2e/classic/queue-support.js` has what a test needs:

- `queueOf(page)`, `queuedIds(page)`, `queueRaw(page)`, `writeQueue(page, value)` (a string is written as it is), `fileIds(page)` (the stored records),
  `DAY`, `QUEUE_KEY` and `PROTECTED_KEY`.
- **Time.** A test that lets a day pass calls `await page.clock.install()` (`context.clock.install()` for two pages) before its first navigation,
  then `pastTheDay(page)` (a jump of 24:00:05 and a run of the processor), or two steps of `fastForward` (`'23:59:00'`, then past the boundary: one
  jump could not show that the file survived). `processNow(page)` is `page.evaluate(() => processDueDeletes())`: **after each clock step or reload, a test
  that checks that nothing was deleted, or that the queue was kept, awaits it first**, because the load's run and the tick start runs of their own
  (a call made while a run is going returns that run's promise), and a check made before the run ends proves nothing.
- `recordDeletes(page)` records every call to `deleteFileById` with its `abortOnDeadline` flag (the processor passes `true`, a clean-up delete never does);
  `countFileDeletions` (`file-deletes.js`) records the ids only.
- **The processor's stop rules** are tested by writing the situation (an unusable `mp.protectedFiles`, an open Put back question, an unreadable
  `hw.tasks`, a seal-less list that this tab doesn't hold, a `hw.tasksSealBroken` within 24 h of now, behind or ahead), running `processNow`, and
  comparing the stored queue string byte for byte. A test that writes the marker with `writeKey(page, 'hw.tasksSealBroken', String(Date.now() - age))`
  stops the processor for 24 h: a test that expects a delete after a third tab's load (which writes it) makes the marker 25 hours old first.
- **Between two entries of one run** (R17): `afterFirstDelete(page, effect)` wraps `deleteFileById` so that, once, after the first real delete has
  resolved, another tab's write lands: `{ reference: id }` writes a sealed `hw.tasks` whose first task references the id (`storeWriteTasks`),
  `{ append: entry }` appends the entry to `mp.pendingDeletes`. The effect is plain data because the page's CSP forbids building code from a string.
  The ids in these tests have no second underscore (`f_mida`): `f_a_b` is not a file id.
- **A Save whose `hw.tasks` write fails** (R18, R19): a `Storage.prototype.setItem` that throws for `hw.tasks` only (the queue key still writes), New
  Task or Edit with a chosen file, Save: one storage-full alert, the dialog closes, and `queueOf` holds the new records and not a replaced icon.
  A Save that waits behind the Put back question while Put back's write fails (R3) uses the held `complete` of `inline-support.js`'s `holdComplete`
  fake and `lsFail: ['hw.tasks']` (`store-putback.spec.js`).
- **A transaction the page never hears the end of** (a delete or a put that "never settles" for the page): an init script or a `page.evaluate` wraps
  `IDBDatabase.prototype.transaction` and, for the transaction wanted, defines an `oncomplete` that ignores its assignment (`Object.defineProperty(tx,
  'oncomplete', { get: () => null, set() {} })`). The transaction itself commits, so it can't block another tab; wrapping `put` alone would let an empty
  transaction commit and settle. `queue-processor.spec.js` does it for the processor's delete and for Save's put; the deadline then fires on the fake clock
  (`page.clock.runFor(5100)`).
- **Unit tests** (`tests/unit/store-files.test.js`): `loadStore({ globals: { crypto: fake } })` replaces a browser API of the context (the context has
  `crypto`, `atob`, `Blob`, `Uint8Array` and `TextEncoder` of Node), and `s.warns` is what `store.js` passed to `console.warn` (the other console methods are
  dropped). `s.advance(ms)` also runs the timer of `storeSettled()`.

## The inline move, read-only items, imports and Export (v1.1.3)

`tests/e2e/classic/inline-support.js` holds the IndexedDB and localStorage fakes of these specs (they are in `tests/e2e/classic/`, not here, because
v1.1.5 owns `tests/helpers/`'s guard, server and raw-Chrome helpers). `fakes(page, config)` adds ONE init script, switched member by member through
`window.__fake` (change one in the running page with `setFake(page, {...})`); add it after `seed()` and before the first navigation.
`bootWith(page, list, { files, local, config, clock, wait })` does seed, fakes, an optional fake clock (time flows) and the navigation.

- `putFail` ('all' or put numbers): `IDBObjectStore.prototype.put` throws a QuotaExceededError synchronously (bugs-b24's fake, with a counter per document).
  `putAbortQuota`: the real put succeeds, then its transaction is aborted and `tx.error` is a QuotaExceededError (the shape of a real full disk).
- `putFail: 'files'` (v1.3.6): every put whose record id starts with `f_` throws the quota error, and a `b_` backup succeeds, so the new app's `pre2` passes
  while the inline move's file puts fail (the cards of legacy inline data stay inline). `holdComplete: 'files'` holds only the transactions of such a put.
- `neverPut` / `neverRead`: every readwrite (or readonly) transaction is a stub that never settles. Wrapping `put` alone would let the empty transaction commit.
  The deadlines then fire on the fake clock (`page.clock.fastForward(5100)`); `fakeLog(page, 'neverTx')` counts the stubs.
- `holdOpen: n`: the next n readwrite transactions are held open by a chain of requests until `releaseOpen(page)`, and their `abort()` throws
  InvalidStateError: the put's record is written at the late commit, and a clean-up delete started at the deadline runs only after it.
- `holdComplete`: the `complete` event of every put transaction is delivered only at `releaseHeld(page)`; the transaction commits at once, so it blocks no
  other tab. `heldCount(page)` says when the put is made. Keep the hold well under the put's deadline (5 s, 6 s for an import's put), or pause the clock.
- `lsFail` ('all' or keys): `localStorage.setItem` of those keys throws QuotaExceededError (`['hw.tasks']` is "the hw.tasks write fails after every put
  succeeded"; the seal is written first and put back). `openMode` ('fail' or 'hang'): `indexedDB.open` fails at once or never settles.
- `switchOff(page)` turns every fake of the tab off for the rest of the session, across a reload (a sessionStorage key): "storage is freed, reload".
- The log: `fakeLog(page, 'puts' | 'deletes' | 'abortCalls' | 'neverTx')`. A dialog handler can't read a page that its dialog blocks: for what a handler
  needs to know about the page, `page.exposeFunction('__onPut', fn)` (called for every put) or a page-side spy on `window.alert`/`confirm` that records
  what is on screen at that moment.
- `legacy(id, title, { icon, atts })` is an item as classic wrote it before it kept files in IndexedDB (no iconId, inline data); `legacyOne` has one inline
  attachment (the move's puts run one after another, so one put per item); `WORDS` holds the exact texts of the alerts, questions and notice (`WORDS.leftOut` is B35's alert that names the files left out of an export).
- A test on a **paused clock** (the two-tab move test) can't use `waitForFunction` or a locator click (they need `requestAnimationFrame`): poll with
  `expect.poll(() => page.evaluate(...))` and click with `document.querySelector(...).click()` in the page.

## Descriptions and untrusted files (v1.1.3, items 9 to 11)

- **`renderDescription` in a vm.** `tests/helpers/untrusted-vm.js` loads classic's `js/untrusted.js` (through `classicPathIn(dir, ...)`; `loadUntrusted(dir = CLASSIC_DIR)`, v1.3.0: the XSS corpus loops over `CLASSIC_DIRS`, as `loadStore({ dir })` does for the seal vectors and the frozen-format describes) into a vm context that has `URL` and
  nothing else: `const u = loadUntrusted(); u.renderDescription(text)`, and `u.isSafeLinkURL`, `u.escapeHTML`, `u.sniffFileType`, `u.fileKind`, `u.isSafeImageKind`,
  `u.pillBlobType`, `u.markdownListItems` (the list rule's named step: R8's tests time it on 200,000 line breaks and compare it with the older regex). A reference the file would make to anything else (a DOM name, `window`) fails the test with a ReferenceError, which is what keeps it pure.
  `tests/unit/untrusted.test.js` has the corpus tests, with a scanner that tokenizes like HTML (whitespace and `/` separate attributes, unquoted values count) and
  throws on any element or attribute outside the allowed sets, on a `<` that survives in text, and on an href that `isSafeLinkURL` refuses.
- **The XSS corpus** is data in `tests/helpers/desc-corpus.js` (`CORPUS`), shared by the unit test, which runs it through the scanner, and by
  `untrusted-desc.spec.js`, which draws it as cards and parses every output in the browser through an inert `<template>`. A string that needs a private-use
  character is built with `String.fromCharCode`: do not type U+E000 or U+2028 in a source file written by a tool that expands escapes (the character itself
  would land in the file; it did, twice, while v1.1.3 was written). `tests/unit/hidden-chars.test.js` scans every `.md` and `.js` file outside `vendor/` and
  `tests/fixtures/` for U+E000, U+E001, U+2028 and U+2029 and fails on one; a file that needs one on purpose goes into its `ALLOWED` with the reason.
- **`desc-support.js`** (`tests/e2e/classic/`): `descShapeProblems`, a function that runs in the page (pass it to `locator.evaluate` or `page.evaluate`; it can see
  nothing of its module) and returns the problems it finds under an element, or in `{ corpus: [...] }` rendered through the page's own `renderDescription`. An empty
  list is a pass. An e2e assertion about a description is about this shape and about `textContent`, never about a flag that the CSP already keeps unset. An inline
  event handler attribute in a test's own markup is a CSP violation even inside a `<template>`: use `title` or another harmless attribute.
- **`files-view-support.js`** (`tests/e2e/classic/`): **`hostileSeed()`** (v1.3.7, moved here from `bugs-b21.spec.js`, which imports it) gives the hostile fixture as stored data, `{ local, files }` for `seed()`; a new-app spec takes the list of `local['hw.tasks']` and the `files` into `seedList()`. `watchFiles(page)` is ONE init script (add it after `seed()`, before the first navigation) that records
  `URL.createObjectURL` and `URL.revokeObjectURL` (`createdURLs(page)` gives `[{ url, type }]`, `liveURLs(page)` the created and not revoked ones, `shownURLs(page)`
  every `blob:` URL the document shows) and counts the `get` requests on the `files` store. `holdGets(page)` keeps back the delivery of the success event to the
  page's handler for the requests made from then on until `releaseGets(page)`; `getCounts(page)` gives `{ requested, delivered, held }`. Since v1.1.4 (item 24) the list keeps **one object URL per stored file and type across draws**: after a draw that completed, `liveURLs` equals `shownURLs` (apart from the one URL that a card drawn as dangling keeps), a second draw of the same cards makes and revokes nothing, and two cards of one file share a URL. `files-url-reuse.spec.js` is where that is shown; `bugs-b30.spec.js`'s newest test (a filter, reads held, a second draw, the reads released) is the one that fails when the render-generation checks are removed, since a shared URL hides that mutation from the older B30 tests. It wraps
  `IDBObjectStore.prototype.get` and catches the handler that `getFileRecord` sets on the returned request, because `getFileRecord` sets `onsuccess` after `get()` returns.
  A test that must see "every read has been delivered" polls `getCounts(page).delivered` against the number of reads it expects (two draws before any read
  resolves on a load; one `get` per icon and per pill with an id). `putRawFile(page, record)` writes a record exactly as given (no `blob`, or a string `blob`) after
  `seed()`; `rawFiles(page)` sums up the store (`readFiles` can't read a string blob); `canStoreBlob(page)` is the WebKit probe (Playwright's WebKit on Windows can't
  store a Blob), moved here from `smoke-engines.spec.js`.
- **The dialog's size (R11).** `files-dialog-size.spec.js` holds the reads with `holdGets`, opens the dialog and looks at it before any picture has filled in: four cards (the icon and three
  attachments) with their captions, the file placeholder as every picture and the attachments' crosses. After `releaseGets` and until every picture is a `blob:` URL it compares the dialog's
  `getBoundingClientRect()` with the first frame's (top, left, width and height, within 1 px), and a `requestAnimationFrame` sampler started before the click compares every frame in between
  (and the card count in each). A task with a record that is missing keeps its card as built (caption, placeholder, cross).
- **Fields of the wrong type (R10).** `untrusted-odd-fields.spec.js` seeds a list with one ordinary task and tasks whose `title`, `color`, `description`, `due` and attachment names are `{"toString":0}`, a 60-element array
  and a number, and one whose `id` is `{"toString":0}`. The values are written as JSON into `hw.tasks`.
  Under each sort option every card must draw (the odd ones as `(Untitled)`, with the default color and attachments named `file`), Edit must open on each with empty fields and the default color, and
  `hw.tasks` must stay byte for byte; the same list imported (with data URLs for the attachments) draws too, and IMP-1's file (a bare reference without a name next to a data-URL attachment) imported with nothing
  planted draws both items and keeps every record. The guard has no allowance in that spec. Since v1.1.4 (B34) it also holds a task titled `{"toString":0}`, one whose id is `{"toString":0}` and one with a real stored file and an attachment whose id is `{}`: Duplicate gives `(copy)`, a drag moves the card (`@smoke`: Firefox is where it threw), and one click on Export asks nothing.
- **Export from parts and the unreadable file (v1.1.4, items 21 and 26).** `export-parts.spec.js` fixes the clock (`exportedAt`), compares the file's text with the page's own oracle (`JSON.stringify({ version: 1, exportedAt, tasks: await buildExportTasks(state.tasks, false) }, null, 2)`) and with a text built in the test, and shows the `Blob`'s parts through **a `Proxy` of the native `Blob` constructor** (an init script that sets `window.Blob`; its `construct` trap records the parts and their kinds, so `instanceof Blob` and `Blob.prototype` stay native: a subclass would make `fileBlobOf` refuse every stored record) and a wrapper of `FileReader.prototype.readAsDataURL`, counting only the export's own calls. The cap is scaled: `JSON.stringify` wrapped to throw `RangeError('Invalid string length')` for a result over 4,000,000 characters. `tests/unit/export-parts.test.js` loads `js/store.js` through `loadStore` (whose context has Node's `Blob`) and checks `newExportHold(...).parts` against `JSON.stringify` for hostile trees and a seeded fuzz; its hold is strict (it throws unless every held value is in the tree once), which is how "one hold reused for the retry" fails. `export-unreadable.spec.js` makes `FileReader.prototype.readAsDataURL` fire `error` with a `NotReadableError` for the blob of one size only (the sizes tell the files apart), so one file is left out with its marker and one alert names it; a never-settling reader and a failing record read still give the files question. Both run in the Chromium projects (a Blob is stored); the bytes test with inline data only is `@smoke`.
- **Decoding checks.** `decodeChain` (a global of `js/utils.js`) is the tail of the serial decode queue: `do { c = decodeChain; await c } while (c !== decodeChain)` in `page.evaluate` drains it, so a test can count `createImageBitmap` calls and closes (`bugs-b21`) without a timer. Since v1.1.4 (item 25) a PNG, JPEG, GIF, WebP or AVIF makes **no** `createImageBitmap` call: only an `other-image` (a BMP) is rasterized, so the decode counters of `bugs-b21` use BMPs; a PNG that doesn't decode is `untrusted-broken-image.spec.js`'s (its `<img>`'s `error` event, the `fileInfoCache` `decodes` flag). B36's test runs on `page.clock` (installed; `fastForward`, because `runFor(10_100)` takes about 5 s of real time with the page's own timers) with the first `createImageBitmap` call held, and counts calls and calls in flight per file by the blob's size. `untrusted-svg-error.spec.js` turns tracing off and has no allowance: see "Tracing" in the guard section.
- **Opening a pill in a new tab** is `openInNewTab(page, target)` in `bugs-b21.spec.js` (see its header): the URL is read and a `target=_blank` link clicked in one
  task of the page, the popup is read from positive evidence (a document of the site: its `contentType` and `characterSet`; a download; nothing), and a popup that is
  still `about:blank` (origin `"null"`) is the download that takes its place. The B21 tests are `@smoke`; where the engine can't store a Blob they run
  `reducedWithoutBlobs` (annotation `untestable`), which checks `fileKind` on blobs made in the page and an octet-stream object URL opened through a link.

## The core modules (v1.2.0)

- `md-corpus.js` (`MD_CORPUS_EXTRA`): the corpus extension, data only, run by v2's tests and by classic's scanner;
  characters built with `String.fromCharCode`.
- `md-check.js`: `checkTree` (the tree's shape and link rules; a double quote is allowed in a link's host only),
  `rebuild` (the tree back to its text: nothing lost or duplicated), `drawStrings` (seeded strings from pieces),
  `classicLinks` (classic's anchors from its one fixed form) and `PERF_SHAPES` (the 100,000-unit inputs of the budget,
  shared by the unit and e2e tests).
- `untrusted-vm.js` also exposes `trimBareURL`; the parity test compares classic's anchors with v2's link tokens (`href`
  against `new URL(classicHref).href`, the shown text by R3).
- A unit test that needs a zone sets `process.env.TZ` in a `before()` hook of the zone's `describe` (or at the start of
  a test), never in a `describe` body (`node:test` runs those while it collects, so the last zone would win), and
  first checks two known offsets there (an unknown zone silently becomes UTC); an e2e test uses
  `test.use({ timezoneId })`.
- `tests/harness/time-markdown.html` imports `/src/core/` as modules under classic's CSP; a spec adds classic's script to
  it with `page.addScriptTag({ url })` built from `CLASSIC_URL`, never a written `/js/` path.

## Core fakes and the adapter contract (v1.2.1)

`src/core/adapters.js` is the only module that touches browser storage, and it takes the browser objects it wraps as
arguments. So the unit tests hand it fakes **of the browser API** (not of the adapter): the adapter's own code runs in
Node. Both fakes use only globals looked up at call time (`setTimeout`, `queueMicrotask`, `structuredClone`), so
`mock.timers` drives their delays. Their own rules are tested in `fake-storage.test.js` and `fake-indexeddb.test.js`.

**`fake-storage.js`: `createFakeOrigin({ initial, quotaChars, delivery })`.** One origin's storage for several tabs.
- `origin.tab('A')` gives `{ label, storage, events }` (the same tab for the same label): `storage` is a Web Storage
  (`getItem`, `setItem`, `removeItem`, `clear`, `key`, `length`; keys and values go through `String()`) and `events` an
  `EventTarget`. A change sends one `storage` event to every tab but the writer, never to the writer, and none for a no-op
  (the value already stored, a removal of an absent key). The event's `storageArea` is the receiving tab's `storage`.
- `quotaChars` is the size limit in UTF-16 units (the sum of key and value lengths); a `setItem` over it throws
  `QuotaExceededError` and changes nothing. `origin.failWrites(({ tab, key, value, oldValue }) => boolean)` makes the
  matching `setItem` calls throw the same error (`null` removes the rule).
- `delivery` is `'task'` (events arrive in a `setTimeout(0)` task) or `'hold'` (they wait for `origin.release()`, which hands
  them over in order, synchronously; `origin.pending()` counts them). It can be changed on the origin as `origin.delivery`.
- `origin.write(key, value)` and `origin.clear()` are a writer outside the test's adapters (an old classic tab): events to
  every tab, never refused by the quota. `origin.map` is the underlying `Map`: writing to it sends no event (a silent
  write, the stale-read cases). `origin.log` holds `{ tab, op, key, value }` for every change (`tab` is `null` for a
  writer outside).

```js
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { createLocalAdapter } from '../../src/core/adapters.js';

const origin = createFakeOrigin({ initial: { 'hw.tasks': '[]' }, delivery: 'hold' });
const a = origin.tab('A');
const b = origin.tab('B');
const local = createLocalAdapter({ storage: a.storage, events: a.events }); // the real adapter, over tab A
const seen = [];
local.onChange((e) => seen.push(e));
b.storage.setItem('hw.tasks', '[1]'); // another tab's write
origin.release(); // now A's event arrives: seen is [{ key: 'hw.tasks', oldValue: '[]', newValue: '[1]' }]
```

**`fake-indexeddb.js`: `createFakeIndexedDB()`.** The subset of IndexedDB the adapter uses (`open`, `transaction`,
`objectStore` with `get`, `getAllKeys`, `put` and `delete`; `on...` handler properties only), with faults.
- `fake.factory()` is one tab's `indexedDB`; all factories of one fake share its databases. `fake.seed(name, version,
  layout, records)` makes a database as another app left it (`layout`: `[{ name, keyPath }]`; `records`: `[[store, value],
  ...]`, `{ store: [values] }` or bare values for a one-store layout). `fake.records(name, store)` reads the stored records
  back, `fake.names()` lists the databases, `fake.versionChange(name)` fires `versionchange` at every open connection
  (the adapter's handle closes itself), `fake.connections(name)` lists every connection ever opened, with `closed`.
- The order rule: a `readwrite` transaction starts only after every earlier transaction on a store it uses has finished, a
  `readonly` one only after every earlier `readwrite` on its stores. A write lands when its transaction completes, and an
  abort drops it.
- **Success, then complete, as two steps.** A request's `success` runs in its own microtask, and its transaction completes
  only in a later `setTimeout(0)` task. `put` resolves on `complete`, so a test that checks "pending after success" sees it.
- Faults: set `fake.onOpen = (name) => rule` or `fake.onRequest = ({ db, store, op, key, value, mode }) => rule`; the
  rule is read when the open or the request is **created**, so set it around the call that should fail. The five kinds:
  `{ kind: 'error', name }` (the request fails with a `DOMException` of that name), `{ kind: 'never' }` (it never
  settles; `abort()` still works), `{ kind: 'late', afterMs }` (it settles after a delay), `{ kind: 'committing',
  afterMs }` (the transaction is committing for that long, so `abort()` throws `InvalidStateError`) and `{ kind:
  'commitLate', afterMs }` (the request succeeds, the commit comes late). An open takes only the first three.
- `fake.log` has one entry per transaction at its creation (`{ seq, db, store, mode, ops, keys, outcome }`, `outcome`
  changed in place from `'pending'` to `'complete'` or `'abort'`), and `fake.mark(note)` adds a `{ seq, note }` entry, so a
  test can say "the clean-up delete started after this point".

```js
import { mock } from 'node:test';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';
import { createIdbAdapter, FILES_DB } from '../../src/core/adapters.js';

const fake = createFakeIndexedDB();
const idb = createIdbAdapter({ factory: fake.factory() });
const db = await idb.open(FILES_DB); // real timers here: the fake's transactions complete in a later task
mock.timers.enable({ apis: ['setTimeout'] }); // from here the test drives time; reset it in afterEach
fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
const put = db.put('files', { id: 'f_a', name: 'a' }, { deadlineMs: 1000, fresh: true }).catch((e) => e);
fake.onRequest = null; // the put's request has been created with its fault
mock.timers.tick(1000); // the deadline: the put aborts, starts the clean-up delete and rejects
const error = await put; // a TimeoutError; `error.cleanup` resolves true once the delete has completed
```

A wait that mixes promises and the fakes' timers needs the microtask queue run between ticks (above, the clean-up delete
completes only after a few more `tick(0)` steps). `core-adapters.test.js` has the small `settle(ms)` that does it
(`setImmediate`, then `tick`, three times); copy it instead of tick-and-hope.

**The adapter contract: `tests/harness/adapter-contract.js`.** One list of cases, `CASES`, run twice: in Node over the
fakes (`tests/unit/core-contract.test.js`) and in Chromium, Firefox and WebKit over the real adapters on the real storage
(the harness page, below, driven by `tests/e2e/core/core-contract.spec.js`, one test per case). The module is pure: it
imports nothing and takes everything from `env`, which the host builds fresh for every case (`env`'s members are listed
in the module's header: the adapters, the lock helper, `rawGet`, `createDb`, `holdStore`, `body`/`bodyText`, and so on).
The names: `L1` to `L8` (local), `I1` to `I10` (IndexedDB), `K1` to `K6` (locks).
- **To add a case**, append one object to the matching list: `{ name, envs, run(env) }` with `envs` `['node', 'browser']`,
  or one of the two when only one host can run it (`L7`, the two tabs' `storage` events, is Node only: a page has one
  storage; the browser spec has its own two-page tests). A case throws an `Error` with a message that says what broke
  the contract (`check`, `same`, `throwsNamed` and `rejectsNamed` are in the module). The Node test and the browser spec
  pick the case up by name, and the name must be unique. A locks case runs once per lock kind, `web` and `local`.
- Deadlines in a case are 300 ms on real timers in both hosts, never `mock.timers`. Locks cases compare only the order of
  grants and settlements (Node grants a free lock synchronously, browsers in a later task).
- A case that stores a record body uses `env.body(text)` and `await env.bodyText(record)`, so it runs where an engine
  cannot store a Blob in IndexedDB (Playwright's WebKit: the body is then a text field and the test is annotated
  `untestable`).

**The harness page: `tests/harness/core.html` and `core.js`** (dev-only, `--dev`; it imports `/src/core/` and the
contract as modules under classic's CSP). It puts `window.__core` on the page: `adapters`, `schema`, `ids`, `semver`
and `bus` (the modules), `runCase(name, locksKind)`, `raw` (helpers written with the browser's own `indexedDB` and
`localStorage`: this file is test code, outside the storage grep of `src/`) and `ready: true` once the modules have
loaded (`#status` reads `ready`). `runCase` first **resets the page's storage** (`localStorage` and every IndexedDB
database of the origin), builds the real adapters, runs the case and returns `'ok'`, or `'ok-no-blob'` where the engine
cannot store a Blob; a failure is the case's own `Error`. A spec opens it with `page.goto('/tests/harness/core.html')`
(a `/tests/harness/` URL may be written out) and calls `page.evaluate(() => window.__core.runCase(name, kind))`.

## Files, references and backups (v1.2.2)

The file layer (`src/core/db.js`, `blobs.js`, `refs.js`, `backups.js`, and `src/ui/raster.js`) takes everything it touches
as arguments, so the unit tests run it over the fakes above and the harness runs it on the real storage. Nothing here is
shared code: `core-refs`, `core-deletes` and `core-backups` each carry their own `settle`, `track`, `finish` and a `world()`
of the same shape; copy one of them instead of writing a fourth.

**Building an env in a unit test.** An env is `{ local, files }`. A `world()` makes one `createFakeOrigin` and one
`createFakeIndexedDB` (seeded with `masterProcrastinator`'s layout, `[{ name: 'files', keyPath: 'id' }]`, and with the
raw records a test needs, even ones `putBackup` would refuse), and `world.tab(label)` gives a tab: `createLocalAdapter`
over the tab's storage, and `openFileStore({ mode: 'real', idb: createIdbAdapter({ factory }), preview: null })` over a
factory of the same fake. `openFileStore` takes any `{ mode, idb, preview }`, so a hand-built object is the recipe for a
preview env too (`{ mode: 'preview', idb: createIdbAdapter({ factory, readOnly: true }), preview: createIdbAdapter({
factory, names: [PREVIEW_DB] }) }`). A call under the lock is `withTasksLock((held) => fn(held, env, ...))`, which uses
Node's own lock manager; a test that needs the page-local queue passes `{ mode: 'preview' }`. Time is `mock.timers`
(`['setTimeout', 'Date']`), and the fakes' transactions complete in later tasks, so a call is driven with
`finish(promise, advanceMs)`: it runs the microtask and timer queues in rounds, advances the clock once if the call is
still waiting (a deadline, a held lock), and fails the test if it never ends. A call that must be seen pending (the
`isHeld` checks after an `await`) is tracked with `track(promise)` and its state read between rounds.

**Making an incomplete view** (the cases of "complete for holders", each of which must stop a shrink or a processor run):
- the listing fails: `fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'UnknownError' } : undefined)`;
- one backup record does not read: the same hook on `op === 'get'` with the `b_` key and `name: 'NotReadableError'`
  (a `TimeoutError`, `{ kind: 'never' }`, is the stuck store: the call stops instead of going on to the next record);
- the open fails or never answers: `fake.onOpen = () => ({ kind: 'never' })`, then `openFileStore(..., { timeoutMs })`
  rejects and the test builds the env with `files: null`;
- a malformed holder: `mp.tiles` or `mp.settings` set to a string that does not parse, or a `hw.tasks` that is not an
  array; a read that throws is a `Proxy` of the tab's storage whose `getItem` throws for one key (`throwingFor` in
  `core-refs`, or `world.tab(label, { wrap })` in `core-deletes`).
Clear a rule with `fake.onRequest = null` after the call that should fail has been made (the rule is read when the
request is created).

**Classic's queue as the oracle.** `core-deletes` and `core-blobs` run classic's own functions (`js/store.js`, `js/untrusted.js`)
in a vm with `loadStore()` and `untrusted-vm.js` and compare their results with the ported ones over a written-out
corpus: the same queue text, the same time, the same answer, and the stored string v2's `queueFileDeletes` writes is
compared byte for byte with the one classic's writes. A queue that classic's code built in the vm (`queueFileDeletes`
run there) is handed to `processDueDeletes` as a stored string. `core-formats.test.js` writes the frozen values out (an `f_` record's keys
in order, a queue entry's `['id', 'notBefore']`, `mp.protectedFiles` sorted and unique with no whitespace, a backup
record and its blob's top-level keys, `BACKUP_KINDS`, `RETENTION`, `HOLDERS`, `DB_LAYOUTS.mpPreview`) and never computes
them from the module, so a later version that moves a field fails there and the failure names the format.

**The harness page: `tests/harness/files.html` and `files.js`** (dev-only, as `core.html`). It puts `window.__files` on
the page: the modules (`adapters`, `ids`, `db`, `blobs`, `refs`, `backups`, `raster`), `ready: true` once they have
loaded (`#status` reads `ready`; a failed import is a console error the spec's guard fails on), and `raw`, written with
the page's own `indexedDB` and `localStorage` (test code, outside the storage grep of `src/`):
- `reset()` clears `localStorage` and deletes every database of the origin, `mpPreview` included;
- `holdStore(dbName, store)` keeps a readwrite transaction alive until the function it returns is called (it throws for a
  database that does not exist, so it never creates an empty version-1 database), which is how a put is made to hang;
- `records(dbName, store)` reads every record back, each Blob as `{ size, type, text }`, and `dbVersion(name)` the version;
  **both return `null` for a database that does not exist and never create one**, so a "nothing was created" check is real;
- `canStoreBlob()` probes once whether the engine can store a Blob in IndexedDB (Playwright's WebKit cannot), and a test
  that needs one runs reduced there with an `untestable` annotation;
- `neverFactory()` is an `IDBFactory` stand-in whose `open()` never fires (the open that times out);
- `memoryStorage()` is a small Map-backed `Storage`, the preview's copy of `localStorage` (the page's own is never the
  preview's);
- `realEnv({ factory, timeoutMs })` and `previewEnv({ factory, timeoutMs })` give `{ adapters, files, env }` of that mode
  (`files` is `null`, with `error`, when the open fails), the preview's `env.local` over `memoryStorage()`.

**Handing over to classic in a spec.** `tests/e2e/core/files.spec.js` writes with v2's code in the harness page, then
loads classic in the same page with `gotoClassic(page)` (`tests/e2e/classic/ready.js`: it waits for `state.loaded`), after
`noWebGL(page)` (`store-support.js`: software WebGL on every page makes the tests that share a worker slow and flaky). The
24 hours are the page's clock: `page.clock.install()` first, then `pastTheDay(page)` and `processNow(page)`
(`queue-support.js`, which runs classic's `processDueDeletes`) and `queueOf(page)` / `fileIds(page)` read what is left. The
spec runs **with tracing off for the whole file** (`test.use({ trace: 'off' })` at the top, since Playwright refuses it
inside a describe), because the rasterizer test loads an SVG on purpose; the guard allows nothing. Its lock test needs
the real 10 s deadline and is tagged `@timing`, so `MP_E2E_PASS=timing npx playwright test tests/e2e/core/files.spec.js
--project=desktop --output=<dir>` runs only the file's `@timing` test.

## The store (v1.2.3)

`src/core/store.js` runs in the unit tests over v1.2.1's fakes with the real adapters, and in the harness on the real
storage. Nothing about the store is shared between test files but `tests/helpers/store-world.js`.

**`store-world.js`: `storeWorld({ initial, files, backups, quotaChars, delivery })`.** One `createFakeOrigin` and one
`createFakeIndexedDB` (seeded with `masterProcrastinator`'s layout, the `files` ids and the raw `b_` records given) for
every tab of a test; the lock is Node's own `navigator.locks`, shared by every store of the process, so two stores of one
world exclude each other.
- `w.tab('A', { mode, wrap, app, build, openTimeoutMs, locks, local, factory, options })` gives `{ store, local, storage,
  label }`: a store over the tab's storage and over a factory of the shared fake database. `mode: 'preview'` builds the
  read-only real adapter plus `mpPreview`. `wrap(storage)` replaces the Storage the adapter reads and writes (a
  **lagging view** that returns `null` for `mp.lockGen`, or a recording one; the world re-targets the `storage` events at
  the wrapper), and `options` adds or overrides `createStore` options.
- `w.read(key)`, `w.set(key, value)`, `w.writesOf(key)` (the successful sets made by a tab's adapter; an outside writer's
  are not counted), `w.backupKeys()`, `w.blobKeys(id)` (the `keys` a backup's blob holds), `w.records()`, `w.record(id)`
  and `w.queue()` read what is stored; `w.origin` and `w.fake` are the fakes themselves.
- Helpers beside it: `item(id, extra)` (a task as classic stores it), `rawBackup(kind, createdAt, { keys, fileIds })` (a
  record to seed, even one `putBackup` would refuse), `settle(ms)` and `finish(promise, advanceMs)`.
- **Time.** The test calls `mock.timers.enable({ apis: ['setTimeout', 'Date'], now })` before it makes anything, and
  resets it afterwards, so the store's timers, the fakes' delays and the guard's pauses run on one clock. `settle(ms)`
  advances the clock in steps of at most 25 ms with the microtask and timer queues drained between steps (a timer's
  continuation sets the next one, so one big tick would skip them); `finish(promise, advanceMs)` runs rounds until the call
  ends, advances the clock once if it is still waiting, and fails the test if it never ends (a rejection is thrown).
- **`classicLoad(w)`** runs classic 1.1's own `storeLoadBegin()` (`tests/helpers/store-vm.js`) over a copy of the origin's
  keys, with the test realm's `Date` so the marker carries the mocked time, advances its clock by 250 ms and replays its
  writes into the origin as an outside writer, so every tab gets the events. It is how a test lets classic's load act on
  storage a store has written.

**Making the cases the store must meet.**
- *A stale tab or a delayed event:* `storeWorld({ delivery: 'hold' })` (or `w.origin.delivery = 'hold'`), then
  `w.origin.release()` hands the events over, in order, when the test decides.
- *An old tab:* `w.origin.write('hw.tasks', raw)` with no `hw.tasksSeal` write (classic 1.0 never writes one); a 1.1+ tab
  writes the pair, the seal first (`sealedLocal` and `sealOf` in `tests/helpers/seal.js`); a new `hw.tasksSealBroken` is
  classic's Keep or load reseal.
- *A held lock:* `const held = withTasksLock(() => gate)` with `gate` a promise the test resolves (the `holdLock()` of
  `core-store-load` and `core-store-sync`); a mutation queued behind it shows `busy` at 1 s and fails at 20 s.
- *A failing or never-settling open:* `w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' })` or `{ kind: 'never' }`,
  with `openTimeoutMs` on the tab (the 5 s open is a failure, never an empty list). A failing request is `w.fake.onRequest`,
  as in the file layer's section above.
- *A write that fails:* `w.origin.failWrites(...)` or `quotaChars`; the store's answer is a `failed` result with a `cause`.
- *The guard's case:* a tab whose view lags (`wrap`) while a test holds the receipt lock `mp.tasks.gen:<16 digits>` with
  `navigator.locks.request(...)`. **A page's own receipt is module memory and outlives a test**, and a receipt that is the
  page's own counts as fresh, so each test numbers its receipt above the last (`laggingWorld()` in `core-store-sync`).
- *A `close()` in the middle of an await*, and the rules no other file could fail on, are `core-store-closed` and
  `core-store-rules`: each case names the line whose removal it must fail on (the Log of v1.2.3 lists the mutations).

**What each unit file covers.** `core-list` (the list positions against classic's `findTaskIndex` and `moveTaskInList` in a
vm), `core-fresh` (the guard over a lock helper that models `query()`: the counter and the receipts, the number range and
`GEN_MAX`, the deadline before `query()`, `onGranted`, the abort and a close in the guard's wait), `core-store-load` (the load's
order, the marker, the shadow, the open), `core-store-sync` (events, the pair rule, decisions, `foreign` backups, `pendingForeign`,
the pipeline's busy and 20 s wait, the stale failure), `core-store-mutate` (the operations, stamps, the inline guard, the
group keys, `resetGroup`, `run`, "Export raw data", `idle`), `core-store-closed` and `core-store-rules`.

**The harness page: `tests/harness/store.html` and `store.js`** (dev-only, as `files.html`; it WRITES the page's own
`localStorage` and IndexedDB, beside classic in the same origin). `window.__store` holds the modules (`adapters`,
`schema`, `db`, `refs`, `backups`, `store`), `ready: true` once they have loaded (`#status` reads `ready`; a failed import is
a console error the spec's guard fails on), and `raw`, written with the page's own storage (test code, outside the storage
grep of `src/`):
- `reset()`, `records(dbName, store)` (each Blob as `{ size, type, text }`; `null` for a database that does not exist, never
  creating one) and `canStoreBlob()` are `files.js`'s helpers, duplicated here so the module is not imported (importing it
  would set `window.__files`); `neverFactory()` is the `IDBFactory` whose `open()` never fires;
- `make({ factory, timeoutMs, app, build })` builds a real-mode store over `{ mode: 'real', idb: createIdbAdapter({ factory }),
  preview: null, local: createLocalAdapter() }`, keeps it as `window.__s` and returns it; it is not loaded, the spec calls `load()`.
`tests/e2e/core/store.spec.js` opens classic beside the harness page with `openClassic(context)` (and `noWebGL`) from
`tests/e2e/classic/store-support.js`, and classic 1.0 as the old tab with `openLive1` (desktop only, for the reason of
`compat-live1.spec.js`).

**The stale-read probe: `tests/e2e/core/stale-read.spec.js`** (on `tests/harness/core.html`, all `@smoke`). Two pages of one
context ping-pong the real `mp.tasks` lock; each round reads `mp.probe.stale.a` and `.b` as the first statements of its
callback, then writes both with the counter plus one (`a` first, padded to 1 MiB in the padded kind). The **guarded**
variant (`withTasksLock(fn, { local })`) asserts that every read is the previous holder's write and that no update is
lost, and annotates how often the guard had to read `mp.lockGen` again; the **raw** variant (no `local`) counts its stale
reads and lost updates and annotates them, never failing (they show that the probe still has teeth: Firefox and WebKit
show them, Chromium usually none). **What a pass shows:** no stale read got past the guard in those rounds, not that none
can happen; two pages of one context may share a renderer process, where a read is never stale, and real Safari and iOS
are not Playwright's WebKit. The test times nothing: its waits hang on events (the lock queue's length, a settled
promise), never on a delay.

**Added in v1.2.4: the first load, the move and undo.** `core-migrate`, `core-rolloff`, `core-inline-move`, `core-store-move`,
`core-undo` and `core-roundtrip` use `storeWorld` as above; what is new:
- **`classicCommit(w, applySource)`** (`store-world.js`) is classic 1.1's own commit over the shared storage, for round trips:
  `classicLoad(w)`, `state.loaded = true` in the vm, then `tasksCommit({ name: 'test', apply: <applySource> })` where
  `applySource` is the **source text** of a function `(list) => list | null` that runs inside the vm on the freshly read list
  and may call classic's `patchTaskItem`; the vm clock is advanced 250 ms and every successful `set` and `remove` classic
  made is written into the origin as an outside writer, so every tab gets the events. It returns the classic context.
  `core-roundtrip` runs every fixture through v2's load, the move, a `classicCommit` edit and a second v2 load.
- **Failing one file's put:** a put's value carries its `name`, so
  `w.fake.onRequest = ({ op, value }) => (op === 'put' && value?.name === 'blue.png' ? { kind: 'error', name: 'QuotaExceededError' } : undefined)`
  fails the put of that file only (`core-inline-move`'s `quotaOn`; the same rule works on the harness page, below).
  **One backup kind's put:** match the key, `({ op, key }) => (op === 'put' && key.startsWith('b_prerelease_') ? rule : undefined)`
  (`core-rolloff`'s `putOf` and `deleteOf`, for the roll-off's retry and its deletes). Set the rule before the call and set
  `w.fake.onRequest = undefined` (or `null`) once the request has been created.
- **A put that commits after its deadline:** `{ kind: 'committing', afterMs: 12000 }` (the transaction is committing for that
  long, so the adapter's `abort()` throws `InvalidStateError` at the 10 s deadline and the record lands later; `core-migrate`'s
  `pre2` case: the clean-up delete is started in the deadline's own step and the record is gone when the second store lists) and
  `{ kind: 'commitLate', afterMs: 12_000 }` (the request succeeds, the commit comes late; `core-inline-move`: the item stays
  inline and the set of `f_` records is unchanged). A put that never settles is `{ kind: 'never' }`; a rule that must hit one
  call only counts calls in the closure (`core-migrate`, `core-rolloff`). Advance the clock with `finish(promise, ms)` past the deadline.
- **Dead tokens, per await.** `core-migrate` ends a lock hold while one scripted file-store call is pending and asserts the
  result, that no later key was written and no later call was made; each `isHeld` check of `migrate.js` that an `await` can reach has
  such a case, and the describe names the three that none can.
- **The harness page: `tests/harness/migrate.html` and `migrate.js`** (dev-only, as `store.html`; it WRITES the page's own
  `localStorage` and IndexedDB beside classic in the same origin). `window.__migrate` holds `adapters`, `schema`, `store`,
  `migrate`, `inline`, `undo`, `raw` and `ready: true` (`#status` reads `ready`; a failed import is a console error the spec's
  guard fails on). `raw`, written with the page's own storage (test code, outside the storage grep of `src/`):
  - `reset()` (clears `localStorage`, deletes every database, forgets the preview's copy `window.__copy` and the put counts),
    `records(dbName, store)` (each Blob as `{ size, type, text }`; `null` for a database that doesn't exist), `canStoreBlob()`
    (false in Playwright's WebKit) and `holdStore(dbName, store)` (a readwrite transaction kept alive until the function it
    returns is called: the real put that never completes inside the lock) are the helpers of the earlier harness pages, duplicated so that
    those modules (which set `window.__files` and `window.__store`) are not imported;
  - `failPutsNamed(name)` makes `IDBObjectStore.prototype.put` throw a `QuotaExceededError` synchronously for a record whose
    `name` is `name` (`null` turns it off); `putAttempts(prefix)` counts the puts called for an id with that prefix since the
    page loaded or the last `reset()`, whether or not they landed (one wrapper does both, installed when the module loads);
    `fileIds(dbName)` lists the sorted `f_` keys of a database's `files` store;
  - `make({ mode, app, build })` builds a store and `createFirstLoad({ app, build })` over the page's own storage (`'real'`) or,
    for `'preview'`, over `createAdapters({ mode: 'preview' })` with `local` an adapter over a **page-lifetime copy** of the real
    `hw.*` keys, `noFirstVisit` and `lastLoadedVersion` (taken at the first preview `make`, reused by the later ones, so a close
    and a new `make` stand for a reload of the preview). The store is kept as `window.__s` and the first-load object as
    `window.__fl`; it is not loaded, the spec calls `load({ backups: __fl.backups, migrate: __fl.migrate })`.
  `tests/e2e/core/migrate.spec.js` seeds with `seed` and `sealedLocal`, opens classic beside the page for its fifth test, and
  runs WebKit reduced with an `untestable` annotation (no Blob can be stored there; see docs/codebase.md's projects bullet).

**Added in v1.2.5: import, export, restore and the Undo.** `core-io-export`, `core-io-import`, `core-io-restore` and `core-io-faults`
use `storeWorld` as above (`core-io-import` seeds `v2-classic-edited.json`'s four records unless a case says "unseeded"); what is new:
- **Failing every `localStorage` write that grows a key once `hw.tasks` was written** (`core-io-faults`' `armOnTasks`, `core-io-import`'s
  put-failure case): arm the rule by the `hw.tasks` write itself and compare lengths, so the commit lands and every later group write fails:
  `let armed = false; w.origin.failWrites(({ key, value, oldValue }) => { if (key === 'hw.tasks') { armed = true; return false; } return armed
  && value.length > (oldValue ?? '').length; })`. `mp.lockGen`'s same-length write passes, so the lock still releases. `failWrites(null)` clears it.
- **Holding a put while another tab writes** (the cases "another tab writes during the puts"): a rule can't wait for a signal, so use the
  `late` fault on the nth `f_` put, `w.fake.onRequest = ({ op, key }) => (op === 'put' && key.startsWith('f_') && ++n === 2 ? { kind: 'late', afterMs: 3000 } : undefined)`
  (match `value.name` to hold one named file). The test starts the apply, makes its own write (`classicCommit(w, ...)`, or an old tab's
  unsealed `w.origin.write`) while that put is pending, then advances the mocked clock past `afterMs` with `finish`/`settle`; the apply then
  decides on the fresh list (Merge keeps the other write, Replace and a restore are refused `'changed'`). A put held this way is also how a
  test closes the store during a put (`close()` in the middle: a failed `'closed'` commit, nothing written, no record left).
- **Counting what the module may not do**: `store.pending()` is exact (`{ total: 1, restore: 1 }` during a restore), so a test of
  `counted: false` reads it at the call's start and inside `fn`.
- **Each case names what it fails on.** `core-io-format` is the pure part (`recognizeFile`, `prepareImport`, the descriptors and the
  alignment, `mergeList`, the group outcomes, `exportHold` against classic's `newExportHold` in a vm); the alignment's cases write their lists out
  as descriptors (`[marker a, marker a, file a]`) and run `sameContent` and `mergeList` over them. `core-themeschema` and `core-storage` are pure
  (the validators over written-out strings; `createStorageInfo` over fake `navigator.storage` objects under `mock.timers`).
- **A performance claim of `io.js` is a count of work, never a wall-clock budget** (v1.3.0, fix loop 1: the `< 4000` and `< 2000` ms asserts
  failed on a busy machine). `WORK` (`alignTables`, `alignCells`, `themeKeys`, `fileKeys`) and `resetWork()` are exported from `io.js` for the
  tests, and nothing in the module reads them: call `resetWork()`, run the call, assert on `WORK`. The cell budget buys four tables a decision,
  so a preview computes four and an apply (it decides twice) eight, and `alignCells` stays within `ALIGN_BUDGET_CELLS` per decision; the
  5,000-theme and 20,000-icon cases assert that `themeKeys` and `fileKeys` stay linear in the input, and the theme case adds repeats that only
  an index updated on every push can see. A counter assertion also fails when the work is skipped, so pair it with the exact result counts.
- **`tests/fixtures/v2-export-v2.json`** is an export v2 file (tasks with a stored icon, inline files, export markers, an SVG and an unknown kind;
  tiles, defaults, themes with an invalid value, and settings), not seedable: a test imports its text. `core-fixtures` counts its items in
  the total.
- **The harness page: `tests/harness/io.html` and `io.js`** (dev-only, as `migrate.html`; it WRITES the page's own `localStorage` and
  IndexedDB beside classic in the same origin). `window.__io` holds `adapters`, `schema`, `store`, `migrate`, `io` (the module, not an instance),
  `storage`, `themeschema`, `raw` and `ready: true` (`#status` reads `ready`; a failed import is a console error the guard fails on). `raw`:
  `reset()` (clears `localStorage` and deletes every database `indexedDB.databases()` lists, one by one, and never opens one: an open would
  create `masterProcrastinator` without its `files` store, which the adapters never upgrade), `records()` (the sorted keys of the `files` store,
  `null` when no database is listed), `fileIds()` (its `f_` keys), `recordBytes(id)` (a base64 text of a record's bytes, `null` for none),
  `canStoreBlob()` (false in Playwright's WebKit), `make({ app, build })` (a real-mode store over the page's own storage, `createFirstLoad` and
  `createIO` over it, kept as `window.__s`, `window.__fl` and `window.__io2`; not loaded) and `text(blob)`. **A test that makes a second store
  first awaits `window.__s.close()`**: the first store's debounced shadow (5 s after a load or write) would otherwise write a `b_shadow` record
  and `mp.protectedFiles` into the next profile. `tests/e2e/core/io.spec.js` seeds classic with `seed`, opens classic beside the page for the
  restore tests, gates on `canStoreBlob()` and runs WebKit reduced with an `untestable` annotation (see docs/codebase.md's projects bullet).

## Service-worker tests (`swserver.js`, `rawchrome.js`, `tests/harness/sw-page.*`, v1.1.5)

The tombstone (`server/lib/tombstone.mjs`) is tested end to end in `tests/e2e/sw/`, in the `sw` project (and the `@smoke` case in
firefox and webkit). Every test there is `@timing` and each file calls `test.use({ serviceWorkers: 'allow' })`.

- `import { test, expect } from '../../helpers/swserver.js'` gives the `swServer` fixture: its own `mp-server --dev` for the
  test, with `url`, `port`, `root`, `fault(mode, on)` (10 s timeout), `restart({ dev, root, script })`, `stop()` (15 s),
  `alive()`, `output()` and `stderr()`. It overrides `baseURL`, retries on `EADDRINUSE`, checks the printed root, has a backstop
  that kills the child, and never touches `serviceWorkers`. `createSwServer()` is exported for the node tests. A page of the
  fixture outside `tests/e2e/sw/` stays uncontrolled (`tests/e2e/infra/sw-fixture.spec.js`).
- `rawchrome.js` drives pages over a plain DevTools connection, because Playwright's focus emulation keeps its pages `visible`
  and makes CDP freezing a no-op (the frozen and hidden cases need a real one): `launchRawChrome()`, `newContext()`,
  `newPage(url, { guard, initScript })` and a page's `evaluate`, `freeze`, `resume`, `reload` and `navigate`. Its pages are fed to a
  `createGuard` instance by hand. `initScript` is a source text that runs in every document of the tab before the page's own scripts
  (a raw page has no `context.addInitScript`). `within(ms, label, promise)` rejects with a message that names the stalled step (it wraps
  `browser.close`, 20 s, and the helpers' fetches and socket opens, so a stalled start fails fast), and the context's
  `watchWorkers(guard)` (call it before the page that registers a worker) attaches the context's service workers and feeds
  their console errors, exceptions and requests to the guard. Chromium only.
- The harness page `tests/harness/sw-page.html` and `sw-page.js` (served by `--dev`): `window.__sw` has `id`, `loadId`,
  `supported`, `controlledAtLoad`, `controlled()`, `retires`, `events`, `answered`, and the async `register(url)`, `update()`,
  `makeCaches(names)`, `cacheNames()`, `registrations()` and `probe(url)`; `?answer=1` answers every retire message, `?dialog=1`
  opens a `<dialog>`. `recordOf(loadId)` returns the `{ retires, events }` of the current or an earlier load of the tab (each load
  keeps its record in `sessionStorage` under `mp.sw.records`, the last 10), so a read that a stall delayed past a navigation still
  finds what the page saw.
- A time check in these specs hangs on an event the test took itself (`updateAt`, taken just before `update()`, and `WAIT_MS` read
  from the worker's source), never on when a message arrived: load delays a message, and the spec fails under load otherwise.
- Run one: `MP_E2E_PASS=timing npx playwright test tests/e2e/sw --project=sw --output=<dir>` (PowerShell: `$env:MP_E2E_PASS='timing'`).

### The service worker's sites (`deploy.js`, v1.7.1)

The repository has a `sw.js`, whose committed precache block is a placeholder or stale until Finalize, so **no test compares hashes
with the committed tree**. A test that needs a good list, another build or a root without a worker takes a site from `deploy.js`
(a copy of the shipped files with `stampedFiles`' texts written over it, never `stamp()`, which refuses a lower version):

- `writeSite(dest, { version, change, worker, harness, killSW })` → `{ root, version, build }`. `dest` is new or empty (usually
  `testInfo.outputPath('site')`), `change(root)` edits the copy before it is stamped, `worker: false` leaves `sw.js` out (the server
  answers the tombstone), `harness: true` adds `tests/harness/`.
- `await deploy(swServer, dest, options)`: `writeSite`, then the fixture's server restarts on it, on the same port. The tombstone
  specs use `{ worker: false, harness: true }`.
- `stampedRepo(dest, { version, killSW })` → `{ root, script }`: what `check-host` takes as `--repo` and can serve
  (`copyServer(dest)`, the first file under each private directory and the stamped texts). `killSW` defaults to the checkout's own
  `version.json`, so the copy still agrees with a `--dev` server on a tree stamped with `--kill-sw`.
- `await writeRef(dest, 'cp2b')` → `{ root, hash, script }` (v1.7.2): the tree of the tag `v1.3` (a name of
  `server/lib/gitref.mjs`' `REF_MAP`) as files, through `createRefStore`; nothing of it is run or rewritten. Then
  `swServer.restart({ script })` serves that older deploy on the test's own port: a real rollback, with v1.3's own server and its
  built-in tombstone. A clone without the tag throws a sentence that names it (`git fetch --tags`).
- `swProdSteps({ context, page, version, build, stop, killSW })` (`sw-prod.js`): the production case of `test:sw-prod` and of W2;
  with `killSW` it checks the switched-off case instead (W2k).

`sw.js` itself is unit-tested in a `vm` (`tests/unit/sw.test.js`, fakes for `caches` and `fetch`; it replaces the block with its own
list), and its `HEADERS` line must follow `server/lib/headers.mjs`.

## Deploy files, tools and the repository's own checks (v1.1.6)

Nothing here needs Docker, a browser or the network. Run them with `npm run test:unit` and `npm run test:server`.

- **`deploy-parse.js`** reads the three deploy files for `tests/unit/deploy-agreement.test.js`, `deploy-compose.test.js`,
  `deploy-readme.test.js`, `tests/server/deploy-image.test.js` and `tests/server/deploy-reminders.test.js`: `readDockerfile()` (instructions in order, upper-cased, with
  continuations joined and comments dropped; `parseCopy`, `jsonForm`, `parseEnv`, `parseArg` read one instruction's
  arguments), `readDockerignore()` with `contextFiles(rules, files)` (an emulated build context: the last matching rule wins),
  and `readCompose()` over `parseYaml`, which reads only the YAML the compose file uses. `parseDotenv(text)` reads a
  `deploy/.env` text (comments, blank lines, `NAME=value`, `NAME='value'`; a repeated name, a double quote, `export`, and a
  `#` or `$` in an unquoted value are refused), and `interpolate(value, env)` resolves `${NAME:-default}`, the one form of
  the compose file's environment (unset and empty both give the default; a value without `$` is itself). **Every parser throws
  `DeployParseError` on what it doesn't know** (an unknown instruction, a here-document, an anchor, a duplicate key, a bracket
  pattern in the `.dockerignore`), so a file the test can't read fails and never passes. Every test that uses it also asserts
  that it read a `FROM`, a `COPY` and a `CMD`: a parser that reads nothing must fail. Paths come from `SITE` and `DEV_ONLY` in
  `server/lib/allowlist.mjs` (`listSiteFiles`), never from a literal in a test. A failure of the set comparison says which
  three files to edit (`allowlist.mjs`, `deploy/Dockerfile`, `.dockerignore`).
- **The image tree** (`deploy-image.test.js`, POSIX only): the test carries out the Dockerfile's own `COPY` list into a
  temporary folder, filtered through the `.dockerignore`, makes it read-only, and starts the parsed `CMD` from it with
  `process.execPath`, `HOST=127.0.0.1` and `PORT=0`. A `COPY` of a folder the `.dockerignore` keeps out passes there, as it
  would in Docker; `deploy-agreement` catches that one.
- **The fake Cloudflare** (`tests/server/check-host-public.test.js`): `check-host --public` runs through a transport that maps
  `https://fake.test` to an in-test proxy in front of a production server (`startServer({ dev: false })`) and
  `http://fake.test` to a server that answers a redirect. The proxy buffers each answer and lets the test's `mode.edge`
  change it (a header added, the body rewritten, a challenge page), so every edge behaviour of the README is a few lines, and no
  request leaves the machine. Each case asserts the **exact set of failing check ids** (`failing(results)`), and that every other
  id passes. `tests/server/check-host.test.js` does the same against real servers (a `--dev` one, a production one, and
  `copyServer(dest, { extra })` copies with one file changed); a case never asserts on prose, only on ids and, for a
  diagnosis, on one phrase.
- **`canonicalPath(p)`** (`paths.js`): the one form in which two paths to the same folder compare equal (`realpathSync.native`,
  then `path.resolve`, lower-cased on win32). Compare `canonicalPath(a) === canonicalPath(b)`, never the raw strings;
  `global-setup.js` and the root comparisons of `tests/server/static.test.js` use it. A test that makes a symlink (a junction on
  win32) of its own is `tests/unit/canonical-path.test.js`.
- **`repo-lint.js`** is behind `line-endings.test.js` and `case-references.test.js`: `git(args)` runs git through `execFile` with
  `LC_ALL=C` and throws `GitUnavailable`, whose message names the cause (git missing, not a repository, dubious ownership) and
  never repeats git's own text. These tests **fail when git can't run**, never skip. The readers (`parseEolList`,
  `htmlReferences`, `cssUrls`, `jsPathLiterals`) and the verdicts (`eolViolations`, `caseProblems`) are pure and are tested on
  planted input; compare with `git ls-files`, never with `fs.existsSync` (a case-insensitive disk would pass a wrong case).
- **`machine-patterns.js`** is behind `machine-paths.test.js`: `findings(text)` returns a home folder, a Windows user path,
  an application-data spelling or an e-mail address. Every pattern is built from pieces, so the file holds none of what it looks
  for. A test or a document that needs such a string builds it from pieces too; the **allow-list is exact** (file, string,
  reason) and an entry that matches nothing fails. A URL's user-and-password part and an address at a reserved example host
  (`example.com`, `*.example`, `*.test`) are not addresses. **The progress files describe the allowed strings and never spell
  them.**
- **`docs-commands.js`** is behind `docs-commands.test.js`: a document's `npm run <name>` must be a `package.json` script, the
  `tools/`, `tests/`, `docs/`, `deploy/` and `server/` paths it names must exist, and a version marker ("from v1.1.x", "until it
  exists") is a failure. v1.1.6's README Development section is checked by the same helper's readers (`sectionOf(markdown, heading)`, which
  lives in `docs-commands.test.js`): the section's `npm run` names and paths, its link to new-machine.md and the layout table's rows must exist.
- **`version-notes.test.js`** (`tests/unit/`): the notes of `VERSION` (`version-readmes/<major>.<minor>.md`) exist, ask first to reload, and hold the
  version choice's legend, two labels and hint as `index.html` has them (`versionChoiceOf` reads them from the page). Its readers and verdict are pure and
  tested on planted text, and `version-readmes/2.0.md` stays.
- **The tools' own tests** import the tool and call its exported functions with a fake `deps` or `transport`
  (`runChecks({ mode, base, repo, transport })`, `main(argv, deps)`), and `tests/unit/tools-syntax.test.js` runs every
  `tools/*.mjs` with `--help` (exit 0, first line `usage:`) and imports it in a child whose `child_process` throws on a
  spawn: importing prints nothing, spawns nothing and exits. A tool's `main` is guarded with
  `import.meta.url === pathToFileURL(process.argv[1]).href`. Windows-looking paths and user-and-password URLs in a test are
  built from pieces, for the machine-paths scan.
- **The locale.** `playwright.config.js` sets `locale: 'en-US'` in its top-level `use` (and no `timezoneId`), pinned in
  `tests/unit/launch-json.test.js` and checked by `smoke-locale.spec.js` in every engine, so a test that reads a formatted date
  or number gets the same text on every machine.

## A fresh clone, and a machine change

See `docs/agents/new-machine.md` (setup, downloads asked once and run by the parent, worker sizing) and `docs/progress/state.md`. The owner pushes; agents never do.

## Entry URLs and paths (`urls.js`, `paths.js`)

- `page.goto(CLASSIC_URL)`, never `page.goto('/')`. Add a query or hash with `withQuery(CLASSIC_URL, { a: 1 })` and
  `withHash(CLASSIC_URL, 'x')`. A URL starting with `/__dev/` or `/tests/harness/` may be written out. **Since the switch-over
  (v1.3.9)** `CLASSIC_URL` is `'/v1/'` (classic 1.1 lives only there), `V1_URL` is the same value (kept as its own name for the specs that
  say "the snapshot"), `CHARACTERIZATION_URLS` is `Object.freeze([V1_URL])` (the root half of the run retired) and `REAL_URL` is `'/'`
  (the new app, in real mode). `PREVIEW_URL` and the dev-only `/real.html` are gone.
- A test that requests classic's files over HTTP (`page.request.get`, a fetch of a script or stylesheet) takes the URL from
  `classicUrl(rel, base = CLASSIC_URL)` in `urls.js`: `classicUrl('js/app.js')` is `'/v1/js/app.js'`, `classicUrl('css/')`, and
  `classicUrl('js/app.js', V1_URL)` the same. A `base` other than `CLASSIC_URL` or `V1_URL` is a `TypeError`.
- `SEED_URL` (`urls.js`) is the blank same-origin page that `seed()` serves through `page.route`; a spec has no reason to
  navigate to it itself.
- `REAL_URL` is a string export, so `specs-grep.test.js` accepts it as a `.goto` argument; a spec never writes `/` out as an entry URL. The one
  exception is `switch-over.spec.js` S6, which probes the old root's `/js/app.js` and `/css/styles.css` (now 404) with a
  `// paths-ok: S6 probes the old root on purpose (roadmap §7)` comment. See "The new app's pages" below.
- To read classic's files from disk (`v1/index.html`, `v1/js/`, `v1/css/`): `readFileSync(classicPath('js', 'app.js'), 'utf8')`.
  Never `readFileSync('index.html')` or a path you built from `'js'` yourself. `REPO_ROOT` (the worktree root),
  `CLASSIC_DIR` (`'v1'`, the folder holding classic, relative to it) and **`APP_PAGE`** (`'index.html'`, the new app's page at the root) are
  exported from `paths.js` too: read the new app's page as `path.join(REPO_ROOT, APP_PAGE)` (`specs-grep.test.js` accepts that, a literal
  still fails). `paths.js` also has `V1_DIR` (`'v1'`), `CLASSIC_DIRS` (`Object.freeze(['v1'])`: the root half of the v1.3.0 loop is gone) and
  `classicPathIn(dir, ...parts)`, the same as `classicPath` for a `dir` of `CLASSIC_DIRS` (a `TypeError` for any other, so it can't read
  another folder); `classicPath(...)` is `classicPathIn(CLASSIC_DIR, ...)`.
  A test whose subject is classic's served files loops `for (const dir of CLASSIC_DIRS)` (a `describe` per folder, now one) and reads through
  `classicPathIn(dir, ...)`; the helpers `loadUntrusted(dir)`, `loadStore({ ..., dir })` and `classicVersion(dir)` take the folder
  (the version cache is a `Map` keyed by it). A test that reads a fixture reads `path.join(REPO_ROOT, 'tests', 'fixtures', ...)`, not `classicPath`.
- `tests/unit/specs-grep.test.js` fails the unit run on either mistake, and says which file and line. It also catches a classic
  path built first and read later (`path.join(ROOT, 'js', 'app.js')`, `new URL('../js/x.js', import.meta.url)`), a read through
  an alias (`import { readFileSync as rd }`), a shell read (`execSync('type index.html')`), and a literal URL in
  `page.request.get(...)` or a `location` assignment. A deliberate exception carries a line comment
  `// paths-ok: <reason>` on its line or the line before. A name is accepted as an entry URL only where it is bound: as the first
  parameter of the function passed to `characterize(`, or by a parameter default or a `const`/`let` initializer that is exactly a URL
  constant (`base = CLASSIC_URL`, `{ base = urls.V1_URL }`); each scan is per file, so a binding in one file doesn't cover another.
  `classicPathIn(` is accepted as a path builder like `classicPath(`.

## Characterized specs (v1.3.0)

`tests/e2e/classic/`'s `tasks-*`, `files-*` and `look-*` specs and `smoke-engines`, `versioned-urls`, `blocked-network` and
`version-notes` (22 files, listed by `tests/unit/characterization-set.test.js`) ran once at `/` and once at `/v1/` from v1.3.0; **since the
switch-over (v1.3.9) they run at `/v1/` only** (`CHARACTERIZATION_URLS` is `[V1_URL]`; 819 tests at v1.8.3). Each wraps its tests in `characterize`
(`tests/helpers/characterize.js`):

```js
import fs from 'node:fs';
import { test } from '@playwright/test';
import { characterize } from '../../helpers/characterize.js';
import { classicPathIn } from '../../helpers/paths.js';
import { guard } from '../../helpers/guard.js';
import { boot } from './tasks-support.js';

guard();                                      // at file level, outside characterize( (the set test checks it)

characterize((base, dir) => {                 // once per entry of CHARACTERIZATION_URLS: describe 'at /v1/'
  test('a task survives a reload', async ({ page }) => {
    await boot(page, { tasks: [...], base }); // every navigation passes base
    await page.reload();
    ...
  });
  test('about is the file of this folder', async () => {
    const about = fs.readFileSync(classicPathIn(dir, 'ABOUT.md'), 'utf8');   // dir: 'v1'
    ...
  });
});
```

- **Titles** are `at /v1/ > ...` (`at / > ...` too from v1.3.0 to v1.3.8). A `test.fail()` title still starts with its B-id; the describe is only a prefix.
- **`base` goes to every navigation**: `page.goto(base)` or `page.goto(withQuery(base, ...))`, `gotoClassic(page, base)` (`ready.js`),
  `boot(page, { ..., base })` and `bootFixture(page, name, extraLocal, base)` (`tasks-support.js`), `boot(page, { ..., base })` and
  `bootInline(page, name, base)` (`files-support.js`), `openClassic(context, { stale, base })` and `bootA(page, list, { ..., base })`
  (`store-support.js`). Each defaults to `CLASSIC_URL`, so a spec outside the set is unchanged. A file-local helper that navigates
  takes a **required** parameter named `base` with no default, so a call that forgets it fails at once. A URL that classic itself
  requests follows the base too: `${base}ABOUT.md`, `${base}version-readmes/`, and a font pathname regex built with
  `escapeRegExp(base)`. `page.reload()` needs nothing.
- **`classicDirOf(base)`** (`entry-check.js`, re-exported by `characterize.js`) is the folder of that classic: `V1_DIR` for `V1_URL`,
  `CLASSIC_DIR` for `CLASSIC_URL`, else a `TypeError`; it is the `dir` that `characterize` passes. Since the switch-over both
  constants give `'v1'`.
- **The entry check** (`entry-check.js`, pure, unit-tested by `tests/unit/entry-check.test.js`; `characterize.js` collects the
  main-frame navigations of every page of the test's context in a `beforeEach` and judges them in an `afterEach`, only for a test that
  passed and was expected to: a skipped, failed or `test.fail()` test is not judged again). `entryProblems(navigations, base, origin)`
  looks at same-origin `http(s)` navigations whose pathname is a classic entry document (`/`, `/index.html`, `/v1/`,
  `/v1/index.html`; `/v1` is not one, since the browser reports `/v1/` after the 301) and fails the test with
  `the entry check failed:` and one line per problem. **`loaded classic at /, not at /v1/`** means a navigation reached the other
  entry (a helper went to `CLASSIC_URL`, or a `base` was not passed); **`never loaded classic at /v1/`** means the test never
  loaded classic at its own base (a forgotten `base` in a helper, or a test that doesn't load classic at all and belongs outside
  `characterize`, as `files-fixtures.spec.js`'s pure describe does). A test that loads only the other entry gets both lines. A message
  names a pathname only, never a query, a hash or content.
- **No `watchEntries` yet.** None of the 22 specs opens a context of its own, so a helper for one would have no caller and no failing
  case; `characterization-set.test.js` fails a characterized file that calls `newContext(`. The version that needs one adds
  `watchEntries(context)` with a test (a second page opened in a fresh context that goes to `/` in the `/v1/` describe must fail) and
  relaxes that rule.
- **What the set test enforces** for each of the 22 files: it imports and calls `characterize`, never names `CLASSIC_URL` (a
  `base = CLASSIC_URL` default included) or calls `classicPath(`, never calls `newContext(`, calls `guard(` at its top level, and has
  no `test(`, `test.describe(`, `test.beforeEach(`, `test.afterEach(` or `test.only(` at depth 0 outside `characterize(` (it would run once,
  at one URL, never entry-checked; `test.use(`, `test.setTimeout(` and `test.describe.configure(` stay allowed, and `TOP_LEVEL_ALLOWED`
  names `files-fixtures.spec.js`'s pure describe with its reason). It doesn't name `test.skip(`, `test.fixme(`, `test.beforeAll(` or
  `test.afterAll(` at depth 0 (Deferred in `docs/progress/v1.3.0.md`). No other file under `tests/e2e/` calls `characterize(`. A new
  `tasks-*`, `files-*` or `look-*` spec joins the set by its name and must be converted.
- **A guard in a characterized spec**: `guard()` once at file level (`tasks-persistence.spec.js` has one, not ten); `specs-guard.test.js`
  sees only top-level calls.
- **`tests/e2e/classic/v1-coexist.spec.js`** is not characterized: since the switch-over it is **one test**, classic at `/v1/` is
  self-contained (a request recorder attached after `seed()` sees only `/v1/` paths). Its old tests 2 to 4 (two tabs at `/` and `/v1/`, the
  version notes across both, a file stored at the root) needed two copies of classic and retired; the two-tab and side-by-side cases are
  `list-tabs.spec.js`, `task-tabs.spec.js` and `switch-over.spec.js` S7 (the new app at `/`, classic at `/v1/`).
  **`tests/e2e/sw/tombstone-v1.spec.js`** (`@timing`, the `sw` project) opens a real `/v1/` page under a registered worker and checks
  that the tombstone neither navigates nor messages it.

- A seed meant as "a known user, no version notes" takes classic's VERSION from `classic-version.js`
  (`knownUser()`, `classicVersion()`, and `withCurrentVersion(fixture)` for fixtures), never from a literal: v1.1.6 bumps VERSION.

## The new app's pages (v1.3.1, the root page since v1.3.9)

`tests/e2e/app/` opens `REAL_URL` (`'/'`): the new app, `index.html`, in real mode under the new-app CSP with Trusted Types, running the
page's boot, `src/main.js`. **Until v1.3.8 it also opened `PREVIEW_URL`** (`/next.html`, preview mode: a copy of the real profile in
`mpPreview`) **and `REAL_URL` was the dev-only `/real.html`** (`next.html` with its mode marker swapped); the switch-over (v1.3.9) made
`index.html` the new app in real mode and retired both: no page declares preview mode, `/real.html` is a 404, `/next.html` is a 308 to `/`.

- **The isolation fixture is gone** (`tests/helpers/isolation.js`, `tests/unit/preview-isolation.test.js` and the preview specs `preview`,
  `themes-preview`, `data-preview`, `shell-preview`, `list-preview`, `task-preview`, `particles`' Q11 and `no-movement`'s test 2). Every spec of the
  folder imports `test` and `expect` from `@playwright/test`. What stays of the preview: `data-copy.spec.js` (the copy's lifecycle in real
  mode over a seeded `mpPreview`), the Welcome offer's cases, `seedPreviewDb`, and the unit tests of the dormant preview code.
- **`snapshot(page, { preview = true })`** (`tests/helpers/snapshot.js`, v1.3.9; it was isolation.js' private `snapshotInPage`) reads, as plain
  data, everything the origin stores: every `localStorage` entry, the names of the databases but `mpPreview`, `masterProcrastinator`'s version,
  stores and records (a Blob as its size, type and SHA-256) and a `preview` member for `mpPreview` (`null` when it does not exist, else its
  version, stores and records, each `kv` record by its `key`). **It never creates a database**: it opens one only when
  `indexedDB.databases()` lists it, with no version, so no upgrade. `preview: false` leaves the member out. Call it from a page of the origin
  (a page at `SEED_URL` is enough); `seedApp` leaves `page` there.
- **`isolationDiff(before, after)`** (`tests/helpers/isolation-diff.js`, pure, unit-tested in `isolation-diff.test.js`) compares two snapshots:
  one line per difference naming the key, record id, database or `version`, **never a value**; it compares `mpPreview` as well (a `kv` record
  that changed is a line naming its key; an older snapshot without the member reads as `null`). S1, S2 and S9 of the switch-over use the pair:
  S1 and S2 assert `isolationDiff(before, after)` is `[]` for a visit that must write nothing (an always-classic load of `/`, the leaving guard);
  S9 compares against a literal table.

  ```js
  import { snapshot } from '../../helpers/snapshot.js';
  import { isolationDiff } from '../../helpers/isolation-diff.js';

  const before = await snapshot(page);              // `page` at SEED_URL, after seeding
  const p = await context.newPage();
  await p.goto(REAL_URL);                           // the visit under test
  ...
  expect(isolationDiff(before, await snapshot(page))).toEqual([]);
  ```
- **One context per test.** Use the test's own `context` (`context.newPage()` for a second tab). A context option comes from `test.use` in a
  `test.describe`.
- **The switch-over's specs (v1.3.9).** `switch-over.spec.js` (S1 the choice saved by classic 1.1's own radio at the `cp1` copy, then `REAL_URL`
  ends at `V1_URL` with `/v1/` routed once to an empty page so the snapshot measures only the root visit; S2 the leaving guard with a routed boot
  script that sets the marker and a spy over storage, `indexedDB` and `navigator.locks`; S3 and S3n `?v2`; S4, S4a and S4b About's switch,
  also on a read-only and a `first-load` store; S5 and S5n a failed module load and no JavaScript; S6 the old root's 404s; S7 side by side; S8,
  S8b and S8c rollback to the `cp1` copy), `firstload-fixtures.spec.js` (S9: one test per seedable fixture and per corrupt case, a literal
  table keyed by `hw.schema` and the list's readability; a fixture holding `mp.classic: '1'` runs as it is and with the key left out),
  `switch-over-fault.spec.js` (S10: the `swserver.js` fixture, `v1-missing` on) and, at `/v1/`, `tests/e2e/classic/version-choice.spec.js` (C1 to C9).
  WebKit's stores open read-only `first-load` here, so a test that writes skips there (`NO_BLOB`).
- **`seedApp(page, fixtureName, { local, files, seen })`** (`tests/e2e/app/support.js`) seeds a fixture as a known classic user's profile: its list
  **sealed** (`sealedLocal`), `noFirstVisit`, classic's own `lastLoadedVersion` and, from v1.3.3, **the seen keys** (below) (`LOADED` of `store-support.js`), so classic opened later in
  the same test loads it and writes nothing (the `v2-fixtures.spec.js` precedent; the fixtures themselves carry version 1.0 and no seal, which
  classic would write over). Its files go in **only where a Blob can be stored** (`canStoreBlob`; Playwright's WebKit cannot, so the test says
  `untestable` or is skipped there with its reason). `seedLocalOnly` sets the same keys without opening IndexedDB at all (a profile with no
  `masterProcrastinator`: `seed()` would create it); **it drops every entry whose value is `null` or `undefined` before writing, as `seed()` does** (it calls
  `localStorage.setItem` itself, which would store the string `'null'`, a value that is not a version and another profile than the absent key a test means).
- **Reading the boot.** `html[data-mp-boot]` leaves `booting` for `ready`, `second-tab`, `unsupported`, `leaving` (v1.3.9: the boot script's marker was set) or `failed` (`waitBooted`);
  `bootOf(page)` is `import('/src/main.js')` in `page.evaluate` (the page's own module instance) and its `boot` promise: `status`, `mode`,
  `cause`, `version`, `build`. The same import gives `store` (`store.addItem(...)`, `store.tasks()`, `store.state()`, `store.idle()`) of a
  `ready` page (it also gave `preview` (`{ flush, reset, state }`) of a preview page until v1.3.9). `#app-status` (`Loaded N items.`, plus ` Read-only (<reason>).`) and `#app`'s
  `data-count` are what the page shows.
- **The raw readers** (`support.js`): `realRecordIds(page)` is the real `files` store's ids, never creating it; `databaseNames`; `seedPreviewDb(page,
  { kv, files })` seeds the preview copy a user made at CP-2a (for `data-copy.spec.js`); to read `mpPreview` back use `snapshot(page).preview`.
  The write-back helpers of the preview pages (`flushPreview`, `previewState`, `readPreview`, `waitPreviewLockFree`) retired with them at v1.3.9.
- **The list's helpers (v1.3.6, `tests/e2e/app/support.js`).** `seedList(page, list, { local, files, seen })` seeds a known user whose list is an
  array (or an exact string), sealed, for a spec that builds its own items (files go in only where a Blob can be stored; resolves `{ blobs }`);
  `storedList(page)` and `storedSettings(page)` parse `hw.tasks` and `mp.settings` (or `null`); `cardOfApp(page, title)` is the `listitem` of `#list` whose
  heading has exactly that name (`.first()` it when a title repeats) and `cardTitles(page, 'active' | 'completed')` the titles in drawn order;
  `openCardMenu(page, title)` hovers the card, clicks its `More actions for <title>` button and resolves the menu; `dragCard(page, from, before,
  { hold })` is a mouse drag of a card's handle to the gap before another card (`before: null` is after the last; `hold` leaves the button down);
  `imagesSettled(page)` waits until every picture and pill of the list has been unchanged for five frames (call it before a screenshot);
  `watchBlobTypes(page)` is an init script that records the type and size of every Blob made into an object URL (`blobTypes(page)`,
  `blobSizes(page)`; never `fetch` a `blob:` URL, the CSP refuses it); `toastText(page)`; `storeIdle(page)` (`store.idle()`); `listState(page)`
  (`boot.list.state()`). `noWebGL(page)` here leaves `/__dev/ref/` pages alone (classic 1.0, `openLive1`, needs its WebGL to boot). A checkbox that is
  refused is `aria-disabled`, which Playwright treats as disabled: a refusal is tested with `click({ force: true })` or Space. Import `WORDS` from
  `src/ui/list-model.js` for a sentence; never copy one.
- **The task dialog's helpers (v1.3.7).** In `tests/e2e/app/support.js`: `taskDialog(page)` is the open New, Edit or View dialog (`getByRole('dialog', { name: /^(New|Edit|View) task$/ })`; the question "This task was deleted" is another dialog); `openEdit(page, title, { nth })` hovers the card (the bar shows on hover), clicks its `Edit <title>` button and resolves the shown dialog; `pickFiles(page, buttonName, files)` takes `Upload…` or `Add files…` and Playwright's `{ name, mimeType, buffer }`, and gives them to the `filechooser` the button raises (the `<input type="file">` is hidden; a hidden input clicked from a visible button's handler raises it in all three engines). **`tests/e2e/app/tabs-support.js`** is the two-tab rig (moved from `list-tabs.spec.js`, which imports it; `task-tabs.spec.js` uses it too): `openA(page, { stale })` makes the seed page tab A (v2, ready), `openV2(context, { stale, spy })` opens another `REAL_URL` page ready, `openClassic(context)` classic at the root, `taskWrites(page)` the Storage spy's log of `hw.tasks` and its seal, `pageShown(page)` a `pageshow` with `persisted`, `retitle(page, id, title)` `store.updateItem` in the page, and `STORAGE_SPY`, `holdStale` and `spyLog` re-exported from `classic/store-support.js`. `boot.tasks.state()` (`{ open, saving }`) is the dialog's state for a spec. A save that must be shown in flight is held with `holdComplete` or `neverPut` of `inline-support.js`' `fakes()`; a staged removal or file is never in storage until Save, which a spec asserts from `storedList(page)` and `realRecordIds(page)`. Import `TASK_WORDS` from `src/ui/task-model.js` for a sentence; never copy one. The "no toast" checks count at once (`toHaveCount` retries, and a toast that ends inside the retry window satisfies it).
- **The Data tab's helpers (v1.3.8).** In `tests/e2e/app/support.js`: `seedBackup(page, records)` puts raw backup records into `masterProcrastinator`'s `files` store as the app wrote them (`{ kind, createdAt, app, build, keys, tasks, fileIds }`, `tasks` the shorthand for `hw.tasks` and its seal, `raw` a record the app can't read; call it after `seedApp` and before the first navigation; where a Blob can't be stored, WebKit, nothing is put); `seedPreviewDb(page, { kv, files })` makes the preview's `mpPreview` database as a preview page left it (`kv` strings, including `preview.copiedAt` and `preview.deleteAfter`; it takes no URL, so the isolation rule holds); `fakeStorage(page, { usage, quota, persisted, persist })` replaces `navigator.storage` by an init script (each of `estimate`, `persisted` and `persist` may be `'never'`, `'reject'` or `'absent'`; `absent: true` removes the object) and `storageCalls(page)` reads how often each was called; `openData(page, section)` opens Settings on the Data tab by a click and waits for `#data-<section>`; `downloadOf(page, run)` runs a click or key press and resolves `{ name, text }` of the download it starts. `tests/e2e/classic/inline-support.js`' fake gains **`putFail: 'backups'`** (every put whose record id starts with `b_` throws the quota error, so a safety backup fails while file puts succeed). Unit side: `tests/helpers/fake-ui-dom.js` is a small fake of the surface `settings/data.js`, `import.js` and `dialogs.js` use (an element tree with attributes, listeners, text, `click()`, `byId`, `byClass`, `find`, and just enough `<dialog>`; `createFakeUiDom()`), and `createFakeIndexedDB({ databases: true })` (`fake-indexeddb.js`) gives the factory `databases()`, with `fake.onDatabases`, and `deleteDatabase(name)` that follows the browsers' rules (`versionchange`, then `blocked` while a connection stays open; `fake.onDelete(name)` is its fault rule).
- **The events' helpers (v1.4.0).** `tests/fixtures/v2-events.json` (seedable `{ description, local }`, no `files`, sealed, 17 items with ids `t_ev_*`) carries a top-level `t0` (2026-12-19 10:00 local, as ms) and is the one profile `firstload-fixtures.spec.js` gives a clock (`context.clock.install({ time: profile.t0 })`); the other specs that read it install `page.clock.setFixedTime` themselves. In `tests/e2e/app/support.js`: `withSettings(fixtureLocal, patch, extra)` returns a fixture's `local` with `mp.settings` patched (a spec that is not about the type filter seeds `withSettings(fx.local, { filterType: 'all' })`, because `v2-classic-edited` stores `filterType: 'events'`), `fixtureLocalOf(name)` is a fixture's whole `local` as data, `pastSummary(page)` and `completedSummary(page)` are the two section summaries, `cardTitles(page, 'past')` the Past titles, and `taskDialog(page)` matches New, Edit and View of both kinds. `tabs-support.js` re-exports classic's own `openEdit` (as `openClassicEdit`) and `fillDialog` (as `fillClassicDialog`) and `cardOf` (as `classicCard`) for `events-tabs.spec.js`, whose two contexts share storage.
- **The dates' helpers (v1.4.1).** `tests/fixtures/v2-task-dates.json` (seedable `{ description, t0, local }`, no `files`, sealed, 20 items with ids `t_td_*`, one hostile unknown field `x_future`) carries a top-level `t0` (2026-12-19 10:00 in New York, `1797692400000`) that **only `firstload-fixtures.spec.js` installs** (it checks sections and counts only); every `createdAt` and `completedAt` is 12:00 UTC (`Date.UTC(y, m - 1, d, 12, 0)`), so its calendar date is the same from UTC−11 to UTC+11, and `core-fixtures.test.js` pins that. `playwright.config.js` pins no `timezoneId`, so **the dates specs and the `task-dates` scene set their clock in local time** (`new Date(2026, 11, 19, h, mi)`), never `t0`. In `tests/e2e/app/support.js`: `DATES_FIXTURE` and `DATES_NOW` (2026-12-19 10:00 local); `openDates(page, { fixture, local, now, install, spy })` seeds the fixture under a fixed clock (`install: true` installs the clock for specs where timers run) and waits for the first render; `moreButton(page)` and `createdMenuItem(page)` find the ⋯ button and its `Show date created` `menuitemcheckbox`, `toggleCreatedItem(page)` clicks it; `openSettingsDialog(page)` and `createdSwitch(dialog)` reach General's switch; `createdLines(page)` is every card's `.metaline .created`; `settingsWriteLog(page)` is the Storage spy's log of `mp.settings` writes. `tabs-support.js` gains `addClassicTask`. **A checked-off card is held in Active for 0.6 s** (`COMPLETE_HOLD_MS`): a spec that reads a section, acts or checks the focus after a check-off polls (`expect.poll`, a retrying assertion), or, when the hold is not the point, calls `page.emulateMedia({ reducedMotion: 'reduce' })` with a comment. Playwright's WebKit never settles a click on a page of 14 or more cards (found on a plain 14-card list), so `dates-list` runs only DL1 there. Under a paused clock classic's 250 ms settle needs 300 ms of it, and A's read of a storage event waits for the clock too (DT8c steps it by 50 ms).
- **The move helpers (v1.4.2).** In `tests/e2e/app/support.js`, each by card title: `moveTopOf(page, title, { force })`, `swapOf(page, title, { force })` (resolves `{ control, picker }`), `pickSwap(page, title, other)`, `swapEntry(picker, title)` (a picker entry by its `#n` / `#n · event` name) and `insertOf(page, title)` (parks the pointer in the line's gap and clicks the pill; resolves it) use **the bar's ↑ or ⇄ where it is visible and ⋯ › Move to top or ⋯ › Swap with… where it is not** (the `mobile` project, 390 px, hides the two buttons with `display: none`), and return the control they used, so a focus assertion names ↑ or ⇄ in desktop and tablet and ⋯ in mobile; `topButtonOf`, `swapButtonOf`, `moreOf` and `insertButtonOf` are the plain locators (the first two `includeHidden`); `force: true` clicks a control that is `aria-disabled`, which takes the click and answers with its reason. `taskDialog(page)` also matches `New task at position N` (the heading of the dialog an insert line opens). `tabs-support.js` gains `classicDelete(page, title)` (Delete with its confirm accepted) and `classicDrag` (classic's `dragCard`). An event's five-button bar covers the centre of the line above it at 1440 px, so `insertOf` parks the pointer and blurs first; MI5 builds its own touch contexts (`hasTouch`, `isMobile`: Chromium only, in the `desktop` project) like `freshContext`. A swap's Undo is judged by the stored order: `rawList(page)` before and after, byte for byte.
- **Select mode's helpers (v1.4.3).** In `tests/e2e/app/support.js`: `bar(page)` (`#bulk-bar`'s parts: `root`, `count`, `note`, `complete`, `move`, `color`, `remove`, `cancel`) and `selectButton(page)`; `selectMode(page, on, { via })` (`'button'`, `'menu'`, `'cancel'` or `'esc'`; it waits for the page to follow); `selectBoxOf(page, title, { nth })`, `selectCard(page, title, { shift, via: 'box' | 'card', force })`, `shiftSelect` and `selectedTitles(page)`; `bulk(page, action, choice, { force })` (`'complete'`, `'move'` with `'top'` or `'bottom'`, `'color'` with a swatch name, `'delete'`, which asks), `bulkDeleteDialog(page, n)` and `confirmBulkDelete(page, n, { keep })`; `bulkToast(page)` and `holdToast(page)` (a hover pauses the toast's 6 s timer); `SELECT_NOW`, `plainItem(id, title, extra)`, `mixedList()` and `openSelectList(page, list, { now, config, local, files })` (`config` is what `fakes()` takes, the inline seed's `{ putFail: 'files' }`); `fixtureItems(name)`; `watchCompleting(page)` and `completingLog(page)` (every card that ever got the check-off hold's `completing` class); `searchSwitch(dialog)` (General's "Search in the toolbar"). `recordMoves` also records each box's element `id`, so `no-movement.spec.js`'s `expectNoMovement(samples, mode, { skip })` can leave a box out (its test 2 skips `#search-button`). Import `WORDS` for a sentence; never copy one.
- **The tiles' helpers (v1.4.4).** In `tests/e2e/app/support.js`; each locator takes the dialog that holds the rows (the task dialog, or Settings on General): `savedColors(scope)` and `savedIcons(scope)` (the rows; a row with nothing to show is `hidden`, so no role query finds it), `tilesOf(row)` (its tiles in order, without their ×), `colorTile` and `colorCross(scope, color)`, `iconTile` and `iconCross(scope, n, name)` (`n` from 1; `''` for a record without a name), `saveCurrentColorButton` and `saveCurrentIconButton`, `defaultColorGroup`, `defaultIconGroup`, `noneTile` and `useThemeColorButton`. `seedTiles(page, { colors, icons, defaultColor, defaultIconId, files })` adds tiles, defaults and file records to a seeded profile (after `seedList` or `seedApp`, before the first navigation; the records only where a Blob can be stored; it leaves the page at `SEED_URL`). `tiles-dialog` and `data-import` run with tracing off (a picture that fails to load: "Tracing"). Import `TILE_WORDS` from `src/ui/tile-model.js` for a sentence; never copy one.
- **The calendar's helpers (v1.5.0).** In `tests/e2e/app/support.js`: `showCalendar(page)` presses Calendar in the toolbar's List | Calendar switch, waits until the month is
  shown and resolves `#calendar` (a press stores `mp.settings.view`, as a user's does; a page that opens with a stored `view: 'calendar'` is there already); `cellOf(page, date)`
  is the month grid's `td[data-date]` (the neighbouring months' days included); `chipOf(scope, title)` is the chips of exactly this title within the page or a locator, the grid's
  and the notes' `button.chip` and the agenda's `button.wev` (one item can have a chip in several places: scope it, or take `.first()`). Import `CALENDAR_WORDS` from
  `src/ui/calendar/model.js` for a sentence; never copy one. **v1.5.1:** `showWeek(page)` presses Week in the calendar's Month | Week (opening the calendar first), waits
  until the week is shown and resolves `#calendar` (a press of Week stores `mp.settings.calendarMode`; a page that opens with a stored week is there already); `dayOf(page, date)`
  is the week's `li.wday[data-date]`; `chipOf` matches the week's `button.wev` rows too. Unit side: **`createFakeUiDom({ live: true })`** (`tests/helpers/fake-ui-dom.js`, opt-in; its other users are
  unchanged) adds what a focus and a "nothing is touched" test needs: `insertBefore`, `before`, `after`, `classList`, `hasAttribute`; `fire` bubbles with `event.target`;
  `closest` for tags and classes; a moved or removed element drops the focus to `body`; `w.changes()` counts the writes to elements in the page; `w.media.set(narrow)` flips
  `matches` and fires `change`.
- **The calendar drag's helpers (v1.5.2).** In `tests/e2e/app/support.js`: **every mouse drag in the calendar goes through `dragChip(page, chip, day, { hold })`** (`chip` a chip,
  a row or a grip, `day` a `td` or `li.wday`): it presses the middle of `chip`, moves to the middle of `day` in steps and, without `hold`, releases; it resolves the drop point.
  It calls `bandPoints(page, from, to)` first, which scrolls so that both points are at least `EDGE` (imported from `pointer-drag.js`) inside the band under the header, so
  nothing autoscrolls under a held pointer. Unit side: `createFakeUiDom({ live: true })` also answers `querySelectorAll` of one `[attr]` presence selector, in document
  order (any other selector gives `[]`), which the calendar's drag targets need; a `createMonth` test passes a fake `drag` and `reschedule` (the fake window has no `Element`,
  so the real engine throws there).
- **The rail's helpers (v1.5.3).** In `tests/e2e/app/support.js`: `rail(page)` resolves `.rail-body`, opening the block above the list first when the width is below
  1200 px and it is closed (call it in the List view of a booted page). `scrollToTop(page)` scrolls to the top and waits two frames: the closed block pushes the
  cards down, so on a phone an earlier step can leave the page scrolled, and Playwright scrolling back to a toolbar button would then close the menu that button
  opens; call it before such a press. Unit side: `createFakeUiDom({ live: true })` records `defaultView.scrollTo` and `el.scrollIntoView` in `w.scrolls` (nothing
  moves) and `doc.querySelector` answers one `tag.class` selector (the rail's `aside.rail` has no id).
- **The reminders' helpers (v1.8.2).** `tests/e2e/app/reminders-support.js`: `mockReminders(context, { now, topic })` is a reminder server on the context's
  `/api/reminders/**` route (one device `DEVICE` and one access key `ACCESS_KEY`, the server's bodies, every request checked and a schedule by the server's own
  `parseReminders`; `calls`, `problems`, `answer(route, spec, { times })`, `hold(route)`, `offline(on)`, `count(route)`, `schedules()`), so the network is never used;
  `seedReminders(page, { mode, list, settings, device })` seeds a `locked`, `on`, `paused` or `leaving` browser, `remindersStored(page)` reads the two keys and
  `remindersState(page)` the engine's `state()`. `reminders-server.spec.js` runs a real `mp-server` per test instead (with `fakeNtfy` of
  `tests/server/reminders.helpers.js`), and for the closed tab a loopback proxy that holds one schedule back. The shared e2e server has reminders off
  (`MP_KEYS` empty in `playwright.config.js`). Unit side: `tests/helpers/fake-reminders.js`, `fakeReminders(state)`, stands in for the engine under the UI (`set(patch)`,
  `answers`, `calls`, `named(method)`, `listeners`).
- **The page gives up its lock** by a `pagehide` with `persisted`: tests dispatch it themselves
  (`window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))`), and its `pageshow` the same way (the page reloads).
  `preview.spec.js` test 10 plants it inside the boot (an init script on `IDBFactory.prototype.open` or `IDBDatabase.prototype.transaction`,
  counting the `readwrite` transactions made after) and expects `failed` with cause `hidden`, nothing written after it and the next tab
  `ready`; that init script is a string (`addInitScript` of a function's `toString()`), because the page runs it before any module.
- **Real-mode tests** open `REAL_URL` (the root page) with `test` from `@playwright/test`: the first-load steps run
  on real fixture data, and classic opened in a second page shows what the store wrote. WebKit's `pre2` fails (no Blob), so its store is
  read-only `first-load`, which real test 1 asserts instead; `mp.protectedFiles` and `mp.lockGen` may be written there. Two `REAL_URL` pages
  of one context share the `mp.tasks` lock and the `storage` events; `holdStale(page)` (`store-support.js`) installed before the `goto` stops
  a page's `storage` events, so `pageshow` with `persisted` can be shown to `resync`; `page.clock.install()` drives the 20-minute tick.
- **`tests/helpers/stamp-fixture.js`** (v1.3.1; Node only) is behind `stamp.test.js`, `stamp-agreement.test.js` and `stamp-checkout.test.js`:
  `makeFixture({ git, files, gitattributes })` builds a small site-shaped tree in a temporary folder (`index.html`, `src/a.js` (the shipped-file
  cases; one case keeps a `js/a.js` outside `SITE` to show it never changes `build`), `src/main.js`, `src/version.js`, `version.json`, `styles/a.css`, `img/a.png` holding CR LF bytes) with the stamp CLI and git run as
  `fx.cli()` and `fx.git()`. **Every git command and every stamp child runs with `GIT_CONFIG_NOSYSTEM=1`, an empty `GIT_CONFIG_GLOBAL` in the
  fixture's own folder, and an author and committer whose address has no dot**, so no user or system setting (`commit.gpgsign`,
  `core.hooksPath`, `init.templateDir`, `core.autocrlf`) applies. A test that runs git on a fixture uses `gitEnvFor`, never the process's
  own environment, and removes its folder with `fx.cleanup()`. `workerFiles()` (v1.7.1) is the same tree with LF text files, a file
  under `v1/` and a `sw.js` (`WORKER_SOURCE`, markers around the placeholder), for the block's cases.
- **The shell and the components (v1.3.2).** `shell.spec.js`, `components.spec.js` and `no-movement.spec.js` open `REAL_URL` on a fresh or
  seeded profile (real-mode tests: `guard()` with no allowance; v1.3.2's `shell-preview.spec.js` retired at v1.3.9). **A component is tested at `/` (`REAL_URL`) through `import('/src/ui/x.js')` in `page.evaluate`**: the import gives the page's own module
  instances (one `current` toast, one open menu, one dialog stack), under the new-app CSP with Trusted Types, so a component that reached for
  `innerHTML` fails the page. A handle a later step needs (a dialog's `result`, a toast's `closed`) is kept on `window.__t` and read back in the
  next `evaluate`; input is real (`page.keyboard`, `locator.click()`). **A toast test installs `page.clock` before the `goto` and pauses it
  after ready** (`openReady(page, { clock: true })`), so time moves only by `runFor` and `fastForward`, never a sleep. WebKit's Tab may skip buttons and its closed `<select>` may not change on ArrowDown: those steps run reduced with `untestable`.
- **`recordMoves(page, { holdMs })` and `movesOf(page)`** (`tests/e2e/app/support.js`; the no-movement test, U7). `recordMoves` goes **before
  the `goto`**: an init script starts a `requestAnimationFrame` loop at document start and, from the first frame in which `.b-toolbar` exists,
  pushes one sample per frame, `{ t, mode, boot, title, boxes }` (`boxes` are `getBoundingClientRect()` of `RECORDED_BOXES`: `.app-header`,
  every button in it, `.b-strip`, `.b-toolbar` and every button in it; `mode` is `<html data-mp-mode>` or `null`, `boot` is `data-mp-boot`);
  it also routes `**/src/main.js` and holds it back `holdMs` (500) before it is served, so frames are painted **before the module ran** and the
  samples with `mode === null` exist. `movesOf` waits on the page's own clock for an event the page recorded (the title's `typing` animation
  finished, plus 1000 ms, and at least 5500 ms since navigation: two half-cycles of the 2.5 s glitch), never a sleep, then stops the loop and
  returns the samples. The test asserts the recorder saw frames before the module, while booting and after ready, and that every sample holds
  the first sample's boxes within 0.01 px, the message naming the box and the frame. It is `@timing` (one worker, real time) at desktop, tablet
  and mobile; its header lists the mutations it must fail on.
- **`pixelAt(context, png, x, y)`** (`support.js`) is the painted pixel `[r, g, b]` of a PNG screenshot, decoded in a `setContent` page of the
  same context (which has no CSP, so `fetch` of a `data:` URL works there) that is closed again. A screenshot shows what the browser painted,
  so a forced dark mode is in it: `shell.spec.js` test 7 (`@forcedark`, the project of Chromium Force Dark) reads the corner's pixel in
  Midnight, and either Soft Light's (without forcing) or, after 🌗 under forced dark, Midnight's again. `pixelAt(context, png, [[x, y], ...])`
  (v1.6.1) resolves a pixel per point from one decode, and throws for a point outside the picture. **`darkestIn(context, png)`** and
  **`brightestIn`** are the darkest and the brightest pixel of a picture: give them a crop of the inside of an element, because a rounded
  corner of an element's screenshot shows what is behind it, and for a text's color crop to the text node alone (a child's border in
  `currentColor` is painted dimmed under forced dark, which is dark too).
- **Force Dark (v1.6.1, `forcedark.spec.js`).** The browser repaints at paint time only: a computed value never shows it, so "painted" is a pixel,
  always beside the computed value. It repaints only while the system prefers light (`test.use({ colorScheme: 'dark' })` turns it off). Turning
  forcing on or off fires no event: `const cdp = await context.newCDPSession(page)` and `cdp.send('Emulation.setAutoDarkModeOverride',
  { enabled })` switch it live, and the page notices at a dispatched `focus` or `visibilitychange` (Playwright's pages are always visible and
  focused, and `bringToFront` fires nothing) or at `page.emulateMedia({ colorScheme })`.
- **The unit judges of the shell's files.** `next-html.test.js` judges the page (its judge runs on planted pages too); `newapp-css.test.js`
  the sheets, and `newapp-contrast.test.js` computes the WCAG ratio of every text pair and the focus ring from `styles/tokens.css` (Midnight,
  and Soft Light as the light rule over it), reading the menu's tinted background from `overlays.css`: a token change that drops a pair under
  4.5:1 (text) or 3:1 (the ring) fails and names the pair. `ui-shell.test.js` and `ui-components.test.js` load the modules in Node with no
  `document` or `window` (a module that touches one at import fails), over a small fake document, with `mock.timers` for the date and the
  toast timer.
- **Settings, themes and the first-load dialogs (v1.3.3).** `themes.spec.js`, `settings.spec.js` and `firstload.spec.js` open `REAL_URL` (real-mode tests;
  v1.3.3's `themes-preview.spec.js` retired at v1.3.9). **The seen keys:** since v1.3.3 the new app opens a dialog on a profile that has not seen it, so
  `seenLocal()` (`{ 'mp.welcomed': '1', 'mp.lastSeenVersion': <the stamp's version> }`) is added by default: `seedApp` and `seedLocalOnly` take
  `seen = true` (a key of `local` wins and a `null` omits it; `seen: false` is a spec of the dialogs, which then seeds its own values), `seedSeen(page)`
  adds them to a profile that is already seeded (`clear: false`, so `shell.spec.js`'s `openReady` and `components.spec.js` keep what they seeded),
  `seedKeys(page, local, { seen })` seeds `localStorage` keys alone (a theme spec's `hw.mp_active_theme_v1`) and `seedFixtureLocal(page, name, { seen,
  local })` seeds every key of a fixture's `local` (the `v2-themes` shape). **A spec that opens a page without one of these and without `seen: false`
  gets a first-load dialog over its page.**
- **`themeState(page)`** is `{ id, source, mode, scheme, meta, props, shown, forced }` as plain data: the engine's `current()` (`boot.theme`), `<html data-theme>`, the
  computed `color-scheme`, the meta's content, every managed property (`ENGINE_PROPS`: name to inline value, `null` when absent) that `<html>` carries, and
  (v1.6.1) the id of `theme.shown()` (the theme on the page: the fallback while forced dark hides a light one) and `theme.forced()`.
  **`firstLoadOf(page)`** is `boot.firstLoad` as `{ shown, why, saved }` (`null` for a page that never got ready); the promise settles when the dialog it
  opened has closed (the keys are written then), so a test that sees a dialog closes it before it asks.
- **How the three new specs are written** (v1.3.2's rules still hold): a case per test where a load is the cost (T1, T4 and T10
  are one test per preset id, per invalid id and per hostile group), a count of toasts instead of `toHaveCount(0)` (which waits a toast out), `page.route`
  for a failed fetch with the guard's allowance named in the spec (S6's About, F8's notes), a held response released by the test for the busy cases (F11),
  and `STORAGE_SPY` (`store-support.js`) for "writes nothing at load". A pin of the focus ring reads the computed `outline-style` and `outline-offset` and
  the `box-shadow`, with the keyboard on the element (the pressed tile, the title that holds the first focus).
- **`tests/helpers/passes.js`** (v1.3.3; pure, `passes.test.js`): `passOf(env)` is `'normal'` (`MP_E2E_PASS` absent or empty), `'timing'` or `'matrix'` and
  throws on anything else; `selectFor(pass, tag)` is a project's `grep` and `grepInvert` (the normal pass `grepInvert: /@timing|@matrix/`, the timing pass
  only `@timing` and never `@matrix`, the matrix pass only `@matrix`, and a project that also needs a tag (`@forcedark`, `@nowebgl`, `@smoke`) gets a grep
  that matches nothing). `playwright.config.js` calls it in `select(tag)`.
- **The screenshot matrix** (`npm run test:matrix`, `tests/run-matrix.mjs`; `matrix.spec.js`, `@matrix`): `MP_E2E_PASS=matrix`, the desktop, tablet and
  mobile projects, `--pass-with-no-tests`, `--output test-results-matrix` unless given, the worker count from `MP_WORKERS` (`--workers` and `-j` exit 2).
  Since v2.0.0 it is 52 scenes and 1560 PNGs, still ten tests per preset per project (300 runs): `settings-feedback` (the Feedback tab as it opens, CP-4)
  stands after `settings-about` in the shell and Settings scenes, and the last five views, so that every view and dialog has a scene, are `empty` (no item) and `update-prompt` (`version.json` answered with another build) after `about` in the shell and Settings scenes, `read-only`
  (a `hw.tasks` that does not parse) and `old-tab` (`dialog.mp-foreign`, made by an unsealed write from a second page while every backup put fails) before
  `data-notices` in the data scenes, and `confirm` (the bulk Delete question; nothing is deleted) before `bulk-skip` in the select scenes.
  In v1.9.1 it was 46 scenes and 1380 PNGs, ten tests per preset per project (300 runs): `feedback-failed` stands after `feedback` (a refused send, over a `page.route` that answers a 201 without an `id`: the line and the four buttons, no details).
  In v1.9.0 it was ten tests per preset per project (300 runs, 45 scenes, 1350 PNGs): `feedback` (the Send feedback form filled in, the details ticked, two errors dispatched as events, the preview open) in the dialog
  scenes before `task-view`, whose init script stays last, and `feedback-toast` (a failed check-off's error message with **Report this**, held by a hover) last of the list scenes.
  v1.8.2, ten tests per preset per project (43 scenes, 1290 PNGs): a group of reminder scenes, `notify-locked` (Settings › Notifications, never
  unlocked), `notify-on` (unlocked, the panel at its top), `notify-paused` (paused, two devices, the panel scrolled to its end) and `notify-ask` (About's question before
  **Always open classic** turns on), each with its own `mockReminders` on the context's route and the fixed clock; they wait for the load's send, the drawn status and
  the device rows before they scroll. v1.7.3, nine tests per preset per project (270 runs, 39 scenes, 1170 PNGs), added `data-files` to the data scenes (now five, 175 s): `data-tab`'s seed plus files that nothing uses,
  two waiting in `mp.pendingDeletes` and a look two hours old, the panel scrolled to its end, so both Stored files rows, the disabled **Delete unused files** and the preview copy row are in the shot; `data-tab` now scrolls the
  Backups heading to the panel's top, and both wait for the two Stored files rows before they scroll. v1.6.0, 38 scenes and 1140 PNGs, added `theme-editor` (a custom theme's tile focused, its ×, the three color groups) and `theme-effects`
  (Effects, the sample card and the buttons) to the shell and Settings scenes, both in a window 1500 px high with the Settings panel let grow, since the editor is longer than the panel.
  v1.5.3, 36 scenes and 1080 PNGs, added `rail` to the event scenes (the rail at 1440 px, the opened block above the list below 1200 px; a shot of the whole
  page) and `rail-week` to the calendar scenes (from the list, the strip's Dec 20 pressed: the week with that day outlined; a shot of the screen), both on a list the spec builds (`railList()`: events from Dec 19 to 26
  in white, black, no color and others, tasks in the week of Dec 14 to 20); on a phone `drag-cards` now scrolls its last card out of the engine's 64 px edge zone before the drag, and asserts the page stays put under the held card.
  v1.5.2, 34 scenes and 1020 PNGs, added `move-date` to the list scenes (a card's ⋯ › Move to date…, the date emptied, Move pressed: the error) and
  `cal-drag` to the calendar scenes (Month, a chip held over another day by `dragChip(…, { hold: true })`, so nothing scrolls during the shot; a viewport shot, then Esc), dropped the harness page's `drag-cells`, and
  `calendarList()` gained a long title on Dec 14 that reaches the week's grip at 390 px. v1.5.1, 33 scenes and 990 PNGs, added `cal-week` to the calendar scenes (`mp.settings.calendarMode: 'week'`, the whole page: this week, Dec 14 to 20,
  today's ring on Saturday; `calendarList()` gained a completed task on Dec 16 and a timed event on Dec 20, which `cal-month` and `cal-day` show too). v1.5.0, 32 scenes and 960 PNGs, added the calendar scenes, `cal-month` (December 2026 with every chip state, user colors, a full day and both notes) and
  `cal-day` (at 390 px a busy day picked, its dots and agenda; wider, August 2026, six weeks, with a focused overdue chip), on a list the spec builds (`calendarList()`) with `mp.settings.view: 'calendar'`; both are
  `fullPage` shots (a scene's `fullPage: true`), so the notes under the grid are in them; `whatsnew` now seeds `mp.lastSeenVersion` from the stamp's minor (`.9` of the noted minor before it), so a new minor's stamp
  keeps one notes document. v1.4.4, eight tests per preset per project (240 runs, 30 scenes, 900 PNGs), added `task-tiles` to the dialog scenes (＋ New with both defaults: a pressed color and a pressed icon tile, a missing
  icon, the first icon tile focused by the keyboard so its × shows, **Use theme color**) and seeds saved tiles with `seedTiles` into `task-new` (a default icon only), `task-edit`, `event-new` (colors),
  `settings-general` (both defaults) and `bulk-color`, with pictures the spec makes itself (`tilePng`); `task-view` runs last in its group, because `fakes`' failing puts are an init script of the page and would
  reach a later scene's seed; up to v1.3.8 four tests, 120 runs: the seven shell and Settings scenes, the list scenes, the dialog scenes, then the four data scenes). Each app scene (v1.3.4 added `settings-particles`;
  v1.3.6 added `card-menu`, `search`, `completed` and `drag-cards`, the last a mouse drag held on the real list; **v1.3.7 added `task-new` (＋ New, Save pressed on an empty title: the error, the danger border and the "Theme color" caption), `task-edit` (an item with one attachment removal staged) and `task-view` (the read-only dialog of an inline item under a failing file put); the dialog scenes run on `/real.html` and each waits for the dialog's own pictures; v1.3.8 added `data-top` (Settings › Data as it opens: the storage readout with its meter, the persistent-storage row, the Safari line, the Export switch, Import; `scrollTop` asserted 0), `data-tab` (scrolled to the three backups seeded with `seedBackup` and the preview copy row of `seedPreviewDb`, over `fakeStorage`'s 12,345,678 of 1,000,000,000 bytes), `data-import` (the import dialog of `v2-export-v2.json` over `v2-classic-edited`) and `data-notices` (`v1-classic-legacy-inline` under `putFail: 'files'`, a malformed `mp.tiles` and a seeded marker: three notices at once), all on `/real.html` with fixed numbers and dates)** starts from a fresh seed with the preset as the active key, waits for the ready boot, the
  fonts and the end of the title's animation, and writes `<outputDir>/matrix/<preset>-<scene>-<project>.png` (`testInfo.project.outputDir`). Up to v1.3.8 that was 540 PNGs
  of the app scenes plus 30 of v1.3.5's harness scene (`drag-cells`: `goto('/tests/harness/drag.html?preset=<id>')`, no seed, a mouse drag held
  for the shot, then Esc; v1.3.6 dropped `drag-list`), 570 in all (19 scenes) before v1.4.0, which added `event-cards`, `event-new` and `event-filter` (22 scenes, 660 PNGs: `event-new` types a title and clears the date for the error, `event-filter` seeds `filterType` with no write), and v1.4.1 two more (24 scenes, 720 PNGs, six tests per preset per project; v1.4.2 added `swap-menu` and `insert-line`: 26 scenes, 780 PNGs, seven tests per preset per project, 210 runs: `task-dates`, `v2-task-dates` with `mp.settings.showCreated: true` and Completed opened, and `settings-general`), and v1.4.3 three more (29 scenes, 870 PNGs, eight tests per preset per project, 240 runs: `select-mode`, `bulk-color` and `bulk-skip` on the move scenes' list; `bulk-skip` hovers its toast, whose 6 s timer `setFixedTime` leaves running, and asserts it is still shown after the shot; `search` stores `toolbarSearch: true`, so its toolbar shows 🔍 Search, which no other scene turns on). **Every scene runs under `page.clock.setFixedTime('2026-12-19T10:00')`, set before its `goto`, and waits for `imagesSettled(page)` before its shot** (until v1.5.2 removed it, `drag-cells` did neither),
  git-ignored (`test-results-*/`). **The particle field is in every PNG, and the PNGs are stable**: an init script replaces `Math.random` with a seeded
  generator (mulberry32, seed 1; nothing in `src/` calls it but the field), reduced motion is emulated (one static frame), and each scene waits for the
  field's texture and one frame (`particlesState`'s `textured` and `frames`) before the shot. It asserts only that the scene reached its state (the dialog or tab is shown, the preset is the page's theme) and the
  guard's cleanliness; **the look is judged from the PNGs** by the parent in Finalize and by the owner at CP-2a. `npm test` and `npm run test:e2e` never
  run it. A later UI version adds its scenes to the list in `matrix.spec.js`.
- **The particle field and the WebGL rule of the app specs (v1.3.4).**
  - **`noWebGL(page)` takes a page or a context** (both have `addInitScript`; on a context it covers every page the test opens, classic's included), is
    exported again by `tests/e2e/app/support.js` and must be called before the first navigation. **Every spec of `tests/e2e/app/` holds a file-level
    `test.beforeEach(async ({ context }) => { await noWebGL(context); })` except the four that keep WebGL** (`particles.spec.js`, `settings.spec.js`
    (S3 drives the enabled particle controls; S4's second page is `noWebGL(other)`), `no-movement.spec.js` and `matrix.spec.js`):
    `tests/unit/app-webgl.test.js` fails on a spec that has neither, naming it (its rules run on planted specs too, and `NOT_BUILT_YET` is empty).
    Why a rule: Playwright's `page.clock` fakes `requestAnimationFrame`, so a clock run forward steps a running field once per frame of fake time
    (a `runFor` of 20 minutes steps 75,000 software-WebGL frames), and a spec of two or three pages was ten times slower with software WebGL. A later app
    spec that runs a clock forward or opens several pages gets the line; a spec about the field joins the list in `app-webgl.test.js`. Every test of the
    other eight also shows, through `guard()`, that a page without WebGL logs and throws nothing.
  - **`particlesState(page)`** is `boot.particles.state()` as plain data (`{ on, count, max, source, available, reason, running, frames, points, ripples,
    hue, textured, colors, material }`, `null` for a page that never got ready); **`openAppearance(page)`** opens Settings (⚙️) and its Appearance tab and
    resolves the dialog's locator; **`particleControls(dialog)`** gives the four controls by role and name (`toggle`: switch "Particles", `amount`: slider
    "Amount", `max`: spinbutton "Max", `reset`: button "Reset to 5,000").
  - **Count a field's frames with the clock, never with real frames.** `particles.spec.js` Q1 and Q8a call `page.clock.install()` before the `goto` and
    `runFor` the frames (a ripple lives 89 of them, 16 ms each), after **`lightField(page)`** (`change({ count: 200 }, { save: false })`: the page shows a
    light field, nothing is stored) has made a frame cheap once the default 5,000-point checks are done. Waiting for real software-WebGL frames
    failed at 14 workers in three projects (a loaded SwiftShader draws fewer than 9 a second). "Nothing written" is `STORAGE_SPY` (`store-support.js`) read
    for `mp.settings` and classic's three particle keys (Q11, the preview's, retired at v1.3.9).
  - **`tests/helpers/classic-fn.js`**: `classicFunctionSource(file, name)` is the text of one `function name(...) { ... }` of a classic file, found by its
    matching braces without a parser (it refuses a brace in a string, template or comment, a regular-expression literal's brace is not handled, and a name
    that is missing or repeated), so a test can run classic's own code as the oracle of a port in a `vm` (`fx-particles-parity.test.js` cuts `animate` and
    `repelParticles` out of `classicPath('js', 'particles.js')`: always a path from `paths.js`, never a literal root path, since `CLASSIC_DIR` is `v1`
    from the switch-over). `functionSourceOf(text, name)` is the same over a string, for its own planted cases.
- **The unit judges of v1.3.3's files.** `theme-presets.test.js` holds the ten presets to classic's `PRESET_THEMES` (the file read through `classicPath` and
  its array evaluated in a `vm`) and to F3's rows read from `proposals/ui-proposals-r2.html`; `theme-engine.test.js` runs the engine over a fake document
  (a style map), a fake `local` and a fake store; `project-md.test.js` runs `marked` in Node (`projectMarkdownToHTML` is pure); `ui-settings.test.js` loads
  the Settings modules with no `document` and a fake `matchMedia`; `newapp-contrast.test.js` computes its pairs over each of the ten presets and
  `newapp-css.test.js` holds `settings.css` to the tints it assumes. Each also runs on planted input where a rule could pass by reading nothing.

- **The pointer-drag engine's test pieces (v1.3.5).**
  - **`touch.js`: `openTouch(page)`** is the touch counterpart of `page.mouse`: a promise of `{ down(x, y), move(x, y, { steps }), up(), cancel(), detach() }`
    over a CDP session and `Input.dispatchTouchEvent` (one finger, id 1; each call awaits the CDP reply; `move` interpolates from the last point). It throws an
    `Error` naming CDP when the page's browser is not Chromium, so a spec skips first (`test.skip(testInfo.project.name !== 'mobile', ...)`: the touch tests
    run in the `mobile` project, which has `hasTouch` and `isMobile`; there is no touch project, and they are not `@timing`). It imports nothing, so
    `tests/unit/touch-helper.test.js` loads it in Node over a fake page. v1.3.6 and v1.5.2 reuse it.
  - **`fake-drag-dom.js`** is the fake document of `ui-pointer-drag.test.js`: just the engine's surface (a document, a window whose `requestAnimationFrame` the
    test steps with a timestamp and whose `scrollBy` moves every rect, elements with `classList`, attributes, `closest`, `matches`, `cloneNode`, a recorded
    `style.setProperty(name, value, priority)`, and since v1.5.2 a `win.getComputedStyle` that answers each element's `touchAction`, `undefined` unless the test sets it), built on Node's `EventTarget`, with `fire(target, type, props)` dispatching capture, target and bubble in a
    browser's order and every `addEventListener` and `removeEventListener` recorded, so a test checks that the listeners balance. **Its style object refuses
    every property write and `setAttribute('style'`, `style.cssText` and an assignment to `style` throw**, so an engine that writes a style any other way fails
    (the rule "style only through `style.setProperty`"). It is not a DOM.
  - **The harness page** `tests/harness/drag.html` (with `drag.css` and `drag.js`; dev-only, classic's CSP): a sticky 80 px header, `ul#list` of 40 `li.h-item`
    with a `.drag-handle` each, `#cells` (35 cells and three chips, one with an `<img>` and one with an `<a>`), two engines (`list`, `cells`), `?preset=<id>`
    for the matrix, no storage. **`window.__drag`** gives `list` and `cells` (the engines), `log` (plain records of every `start`, `drop`, `end` and `refuse`), `clicks`,
    `keys`, `order()`, `chips()`, `rerender()` (redraws the list with new elements: the source goes away mid-drag), `lock(id, on)` (a locked item's `canStart`
    refuses) and `openModal()` / `closeModal()`. `pointer-drag.spec.js` reads positions from the page and, for autoscroll, installs `page.clock` before the `goto`.

## Folio's validate (`folio-validate.js`, v1.9.0)

`validate()` and its limits, ported from Folio's feedback service as read at a75e784, with `VECTORS` (name, input, expected).
`tests/unit/folio-validate.test.js` runs the vectors and `net-feedback.test.js` runs every report it builds through `validate()`,
so the report stays in the shape the service takes; v1.9.1's route runs the same vectors. **No test reads `../Folio`.**

**From v1.9.1** `validate()`, `LIMITS` and `CONFIG` are `server/lib/report.mjs`' (the route runs them before it forwards),
and the helper re-exports them. `VECTORS` are the rows of **`report-vectors.json`** (`{ name, input, expected }`, `expected`
the whole answer), **the same bytes as `tests/server/report-vectors.json` in Folio's repository**: each repository runs them
over its own `validate()`. They hold the good report, both drops, each error, and every limit at its value and one over
(23 rows, counted in `tests/server/feedback-proxy.test.js` here and in Folio's server test). A change goes into both files,
written as `JSON.stringify(rows, null, 2)` and a final line break; `cmp` them.

## The stand-in Folio (`fake-folio.js`, v1.9.1)

`startFakeFolio({ key })` starts a server on 127.0.0.1, port 0, that answers `POST /api/feedback/mp` as Folio's route does
(with this repository's `validate()`); pass `folio.url` as `FEEDBACK_URL` and call `folio.stop` after the test.
`folio.requests` holds every request (`method`, `path`, `rawHeaders`, `headers`, `body` as text), `folio.received()`
resolves with the next one, `folio.reports` holds what it kept, and `folio.behaviour` makes it answer otherwise (a set
status, no `id`, a redirect, a long body, a drip, silence, a cut connection, a held answer): the file's header lists them.
Used by `tests/server/feedback-proxy.test.js`, `deploy-feedback.test.js` and `tests/e2e/app/feedback-send.spec.js`.

## Fixtures (`tests/fixtures/`)

- Files are named `v1-*.json` (classic data, hostile input, exports) and, from v1.2.1, `v2-*.json`. `.gitignore` has
  `!tests/fixtures/**`, so even a name like `todo-list-x.json` is committed.
- A fixture is data, never code: don't run strings from it anywhere but in the browser under test (they can be hostile).
- Load one in a spec with `JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-example.json', import.meta.url), 'utf8'))`.
  (The grep test only flags `index.html`, `js/` and `css/` reads; fixtures are fine.)
- Fixtures for storage (a `hw.tasks` array, a files list) go to `seed(page, ...)`. Export fixtures are what the import test
  uploads: `page.setInputFiles('#importFile', { name: 'x.json', mimeType: 'application/json', buffer })`.

## Server tests (`mpserver.js`)

`startServer({ dev, root, args, env, port })` starts a real `mp-server` process on a free port and returns
`{ port, url, root, stop() }`. `request(server, rawPath, { method, headers })` sends the path exactly as given (no
normalising), so traversal and encoding cases reach the server raw. `rawRequest(server, payload, { timeout })` sends raw
bytes over a plain socket, for request shapes node's http client refuses to build (CONNECT, an absolute-form target, a
raw 0xFF byte, a second Host header): `payload` is a latin1 string or a Buffer, and it resolves `{ raw, status, closed }`
(`status` is null when nothing came back, `closed` is false when the test gave up after `timeout` ms, 3000 by default).
`runServer({ args, env })` runs it to completion, for start-up failures, and resolves `{ code, stdout, stderr }`. Always
`await server.stop()` in an `after` hook. Both take `script` (another `mp-server.mjs`), `runServer` takes `timeout`, and a started
server also has `stderr()` and `until(pattern)`. `startServer` resolves at the `root:` and `port:` lines, so wait for a later line
(`until`) before comparing the whole output, and it fails on the child's `close`, not `exit`, so the stderr that explains a
failure (`EADDRINUSE`) is in its message. **Every wait for a child server is 30 s** (`startServer`, `runServer`'s default
`timeout`, `until`'s default): a loaded machine stalled single starts for about 10 s. `request` takes `body` (it sets
`Content-Length`) and sends no `Accept-Encoding`, so a test that wants gzip passes `headers: { 'Accept-Encoding': 'gzip' }`.
`copyServer(dest, { extra })` makes a production-shaped folder (`server/` without `routes/` and `lib/keys.mjs`, plus
`listSiteFiles`) and returns the script path; tests that read or copy the site's files iterate `SITE` or `listSiteFiles`.
A test that needs thousands of requests may use its own keep-alive agent, as `tests/server/allowlist.test.js` does, because
`request()` opens one connection per call. A streamed-file open failure is best simulated by giving `createReadStream` an `fs`
option whose `open` reports the error (it emits `'error'` with no `'open'`, as the OS does); destroying a stream after
construction emits `'open'` first and does not model it.

A test that spawns `mp-server` itself builds the child's environment with `childEnv(extra)`: the parent's environment plus
`extra` (an `undefined` value removes a variable), with `HOST`, `PORT`, `CSP_MODE` and the reminder and feedback settings
(`MP_KEYS`, `FEEDBACK_PROXY_KEY` and the rest) of the parent left out unless `extra` sets them.
`SERVER_SCRIPT` (the path of `server/mp-server.mjs`) and `REPO_ROOT` are exported for the same purpose.

## The soak and the performance test (v2.0.0)

- **`tests/server/reminders-soak.test.js`** runs the reminder server's real scheduler, schedules, devices and `ntfy.mjs` with `fakeTime` and a fake ntfy:
  six fixed seeds of 45 days each and 3 days on the real `openState` file, in every `npm test`. `MP_SOAK_DAYS=400 node --test
  tests/server/reminders-soak.test.js` is the long run (PowerShell: `$env:MP_SOAK_DAYS=400;` first). Under 40 days it skips the checks that need a long run.
  Its header lists what every step must keep and what a set clock excuses; a mutation of the server's modules goes into a scratch copy.
  `mount` and its helpers (`NOON`, `fakeTime`, `keysOf`, `folder`) are in `reminders.helpers.js`, shared with `reminders-scheduler.test.js`.
- **`tests/e2e/app/perf.spec.js`** (`@timing`, desktop only) times the draw and layout of 500 cards. Its gate is the fastest of five samples under 200 ms; the
  median on a quiet machine (a 1-minute load under 4) is the release's number: it prints both with the load, and they go into the version's Log.
- The other v2.0.0 tests are in their features' specs: the Edit dialog's Created line (`task-dialog.spec.js` D14), Tab from a focused heading
  (`components.spec.js` D11, `data-cleanup.spec.js` SC1), a long or U+202E address and an icon read once (`list.spec.js` L1e, L1f).
  `docs/progress/v2.0.0.traceability.md` maps every row of roadmap §10 to its tests; it is a record of 2.0.0 and no test reads it.

## Reference copies (`/__dev/ref/<name>/`, dev server only)

`live1.0` (commit `8a5ced6`, classic 1.0 as the live site serves it), `cp1` (tag `v1.1`) and `cp2b` (tag `v1.3`) are served from
a `git archive` copy on the same origin as the page under test (`server/lib/gitref.mjs`; `cp1` and `cp2b` are 404 until their
tags exist). They run as they did live, so a ref document gets **no CSP** (classic 1.0's inline `onload` handler runs).

**The CDN rewrite (v1.1.1).** Classic 1.0 loads three.js, marked and the Google Fonts CSS from the network, and the guard allows
no request to another origin. The server therefore rewrites an HTML document of a copy: the `src` of a `<script>` and the `href`
of a `<link>` whose whole quoted value is exactly one of these URLs become an absolute path to the vendored file of the same
version (`server/lib/refrewrite.mjs`, the `CDN_REWRITES` table):

| URL in the old commit | Served as |
|---|---|
| `https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js` | `/vendor/three/0.149.0/build/three.min.js` |
| `https://cdn.jsdelivr.net/npm/marked/marked.min.js` (unpinned; it served 15.0.12 on 2026-12-04) | `/vendor/marked/15.0.12/marked.min.js` |
| `https://fonts.googleapis.com/css2?family=Share+Tech+Mono&family=Inter:wght@400;600;800&display=swap` | `/vendor/fonts/2026-12-05/fonts.css` |

The rewrite is a tag-shaped textual match over the raw HTML, not a parser. It does not know comments or script text, and it does not
know which attribute a `src=` or `href=` belongs to. So a CDN tag inside an HTML comment or a script string is rewritten too, and so
is a known URL written as `src=` or `href=` inside another attribute's value of a script or link tag; an unquoted value and an
upper-cased URL are not rewritten. That is harmless: it only ever turns one of three known CDN URLs into its vendored same-origin
path, and its input is a fixed git ref, never the request. `tests/server/ref-rewrite.test.js` pins each of these cases, and
`server/lib/refrewrite.mjs` says the same in its header. It finds the tags with a linear scan, so a long run of unterminated tags
comes back unchanged and costs no more than its length.

Any other URL (another version, another host, a query added, a link or a string that is not a script `src` or a stylesheet `href`)
is left alone, and so is every other byte of every other file of the copy (`tests/server/ref-rewrite.test.js`). To teach it a URL,
add a row to the table and to the server tests. `tests/e2e/infra/ref-live1.spec.js` boots `live1.0` through it: theme applied,
particle canvas, start-up code ran, no request to another origin. It seeds `lastLoadedVersion` with classic 1.0's own `VERSION` as
a literal (from `git show 8a5ced6:js/globals.js`), not `knownUser()`: after v1.1.6 bumps the working tree's `VERSION`, classic 1.0
would otherwise fetch its version notes (B17).
