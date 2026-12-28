# CLAUDE.md

Guidance for Claude (and other agents) working in this repository. This file is the short guide. The full reference,
the text this file summarizes, is `docs/codebase.md`: read the section it points to before you change that area.

**New machine or fresh clone: `docs/agents/new-machine.md` first.** Where the work stands: `docs/progress/state.md`. The owner's
standing instructions and open questions: `docs/decisions.md`. How agents are run and the rules every agent prompt carries: `docs/agents/`.

## What this is

**Master Procrastinator**: a fully client-side task manager, live at <https://todo.polimorph.dev>. Vanilla HTML/CSS/JS with
**no build step and no package manager**. Tasks live in `localStorage`, file blobs (icons, attachments) in IndexedDB. The owner
built it in three weeks as a college freshman and uses it every day, so **real user data is at stake**: never change storage
keys or data shapes without a migration. Two apps share one origin and one storage. **Since the switch-over (v1.3.9) the new app is the
site**: the root `index.html` (real mode), `src/`, `styles/`. Classic 1.1 lives only in `v1/`, served at `/v1/`.

## Running it

```
node server/mp-server.mjs --dev --port 8080     # or: npm run serve
```

- Needs Node 24 (`.nvmrc`). A server is required, not `file://`. Open <http://localhost:8080>.
- `mp-server` is Node with no dependencies. It serves the folder that contains its own `server/` directory and prints its root
  and port, so **to check a worktree, run that worktree's own `server/mp-server.mjs`**, never the main checkout's.
- Port 8080 is the owner's. Agents and tests use `--port 0` or `MP_PORT` and **never bind 8080, 8090 or 8191**.
- **Only an allowlist is served** (`server/lib/allowlist.mjs`: `SITE`, `DEV_ONLY`), in every mode. Everything else is a 404 and
  never says why. **A spec or test that needs a path outside the allowlist is a finding, never a new allowlist entry.**
  A version that adds a served path changes `allowlist.mjs`, `deploy/Dockerfile` and `.dockerignore` in one commit.
- `--dev` is loopback only and adds `tests/harness/`, `/__dev/fault` (modes `dummy-sw`, `tombstone`, `v1-missing`, and for the service worker `sw-404`, `precache-mixed`, `precache-fail`, `beacon`) and `/__dev/ref/`
  (`/real.html` is a 404). It serves `sw.js`, `version.json` and `src/version.js` live, as a stamp of the files on disk would write them (`build:` in the start lines). Production mode is the same server without `--dev`.
- Every response carries the header set of `server/lib/headers.mjs`, dev included, so tests run under the production policy.
  The root page (`/` and `/index.html`, the new app) gets the stricter new-app CSP with Trusted Types; every other document, `/v1/`
  included, gets the classic CSP (no inline script, nothing from another origin). `CSP_MODE` is `enforce` (default) or `report-only`;
  anything else exits 2.
- `/next.html` answers a 308 to `/` (the query kept, `no-cache`). A 404 or 5xx under `/v1/` is a fixed page (`server/lib/v1page.mjs`, no
  script) whose one link opens the new version (`/?v2`), so a broken `/v1/` never strands a browser that chose classic.
- `/sw.js` is a route: the root's `sw.js` (the app's service worker, v1.7.1) if present, else the built-in tombstone that retires installed service workers (a rollback target without `sw.js`).
  Where the worker is installed, a refresh after an edit shows the old code: press Reload, or tick "Bypass for network".
- `GET /api/health` answers `{"ok":true,"reminders":"off|on|misconfigured"}`; the optional `server/routes/reminders.mjs` (v1.8.0) is dormant without `MP_KEYS`. `"feedback":"on|misconfigured"` follows only when the feedback route isn't off; `POST /api/feedback` (v1.9.1, `server/lib/feedback-proxy.mjs`) is off without `FEEDBACK_PROXY_KEY`.

Detail: docs/codebase.md, Running it.

## Layout

Classic lives only in `v1/` (plain globals, loaded in this order from `v1/index.html`: `globals, store, untrusted, utils, slider, particles,
themeSystem, shadowPicker, triggers, app`); the paths below are under `v1/`:

- `v1/index.html`: all classic markup, dialogs and the card template. Loads only local files from `vendor/`.
- `js/globals.js`: `VERSION`, `els`, `state`, IndexedDB constants, the three.js scene (renderer is `null` without WebGL).
- `js/store.js`: classic's storage layer. **`tasksCommit` is the one function that writes `hw.tasks`**; also seal, load check, `storage`-event
  sync, Put back rule, file layer, `themesCommit`.
- `js/untrusted.js`: pure; `renderDescription` is the only way a description reaches `innerHTML`; file sniffing (`fileKind`).
- `js/utils.js`: `loadLocal`, `writeSetting`, `onPageLoad`, `processDueDeletes`, IndexedDB helpers, stored-file viewing, readme fetches.
- `js/app.js`: `render()` (read-only), CRUD through `tasksCommit`, export, shortcuts, `initApp`.
- `js/triggers.js`: button wiring, import, settings toggles, the `storage` listener.
- `js/themeSystem.js`, `js/particles.js`, `js/slider.js`, `js/shadowPicker.js`: themes and editor, the three.js background, widgets.
- `css/*.css`: one file per concern. `v1/` holds its own `img/`, `vendor/`, `ABOUT.md` and `version-readmes/1.1.md`.
- Root `ABOUT.md` and `version-readmes/<major>.<minor>.md` (from 1.3): the new app's About text and "What's new" notes. Every minor with notes is named in `NOTES_MINORS` (`src/core/whatsnew.js`); 2.0's are a short tour of 2.0.

The new app (ES modules, no DOM in `src/core/`):

- `index.html` (the root page): the new app's static shell; declares its mode with `<meta name="mp-mode" content="real">` (only `real` is
  real mode; no page declares preview mode now). `styles/*.css`: thirteen sheets (`rail.css` v1.5.3); `tokens.css` is the only sheet with color literals.
- `src/boot/classic.js`: the one plain script, first in `index.html`: if `mp.classic` is `'1'` and the URL has no `?v2`, `location.replace('v1/')`; else (v1.7.2) it answers a rollback's `mp-retire`, is the boot watchdog, and keeps the one `sessionStorage` flag `mp.bootReload`.
- `src/net/updates.js` (v1.7.0): the update check, one request of `version.json` and its verdict; no DOM, no storage.
- `src/core/reminders.js` and `src/net/reminders.js` (v1.8.2): the two reminder keys (their one writer) and the schedule; the one caller of `/api/reminders`, and the engine.
- `src/net/feedback.js` (v1.9.0): the feedback report, the log of uncaught errors and its known message forms; no import, no storage, no request.
- `src/net/feedback-send.js` (v1.9.1): the one caller of `/api/feedback`.
- `src/main.js`: the boot (leaving guard, theme engine, shell, store, first load, particles, the update check at boot, on focus and at the 20-minute tick (which checks first); preview mode's code is dormant).
- `src/core/adapters.js`: **the only module that touches `localStorage`, `indexedDB` and `navigator.locks`**; also the lock token
  (`withTasksLock`), the fresh-read guard, `mpPreview` access; **`deleteDatabase` appears only here, only for `mpPreview`** (`createPreviewCopyAdapter`, real mode's copy lifecycle).
- `src/core/schema.js`, `ids.js`, `bus.js`, `semver.js`: parsing and views (`isEventOver`, `isPastEvent` (the one "past" rule), `FILTER_TYPES`, `filterTypeOf`, `filterTypePatch`), ids, bus, versions. A view is never written.
- `src/core/store.js` (`clearPastEvents`, the twin of `clearCompleted`; v1.4.2: `moveItem`'s `top`/`bottom` and `swapItems`): **the one module that writes `hw.tasks`, its seal, the marker, `mp.sealBrokenHandled` and the three group keys**,
  always under the `mp.tasks` lock.
- `src/core/db.js`, `blobs.js`, `refs.js`, `backups.js`, `cleanup.js` (v1.7.3): the file layer. Only `db.js` puts or deletes records; only `refs.js` writes
  `mp.pendingDeletes` and `mp.protectedFiles`; only `cleanup.js` writes `mp.cleanupCandidates` (it queues through `refs.js` and deletes nothing).
- `src/core/migrate.js`, `inline.js`, `undo.js` (`undoSwap`): first-load steps (only `migrate.js` writes `hw.schema` and the build keys), the move of inline data, undo.
- `src/core/io.js`, `themeschema.js`, `storage.js`: import, export, restore; theme validators; storage readout. `previewcopy.js`: the preview copy's 30 days, deletion and export (real mode only).
- `src/core/tasksave.js`: `saveTask`, the one sequence of a task dialog's save (file puts, then one `updateItem` or `addItem`; the attempt's records kept only when written).
- `src/core/tiles.js`: the saved tiles and the default color and icon, the one UI-side writer; `src/ui/tile-model.js` and `tiles.js` hold their words and the tile row.
- `src/core/time.js`, `markdown.js`, `preview.js`, `whatsnew.js`: dates and formats (`eventEndInstant`: when an event ends), user-text Markdown (tokens, never HTML), the preview's pieces, which first-load dialog shows.
- `src/ui/`: shell, `dialogs.js`, `toasts.js`, `menus.js`, `select.js`, tabs, `project-md.js` (the one HTML sink), `firstload.js`, `settings/` (v1.6.0: the theme editor, `theme-editor.js`, `theme-model.js`, `shadow-picker.js`), `raster.js`, `preview-banner.js`, `update-prompt.js` (v1.7.0: the new-version prompt and About's update line), `pointer-drag.js` (the one drag engine, pointer events only; the list and the calendar drag use it), and the list: `list.js`, `select-mode.js`, `list-model.js` (`WORDS`, the pure rules), `card.js`, `actions.js`, `searchbar.js`, `sort.js` (also `createFilterControl`, the type filter), `md-dom.js`; and the task dialog: `dialog-task.js`, `task-model.js` (`TASK_WORDS`), `keyboard.js` (`N`'s guards, Ctrl+S); `dialog-date.js` (Move to date…); and the Data surfaces: `data-model.js` (`DATA_WORDS`, every sentence), `download.js` (the one object URL), `exporter.js` (the one export), `notices.js`, `foreign.js` (the old-tab question), `import.js`, `settings/data.js`; and `dialog-feedback.js` (v1.9.0: the Send feedback form, `FEEDBACK_WORDS`; v2.0.0: its place is Settings' Feedback tab).
- `src/ui/calendar/` (`model.js`, pure; `month.js`, the month grid and the one owner of `#calendar`; `week.js`, the week's days), `src/ui/view.js` (the List | Calendar switch) and `styles/calendar.css` (v1.5.0, the Calendar view; the week v1.5.1; the calendar drag v1.5.2, in `month.js`).
- `src/ui/rail-model.js` (pure) and `src/ui/rail.js` with `styles/rail.css` (v1.5.3): the rail right of the list from 1200 px, the block above the list below it.
- `src/ui/settings/notifications.js` and `src/ui/reminders-model.js` (v1.8.2: Settings › Notifications and its words); `src/ui/lead-picker.js` (the Remind me box, shared with the task dialog).
- `src/theme/`: `presets.js` (the one `src/` file with color literals), `engine.js` (the theme engine and its preview; a pick is the only write of the active theme key; under forced dark it paints a dark fallback, never stored), `draft.js` (the theme editor's draft, pure), `library.js` (the one UI writer of the themes key), `usercolor.js` (`applyUserColor`, the one helper for user colors), `color.js` (the pure color functions) and `forcedark.js` (the theme mode, the forced-dark probe `isForcedDark`, and `fdBg`, `fdFg`, `fdText`).
- `src/fx/`: `particles.js` (the one module that imports three.js) and `control.js` (the particle settings).
- `src/version.js`, `version.json` and the `mp-precache` block of `sw.js`: written only by `tools/stamp.mjs`.
- `sw.js` (v1.7.1): the service worker; `src/net/worker.js` is the page's side of it.
- `manifest.webmanifest` and `img/` (v1.7.0): the web app manifest; the logo (`logo-140.png`, `logo-280.png`), the install icons and the favicon.
- `vendor/`: libraries and fonts copied from npm tarballs, never edited; `vendor/MANIFEST.json` lists every file.

Server, tools and tests:

- `server/mp-server.mjs`, `server/lib/`: the static server and its libraries (`v1page.mjs`: the `/v1/` page; `swblock.mjs`: the format of `sw.js`'s block; `live.mjs`: `--dev`'s live stamped files).
- `server/routes/reminders.mjs`, `server/lib/{keys,devices,limiter,addr,schedules,scheduler,ntfy,statefile}.mjs` (v1.8.0, v1.8.1): the reminder server's routes, keys, devices, limits, client address, schedules, scheduler, ntfy sending and its one file.
- `server/lib/{feedback-proxy,report,body}.mjs` (v1.9.1): the feedback route, Folio's `validate()` and the routes' body helpers.
- `tools/`: `look.mjs` (the look check), `check-host.mjs`, `check-container.mjs`, `doctor.mjs`, `stamp.mjs` (Finalize only).
- `deploy/`, `.dockerignore`: the production image and compose files. `package.json`, `playwright.config.js`: dev tooling only.
- `tests/`: `unit/`, `server/`, `e2e/` (classic, core, app, infra, sw, helpers), `helpers/` (its README is the guide), `harness/`, `fixtures/`.
- `docs/`: `decisions.md`, `roadmap.md` (its §2 is the process, §4 the storage contract), `progress/` (with `v2.0.0.traceability.md`, every row of roadmap §10 and its tests: a record of 2.0.0, not kept up), `agents/`. `proposals/`: mockups.

Detail: docs/codebase.md, Layout.

## Data model

`localStorage` keys:

- `hw.tasks`: JSON array of task items `{ id, title, due, description, color, iconId|null, attachments, completed, createdAt,
  updatedAt, completedAt }` (the new app adds `kind`, `dueTime`, `endTime`, `location` and `reminders`, the last sent as the reminder schedule from 1.8.2); unknown fields are kept, non-object entries stay in place. **Unreadable** (present, not `''`, not an
  array) lists are never written. `''` and absent are an empty list.
- `hw.tasksSeal`: `"<length>:<8 hex>"` of the exact `hw.tasks` string. Writers write the seal first, then the list.
  `hw.tasksSealBroken`: a timestamp marker of a broken seal (a classic 1.0 tab wrote the list; also written by Keep).
- `hw.sort`, `hw.particles`, `hw.particlesCount`, `hw.particlesMax` (capped at 1,000,000). `hw.autosaveAttachments` is old data, left alone.
- `mp.classic`: `'1'` for "stay on classic". Set by classic's "Stay on 1.1" radio and the new app's About "Always open classic" switch
  (`src/ui/settings/about.js`); cleared by the other radio, classic's "Try the new version →" links and that switch. **Read only by
  `src/boot/classic.js`**, never for a `?v2` load. Never exported or backed up.
- `sessionStorage` `mp.bootReload` (`'1'`, v1.7.2): the boot script's reload guard, one tab's flag, not user data.
- `hw.mp_custom_themes_v1`, `hw.mp_active_theme_v1`: themes. The new app writes the active key only on a user's pick.
- `mp.pendingDeletes` (`[{ id, notBefore }]`), `mp.protectedFiles` (`[id]`, v2 writes it): the deferred file deletion.
- `mp.cleanupCandidates` (`{ scannedAt, bytes, ids }`, v1.7.3): the last look for unused files; v2 only, never backed up, exported or restored.
- `mp.reminders` (`{ enabled, paused, includeTitles, defaults, allDayTime }`) and `mp.reminders.device` (`{ token, deviceId, topic }`), v1.8.2: v2 writes both, only through `core/reminders.js`; classic reads `enabled` only. The device is never exported, backed up or logged, and only its topic is shown (in the tab's field).
- `mp.settings` (object), `mp.tiles` (`{ colors, icons }`): the new app's. Particle fields and `sort` are seeded from classic's `hw.particles*` and `hw.sort` until the first change (the new app never writes those).
- `mp.sealBrokenHandled`, `mp.lockGen` (v2 only, never backed up), `hw.schema`, `mp.lastBackupBuild`, `mp.lastBackupVersion`,
  `mp.lastRollOff` (first-load keys), `mp.welcomed`, `mp.lastSeenVersion` (seen keys, only move up, per browser).
- `noFirstVisit`, `lastLoadedVersion` (un-prefixed). Users from before 2026-01-14 have `noFirstVisit` but no `lastLoadedVersion`.

IndexedDB `masterProcrastinator` v1, store `files`: `{ id: 'f_...', blob, name, type }`; v2 adds `addedAt` and `b_<kind>_<createdAt>` backup
records (classic never lists the store). The preview's database is `mpPreview` (`kv`, `files`). File ids match `^f_[a-z0-9]+$` and are chosen **before** the put.
The server's one stored format is `DATA_DIR/reminders.json` (v1.8.1, `version: 1`, written only by `server/lib/statefile.mjs`): a change to it needs a migration.

- **An action never deletes a file record that something may still use.** A release appends `{id, notBefore: now + 24 h}` to
  `mp.pendingDeletes`; `processDueDeletes` deletes a due entry only if neither `hw.tasks` nor `mp.protectedFiles` references it. Only records
  nothing ever referenced (a failed save's, import's or move's) are deleted at once. It also waits 24 h after a broken seal.
- Inline data is an attachment with a `dataURL` and no `id`; it is never dropped, only moved to IndexedDB by a compare-and-swap.
- Export v1 is `{ version: 1, exportedAt, tasks }` with files inlined as dataURLs. Export v2 is `{ format: 'master-procrastinator', version: 2,
  app, exportedAt, tasks, tiles, defaults, themes, settings }`. **Keep import backward compatible with every export ever made.**
- Classic and the new app share storage under roadmap §4: read-modify-write for every shared key, the seal, deferred deletion.
  Read §4 before changing code that writes storage.

Detail: docs/codebase.md, Data model.

## Conventions

Classic:

- **`hw.tasks` is written only by `tasksCommit`** (`v1/js/store.js`; a unit test greps). `apply(list, ctx)` patches the freshly read list by id,
  never writes from `state.tasks`, never `await`s, `confirm`s or `alert`s between read and write, and never copies a task with
  `Object.assign` (spread or `defineData`, so `__proto__` stays data). `render()` only reads. Nothing writes on focus, visibility, unload or the tick.
- `state.loaded` and `state.unreadable` gate every mutation. Classic's `storage` listener acts only on keys classic owns and calls
  `storeNoteEvent(e)` before `storeSync()`.
- **No commit reads storage within 250 ms of a browser dialog.** Every dialog goes through `storeDialog` (`storeUI.confirm`, `alert`, `prompt`);
  never call `confirm(`, `alert(` or `prompt(` directly (a test greps). Code that reads shared storage after a possible dialog awaits `storeSettled()`.
- **Put back is asked in `#putBackDialog`, never in a `confirm()`.** Its first focus is its title, Esc is prevented, nothing is written
  while it is open. The rule classifies `storage` events by key and `newValue` in arrival order (B29).
- Every `storeUI.render()` goes through `storeDraw()`. The import's `committing` flag is its point of no return.
- A content change sets `updatedAt`; completing sets `completedAt`. Reorder, inline move, delete, Clear completed and import stamp nothing.
- Other settings keys are written only by their handler through `writeSetting`, before the state changes. A load writes none.
  Theme saves are read-modify-write (`commitThemeSave`, `commitThemeImport`). No Enter submits Settings; closing it writes nothing.
- **Task text is user content**: a description goes through `renderDescription`, a title, name, error or notice through `textContent`. Never raw strings to `innerHTML`.
- **Stored and imported files are untrusted**: a kind comes from the bytes (`fileKind`), never `rec.type`. An `<img>` gets a `blob:` URL only for a
  sniffed safe image; SVG and odd images are rasterized; one object URL per file and type across draws (`listObjectURL`).
- Classic exists once, in `v1/`: **a classic fix edits `v1/` only** (the byte-equality test retired at the switch-over). `VERSION` in
  `v1/js/globals.js` stays 1.1. A user-visible release of the new app adds `version-readmes/<major>.<minor>.md` (root) and the stamp's version.
- `v1/index.html` loads only local files, has no inline event handler, and every local `<script src>` and stylesheet ends in `?v=<major>.<minor>` of `VERSION`
  (all change together; a test fails otherwise; `index.html` of the new app carries no `?v=`). To change a library, pack it from npm, check its sha512 against the registry, add the files and manifest rows under `vendor/`.
- **The app sends nothing of the user's but reminders, once unlocked** (v1.8.2: same origin, only while on), **and a feedback report, on Send** (v1.9.1). Its other requests are for its own site's files only (the notes, `version.json` (`src/net/updates.js`), and the worker's downloads and looks at `/sw.js` and `/`); classic makes none. Anything that sends data must be opt-in, and say so in the UI and the README.
- Keep the original feel: typing and glitch title in Share Tech Mono, particles, translucent rounded panels. No frameworks, bundlers or runtime npm dependencies in the shipped site.
- Theme colors come from CSS variables; never hard-code colors in new UI. The design reference is **F3 · Rail** in `proposals/ui-proposals-r2.html`. The new app's buttons are solid (U4).

The new app:

- **Browser storage, the Web Lock and `storage` events are reached only through `adapters.js`**, and `src/core/` has no DOM access outside it (`core-greps.test.js`). Timers and the clock are globals looked up at call time.
- **A view is never written.** Items, settings and tiles are written only through `patchItem`, `patchSettings`, `patchTiles` (one exception: `io.js`'s import copies). A value read earlier goes back through the copy rule or `restore`.
- A caller's mistake is a `TypeError` naming the function and field, never the value. A storage failure is a result `{ status: 'failed', cause, error }`, never a throw. No `src/core/` module calls `alert`, `confirm` or `prompt`, and none logs except the named `console.warn` cases, never with a stored value.
- In-lock functions take the token `withTasksLock` hands them and check `isHeld` after every `await`. Inside the lock nothing is awaited without a deadline. Every request passes `local`.
- **A reference is never removed before it is protected.** `mp.protectedFiles` shrinks only on a complete view, never in an outdated tab. A stored array is never spread into a call's arguments.
- Only `store.js` writes `hw.tasks`, its seal, the marker, `mp.sealBrokenHandled`, the three group keys and (via `tx.setActiveTheme`) `hw.mp_active_theme_v1`, and `tx.markSeen` is the one writer of the seen keys. Only `migrate.js` writes the first-load keys. Only `adapters.js` writes `mp.lockGen`. `navigator.storage` only in `storage.js`. `io.js` writes only through `run`'s `tx`, `createBackup` and `putPlan`/`cleanUp`.
- Inline data is never lost (D27); only `moveInlineItem` may pass the inline guard. An undo restores a field only while the item still holds what the action wrote.
- **The page declares its mode.** Preview mode (dormant since the switch-over: no page declares it) works on a copy and writes only `mpPreview`; it never takes `mp.tasks` or `mp.lockGen`. The isolation fixture and the preview e2e specs retired; `tests/helpers/snapshot.js` (every storage entry, `mpPreview` included) proves a visit wrote nothing.
- **The boot script and the choice.** `src/boot/classic.js` is the only file of `src/boot/`, a plain script whose only `localStorage` access is `getItem('mp.classic')` and whose only `sessionStorage` access is the literal get, set and remove of `mp.bootReload` (the storage rule's named exceptions; it also answers `mp-retire` and is the boot watchdog), and the only file of `src/` that navigates (`location.replace('v1/')`; `core-greps`' navigation rule); `src/ui/settings/about.js` is the only other file that touches the key (`set(…, '1')` or `remove`; the choice rule). An always-classic visit writes nothing (S1, S2).
- **Service worker (v1.7.1):** `sw.js`'s block is the stamp's; its cache holds shipped files only; a booted page is reloaded only through `update-prompt.js`' safe path (the reloads of a page that isn't usable yet: Retire and watchdog); a changed policy needs `sw.js`'s `HEADERS`; `caches` and `BroadcastChannel` only in `src/net/worker.js`, `serviceWorker` there and in `src/boot/classic.js`; offline, always-classic stays on the new app and says why; no test compares hashes with the committed tree (stamp a copy with `tests/helpers/deploy.js`). Specs: `tests/e2e/sw/app`, `app-update`, `tests/e2e/infra/sw-blocked`.
- **Retire and watchdog (v1.7.2):** an answer to `mp-retire` is a promise to reload; the app reloads through the safe path, only a page that isn't booted reloads by itself, once, under the guard, which is taken before the answer (and a load with no prompt 30 s after `mp-retire` reloads); the watchdog acts only in a controlled page; `reloadPage()` leaves a page that takes no input; `mp-boot` is `main.js`' last statement, `run()` the last but one; register only on the own build. Specs: `tests/e2e/sw/retire`, `retire-frozen`, `watchdog`.
- **New UI takes text, never HTML**: `textContent` or attribute values; no `alert`, `confirm`, `prompt`. HTML sinks, `createPolicy` and `fetch` appear only where `core-greps.test.js` allows (`project-md.js` is the one sink). No `eval`, no dynamic `import(`, `fetch` only to a same-origin literal URL.
- Every color is a token of `styles/tokens.css` (no color literal elsewhere except `src/theme/presets.js`), no `url(` in `styles/`, font weights 400, 600 and 800 only. The focus ring is `var(--focus)`.
- **A pick is the only write of the active theme key.** `attach`, `refresh` and `onChange` only read. A theme's name is text. An unknown active id shows Midnight and leaves the key alone.
- **No `<form>` in Settings** (B11). First-load dialogs show in real mode on a writable store only, and write their keys when they close.
- **three.js is imported only by `src/fx/particles.js`, over the context that module made** (B5). The particle control writes only on a user's change, through `store.mutateKey`.
- **One pointer engine:** every drag goes through `createPointerDrag` (`src/ui/pointer-drag.js`), which starts only from a `.drag-handle` and moves nothing of the caller's; no HTML5 drag and drop or second engine in `src/` (`core-greps.test.js`'s pointer rule). One named exception: the theme editor's shadow picker (`src/ui/settings/shadow-picker.js`) listens for `pointermove` on its own svg, which captures the pointer, and moves only its own dot.
- **The list:** every write is a store operation with an Undo toast (never `mutateTasks` in `src/ui/`); user colors only through `applyUserColor`; every sentence is in `WORDS` (`moving` the marker, `movingReason` the reason); nothing is drawn during a drag; drag only in Active with Manual order and no search; Delete is refused for a repeated id or an identical id-less twin.
- **Moving items (v1.4.2):** Move to top/bottom (`moveItem`'s `top`/`bottom`: the whole stored list's edges) and Swap with… (`swapItems`) are one store write each with an Undo toast, nothing stamped; they and the `＋ New task here` lines (`div.ins`, the card's last child; the dialog's `insert: { place, position }`) work only in Manual order with no search and All types, are disabled with their reason (never hidden), and are never on a held, completed or past card; an inline, id-less or shared-id item is never moved, swapped or picked; the facts come from one `moveFacts` helper; every Undo skips an id held by more than one entry. Three specs cover it: `tests/e2e/app/move-swap`, `move-insert` and `move-tabs`.
- **Select mode (v1.4.3):** each bulk action is one store write (`updateItems`, `moveItems`, `removeItems`) with one Undo, inline items are skipped, Delete asks first, the selection is held by id and only over shown cards; the toolbar Search button is a setting.
- **Saved tiles and defaults (v1.4.4):** a new file reference is decide, protect, look, write in one lock hold; no icon tile or default icon changes with file storage down; a by-id icon never enters a clean-up list; defaults apply to a New only and never refuse a task. Specs: `tests/e2e/app/tiles-dialog`, `tiles-defaults`, `tiles-tabs`.
- **Calendar (v1.5.0; the week v1.5.1):** its one item write is a drag, through the list's `reschedule`; the calendar's head has Month | Week; `mp.settings.view` and `calendarMode` are each written on a user's press only and read once per page; weeks start on Monday, in Week and in the month grid (`time.js`' `weekStart`), and the page holds the chosen week's Monday or follows this week; past, overdue and order are the list's rules; a draw that changes nothing touches nothing; no second timer (‹, Today and › read today at the press); nothing in the header moves at a switch or a load; chips take color only through `applyUserColor`; every sentence is in `CALENDAR_WORDS`. Six specs cover it: `tests/e2e/app/calendar-view`, `calendar-month`, `calendar-week`, `calendar-tabs`, `calendar-drag` and `move-date`.
- **Drag to reschedule (v1.5.2):** the calendar drag and a card's ⋯ › Move to date… are one path (`list.reschedule` → `store.rescheduleItem`: `due` and the stamp only, one move of an item at a time, with an Undo); nothing is drawn during a drag; a finger or a pen drags only from a handle whose `touch-action` is `none`. Specs: `tests/e2e/app/calendar-drag`, `move-date` and `calendar-tabs`.
- **Rail (v1.5.3):** it only reads; one body moves between the rail and the block; its one trigger is the list's `onDrawn` (no store or clock listener, no timer); a day calls `month.openWeek`, then `view.set('calendar')`; colors only through `applyUserColor`. Specs: `tests/e2e/app/rail` and `rail-tabs`.
- **Theme editor (v1.6.0):** `library.js` is the UI's one writer of the themes list (a `mutateKey` by id on the fresh list; an overwrite only of the entry its question was about); a preview (`theme.preview`) is painted only by the engine, never stored, and ends when Settings closes; a save or an import picks what it stored, a delete leaves the active key. Specs: `tests/e2e/app/theme-editor` and `theme-tabs`.
- **Force Dark (v1.6.1):** forcing is asked only by `isForcedDark` (`forcedark.js`), from the engine; the fallback is painted, never stored, and `current()` stays the user's choice; `applyUserColor` keeps raw colors and repaints on a change; `--on-c` and `--on-primary*` are text colors only (`--knob-on` is the exception), `--primary*` fills only. Spec: `tests/e2e/app/forcedark`.
- **Updates (v1.7.0):** only a well-formed `version.json` with another `build` makes a tab outdated (`store.markOutdated()`, for good, in memory), through the prompt's `outdated()` or `taken()` (an `mp-retire` marks first, in `main.js`' `onRetire`); an outdated tab deletes no stored record but the shadow it replaces, what the user deletes and what nothing ever referenced, never shrinks `mp.protectedFiles` and takes no `daily`, `prerelease` or roll-off (read `isOutdated(env)` at the use, never before an `await`); the tick checks first, then maintains; `version.json`'s `version` and `build` never change shape; the prompt is its own element, never a toast. Spec: `tests/e2e/app/updates`.
- **Feedback (v1.9.0):** the report's text is one string for the preview, Copy and Download; `net/feedback.js` imports nothing and reads no storage; an error's message is kept only in a known form, else `message left out` (a new form needs literals per engine that show it can't carry a value); frames are rebuilt from own addresses, never from a line of the message; nothing typed is stored, and nothing is sent without a press of Send; `setErrorAction` is the one source of Report this; a test reads an error toast by `.toast-text`; one form, one draft, one send (v2.0.0): its place is Settings' Feedback tab, its own dialog only for a failed start, a dead page and any other dialog on top (never Settings over one; a covered tab's form is lent to that dialog). Spec: `tests/e2e/app/feedback`.
- **Send (v1.9.1):** what goes out is `current().report` and the envelope (the hidden field only as `''` or `filled`), only on a press; `net/feedback-send.js` is the one caller of `/api/feedback`; sent means a 201 with an `id`; the route builds its request from `validate()`'s result and no visitor header; off without `FEEDBACK_PROXY_KEY`; no log line holds the key, an address or report text; retention, the alert and the panel are Folio's code (`POST /api/feedback/mp`), so a sentence about them is checked in both repositories; `report-vectors.json` is the same file in both. Specs: `tests/e2e/app/feedback-send`, `tests/server/feedback-proxy`, `deploy-feedback`.
- **The task dialog:** every save is one `saveTask` (changed fields only, attachment changes by id on the fresh item), guarded by one in-flight flag and `setBusy`; an item that can't change opens read-only; staged file changes happen only on Save (+ Save current alone stores a tile at once); no file opens in a tab and the dialog holds no URL string; `TASK_WORDS` holds its sentences; Edit and View end the fields with `Created …` (v2.0.0, O16; read-only, nothing written).
- **Events (v1.4.0):** "past" is derived at the draw by `isPastEvent(view, now)` and never written (no `past`/`over` field); an event is an item whose **view** says `kind === 'event'`; the list's clock reads and writes no storage; Dismiss and Restore are `updateItem(target, { completed })` with an Undo, `clearPastEvents` is the one removal by the past rule (`clearCompleted` stays tasks only); `filterType` is written only on the user's change; an event card has no checkbox. Four specs cover it: `tests/e2e/app/events-list`, `events-over`, `events-dialog` and `events-tabs`.
- **Task dates (v1.4.1):** a task with a date and a `dueTime` is overdue from that minute (derived at the draw, never written); `reminders` are written only when changed, as a valid ascending list (`''`/`[]` clear); the check-off hold (`COMPLETE_HOLD_MS`) delays only the card's move, never the write; `mp.settings.showCreated` is written only on a user's change through `createCreatedControl`. Three specs cover it: `tests/e2e/app/dates-list`, `dates-dialog` and `dates-tabs`.
- **The Data tab:** every export is the page's one `createExporter` and every download goes through `download.js` (the only Blob and object URL there; `core-greps`' data rule); every sentence is in `DATA_WORDS`; notices are drawn from `state().notices` and `groups`; a control that can't work is `aria-disabled` with its reason; Ctrl+S exports from anywhere; an import over `IMPORT_MAX_BYTES` is refused before it is read; the preview copy's lifecycle (`previewcopy.js`) is real mode only.
- **Stored files (v1.7.3):** `cleanup.js` is the one writer of `mp.cleanupCandidates` and the one user of `listFileIds`; the press queues, only the processor deletes; both phases refuse while any holder can't be read; a new holder of file ids joins `refs.js`' `HOLDERS` and `cleanup.js`' held set; no text tells the user to delete a backup. Spec: `tests/e2e/app/data-cleanup`.
- **WebGL in app specs:** every spec of `tests/e2e/app/` except `particles`, `settings`, `no-movement` and `matrix` has a file-level `noWebGL(context)` `beforeEach` (`app-webgl.test.js` fails otherwise).
- Static imports in `src/` point at allowlisted, existing, same-case files. `index.html` and `src/` carry no `?v=`. `src/version.js` and `version.json` are written only by `tools/stamp.mjs`, run only by Finalize, never by hand.
- **Reminder server (v1.8.0):** dormant without `MP_KEYS`; a bad setting is `misconfigured` with one log line naming the entry's number, never its text; keys and tokens are stored as SHA-256 only, and no secret, id or address is logged; the handler calls `who` once, first; tries are counted before the body is read; every unlock failure is the same 403; a body route needs `application/json`; `childEnv` keeps the shell's reminder settings from every test server. Tests: `tests/server/reminders-*`.
- **Schedules and sending (v1.8.1):** one timer and one beat; a batch is marked `sending` and written to `DATA_DIR/reminders.json` (atomic, 0600, at most one write per 2 s, and at shutdown) before its one POST, so nothing is sent twice across a restart; a passed reminder is kept only if held unsent; budgets are counted by label and written; user text only in the JSON body; no topic or title in a log line; a test server always sets `NTFY_SERVER`.
- **Reminders (v1.8.2):** `core/reminders.js` is the one writer of both keys, `net/reminders.js` the one caller of `/api/reminders`; no device, no request; what a send holds is decided inside the send lock, from a fresh hold, never across a `fetch`, never with `keepalive`; a list that can't be trusted sends nothing; only the server's own 401 clears the device; a change of either key, or a restore from the back/forward cache, makes an open tab send; classic reads `enabled` only. Specs: `tests/e2e/app/reminders`, `reminders-pause`, `reminders-tabs`, `reminders-server`, `tests/e2e/sw/reminders-offline`, `tests/e2e/classic/reminders-line`.
- **Deploying reminders (v1.8.3):** a new server setting goes into the compose file, `.env.example`, the deploy README and `childEnv` in one commit; `deploy/` holds placeholders only; `check-container`'s `reminders` judges `reminders.json` through `openState` and never starts the scheduler; every reminder log line is in the README. Tests: `tests/server/deploy-reminders`, `tests/unit/deploy-*`.

Detail: docs/codebase.md, Conventions.

## Known pitfalls

- Buttons inside `<form method="dialog">` without `type="button"` close the dialog.

Detail: docs/codebase.md, Known pitfalls.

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

Run from the repository root with Node 24 and the pinned dev dependency (`npm ci --offline`; never `npm install` something new, never
`npx playwright install`). `npm test` takes about 38 minutes on the 28-CPU WSL machine with `MP_WORKERS=10` (the e2e first pass 25, the timing pass 12).

| Command | What it runs |
|---|---|
| `npm test` | unit, then server, then e2e |
| `npm run test:unit` | `node --test "tests/unit/**/*.test.js"`: no browser, no server; guards, pure libs, core modules, repository hygiene |
| `npm run test:server` | `node --test "tests/server/**/*.test.js"`: real `mp-server` processes on free ports |
| `npm run test:e2e` | Playwright, all projects, then the `@timing` pass on one worker; `@matrix` is in neither |
| `npm run test:matrix` | the screenshot matrix (`@matrix`): 10 presets x 52 scenes x 3 projects, 1560 PNGs; Finalize of a UI version only |
| `npx playwright test <files> --project=desktop --output=<dir>` | one spec in one project |
| `npm run doctor` | machine report and the suggested `MP_WORKERS`; `-- --watch -- npm test` also reports free RAM and load failures |
| `npm run stamp -- <X.Y.Z>`, `npm run check:stamp` | Finalize only |
| `npm run test:sw-prod` | the stamped tree in production mode, in Chromium: the worker installs and the app opens offline; Finalize only, after `check:stamp` |

- **Workers.** The count is `MP_WORKERS` (default half the CPUs); **never pass `--workers` or `-j`** (`test:e2e` exits 2). Several runs at once need their own `--output=<dir>`.
  Size `MP_WORKERS` from the machine's free resources (`docs/agents/new-machine.md`), never copy another machine's number. The parent runs at most 2 e2e suites at once.
- **Projects.** `desktop` 1440, `tablet` 1024, `mobile` 390x844 run every spec outside `tests/e2e/sw/`; `firefox` and `webkit` run only `@smoke`; `forcedark`, `nowebgl` and `sw`
  run only their tagged tests. WebKit cannot store a Blob in IndexedDB: those tests run reduced with an `untestable` annotation or are skipped, and are listed in the progress file.
- **The CSP is on in every test** (`mp-server --dev` sends it; the e2e `webServer` pins `CSP_MODE=enforce`). A violation fails the test.
- **The console guard** (`tests/helpers/guard.js`): call `guard()` at the top of a spec. It fails on any console error, page error, CSP violation or request to another origin.
  Allowances go in the spec that needs them, with a reason (`guard({ allow: [{ match, reason, kind }] })`). Never edit `guard.js` to allow something.
- **Fixtures** (`tests/fixtures/v1-*.json`, `v2-*.json`) are data, never code, and may be hostile. Seed with `seed(page, { local, files })` then `page.goto(CLASSIC_URL)`.
- **Entry URLs and paths.** Use `CLASSIC_URL` (`'/v1/'`, the same as `V1_URL`) and `REAL_URL` (`'/'`, the new app) from `tests/helpers/urls.js` (never `page.goto('/')`), `classicPath()` /
  `classicPathIn()` for classic's files (folder `v1`) and `APP_PAGE` (`'index.html'`, the new app's page) from `tests/helpers/paths.js` (never `readFileSync('index.html')`);
  `specs-grep.test.js` fails otherwise. Specs never write `REAL_URL` out (`PREVIEW_URL` and `/real.html` are gone), except S6's two old-root literals (`// paths-ok:`).
- **Characterization.** 22 classic specs wrap their tests in `characterize((base, dir) => ...)` and run at `/v1/` only (819 tests); every navigation passes `base`.
- **The switch-over's specs** (`tests/e2e/app/`): `switch-over.spec.js` (S1 to S8c: the always-classic visit writes nothing, the leaving guard, `?v2`, About's switch, the failed module, side by side, rollback to the `cp1` copy), `firstload-fixtures.spec.js` (S9: the first real load from every fixture), `switch-over-fault.spec.js` (S10: the `/v1/` page), and `tests/e2e/classic/version-choice.spec.js` (C1 to C9).
  Behaviour that is a bug in roadmap §10 is a `test.fail()` titled with its B-id; anything odd that is not a numbered bug is pinned as it is. A spec never changes app code.
- **Readiness.** Classic specs wait for the first render and `state.loaded` (`waitForApp`, `waitForLoaded`, `gotoClassic`). Classic's store, sync and rest specs use `noWebGL`.
- Tests that copy or read the site's files iterate `SITE` or `listSiteFiles`. Service workers are allowed only in the `sw` project and `tests/e2e/sw/`; every other spec blocks them, so it says nothing about `worker.js`.
- The look and feel, real phones and real user data are checked by the owner at checkpoints. A UI change is also checked by hand in a browser, WebGL on and off.
- **The soak and the render target (v2.0.0):** `tests/server/reminders-soak.test.js` runs in every `npm test` (45 days a seed; `MP_SOAK_DAYS=400` is the long run); `tests/e2e/app/perf.spec.js` (`@timing`) fails when the fastest of five draws of 500 items takes 200 ms or more, and the median on a quiet machine is the target's number.
- The test helpers' own guide, with examples: `tests/helpers/README.md`.

Detail: docs/codebase.md, Testing.
