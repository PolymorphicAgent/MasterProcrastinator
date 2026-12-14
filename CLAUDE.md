# CLAUDE.md

Guidance for Claude (and other agents) working in this repository.

**New machine or fresh clone: `docs/agents/new-machine.md` first.** Where the work stands: `docs/progress/state.md`. The owner's
standing instructions and open questions: `docs/decisions.md`. How agents are run and the rules every agent prompt carries: `docs/agents/`.

## What this is

**Master Procrastinator**: a fully client-side task manager, live at <https://todo.polimorph.dev>.
Vanilla HTML/CSS/JS with **no build step and no package manager**. Tasks live in `localStorage`,
and file blobs (icons, attachments) live in IndexedDB. The owner built it in three weeks as a
college freshman and uses it every day, so **real user data is at stake**: never change storage
keys or data shapes without a migration.

## Running it

```powershell
node server/mp-server.mjs --dev --port 8080     # or: npm run serve (--dev, port 8080 by default)
```

Then open <http://localhost:8080>. A server is required, not `file://`: `showReadme()` fetches `ABOUT.md`
and the version notes with absolute paths. `.claude/launch.json` defines this as the `site` preview. It needs Node 24 (`.nvmrc`).
Another port: `PORT=8081 npm run serve` (PowerShell: `$env:PORT=8081; npm run serve`). `README.md`'s Development section is the short
form of this and of Testing below (`npm ci`, `npm run serve`, the test commands with `MP_WORKERS`, `npm run doctor`).

- `mp-server` is Node with no dependencies. It serves **the folder that contains its own `server/` directory** (or
  `--root <dir>`) and prints its absolute root and port at start, so **to check a worktree, run that worktree's own
  `server/mp-server.mjs`**, never the main checkout's. `--port 0` picks a free port. It is the production server too
  (v1.1.5): without `--dev` it is in production mode, which v1.1.6 deploys at CP-1. Its command line is `lib/cli.mjs`'s
  `parseArgs(argv, env)`: `HOST` (default 127.0.0.1) and `PORT` (default 8080) are the defaults of `--host` and `--port`,
  and **unset means absent or empty**; `--new-key <label> [args...]` (first argument; needs `server/lib/keys.mjs`, which
  arrives with reminders in v1.8) starts no server.
- **Only an allowlist is served** (`server/lib/allowlist.mjs`: `SITE`, `DEV_ONLY`, `isAllowed`, `listSiteFiles`), in every
  mode: `index.html`, `ABOUT.md`, `js/`, `css/`, `img/`, `vendor/`, `version-readmes/`. `--dev` adds `tests/harness/` and
  `src/`. Everything else is a 404, and in production `/__dev/...` is just a missing path: `package.json`, `README.md`,
  `CLAUDE.md`, `docs/`, `server/`, `tests/`, `proposals/`, `latest.json` and dotfiles, even through `npm run serve`. A refusal
  never says why. A link inside an allowed folder is served only if its real path is allowed too. The status contract: 200
  or 304; 301 for an allowed directory without its slash; 400 for a target that is not a path or does not decode; 404 for
  everything else that decodes (dotfiles, traversal and escapes too; v1.1.0 answered 403); 405 (`Allow: GET, HEAD`) for any
  other method; 503 for a file-system error that outlives one retry (one stderr line). **A spec or test that needs a path
  outside the allowlist is a finding, never a new allowlist entry.**
- `--dev` binds only to loopback (it refuses a non-loopback `HOST`), answers only requests whose `Host` header is
  `localhost`, `127.0.0.1` or `[::1]` with its own port (`server/lib/devguard.mjs`), and turns on the dev-only features:
  the `X-MP-Root` header, `tests/harness/`, `src/`, `/__dev/fault` (a test's switch for a fault mode, below) and
  `/__dev/ref/<name>/` (`live1.0`, `cp1`, `cp2b`: a `git archive` copy of an older commit; its HTML documents get the
  CDN-to-`vendor/` rewrite of `server/lib/refrewrite.mjs`, exact URLs only, so an old commit runs without the network).
  Without `--dev` none of them exists, and its start line `dev-only features on: ...` is not printed. An answer given before
  the `Host` check has passed (step 0, the check's own 403, the `clientError` answers) never carries `X-MP-Root`, so a page
  that reached the server under a foreign name learns nothing about the checkout.
- **Request order** (`create-server.mjs`): step 0 and 1 are one function, `answeredEarly` (the `/api/` marking, then an
  HTTP/1.1 request without `Host` gets 400, then in dev the `Host` check's 403), then the path (400 or 404 for a
  refusal), `/__dev/fault` (dev), the module's `/api/reminders/...`, the method check (405), `/api/health`, `/__dev/ref/`
  (dev), `/sw.js`, and the static files. A response is an `/api/` one when the first
  non-empty segment of the raw target is exactly `api` (case-sensitive): it carries `Cache-Control: no-store`, whichever step
  answers it, refusals included. Node's own answers before a request exists (`clientError`: 431, 413, 408, 400; a bare 417
  for an `Expect` other than `100-continue`, through `checkExpectation`) are made by `client-errors.mjs` and `answeredEarly`,
  with the base headers and `Connection: close`.
- **Headers and cache.** Every response carries the header set of `server/lib/headers.mjs` (HSTS in production only),
  **dev mode included**, so the tests run under the production policy. Classic's documents get the classic CSP
  (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self';
  connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`): no inline script
  and no inline event handler, and nothing from another origin. `next.html` gets the stricter new-app CSP, and the
  `/__dev/ref/` copies get none (they run as they did live). **`CSP_MODE`**: unset, empty or `enforce` sends
  `Content-Security-Policy`; `report-only` sends the same per-kind policy as `Content-Security-Policy-Report-Only`, with no
  `report-uri`; any other non-empty value makes the server exit 2. It applies in dev too, and `cli.mjs` reads it.
  `Cache-Control` is `no-store` under `/api/`, `no-cache` elsewhere, and `public, max-age=31536000, immutable` only for a
  200 or its 304 on a regular file under a versioned `vendor/` folder (`isVersionedVendorPath`: `vendor/<name>/<x.y.z>/...`,
  or `vendor/fonts/<YYYY-MM-DD>/...`). Files carry a content-hash ETag (`static.mjs`), gzip when 1 KiB or more and accepted
  (`Vary: Accept-Encoding`), and no `Last-Modified`; files up to 8 MiB are cached in memory (64 MiB in all), larger ones
  stream.
- **`/sw.js` is a route, not an allowlist entry.** The root's own `sw.js` when it is a regular file whose real path is
  `<root>/sw.js`, else the built-in **tombstone** (`server/lib/tombstone.mjs`, `TOMBSTONE_JS`: a worker that retires every
  installed service worker; `no-cache`, ETag of its bytes, no CSP; its bytes are frozen into every checkpoint). In dev the
  worker of the first active fault mode (`server/lib/fault.mjs`, `FAULT_MODES`, one row `dummy-sw` until later versions add
  theirs) comes first; `POST /__dev/fault` (dev only, header `X-MP-Dev: 1`, body `{"mode","on"}`: 204, 403, 400, 405 with
  `Allow: POST`; no CORS headers; in memory, per process) switches it.
- **The optional reminders module (v1.8's hook).** `server/routes/reminders.mjs`, when present, is imported and its
  `mountReminders(env)` called before the server listens, both inside one 5 s deadline that starts before the import. A late
  import is never mounted, a mount or a result of the wrong shape (no `handler` and `close` functions) that settles late is
  closed. A missing file is no module; a module that fails to import or mount, returns the wrong shape or misses the
  deadline is `misconfigured`, one generic line goes to stderr, and the site keeps serving. `GET` and `HEAD /api/health`
  answer `{"ok":true,"reminders":"off|on|misconfigured"}` (`no-store`; that path only); v1.1.6's check-host and CP-1 rely on
  it. The routes under `/api/reminders` reach the module's handler only while its `state` is `on` (404 otherwise).
- **Shutdown, logging, timeouts.** SIGTERM and SIGINT stop the server in order (`lifecycle.mjs`: stop accepting, drain
  open responses for 5 s, close every module) and print `mp-server: stopped`; at 8 s it prints `mp-server: stopped (deadline)` and exits 1.
  The server prints no access log: only the start lines (`mp-server (dev|production mode)`, `root:`, `port:`, `url:`, and in
  dev the features line), the shutdown line, start-up errors and `mp-server: <fixed message> (<code or name>)` error lines
  (`log.mjs`: what an error line may hold). Request, headers and keep-alive timeouts are set (`timeouts.test.js`); there is
  no write timeout.
- Port 8080 is the owner's. Agents and tests use `--port 0` or `MP_PORT`, and never bind 8080, 8090 or 8191.

## Layout

| Path | Role |
|---|---|
| `index.html` | All markup: header, two list panels, the settings / item / readme `<dialog>`s, the Put back question's `#putBackDialog`, and the `#itemTemplate` card template. Loads three.js 0.149, `marked` and the fonts from `vendor/`, and nothing from another origin. |
| `js/globals.js` | `VERSION`, the `els` DOM cache, the global `state` object, IndexedDB constants, the three.js scene/camera, and the renderer: created only after `webglAvailable()` could make a context on a scratch canvas (and in a `try`/`catch`), so `renderer` is `null` without WebGL. `_listURLs` (the list's object URLs, v1.1.4) and `_dialogObjectURLs` live here too, and `state` holds `particlesCount` and `particlesMax`. |
| `js/store.js` | Classic's storage layer (v1.1.2; the file layer is v1.1.3's), loaded after `globals.js` and before `utils.js`; no DOM at top level. **`tasksCommit` is the one function that writes `hw.tasks`** (re-read, unreadable check, seal check, patch the fresh list, write the seal and then the list; queue and 250 ms re-read on a seal mismatch, then the Put back question: `storeRespond` opens it, `storePutBackAnswer` answers it), `storeLoadBegin` / `storeSync` / `storeResync` / `storeFlush` (the load check, `storage` events, the check when the load has finished or the tab is shown again, adoption held back by a dialog or a drag), the patch helpers and the item normalizer (`patchTaskItem`, `normalizeTaskItem`, `findTaskIndex`, `moveTaskInList`), `sealOf`, `buildRawExport`, and the custom-theme read-modify-write (`mergeThemeOverwrite`, `themesCommit`). **Added in v1.1.3:** `storeSettled()` (a promise for the end of the 250 ms settle, for code that reads storage without committing), `storeDraw()` (the one way the layer draws; R1), the `revertOnFail` commit (`storeApply` changes nothing on screen and the result carries `readRaw` and `readWasList`, which `storeAdoptFailedRead` adopts: the import and the inline move), the guard around `done` (`storeFinish` rethrows an error of a `done` from a timer, so the queue drains), the file layer (`isFileId`, `generateFileId`, `dataURLToBlob`, `listKeyCommit` for `mp.pendingDeletes`, `queueFileDeletes`, `queueFreedFiles`), `importFileInfo`, and the inline-data rule (`inlineIconOf`, `isInlineAttachment`, `holdsInlineData`). The page-side effects (`render`, the busy class, the notices, "is adoption blocked") go through `storeUI`. **Added in v1.1.4:** the Put back rule (B29: `storeSeen`, `storeNoteEvent`, `storeClassify`, the generation-counted decision timer `storeArm` / `storeDisarm`, `storeGuarded`, the held answer `storeHeld`, `storeThirdCase`), the marker (B33: `storeWriteMarker`, called by the load and by Keep, and `storeMarkerHold`, the 24 h hold on `performance.now()` that `dueDeletesMayRead` asks), `particleSettingsOf(rawCount, rawMax)` (B14, §4.5: the count and Max as the stored strings give them) and `newExportHold` (item 26: the export file's text cut into parts, one `Blob` per stored file). |
| `js/untrusted.js` | Untrusted text and files (v1.1.3), loaded after `store.js` and before `utils.js`; **pure: no DOM, no storage and no global but `URL`**, so the unit tests load it into a vm (`tests/helpers/untrusted-vm.js`). `renderDescription(text)` is the only way a description reaches `innerHTML` (B6, B2): the accepted links are cut out first and replaced by placeholders (U+E000, an index, U+E001), the rest is escaped, today's Markdown rules run on the escaped text (the list rule is the named step `markdownListItems`, `^(\s*)(?:[-*] (.*$))?` with a replacer: linear in the text where the older `^\s*[-*] (.*$)` was quadratic in a run of line breaks, R8; a unit test compares it with the older regex on 30,000 short strings), and the anchors are put back in one pass with a replacer function; its output holds only `a, b, i, code, h1, h2, h3, blockquote, ul, li, br`, with `href`, `target="_blank"` and `rel="noopener noreferrer"` on `<a>` only. A link is `[label](url)` (the url ends at the first `)`) or a bare `https?://` URL, which ends before trailing punctuation (`.,;:!?'"*`, and a `)` the URL didn't open: the owner's rule of 2026-12-07), and only a string that passes `isSafeLinkURL` (http or https, no whitespace or control character, `new URL()` accepts it, no credentials) is linked; the href is the typed string, never `url.href`. Also `escapeHTML`, and the file-type helpers `sniffFileType(head)` (PNG, JPEG, GIF, WebP, AVIF and PDF by their first 32 bytes), `fileKind(blobType, head)` (a sniffed type wins, else the Blob's own type: `text/plain`, `svg`, `other-image`, `unsafe`; the labels in a file are never read), `isSafeImageKind` and `pillBlobType`. |
| `js/utils.js` | `loadLocal` (reads the list through the store, then `moveInlineFiles`: inlined dataURLs into IndexedDB through the commit's load-only entry; there is no `saveLocal` any more), `writeSetting`, `onPageLoad` (first-visit README, version-notes check, 20-minute `periodicTasks`; it runs from the `load` listener this file registers, since `index.html` has no inline handler), `processDueDeletes` (the deferred deletion of files, v1.1.3: it runs at the end of `loadLocal` and from `periodicTasks`), date formatting, the IndexedDB helpers (`putFileBlob(blob, name, type, id, deadlineMs)`, `getFileRecord`, `deleteFileById`: each with a deadline and a once-only settle), `fileBlobOf(rec)` (a record whose `blob` isn't a Blob is a dangling reference), the viewing of stored files (`fileInfo`, `fileRaster`, `iconSourceFor`, `typedObjectURL`: the convention "Stored and imported files are untrusted" below), `showReadme` / `showVersionReadme` (their error is a red `<p>` with the message as text; the notes are fetched by the relative path `version-readmes/<major>.<minor>.md`, B17, and `onPageLoad` survives any stored `lastLoadedVersion`, B4), and drag-and-drop. **Changed in v1.1.4:** `writeSetting(key, value)` returns whether it wrote (a failure shows the save-failure message once; `null` removes the key); `fileInfo` reads a file's head only (`{ kind, decodes }`: no decode check; `createImageBitmap` runs only in the `other-image` raster, and `fileRaster` drops a late raster's entry only after that raster has settled, B36); `listObjectURL(id, blob, type)` and `revokeUnusedListURLs(drawnFileIds)` keep one object URL per stored file and type across draws (`_listURLs`); `setStoredImage(img, url, info, fallback, isCurrent)` gives an `<img>` its `blob:` URL and the `error` handler that shows the placeholder; `blobToDataURL` always ends (`onload`, `onerror`, `onabort` and a deadline). |
| `js/app.js` | `render()` (read-only) / `renderItem()` (a card resolves to its task object, not to `data-id`; a task field that isn't the type classic expects never stops the draw: `textOr(value, fallback)` in `js/utils.js` gives a title `'(Untitled)'`, a color `'var(--primary)'` and an attachment name `'file'` unless they are non-empty strings, and the sorts and the filter read a title or a due that isn't a string as `''`, v1.1.3 R10), CRUD (`openEditor` with its form snapshot, the submit handler, `removeAttachment`, `deleteTask`, `duplicateTask`, `toggleComplete`: each a mutation through `tasksCommit`), export, keyboard shortcuts, the theme toggle button, `initApp`. **Changed in v1.1.4:** the Edit dialog's attachment ✕ only stages a removal in `stagedRemovals` (Cancel, the close button and Esc discard it; Save copies the set before its first `await`, filters the fresh item's attachments by id and queues only what it removed, B9); Enter saves only from `#titleInput` and `#dueInput` with no question open, and `n` opens New Task only on a bare page (B10, B32, O2); `runExport` is single-flight with a disabled "Exporting…" button restored in one `finally` (O3); `buildExportTasks(tasks, down, run)` leaves out one stored file whose bytes can't be read, with its marker, and names it (`run.unreadable`, B35), reads only file ids (B34) and holds its encoded parts in `run.hold` (a fresh `newExportHold` for every build attempt), and `exportTasksFile` makes the file's `Blob` from those parts; the 🌗 button reads `state.themeSystem.activeThemeId` (B25). |
| `js/triggers.js` | Button/checkbox wiring, import, the settings toggles, the `storage` listener (it calls `storeNoteEvent(e)` first and `storeSync()` after, v1.1.4). Nothing saves on `beforeunload` or `visibilitychange`. Since v1.1.4: the settings form's `submit` is cancelled (B11), the bottom Close is `#closeSettingsBottomBtn` (B1), the version choice's two radios write `mp.classic` through `writeSetting` (A12, `showClassicChoice` reads it whenever Settings opens), and the count and Max fields write before they change the state (B14). |
| `src/core/time.js`, `src/core/markdown.js` | The new app's first core modules (v1.2.0): ES modules with no imports, no DOM, no storage and no clock of their own (the caller passes today and now), served only with `--dev` until v1.3.1, and imported by nothing shipped yet. `time.js`: dates as `'YYYY-MM-DD'` strings and day numbers (`isDate`, `addDays`, `daysBetween`), local instants (`instantOf`: a gap moves forward, an overlap takes the earlier instant; `localDate`, `localTime`), the due labels (`relativeDue`: "due in N days", "overdue N days"; `dueState`), F3's fixed English formats and 12-hour clock, Sunday-start week grids and rolling strips, and the all-day reminder time (`'HH:MM'`, default `09:00`) with `reminderInstant` (whole days move the date, the rest is elapsed time). `markdown.js`: `parseMarkdown(text)` gives a token tree (text, break, link, code, bold, italic, and list and item for lines that start with `- `), never HTML, for user text only (the project's own Markdown goes through `marked`); its links are classic's links (a port of `js/untrusted.js`'s scan, checked by a parity test), `href` and `title` are `new URL()`'s `href`, and a link's shown text is shortened over 40 code points (R3), the host never cut. |
| `src/core/adapters.js`, `schema.js`, `ids.js`, `bus.js`, `semver.js` | The new app's data layer (v1.2.1): ES modules with static imports, unit-tested in Node, served only with `--dev` until v1.3.1, and imported by nothing shipped yet. **`adapters.js` is the only module that touches `localStorage`, `indexedDB` and `navigator.locks`** (`core-greps.test.js` fails on any other `src/` file that names them): `createLocalAdapter({ storage, events, readOnly })` (`get`, `set` for strings only, `remove`, `keys`, `onChange` for another tab's `storage` events), `createIdbAdapter({ factory, readOnly, names })` over classic's `masterProcrastinator` database, which it opens only with the literal version 1, never upgrades and never deletes (`open` with a 5 s timeout; `get`, `keys`, `put` and `delete` are one transaction each with a 10 s deadline; a `fresh` put that passes its deadline aborts and deletes its own id), `ReadOnlyError`, `createAdapters({ mode })` (`'real'`, or `'preview'`: the same objects read-only, which refuse every write before the browser), `createLocks()` (`navigator.locks` as `kind: 'web'`, else a first-in first-out queue per name in this page as `kind: 'local'`; names `LOCK_TASKS` and `LOCK_PREVIEW`) and `sealOf` (§4.1's seal). **`schema.js`**: `parseJSON` (drops `__proto__`, `constructor` and `prototype` at every depth, without recursion), `readVerdict(key, raw)` (`absent`, `empty`, `ok` or `unreadable` for each read-modify-write key of `KEY_RULES`), `itemView`, `listView` and `patchItem` for `hw.tasks` items (`ITEM_FIELDS`), `settingsView`, `patchSettings`, `clampSetting` and `seedSettings` for `mp.settings` (`SETTINGS_FIELDS`), `tilesView` and `patchTiles` for `mp.tiles`, and classic's inline-data rules word for word. **`ids.js`**: `isFileId` (the one test of `^f_[a-z0-9]+$`), `newFileId` (`f_` and 12 characters) and `newTaskId` (`t_` and 12) from `crypto.getRandomValues`. **`bus.js`**: `createBus` (an in-page publish and subscribe). **`semver.js`**: `parseVersion`, `isVersion` and `compareVersions` (SemVer 2.0.0, numbers compared as numbers). |
| `js/themeSystem.js` | Preset + custom themes (CSS variables written inline on `<html>`), tiles, editor (a `<div>`, not a nested `<form>`, since v1.1.4: B1), theme import/export. Closing Settings, by any way, puts the active theme back in the page and in the editor (B31). |
| `js/particles.js` | The three.js particle background (mouse repulsion, click ripples, hue cycling). It does nothing that needs a renderer when `renderer` is `null`; the particle settings still work as settings. Count and Max (v1.1.4, B14): defaults 5,000 and 10,000, both capped at 1,000,000. |
| `js/slider.js`, `js/shadowPicker.js` | Widgets in the settings theme editor. |
| `css/*.css` | One file per concern. `styles.css` holds the base variables and a legacy `[data-theme="light"]` block. |
| `vendor/` | The libraries and fonts classic loads, copied from their npm tarballs and never edited: `three/0.149.0/build/{three.min.js,three.module.js}`, `marked/15.0.12/{marked.min.js,lib/marked.esm.js}`, `@fontsource/{inter,share-tech-mono}/5.3.0/` (the woff2 files), each with its license, and `fonts/2026-12-05/fonts.css` (the 22 `@font-face` rules of the Google Fonts CSS of that date, pointing at the local woff2 files). `vendor/MANIFEST.json` records every file's package, version, tarball URL, license and sha256; unit tests check that the manifest and the folder agree. `.gitattributes` marks `vendor/**` as `-text`, so the bytes stay as packed. |
| `server/mp-server.mjs`, `server/lib/` | The static server, in production and dev mode (see Running it), and its libraries: `create-server.mjs` (the request order; exports `isApiTarget`), `allowlist.mjs` (what is served), `paths.mjs` (path resolution, the allowlist's second check on the real path, the not-found codes, `withFsRetry`), `static.mjs` (content-hash ETag and 304, gzip, the memory cache, the immutable rule; `serveBody` for bytes that are not a file), `headers.mjs` (the header set, the two CSPs, `CSP_ENABLED = true`, `CSP_MODE`, `CACHE_DEFAULT`, `CACHE_IMMUTABLE`, `CACHE_API`, `isVersionedVendorPath`, `parseCspMode`, `cspHeaders`), `cli.mjs` (the command line as a pure function), `client-errors.mjs` (what Node answers on its own), `devguard.mjs` (the dev guards: loopback checks and the `Host` check; it was `addr.mjs`), `log.mjs`, `modules.mjs` (the optional `server/routes/reminders.mjs` hook), `lifecycle.mjs` (shutdown), `tombstone.mjs` and `fault.mjs` (`/sw.js`'s worker and the dev fault table), `gitref.mjs` (`/__dev/ref/`; since v1.1.6 a git failure other than a missing ref, exit code 1, is logged as one fixed line per label per store, never a path or git's own text, and answers 404), `refrewrite.mjs` (the CDN-to-`vendor/` rewrite of those copies), `mime.mjs` (the fixed MIME list). `server/routes/` and `server/lib/keys.mjs` are optional files that v1.8 adds: `copyServer` and the allowlist test leave them out. |
| `tests/` | `unit/` and `server/` (`node --test`), `e2e/classic/`, `e2e/core/` (the core modules and the adapters in each engine), `e2e/infra/`, `e2e/sw/` (the tombstone's specs) and `e2e/helpers/` (Playwright), `helpers/` (guard, seed, urls, paths, mpserver, workers, swserver, rawchrome, and since v1.1.6 deploy-parse, repo-lint, machine-patterns, docs-commands; since v1.2.1 `fake-storage.js` and `fake-indexeddb.js`, fakes of the browser's storage that the unit tests hand to the real adapters; see its README), `harness/` (`sw-page.html` and `sw-page.js`; `time-markdown.html` and `.js`, v1.2.0; `core.html`, `core.js` and `adapter-contract.js`, v1.2.1, the contract of the adapters run in Node over the fakes and in each browser over the real storage), `fixtures/` (`v1-*.json`, `v2-*.json` from v1.2.1, and `vendor-sources/`: the saved `npm view` metadata and Google Fonts CSS that `vendor/` was made from), `global-setup.js`, `run-e2e.mjs`. `e2e/helpers/` (v1.1.4) holds a spec of a test helper (`read-files.spec.js`), outside `e2e/infra/`. |
| `package.json`, `playwright.config.js` | Dev tooling only (not served): the scripts below (`npm run doctor` since v1.1.6), and the one devDependency, `@playwright/test` 1.64.1. `package-lock.json` is committed. `package.json` also declares `engines.node >=24` (npm only warns on another version, `EBADENGINE`; nothing sets `engine-strict`), and `.nvmrc` holds `24`. `tests/helpers/workers.js` (`workersFor`, `checkE2eArgs`) sizes the e2e workers (Testing, Ports). `playwright.config.js` pins the browser's locale to `en-US` (no time zone). |
| `ABOUT.md` | The in-app About page (first visit, Settings → About). `README.md` is for GitHub only. |
| `docs/decisions.md` | The owner's decisions for 2.0. Read before planning. |
| `docs/roadmap.md` | The plan to v2.0.0, one branch per sub-version. Agents follow its §2 (process) exactly; §4 is the storage contract between classic and the new app. |
| `docs/roadmap-review.md` | The Opus review rounds of the roadmap and how every finding was resolved. |
| `docs/progress/` | One progress file per sub-version (format in its README), the checkpoint log `checkpoints.md`, and **`state.md`**: the one-page state of the whole project (what is in flight, the merge order, the time gates, the machine profiles, the known load flakes), rewritten in place. Resume interrupted work from here (roadmap §2.5). |
| `docs/agents/` | How the parent runs agents: `README.md` (roles, workflow shapes, result fields, caps, the fallback, planning a version), `rules.md` (the rules block every agent prompt includes) and `new-machine.md` (a fresh clone or a new machine, the first message for a new session, worker sizing). |
| `tools/look.mjs` | The look check of a UI version: serves a base tree and a head tree (each its own `mp-server`), screenshots the same scenes at 1440, 1024 and 390 px in Midnight and Soft Light, and compares them pixel for pixel. The parent runs it in Finalize (its header says how); its output goes to the git-ignored `test-results-look/`, which no test run empties. |
| `tools/check-host.mjs` | The deploy check (v1.1.6): `node tools/check-host.mjs --origin <url> --repo .` judges a running server (the pre-check on the homelab, a local production server) and `--public <https://host>` the same site through Cloudflare, against the repository's own files and `server/lib/{headers,allowlist,mime,tombstone}.mjs`. One line per **check id** (`content-type`, `cache-control`, `security-headers`, `hsts`, `csp`, `private-paths`, `sw-js`, `bytes`, `health`, plus `etag` and `gzip` in origin mode, `https-redirect` and `cache-as-delivered` in public mode); tests assert on ids, never on prose. Raw `node:http(s)` (no `fetch`), TLS verified, at most 4 requests in flight, no body, header value or machine path in any detail; `--json` gives `[{ id, ok, detail }]`; exit 0, 1 (a check failed), 2 (a usage error). It fails on a `--dev` server, a Report-Only CSP, a `Clear-Site-Data` or `X-MP-Root` on **any** response it fetched (`security-headers` runs last and judges them all), a changed byte, an edge's `max-age` and a challenge page; a failed request on `/` in public mode is the one failure `reachable` (never `challenge`). Tests: `tests/unit/check-host.test.js` (canned responses), `tests/server/check-host.test.js` (real servers, each negative case with its exact id set) and `tests/server/check-host-public.test.js` (a proxy that plays Cloudflare). |
| `tools/check-container.mjs` | The container check (Linux only; `--help` is answered everywhere): run **inside the container** from a single-file mount (the README's `docker compose run` command), it checks `user` (not root, no group 0), `data` (a probe file written at 0600 and removed), `resolver` (the image's own `paths.mjs` refuses links out of its root), `pid1` (docker-init or tini running `node server/mp-server.mjs`), `caps` (`CapBnd` and the other `Cap*` fields zero, `NoNewPrivs` reported but not required, since the homelab's Docker can't exec under it: a zero `CapBnd` is what proves `cap_drop: [ALL]`) and `read-only` (`EROFS`; `EACCES` fails). Self-contained (it imports only the image's `paths.mjs`); a probe file is `.mp-check-<pid>-<hex>` in the data folder, a name v1.8 must ignore. `tests/unit/check-container.test.js`. |
| `tools/doctor.mjs` | `npm run doctor`: a read-only report of the machine (OS and shell, Node against `engines.node`, git and the pinned `live1.0` commit and tags, `@playwright/test` against the pin and the four browser executables, CPUs, RAM, disk, the repo path) with a fix command under each failure, and the suggested `MP_WORKERS` (new-machine.md's formula with a divisor of 2.5, capped at 8). It prints no git output, user name, host name or home folder (`~`). `npm run doctor -- --watch -- npm test` runs the command, counts the load-class failure strings and reports the lowest free RAM and the wall time. `tests/unit/doctor.test.js`. |
| `deploy/`, `.dockerignore` | The production image and how it runs (v1.1.6; nothing here is served). `deploy/Dockerfile` (one stage, `node:24.22.3-trixie-slim`, no npm, the `server/` folder and one `COPY` per `SITE` entry owned by root and read-only, `USER 1000:1000`, `CMD ["node", "server/mp-server.mjs"]` with no `--dev`), `.dockerignore` (`*`, then one `!` line per `SITE` entry and `!server`), `deploy/docker-compose.mp.yml` (project `mp`, `pull_policy: build`, `init: true`, read-only, `cap_drop: [ALL]`, one data bind at `/data`, the loopback port `127.0.0.1:8385` that the host-network cloudflared reaches, a healthcheck on `/api/health`), `deploy/.env.example` (`CSP_MODE`, `MP_DATA_DIR`) and `deploy/README.md` (setup, the two pre-checks, Cloudflare, cutover, rollback, redeploy). **A version that adds a served path changes `server/lib/allowlist.mjs`, `deploy/Dockerfile` and `.dockerignore` in one commit**; `tests/unit/deploy-agreement.test.js` (the three agree, the image's instructions), `deploy-compose.test.js`, `deploy-readme.test.js` and `tests/server/deploy-image.test.js` (the image tree started as the image starts it) fail otherwise. Their parsers are `tests/helpers/deploy-parse.js`, which refuses what it doesn't know. No Docker runs in the tests. |
| `version-readmes/<major>.<minor>.md` | "What's new" notes shown once after an upgrade. |
| `latest.json` | Intended as the remote "latest version" marker (not wired up yet). |
| `proposals/` | Design mockups (not part of the app). |

Script order matters: they are plain globals loaded in sequence from `index.html`
(`globals → store → untrusted → utils → slider → particles → themeSystem → shadowPicker → triggers → app`).

## Data model

`localStorage` keys (all prefixed `hw.`, from the app's "homework" origins):

- `hw.tasks`: JSON array of `{ id, title, due ('YYYY-MM-DD' or ''), description, color, iconId|null, attachments: [{id,name,type}], completed, createdAt, updatedAt, completedAt }`
  (`updatedAt` and `completedAt` are the mutation stamps of §4.3, written by classic from v1.1.2; older tasks have neither, and unknown fields are kept).
  Entries that are not objects (a `null`) are kept in place on every write and not shown. **Unreadable** = present, not `''`, and not
  parseable to an array; an unreadable list is never written (mutations are refused), `''` and an absent key are an empty list.
- `hw.tasksSeal`: `"<length>:<8 hex>"`, the JS string length and the 32-bit FNV-1a hash (over UTF-16 code units) of the exact `hw.tasks`
  string (frozen, vectors in `tests/fixtures/seal-vectors.json`). Every writer writes the seal first and then the list; a missing seal is
  written on load. `hw.tasksSealBroken`: a timestamp, written when classic finds a broken seal on load (a classic 1.0 tab wrote the list), and, from v1.1.4, by Keep when it reseals (B33; one helper, `storeWriteMarker`, for both). If its write throws, the tab still reseals and holds its own processor for 24 h on `performance.now()` (`storeMarkerHold`).
- `hw.sort`, `hw.particles` ('1'/'0'), `hw.particlesCount` and `hw.particlesMax` (a decimal integer string from 0 to 1,000,000, and both are capped at 1,000,000: roadmap §4.5, §4.12 and D28; `particleSettingsOf` reads them: the count defaults to 5,000, Max to the larger of 10,000 and the count, the count is clamped to Max). `hw.autosaveAttachments` ('1'/'0') is old data: since v1.1.4 (B7) classic neither reads nor writes it and leaves a stored one alone.
- `mp.classic` (v1.1.4, A12): `'1'` for "Stay on 1.1", absent for "Move me to the new version" (the default); a shared key of §4.12 that classic writes only from the two radios of Settings, as `'1'` or a removal, and the new app reads.
- `hw.mp_custom_themes_v1`, `hw.mp_active_theme_v1`
- `mp.pendingDeletes`: `[{ id, notBefore }]` (frozen), the files that an action stopped using, each to be deleted once `notBefore` (the action's time + 24 h) has passed and nothing references the file. `mp.protectedFiles`: `[id]`, written by v2 only; classic reads it and never writes it (roadmap §4.8).
- `mp.settings` (an object) and `mp.tiles` (`{ colors: [hex], icons: [fileId] }`): the new app's keys (roadmap §4.5; the fields, valid values and defaults of `mp.settings` are `SETTINGS_FIELDS` in `src/core/schema.js`). Classic neither reads nor writes them, and nothing writes them yet. Unknown fields and unknown values in known fields are kept. The read-modify-write keys of §4.4 (`hw.tasks`, `hw.mp_custom_themes_v1`, `mp.settings`, `mp.tiles`, `mp.pendingDeletes`, `mp.protectedFiles`) each have a verdict (`readVerdict`): `''` counts as an empty value for every one but `mp.protectedFiles`, which classic reads as unreadable, and a string that doesn't parse to the key's top-level type (an array, or an object that is not an array) is unreadable.
- `noFirstVisit`, `lastLoadedVersion` (un-prefixed). Users from before 2026-01-14 have `noFirstVisit` but **no** `lastLoadedVersion`.

IndexedDB `masterProcrastinator` v1, store `files`: `{ id: 'f_…', blob, name, type }`.
Tasks reference blobs by id, and several tasks may share one (duplicates do).
**An action never deletes a file record that something may still use.** One that stops using a file (deleting a task, the ✕ of an attachment, replacing an icon, Clear completed, an import that overwrites, Put back) appends `{id, notBefore}` to `mp.pendingDeletes` in its `done`, for a `'written'` commit only (`queueFreedFiles` in `js/store.js`: the ids it stopped using minus the ones the written list still references), and `processDueDeletes` deletes a due entry only if neither `hw.tasks` nor `mp.protectedFiles` references it and no later entry for the same id is still in the future. The only immediate deletes are records that nothing ever referenced (the ids of a save, an import or the inline move that didn't commit), through `deleteFileById`, never aborted. File ids are `^f_[a-z0-9]+$` (`isFileId`, `generateFileId`), chosen **before** the put. A save whose own `hw.tasks` write fails (R18) keeps its change on screen, so it deletes nothing at once, but it **queues the records it wrote** like every release: the next mutation or a reload drops the change, and a later write that stores it keeps them (the processor deletes a record only when no stored list references it after 24 h). Its replaced icon is queued only for a `'written'` result. A save that Put back's failed write dropped (`result.dropped`, R3) never ran: it deletes its records at once and keeps its dialog open. The processor also waits **24 hours after a broken seal** (R6): `dueDeletesMayRead` stops the run while `hw.tasksSealBroken` holds a finite number within 24 h of now, behind or ahead of it (one that isn't a finite number is ignored), because another 1.1 tab may still put back a list that references a file the 1.0 list dropped.

Export format: `{ version: 1, exportedAt, tasks }` with blobs inlined as dataURLs (`iconDataURL`, `attachments[].dataURL`). Since v1.1.4 the file is written from parts (one `Blob` per stored file's data URL, `newExportHold`) and is byte for byte what one `JSON.stringify(…, null, 2)` of the same tree gives; a stored file whose bytes can't be read is left out and marked `omitted: true` (B35).
**Keep import backward compatible with every export ever made.**

From 1.1 on, classic and the new app share this storage under roadmap §4 (read-modify-write for every shared key, the
`hw.tasksSeal`, deferred file deletion through `mp.pendingDeletes` and `mp.protectedFiles`, and legacy inline files
that are never dropped). Read §4 before changing any code that writes storage.
An item whose `iconId` is set holds no inline icon, whatever `iconDataURL` it still has (`inlineIconOf` in `js/store.js`, next to `holdsInlineData`): the move of inline
data skips that icon, and Save removes `iconDataURL`, `iconName` and `iconType` in the patch that sets `iconId`. An attachment with no `id` has no ✕.
**Inline data is an attachment with a `dataURL` and no `id`** (`isInlineAttachment`, in `js/store.js`; R4), for `holdsInlineData`, the move's plan and its compare-and-swap, as for Export: an entry with both is a stored reference, so it isn't moved, doesn't make its item read-only, and the normalizer writes it back as read. Classic finds a task by its first id everywhere, and the move follows that: of two items with one id the first moves and the second stays inline and read-only (pinned, R5).

## Conventions

- **`hw.tasks` is written only by `tasksCommit` in `js/store.js`** (a unit test greps for it). A mutation passes `apply(list, ctx)`, which
  patches the **freshly read** list by id (or by object, for a task without a string id) and returns it; it never writes from the in-memory
  `state.tasks`, never `await`s, `confirm`s or `alert`s between the read and the write, and never copies a task with `Object.assign`
  (spread, or `defineData`, so a key named `__proto__` stays data). Only the items a mutation writes go through the normalizer; every other
  item is written back as read. `render()` only reads, and nothing writes on focus, visibility, unload or the 20-minute tick.
  `state.loaded` (the load has finished) and `state.unreadable` gate every mutation.
- **Multi-tab and the load (v1.1.2).** The `storage` listener (`js/triggers.js`) acts only on the keys classic owns: `hw.tasks` and
  `hw.tasksSeal` (`storeSync`: seal check, then adopt), the two theme keys (`refreshThemesFromStorage`: refresh the themes and the tiles,
  apply the stored active theme, never write) and a key-less event (both). For `hw.tasks`, `hw.tasksSeal` and a key-less event the listener calls `storeNoteEvent(e)` first (v1.1.4, B29: it records the event and reads no storage, so it runs before `state.loaded` is checked and before every early return of `storeSync`) and then `storeSync()`. The item dialog with unsaved input holds adoption back until it
  closes (its `close` event calls `storeFlush`; Save and the dialog's cross are the dialog's own commits and don't wait for it); a card
  with `.dragging` defers only the draw of an adopted list and the Put back question to `dragend`. The dialog's previews use
  `_dialogObjectURLs`, which `render()` doesn't revoke (the list's own URLs are `_listURLs`, below). A staged removal (B9) counts as unsaved input. `loadLocal` reads and draws `hw.tasks` before IndexedDB is opened (the `loading`
  class on `<body>` makes the controls inert until `state.loaded`); `openDB` has a 5 s timeout and a failure sets `state.filesUnavailable`
  (the notice says why, file actions `alert` it, the cross of a card in the Edit dialog's previews too, Save with a chosen file saves nothing). An edit of a task that another tab deleted asks
  "Save your changes as a new task?"; Cancel deletes the file records that save wrote and leaves the dialog open with the typed edit and Save enabled (Chrome answers a `confirm` with false when the user switches tabs), OK starts a new commit that waits out the settle (below).
  **The notice** is the one `#notice` element at the top of `<main>` (`setNotice`/`clearNotice` in `js/utils.js`; theme variables only, its
  buttons are wired with `addEventListener`); "Export raw data" is `exportRawData()` over `buildRawExport`. It keeps **one row per entry
  id** (R6): a row is created on the entry's first `setNotice` and its text is changed in place after that, `clearNotice` removes only its
  row, and a button that exists is never recreated, so a focused button keeps its focus. A `setNotice` with the text and the button label
  the entry already has changes nothing in the row (v1.1.3, R7), because `render()` sets the inline notice on every draw and an
  `aria-live` region must not be told the same thing again for every keystroke in the filter.
- **The Put back question (v1.1.2, R2 and R3).** When a tab running an older version replaces the list, classic 1.1 asks whether to put
  its own list back **in `#putBackDialog`, a `<dialog>` of the page, never in a `confirm()`**: Chrome answers a `confirm()` in a
  background tab with `false` at once, unseen, and the 1.0 tab that triggers the question is the one the user works in. Never ask it
  with a browser dialog. Its buttons ("Put back", a `.primary-btn`; "Keep the other tab's list", a `.secondary-btn`) are the only
  answer: Esc is prevented (`cancel`), and a dialog that closes unanswered opens again in a later task. While it is open **nothing is
  written**, and mutations wait in the queue. The dialog's first focus is its title (`tabindex="-1"` with `autofocus`), never a button:
  it opens by itself 250 ms after another tab's write, so a key the user is already typing (Enter, Space) must answer nothing; the
  `n` shortcut returns while it is open, so New Task never opens on top of an unanswerable question.
  **The rule (v1.1.4, B29) classifies the `storage` events by their key and `newValue`, in the order they arrive, not by when the tab looks.**
  `storeSeen` (memory only) holds `prevSeal` (the `newValue` of the last event when it was for `hw.tasksSeal`), `last` (`{ raw, verdict }` of the
  newest `hw.tasks` string received or written), `foreign` (a `Set` of the seals of strings known to be written by code older than 1.1,
  never the strings, the newest 100 by last sight, kept for the page's life and across every re-ask), `marker` (`hw.tasksSealBroken` as the
  tab saw it at the load and at its last consistent look) and `answered` (the newest string received as `'11'` during the current
  decision). `storeNoteEvent(e)` gives a `hw.tasks` event its verdict: `'11'` after a `hw.tasksSeal` event whose value is that string's seal (a
  1.1 pair: only a 1.1 writer makes one), `'same'` for this tab's own list or an `answered` one, else `'foreign'`, and `'unknown'` for a
  removal or a `clear()`; marker events are not recorded. `storeAsked` is `{ raw, at }` (the string asked about, and when the decision first
  confirmed the mismatch, which every re-ask keeps). `storeClassify(R, gap)` decides a fresh read R in the brief's order: `'resolved'` (a 1.1
  tab answered or wrote: close with no answer and adopt), `'asks'` or `'wait'` (R matches nothing this tab received: the re-check, 250 ms
  later, classifies again with `gap` true: g1 resolves a sealed string when the marker is unchanged since the last consistent look, g2 when a
  stamp is newer than `asked.at`, and g3 asks). The marker is taken only at the load and in a consistent look (a read of a list whose seal
  matches that the tab decides on), never from a mismatched seal. **The third case:** a sealed string that is the old tab's (a load resealed it
  before the question existed) asks instead of being adopted (`storeThirdCase`, also through `storeSync`). A read that is ahead of the events (a batch handed over late)
  only starts a decision (`storeAheadOfEvents`, `storeAheadOfForeign`, in `storeSync`); the decision asks only about a string it has received as
  foreign, never because the newest string heard was foreign once (a decision's end leaves that string in `storeSeen.last`, PB-1b), and a `last` that an ended decision settled
  (`storeSeen.settled`) starts no decision either, so a pageshow adopts a missed 1.1 write at once (PB-1b-2). An answer after g3
  takes the marker too: Keep beside its adoption, Put back after its own successful write (DS-1). Every wait of a decision is armed through
  `storeArm` with a generation counter, so a stale callback does nothing, and every step runs in `storeGuarded`, so an error ends the decision
  and is thrown again from a timer. A list the question shows and Put back writes is never older than a `'11'` string received during the
  decision (`answered`). `storePutBackAnswer(putBack)` runs in the button's click handler and **acts on a fresh read** (a normal task, no
  dialog before it, no settle): unreadable, then the unreadable rule; a read that matches nothing this tab has received is **held** 250 ms
  and decided on the re-check's read (`storeHeld`, `storeRunHeld`; the decision stays open and the queue waits); resolved, then adopt and
  write nothing, whatever the answer; otherwise Put back writes the last sealed list (seal first) and Keep, when the stored seal doesn't
  match, writes **the marker and then the seal** (B33, never `hw.tasks`); both show the seal-broken notice. A question that closes with no answer
  of this tab's (resolved by a `storage` event, a re-check, the flush after the item dialog or a held answer) shows that notice too. When Put
  back's own write fails, the commits it drops get `{ status: 'failed', ctx: {}, dropped: true }` (R3): a `done` tells that from its own
  failed write, which has no `dropped` (Save deletes its records and keeps its dialog; the import and the move only clean up). A `storage`
  event or `storeResync` while the question is open runs `storeQuestionCheck`, so an answer in one tab is never overridden by another's. A
  question that waited for the item dialog or a drag (R3) is decided again by `storeDecide` on the flush.
- **What the load misses, and its errors (v1.1.2, R4 and R5).** `storage` events before `state.loaded` are dropped, so when the load
  finishes, on `pageshow` with `persisted` and on `visibilitychange` to visible, `storeResync()` compares the stored `hw.tasks` string with
  the one the tab holds (`storeLastSealed`) and runs `storeSync()` when they differ (it writes nothing unless that leads to the question). While the question is open it runs the question's check (`storeQuestionCheck`), and while an answer is held the held decision: this is the gap rule's entry, and a test fails if it stops (B29, C5).
  `loadLocal` sets `state.loaded` and removes the `loading` class in a `finally`, and `storeLoadBegin`'s timer resolves its promise in a
  `finally`, so an error in the load's render or seal decision (still reported) never leaves the page inert; `renderItem` shows a `due` or
  a `description` that isn't a string as empty and writes nothing back.
- **Dialogs and the settle (v1.1.2, R1).** **No commit reads storage within 250 ms of a browser dialog** (`confirm`, `alert`, `prompt`):
  Chromium and WebKit hand the page another tab's write that landed while a dialog was open only after the dialog's task (WebKit up to tens
  of milliseconds after it), so an earlier read would match its stale seal and overwrite that write with no warning. So **every dialog
  goes through `storeDialog(kind, message, value)` in `js/store.js`** (through `storeUI.confirm`, `alert` and `prompt`, which the unit tests
  stub); it records the moment the dialog closed. Never call `confirm(`, `alert(` or `prompt(` directly (`tests/unit/store-settle.test.js`
  greps `js/` and fails). `tasksCommit` and `themesCommit` queue a commit that starts inside the settle (the busy state shows) and run it
  when the 250 ms are over (`SETTLE_MS`); `storeDrain` checks it before each queued commit, so a `done` that showed a dialog holds the next one
  back too. A commit with no dialog in the 250 ms before it is synchronous, as it was. Code that needs a commit's result after a dialog
  uses its `done` callback (`themesCommit(apply, done)`, `commitThemeSave(edited, id, done)`), not the return value. Code that reads shared
  storage after a possible dialog without committing (the import's first read, `processDueDeletes`) awaits `storeSettled()` first (v1.1.3).
- **A draw error never skips the end of a commit, and the import's commit is its point of no return (v1.1.3, R1).** Every `storeUI.render()` in
  `js/store.js` goes through `storeDraw()`, which catches the error and throws it again from a timer (as `storeApply` does for an error in
  `apply`): the error is still a page error, and the commit's `done`, the drain of the queue, the busy state, the notices and the end of a
  seal decision still run. Never call `storeUI.render()` directly in the storage layer (`tests/unit/store-draw.test.js` has one test per
  call site). The import in `js/triggers.js` sets `committing` just before it calls `commitImport()`: from then on its `catch` deletes
  nothing and shows no "Import failed" (the commit's `done` owns every end, and an error that still comes out of the commit is rethrown
  from a timer); before it, the `catch` cleans up, draws through `storeDraw()` and alerts. The import stores a reference (an attachment
  with a file id and no string `dataURL`, whose record exists) as `{ id, name, type }` only, never the imported entry whole, and a name or
  a type only as a non-empty string (`importString`: `'file'` and `'icon'` as the names' fallbacks, the blob's type or `''` as the type's).
- **Stamps, Save, drag and failed writes (v1.1.2, rest part).** A content change sets `updatedAt` (an edit that changes something, completing
  and un-completing by the checkbox or a drag, an icon change, both attachment crosses; `patchTaskItem(item, patch, { stamp })`, `stamp: now`
  keeps `updatedAt` and `completedAt` the same instant); completing sets `completedAt`, un-completing sets it to `null`; a task made in New
  Task has `updatedAt = createdAt` and `completedAt: null`; a duplicate gets a fresh `createdAt = updatedAt` and `completedAt: null`.
  A reorder, the inline move, a delete, Clear completed and an import stamp nothing. Save is disabled in the same step as its click
  (`setSaving` in `js/app.js`) and enabled again by every exit. A failed `hw.tasks` write (`storeUI.onWriteFailed`) alerts once for the
  action and logs nothing; the change stays on screen, and the next mutation re-reads storage. Drag is off while the title filter is
  non-empty and in the active list while the sort isn't manual (`dragAllowed` in `js/app.js`: the li and the handle lose `draggable`,
  the dragstart and dragover/drop handlers check too, `cancelDrag` runs on a filter or sort change, and a drag that ends without a drop
  re-renders). Theme saves are read-modify-write: `commitThemeSave(edited, targetId, done)` and `commitThemeImport(theme, done)` in
  `js/themeSystem.js` (the editor's Save and Import handlers call them, reachable since v1.1.4 (B1); they return the id at once, or `undefined` when the commit waits out the settle, and `done(id)` always gets it); `hw.mp_active_theme_v1` is written only when it changes, never for a custom id the stored list no longer has,
  and never at load or from a `storage` event. The other keys (`hw.sort`, `hw.particles`, `hw.particlesCount`, `hw.particlesMax` and `mp.classic`)
  are written only by the handler that changes them, through `writeSetting` and **before** the handler changes the state (a refused write puts the control back and shows the save-failure message once), and a load writes none; `hw.autosaveAttachments` is no longer written at all. No Enter submits Settings, whose form's `submit` is cancelled (B11), and closing Settings writes nothing (B31).

- No frameworks, bundlers or npm runtime dependencies in the shipped site. Dev-only tooling (e.g. Playwright tests) is fine if kept out of the served files.
- Keep the original **feel**: the typing + glitch title in Share Tech Mono, the particle background, translucent rounded panels, purple→mint gradient buttons. Refactors should look like the same app, grown up.
- The design reference for the new UI is **F3 · Rail** in `proposals/ui-proposals-r2.html` (roadmap §1). Presets use **solid buttons**, not gradients (U4, from v1.3.3); the purple→mint gradient stays in the classic look.
- Theme colors come from CSS variables (`--bg`, `--surface`, `--surface-2`, `--text`, `--muted`, `--primary`, `--primary-500`, `--accent`, `--ring`, `--border`, `--link`, `--card-shadow`). Never hard-code colors in new UI.
- Task text is user content: render it escaped or sanitized. Never feed raw strings to `innerHTML`: a description goes through `renderDescription` (`js/untrusted.js`), a title, a name, an error message and a notice through `textContent`.
- **Stored and imported files are untrusted (v1.1.3, B21).** A file's kind comes from its bytes and its Blob's own type (`fileKind`), never from `rec.type` or an item's `a.type`. An `<img>` gets a `blob:` URL only for a sniffed safe image (PNG, JPEG, GIF, WebP, AVIF), as a copy typed with the sniffed type, at once with no decode check (v1.1.4, item 25: `fileInfo` reads the head only; `setStoredImage` adds the `error` handler before `src`, and an error that counts only for the current draw and while `src` is still its URL shows the placeholder, records `decodes: false` in `fileInfoCache` and revokes nothing); an SVG, or an `image/*` its bytes don't back up, is rasterized to a 200 px PNG data URL (an off-screen `Image`, never in the document, for the SVG; one decode or raster at a time; `fileInfoCache` is keyed by file id, holds promises only, and never an object URL; `createImageBitmap` runs only here, in the `other-image` raster, and a raster that passed its deadline is not started again before it has settled, B36); every other kind shows `img/placeholder.png` (icon) or `FILE_PLACEHOLDER_SVG` (thumbnail, preview). A pill's `href` is an object URL of a typed copy: a safe kind (the images, PDF, `text/plain;charset=utf-8`) opens in a tab, every other kind is `application/octet-stream` and downloads; `download` stays the file's name and the pill has `rel="noopener noreferrer"`. Each `render()` takes a generation (`renderGen`), the dialog's previews take one (`previewGen`, also taken when the dialog closes), and a file read that resolves for an older generation draws nothing and makes no object URL (B30). **One URL per file and type across draws (v1.1.4, item 24):** `listObjectURL(id, blob, type)` keeps `_listURLs` (file id, then type, to URL), so a draw makes no URL for a file whose card it still shows, the reads stay, and `render()` revokes at its end (`revokeUnusedListURLs`, in a `finally` that covers the whole draw) only the URLs of ids that no drawn card read; the dialog's previews keep their own `_dialogObjectURLs`. The item dialog opens first and its previews fill in as they are ready: `openEditor` builds the preview cards (`renderAttachmentPreview`, before `showModal()`) with each card's final caption, `FILE_PLACEHOLDER_SVG` as its picture and the cross of an attachment with an id, so the dialog opens at the height it keeps (R11); a read only fills a picture in or says "(unavailable)", and a record that is missing leaves its card as built. The dialog fills a control with `''` for a field that isn't a string (R10), and Save patches only what the form changed, so showing such a field writes nothing. The stored record is never changed.
- **v2 core (from v1.2.1).** Browser storage, the Web Lock and `storage` events are reached only through `src/core/adapters.js`, and `src/core/` has no DOM access outside it (`tests/unit/core-greps.test.js`); timers and the clock are the globals, looked up at call time, so a unit test drives them with `mock.timers`. **A view is never written.** `itemView`, `settingsView` and `tilesView` give display-ready objects (the field's default for an absent or unknown value, the unknown field names listed in `unknown`) that are frozen part by part by the code that builds each part, never deep-frozen or walked (a stored value, such as an inline attachment's `dataURL`, is shown as stored), and branded, so `patchItem`, `patchSettings` and `patchTiles` refuse one as `raw` with a `TypeError`. Items, settings and tiles are written only through those three: each copies the raw value key by key (the reserved keys left out, unknown fields and unknown values byte for byte), sets only the fields the patch names, takes only valid values (a `TypeError` otherwise) and stamps nothing. A value read earlier from storage or a file (undo, import) goes back as it was through the copy rule (the file's item as `raw`) or `patchItem`'s `restore`, never through a patch. Attachments follow classic's `normalizeAttachments` rule for rule, and a patch never drops an entry it wasn't told to (`removeAttachmentIds` names the references, `dropInline` the inline move). v2 drops the three reserved keys wherever it parses (`parseJSON`) while classic keeps them as data. Every lookup of a name in a table (`KEY_RULES`, `ITEM_FIELDS`, `SETTINGS_FIELDS`, the removable names, `DB_LAYOUTS`) is an own-property lookup, so `constructor` or `__proto__` as a key gives the named `TypeError`. A caller's mistake throws a `TypeError` that names the function and the field, never the value (`parseJSON` passes on `JSON.parse`'s `SyntaxError`, whose message may quote the text: a caller logs the key and the error's name only); a browser error is passed on unchanged. File and task ids come from `ids.js` (`isFileId` is the only test of one), versions are compared by `semver.js`. No `src/core/` module calls `alert`, `confirm` or `prompt`, and none logs except the `console.warn` cases the roadmap names (§4.4, v1.2.5), never with a stored value.
- Bump `VERSION` in `js/globals.js` and add `version-readmes/<major>.<minor>.md` for each user-visible release.
- `index.html` loads **only local files**: the libraries and fonts come from `vendor/` (never from a CDN), there is no inline
  event handler (`window.addEventListener('load', onPageLoad)` in `js/utils.js` replaced the last one), and the only inline thing the CSP
  allows is styling (`style` attributes, `style-src 'unsafe-inline'`). To change a library, pack the new version
  from npm, check its sha512 against the registry's `dist.integrity` before unpacking, add the files and the manifest rows
  under `vendor/` (the unit tests check the manifest), and point `index.html` at them.
- Every local `<script src>` and stylesheet `<link href>` in `index.html` ends in `?v=<major>.<minor>` of `VERSION` (today
  `?v=1.1`), the vendored files included, so a changed file is fetched anew (roadmap §4.4). When `VERSION`'s major or minor
  changes, change every one of them: `tests/unit/index-html.test.js` fails otherwise. The favicon and images are not versioned.
- The app makes **no network requests at all**: no CDN, no fonts host, nothing to another origin. The CSP and the console
  guard both fail on one. Any feature that sends data (feedback, ntfy) must be opt-in and say so in the UI and the README.

## Known pitfalls

- Buttons inside `<form method="dialog">` without `type="button"` close the dialog.

## Git workflow

- Work on a branch (`feature/…`, `fix/…`, `chore/…`, `design/…`). Merge to `main` only after review and testing.
- Branches follow roadmap §2.1: one per sub-version, named `v<maj>.<min>.<sub>-<slug>` (e.g. `v1.1.0-test-harness`), in its own worktree
  under `.claude/worktrees/`. The progress file with the brief is its first commit; the parent's `--no-ff` merge is the only
  commit made directly on `main`. Each commit message ends with the agent's `Co-Authored-By` trailer.
- **Tags** (annotated from `v1.1` on) mark only the public releases that change the hosting or the app generation:
  `v1.1` (homelab), `v1.3` (the new app) and `v2.0`. A tag is set only after the owner signs off the checkpoint, on the
  signed-off merge commit. Other checkpoints go in `docs/progress/checkpoints.md`. Commit, never push. The owner pushes.
- Long agent runs: keep the branch's progress file updated and commit often, so an interrupted run can resume. The state of the
  whole project is `docs/progress/state.md`. Agent memory, if a session has any, is only a cache: where it disagrees with the repo, the repo wins.

## Testing

Everything runs from the repository root with Node 24 and the pinned dev dependency (`node_modules` from `npm ci --offline`;
never `npm install` something new, never `npx playwright install` on a machine that is already set up: its Chromium, Firefox and WebKit are installed).
A new machine's one-time setup (the online `npm ci`, the browsers, the worker count) is in `docs/agents/new-machine.md`, done by the parent after the owner
approves the downloads; subagents never download. On Windows npm runs scripts in `cmd.exe`, so the globs in `package.json` are quoted.
`npm test` takes about 9 to 12 minutes on the 28-CPU WSL machine with `MP_WORKERS=14` (state.md has each machine's counts and wall time) and about 20 on the owner's laptop. It must pass in each shell the owner uses on that OS: on Windows, Git Bash and PowerShell; in WSL, Linux or macOS, the login shell
(bash). While development runs in WSL, each checkpoint candidate also gets, before the checkpoint message, one `npm test` run on the Windows side of the same machine.

| Command | What it runs |
|---|---|
| `npm test` | unit, then server, then e2e |
| `npm run test:unit` | `node --test "tests/unit/**/*.test.js"`: the guard, the server libs, the specs grep, `index.html` (no inline handler, local URLs only, `?v=`), the `vendor/` manifest and `fonts.css`, and the allowlist and the server's pure libs (`allowlist`, `paths.mjs`'s `checkSegment`, `withFsRetry` and `resolveFile`, `static-libs`, `cli`, `client-errors`, `fault-libs`), `tombstone` (the worker in a `vm` context; it pins `sha256(TOMBSTONE_JS)`, so a version that edits the tombstone on purpose updates that literal and says why in its progress file), `launch-json` (the e2e `webServer` pins `CSP_MODE` to `enforce`), `workers`, `control-bytes` (a scan of the files under `server/` and `tests/` except `tests/fixtures/`, plus `playwright.config.js`, that fails on a byte below 0x20 other than tab, LF and CR), and the hidden-character scan (`hidden-chars.test.js`: no U+E000, U+E001, U+2028 or U+2029 in a tracked `.md` or `.js` file outside `vendor/` and `tests/fixtures/`; build one with `String.fromCharCode`), the core modules (`time`, `time-dst`: zones switched through `process.env.TZ` with a self-check; `markdown`; `markdown-parity`: v2's links against classic's in a vm; `markdown-perf`: 100,000 units of each pathological shape under 200 ms; `time-markdown-purity`: no clock, DOM, storage or network word in the two modules), and from v1.2.1 the v2 core: `core-adapters` (both adapters over the fakes, every argument check, deadlines under `mock.timers`), `core-contract` (the cases of `tests/harness/adapter-contract.js` in Node), `core-locks` (one scenario against Node's `navigator.locks` and against the fallback), `core-seal` (the frozen vectors), `core-schema`, `core-ids`, `core-bus`, `core-semver`, `core-time-schema` (`ITEM_FIELDS`' `due`, `dueTime` and `endTime` rules agree with `isDate` and `isTime` of `time.js`, which `schema.js` doesn't import), `core-classic-parity` (v2's verdicts, views and patches against classic's own functions in a vm, over every fixture item), `core-fixtures` (the `v2-*` files are what the brief says) and `core-greps` (the source greps over `src/`: browser storage and the Web Lock only in `adapters.js`, no `document` or `window` in `src/core/` outside it, exactly one `.open(` in `adapters.js`, of the form `<identifier>.open(<identifier>, 1)`, and no `deleteDatabase`, no `Math.random` in `ids.js`; each rule also runs on planted sources, so it can fail), and `fake-storage` and `fake-indexeddb` (the fakes' own rules). From v1.1.6 also the deploy files (`deploy-*`), the three tools (`check-host`, `check-container`, `doctor`, `tools-syntax`: every tool's `--help` and import), and the repository's own hygiene: `line-endings.test.js` (no tracked file stored CRLF or mixed), `case-references.test.js` (every local reference matches a tracked path in its case), `machine-paths.test.js` (no home folder, Windows user path, app-data folder or e-mail address in a tracked file, with an exact allow-list: an entry that matches nothing fails) and `docs-commands.test.js` (new-machine.md has no version marker and every command and path it names exists). The three repository tests use git and fail, naming the cause, when git cannot run. No browser, no server. |
| `npm run test:server` | `node --test "tests/server/**/*.test.js"`: real `mp-server` processes on free ports, and the server in-process (the allowlist: private paths, links inside allowed folders, spellings, and the no-leak invariant; the status codes and the request order; the MIME map; file-system errors; `static` and `static-cache`: ETag, 304, gzip, the immutable rule, the abort cases; the query rule, the `Host` check, dev-only features and production refusing them, the CSP and `CSP_MODE`, the ref-copy rewrite, global setup; `/sw.js`, `fault` and `swserver`; `modules` and `start-lines`; `shutdown`, `timeouts` and `logging`; `client-errors`). From v1.1.6 also `deploy-image` and `check-host*`, which start the image tree and a production server and judge them. Two shutdown cases (a real SIGTERM and SIGINT to a child) and two file-symlink cases run on POSIX only. Every wait for a child `mp-server` in `tests/` is at least 30 s, so a loaded machine does not fail a start. |
| `npm run test:e2e` | Playwright, all projects, then the `@timing` pass on one worker (the `sw` project's tombstone specs, and the firefox and webkit cases of them). Extra arguments go through, except a worker count (`--workers`, `-j`, or `-j` in a bundle such as `-xj2`), which exits 2: the worker count is `MP_WORKERS`. |
| `npx playwright test <files> --project=desktop --output=<dir>` | One spec in one project, without the timing pass. |
| `npm run doctor` | The machine report and the suggested `MP_WORKERS` (`tools/doctor.mjs`); `npm run doctor -- --watch -- npm test` runs the command and reports the lowest free RAM, the wall time and the counts of the load-class failure strings. Exit 0 nothing failed, 1 a prerequisite is missing, 2 a usage error. |
| `npm run stamp`, `npm run check:stamp` | Print "not yet (v1.3.1)" and exit 0 until the stamp tool exists. |

- **Projects.** `desktop` 1440, `tablet` 1024 and `mobile` 390x844 (touch) run every spec outside `tests/e2e/sw/`; `tests/e2e/core/` drives the dev-only `tests/harness/time-markdown.html` (the core modules in each engine: `@smoke`, and the budget test `@timing`) and, since v1.2.1, the dev-only `tests/harness/core.html` (`core-contract.spec.js`: every case of `adapter-contract.js` on the real adapters over the page's real storage, the lock cases once per lock kind, two pages with one lock, two pages with real `storage` events, and the seal that classic accepts: all `@smoke`, so Firefox and WebKit run them too; a WebKit case that needs a Blob in IndexedDB or a `storage` event across pages is reduced with an `untestable` annotation). `tests/e2e/classic/v2-fixtures.spec.js` loads the seedable `v2-*` fixtures in classic and checks that it writes nothing. `forcedark` (Chromium Force Dark) and
  `nowebgl` (`--disable-3d-apis`) run only the tests tagged `@forcedark` or `@nowebgl`. `sw` (Chromium with `serviceWorkers: 'allow'`, v1.1.5) runs only `tests/e2e/sw/`, every test there tagged `@timing`. `firefox` and `webkit` (both 1440x900)
  run only the tests tagged `@smoke` (also the `@smoke` cases of `tests/e2e/sw/`, the tombstone's main case): classic loads under the CSP, Settings and the item dialog open and close, a real
  `<form method="dialog">` submit closes its dialog (so `form-action 'none'` is exercised), a task
  survives a reload, an image thumbnail shows (`blob:` under `img-src`), the vendored fonts load, and the blocked-network load
  and the guard's own planted-script tests pass in every engine. Tags are additive, so a `@smoke` test also runs in desktop,
  tablet and mobile. A check an engine cannot run for a reason outside our code is skipped there with its reason, or run
  reduced with an `untestable` annotation; either way it is listed under "Untestable here" in the progress file.
- **The CSP is on in every test.** The e2e server is `mp-server --dev`, which sends classic's CSP (see Running it), so a
  violation is a failing test. The few allowances (the hostile theme value in
  `look-custom-themes` and three.js's own error in the one `bugs-b05` test where the renderer fails on purpose) say why in their spec;
  none loosens the policy. Playwright's trace recorder can report a `connect-src` violation for the revoked blob: URL of an image
  that fails to load as an SVG, so `untrusted-svg-error` and `untrusted-broken-image` (a stored PNG that doesn't decode: its `<img>` fires `error` by design) turn tracing off (`test.use({ trace: 'off' })`) and allow nothing.
- **The characterization suite** (`tests/e2e/classic/`) pins what classic does today: `tasks-*` (list, order, persistence,
  unknown fields), `files-*` (icons, attachments, export and import, historical shapes, hostile input), `look-*` (themes,
  particles, About, the toggle). Behaviour that is a bug in roadmap §10 is a `test.fail()` whose title starts with its
  B-id (`bugs-*.spec.js`), so its fix turns it green (Playwright then demands removing `.fail()`). Anything odd that is
  not a numbered bug is pinned as it is, with a comment. A spec never changes app code.
- **The console guard** (`tests/helpers/guard.js`): call `guard()` at the top of a spec. A test fails on any console error,
  page error, `securitypolicyviolation` (in any frame or popup), or request to any origin but the page's own: since v1.1.1 no
  host is allowed, the CDN hosts included. Only headless Chromium's GPU warning is allowed everywhere. Anything else is allowed
  **in the spec that needs it**, with its reason (the B-id): `guard({ allow: [{ match: /text/, reason: 'B21: ...' }] })`. An
  allowance silences only its match, and only the problem kinds it is for: its optional `kind` (`console.error`, `page error`,
  `request`, `csp violation`, or a list) defaults to console errors and page errors, so a text meant for a console message
  can't silence a foreign request or a violation. A violation is usually two problems (the guard's line and the engine's own
  message), so its allowance matches both and names both kinds (`kind: ['console.error', 'csp violation']`). A bug's fix
  commit deletes the allowances that cite only that bug (`grep -rnw B21 tests/e2e`). A spec that plants an error on purpose (`import-refs`, a draw or a commit that
  throws once, R1) allows exactly that error (kind `page error`) with its reason.
  Never edit `guard.js` to allow something. The one exception to "no origin but the page's own" is a test's own fixture
  server: `allowOriginForTest(testInfo, origin)` (the `swServer` fixture uses it), an origin and not a text allowance, read
  at request time and ended with the test. Pages that Playwright does not drive (`rawchrome.js`) are fed to a `createGuard`
  instance by hand.
- **Fixtures** (`tests/fixtures/v1-*.json` and `v2-*.json`; `.gitignore` has `!tests/fixtures/**`) are data, never code, and can be hostile:
  classic data (legacy shapes, inline data, 300 tasks, shared files, corrupt `hw.tasks`), hostile input (HTML/SVG files,
  `__proto__`, themes), one export file per historical shape, and a near-quota `hw.tasks` (5.1 MB). Seed them with
  `seed(page, { local, files })` from `tests/helpers/seed.js`, then `page.goto(CLASSIC_URL)`. The `v2-*` files (v1.2.1) are v2 data in
  classic's storage: items classic edited after v2 wrote them (`v2-classic-edited`), a classic 1.1 export of v2 data (`v2-classic11-export`), future
  fields (`v2-future`) and future values in known fields (`v2-future-values`), custom themes with v2 fields (`v2-themes`), and two permutation files, one
  item per field and value (`v2-perm-items`) and one case per `mp.settings` or `mp.tiles` value (`v2-perm-settings`, not seedable). Each seedable one has a
  valid seal and no inline data; `core-fixtures.test.js` checks them and `v2-fixtures.spec.js` loads them in classic.
- **Ports.** Each run uses `MP_PORT` or a free port the config picks, with `reuseExistingServer: false`, and a global setup
  checks that the server answers with this worktree's `X-MP-Root`. Specs use relative URLs. Several runs at once need their
  own `--output=<dir>`. The worker count is `MP_WORKERS` (a positive integer; default half the logical CPUs, at least 1; the
  timing pass is always one worker). Never pass `--workers` or `-j`: `npm run test:e2e` refuses them (exit 2); set
  `MP_WORKERS` (`MP_WORKERS=4 npm test` in Git Bash; in PowerShell `$env:MP_WORKERS=4; npm test`, which lasts for the
  session until `Remove-Item Env:MP_WORKERS`; in cmd.exe `set "MP_WORKERS=4" && npm test`, with the quotes, so no trailing
  space is stored and refused). Each pass prints `workers: N (...)`. A new chat on a new machine first tests the available
  resources (CPUs, free and total RAM, free disk) and sizes `MP_WORKERS` accordingly (`docs/agents/new-machine.md`); never
  copy another machine's number. The parent runs at most 2 e2e suites at once across worktrees, and the sum of their
  `MP_WORKERS` stays within the machine's budget (the owner's 16-CPU laptop: 8 workers took the free RAM below 1 GB). The
  e2e `webServer` sets `env: { CSP_MODE: 'enforce' }` (`launch-json.test.js` asserts it), so a `CSP_MODE` in the shell cannot
  change the CSP of a whole run; `HOST` and `PORT` stay pinned by `--host` and `--port` in its command. A fresh clone's
  one-time setup: `docs/agents/new-machine.md`.
- **Service workers and the `sw` project (v1.1.5).** Service workers are allowed only in the `sw` project and in files under
  `tests/e2e/sw/` (each calls `test.use({ serviceWorkers: 'allow' })`); every other spec keeps `'block'`, and a page of the
  `swServer` fixture outside them stays uncontrolled. `npm run test:e2e` runs them in the second pass (one worker). A focused
  run: `MP_E2E_PASS=timing npx playwright test tests/e2e/sw --project=sw --output=<dir>`. `swserver.js` gives each test its own
  `mp-server --dev` and a `baseURL`. Pages driven by Playwright are always `visible` and ignore CDP freezing (focus
  emulation), so the frozen and hidden cases use `rawchrome.js`, pages on a plain DevTools connection (Chromium only, as
  `raw-guard.spec.js` and `tombstone-frozen.spec.js`; firefox and webkit skip them with their reason). Every time check in
  those specs hangs on an event the test took itself (`updateAt`, `WAIT_MS` from the worker's source), never on when a
  message arrived, or the spec fails under load.
- **Tests that copy or read the site's files** iterate `SITE` or `listSiteFiles` (`allowlist.mjs`). Server tests that make
  links put them inside an allowed folder (a root-level link is 404 at the first check). `copyServer` in
  `tests/helpers/mpserver.js` makes a production-shaped folder without `server/routes/` and `server/lib/keys.mjs`.
- **Entry URLs and paths.** `page.goto(CLASSIC_URL)` from `tests/helpers/urls.js` (add a query or hash with `withQuery` /
  `withHash`), never `page.goto('/')`; only `/__dev/` and `/tests/harness/` URLs may be written out. To read classic's files
  from disk use `classicPath()` from `tests/helpers/paths.js`, never `readFileSync('index.html')`.
  `tests/unit/specs-grep.test.js` fails on either, and the switch-over (v1.3) changes both files instead of every spec.
- **The mobile project.** Classic fits the 390 px screen since v1.1.4 (B26), so every spec clicks for real (`locator.click()`) in
  every project and none dispatches a click; `layout-widths.spec.js` measures the layout at 390, 360, 320, 768, 979 and 981 px and
  `bugs-b26.spec.js` taps the header buttons. A control that is inert on purpose (`body.loading`) is clicked with
  `page.evaluate(() => el.click())` and a comment. `dragCard` still dispatches the drag's events in the mobile project: Playwright's `dragTo` finds the handle and the target and moves nothing under Chromium's mobile emulation (an engine limit). A real touch tap and a real touch drag on a phone are untested here.
- The look and feel, real phones and real user data are checked by the owner at the checkpoints. When a change touches the UI,
  also check it by hand in a browser (add, edit, drag, export and import, themes, a reload, the console), with WebGL on and off.
  The parent also runs `tools/look.mjs` in Finalize (base: `main`'s worktree, head: the branch's; roadmap DoD 5).
- **Readiness (v1.1.2).** A render no longer means classic has loaded: the commit refuses every mutation until `state.loaded` is true.
  `waitForApp` (in `tasks-support.js` and `files-support.js`), `waitForLoaded` and `gotoClassic` (`tests/e2e/classic/ready.js`) wait for
  the first render **and** `state.loaded`; a spec that goes to classic by hand uses one of them. The two-page, stale-tab, classic 1.0
  and paused-clock specs are `tests/e2e/classic/store-*.spec.js` with `store-support.js`; the storage layer's unit tests load
  `js/store.js` into a `vm` context with `tests/helpers/store-vm.js` (and compute seals with `tests/helpers/seal.js`; its `s.other(writes, { deliver })` and `s.release()` stand for another tab's writes and hand over their `storage` events the way the page's listener does, v1.1.4). The sync specs are
  `sync-storage-events`, `sync-save-as-new`, `sync-load` (an `indexedDB.open` that fails or never settles, on a fake clock) and
  `sync-notices`, `sync-load-errors` (R4, R5) and `sync-notice-rows` (R6); `store-putback` is the Put back question (R2, R3) and `store-putback-events` the sequences of B29 (a recorder and a replay of the events, `store-support.js`), `store-keep-hold` B33's hold, answered by clicking its dialog (`expectQuestion` and `answerQuestion` in `store-support.js`; `watchDialogs` records the browser dialogs a test must not see); the pages of the store, sync and rest specs have no WebGL (`noWebGL` in `store-support.js`: software WebGL on every page
  makes two-page tests time out when the workers share the machine; see the helpers README); `tests/unit/notice-css.test.js` keeps hard-coded colors out of the notice's and the Put back dialog's CSS, and `tests/unit/store-putback.test.js` pins the answer rules (the vm helper's `s.questions`, `s.answer(true|false)`). The rest specs: `rest-stamps`,
  `rest-drag`, `rest-themes` (two tabs with one held stale) and `rest-settings-writes` (a `Storage` spy over the settings keys).
- **The release 1.1 (v1.1.6).** `VERSION` is 1.1 and `version-readmes/1.1.md` is shown once to every browser whose stored
  `lastLoadedVersion` is older or missing; `tests/unit/version-notes.test.js` checks that the file of `VERSION` exists, asks first to reload and
  holds the version choice's legend, labels and hint read from `index.html`, so a missing file never shows the whole user base an error. A
  spec reaches the real notes: `watchVersionNotes` (`tests/e2e/classic/version-notes-support.js`) records the request and lets it through, and
  only a test of the error path routes its own failure. `release-notes.spec.js` is the notes once (a stored 1.0, no `lastLoadedVersion`, a
  first visit) and **the first 1.1 load over storage that classic 1.0 itself wrote**, which writes only `hw.tasksSeal` and `lastLoadedVersion`.
  `compat-live1.spec.js` (desktop, tablet and mobile, Chromium only) is classic 1.0 over a 1.1-written fixture (`tests/fixtures/v1-classic-11-written.json`):
  one test per 1.0 writer compares all of storage with the seed, the round trip with 1.1 runs in two sequences, and what 1.0 changes is pinned
  (the Oracle fallback's data risks; `deploy/README.md`'s rollback section names them). It opens 1.0 through `openLive1(context, { spy, before, boot })`.
  `README.md`'s Development section is checked by `tests/unit/docs-commands.test.js`.
- The test helpers' own guide, with examples: `tests/helpers/README.md`.
