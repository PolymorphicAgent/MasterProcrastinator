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
and the version notes with absolute paths. `.claude/launch.json` defines this as the `site` preview.

- `mp-server` is Node with no dependencies. It serves **the folder that contains its own `server/` directory** (or
  `--root <dir>`) and prints its absolute root and port at start, so **to check a worktree, run that worktree's own
  `server/mp-server.mjs`**, never the main checkout's. `--port 0` picks a free port.
- `--dev` binds only to loopback (it refuses a non-loopback `HOST`), answers only requests whose `Host` header is
  `localhost`, `127.0.0.1` or `[::1]` with its own port, and turns on the dev-only features: the `X-MP-Root` header,
  `tests/harness/` and `/__dev/ref/<name>/` (`live1.0`, `cp1`, `cp2b`: a `git archive` copy of an older commit; its HTML
  documents get the CDN-to-`vendor/` rewrite of `server/lib/refrewrite.mjs`, exact URLs only, so an old commit runs without
  the network). Without `--dev` none of them exists. Nothing deploys this server before CP-1.
- Every response carries the header set of `server/lib/headers.mjs`, **dev mode included**, so the tests run under the
  production policy. Classic's documents get the classic CSP (`default-src 'self'; script-src 'self'; style-src 'self'
  'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none';
  frame-ancestors 'none'; form-action 'none'`): no inline script and no inline event handler, and nothing from another origin.
  `next.html` gets the stricter new-app CSP, and the `/__dev/ref/` copies get none (they run as they did live).
- Port 8080 is the owner's. Agents and tests use `--port 0` or `MP_PORT`, and never bind 8080, 8090 or 8191.

## Layout

| Path | Role |
|---|---|
| `index.html` | All markup: header, two list panels, the settings / item / readme `<dialog>`s, the Put back question's `#putBackDialog`, and the `#itemTemplate` card template. Loads three.js 0.149, `marked` and the fonts from `vendor/`, and nothing from another origin. |
| `js/globals.js` | `VERSION`, the `els` DOM cache, the global `state` object, IndexedDB constants, the three.js scene/camera, and the renderer: created only after `webglAvailable()` could make a context on a scratch canvas (and in a `try`/`catch`), so `renderer` is `null` without WebGL. |
| `js/store.js` | Classic's storage layer (v1.1.2; the file layer is v1.1.3's), loaded after `globals.js` and before `utils.js`; no DOM at top level. **`tasksCommit` is the one function that writes `hw.tasks`** (re-read, unreadable check, seal check, patch the fresh list, write the seal and then the list; queue and 250 ms re-read on a seal mismatch, then the Put back question: `storeRespond` opens it, `storePutBackAnswer` answers it), `storeLoadBegin` / `storeSync` / `storeResync` / `storeFlush` (the load check, `storage` events, the check when the load has finished or the tab is shown again, adoption held back by a dialog or a drag), the patch helpers and the item normalizer (`patchTaskItem`, `normalizeTaskItem`, `findTaskIndex`, `moveTaskInList`), `sealOf`, `buildRawExport`, and the custom-theme read-modify-write (`mergeThemeOverwrite`, `themesCommit`). **Added in v1.1.3:** `storeSettled()` (a promise for the end of the 250 ms settle, for code that reads storage without committing), `storeDraw()` (the one way the layer draws; R1), the `revertOnFail` commit (`storeApply` changes nothing on screen and the result carries `readRaw` and `readWasList`, which `storeAdoptFailedRead` adopts: the import and the inline move), the guard around `done` (`storeFinish` rethrows an error of a `done` from a timer, so the queue drains), the file layer (`isFileId`, `generateFileId`, `dataURLToBlob`, `listKeyCommit` for `mp.pendingDeletes`, `queueFileDeletes`, `queueFreedFiles`), `importFileInfo`, and the inline-data rule (`inlineIconOf`, `isInlineAttachment`, `holdsInlineData`). The page-side effects (`render`, the busy class, the notices, "is adoption blocked") go through `storeUI`. |
| `js/untrusted.js` | Untrusted text and files (v1.1.3), loaded after `store.js` and before `utils.js`; **pure: no DOM, no storage and no global but `URL`**, so the unit tests load it into a vm (`tests/helpers/untrusted-vm.js`). `renderDescription(text)` is the only way a description reaches `innerHTML` (B6, B2): the accepted links are cut out first and replaced by placeholders (U+E000, an index, U+E001), the rest is escaped, today's Markdown rules run on the escaped text (the list rule is the named step `markdownListItems`, `^(\s*)(?:[-*] (.*$))?` with a replacer: linear in the text where the older `^\s*[-*] (.*$)` was quadratic in a run of line breaks, R8; a unit test compares it with the older regex on 30,000 short strings), and the anchors are put back in one pass with a replacer function; its output holds only `a, b, i, code, h1, h2, h3, blockquote, ul, li, br`, with `href`, `target="_blank"` and `rel="noopener noreferrer"` on `<a>` only. A link is `[label](url)` (the url ends at the first `)`) or a bare `https?://` URL, which ends before trailing punctuation (`.,;:!?'"*`, and a `)` the URL didn't open: the owner's rule of 2026-12-07), and only a string that passes `isSafeLinkURL` (http or https, no whitespace or control character, `new URL()` accepts it, no credentials) is linked; the href is the typed string, never `url.href`. Also `escapeHTML`, and the file-type helpers `sniffFileType(head)` (PNG, JPEG, GIF, WebP, AVIF and PDF by their first 32 bytes), `fileKind(blobType, head)` (a sniffed type wins, else the Blob's own type: `text/plain`, `svg`, `other-image`, `unsafe`; the labels in a file are never read), `isSafeImageKind` and `pillBlobType`. |
| `js/utils.js` | `loadLocal` (reads the list through the store, then `moveInlineFiles`: inlined dataURLs into IndexedDB through the commit's load-only entry; there is no `saveLocal` any more), `writeSetting`, `onPageLoad` (first-visit README, version-notes check, 20-minute `periodicTasks`; it runs from the `load` listener this file registers, since `index.html` has no inline handler), `processDueDeletes` (the deferred deletion of files, v1.1.3: it runs at the end of `loadLocal` and from `periodicTasks`), date formatting, the IndexedDB helpers (`putFileBlob(blob, name, type, id, deadlineMs)`, `getFileRecord`, `deleteFileById`: each with a deadline and a once-only settle), `fileBlobOf(rec)` (a record whose `blob` isn't a Blob is a dangling reference), the viewing of stored files (`fileInfo`, `fileRaster`, `iconSourceFor`, `typedObjectURL`: the convention "Stored and imported files are untrusted" below), `showReadme` / `showVersionReadme` (their error is a red `<p>` with the message as text), and drag-and-drop. |
| `js/app.js` | `render()` (read-only) / `renderItem()` (a card resolves to its task object, not to `data-id`; a task field that isn't the type classic expects never stops the draw: `textOr(value, fallback)` in `js/utils.js` gives a title `'(Untitled)'`, a color `'var(--primary)'` and an attachment name `'file'` unless they are non-empty strings, and the sorts and the filter read a title or a due that isn't a string as `''`, v1.1.3 R10), CRUD (`openEditor` with its form snapshot, the submit handler, `removeAttachment`, `deleteTask`, `duplicateTask`, `toggleComplete`: each a mutation through `tasksCommit`), export, keyboard shortcuts, the theme toggle button, `initApp`. |
| `js/triggers.js` | Button/checkbox wiring, import, the settings toggles, the `storage` listener. Nothing saves on `beforeunload` or `visibilitychange`. |
| `js/themeSystem.js` | Preset + custom themes (CSS variables written inline on `<html>`), tiles, editor, theme import/export. |
| `js/particles.js` | The three.js particle background (mouse repulsion, click ripples, hue cycling). It does nothing that needs a renderer when `renderer` is `null`; the particle settings still work as settings. |
| `js/slider.js`, `js/shadowPicker.js` | Widgets in the settings theme editor. |
| `css/*.css` | One file per concern. `styles.css` holds the base variables and a legacy `[data-theme="light"]` block. |
| `vendor/` | The libraries and fonts classic loads, copied from their npm tarballs and never edited: `three/0.149.0/build/{three.min.js,three.module.js}`, `marked/15.0.12/{marked.min.js,lib/marked.esm.js}`, `@fontsource/{inter,share-tech-mono}/5.3.0/` (the woff2 files), each with its license, and `fonts/2026-12-05/fonts.css` (the 22 `@font-face` rules of the Google Fonts CSS of that date, pointing at the local woff2 files). `vendor/MANIFEST.json` records every file's package, version, tarball URL, license and sha256; unit tests check that the manifest and the folder agree. `.gitattributes` marks `vendor/**` as `-text`, so the bytes stay as packed. |
| `server/mp-server.mjs`, `server/lib/` | The dev-grade static server (safe paths, the `Host` check, the response headers including the CSP, dev-only features) and its libraries: `create-server.mjs`, `paths.mjs` (path resolution), `headers.mjs` (the header set and the two CSPs, `CSP_ENABLED = true`), `gitref.mjs` (`/__dev/ref/`; since v1.1.6 a git failure other than a missing ref, exit code 1, is logged as one fixed line per label per store, never a path or git's own text, and answers 404), `refrewrite.mjs` (the CDN-to-`vendor/` rewrite of those copies), `addr.mjs`, `mime.mjs`. |
| `tests/` | `unit/` and `server/` (`node --test`), `e2e/classic/` and `e2e/infra/` (Playwright), `helpers/` (guard, seed, urls, paths, mpserver, and since v1.1.6 deploy-parse, repo-lint, machine-patterns, docs-commands; see its README), `fixtures/` (`v1-*.json`, and `vendor-sources/`: the saved `npm view` metadata and Google Fonts CSS that `vendor/` was made from), `global-setup.js`, `run-e2e.mjs`. |
| `package.json`, `playwright.config.js` | Dev tooling only (not served): the scripts below (`npm run doctor` since v1.1.6), `engines.node` (`>=24`, which doctor reads) and the one devDependency, `@playwright/test` 1.64.1. `package-lock.json` is committed. `playwright.config.js` pins the browser's locale to `en-US` (no time zone). |
| `ABOUT.md` | The in-app About page (first visit, Settings → About). `README.md` is for GitHub only. |
| `docs/decisions.md` | The owner's decisions for 2.0. Read before planning. |
| `docs/roadmap.md` | The plan to v2.0.0, one branch per sub-version. Agents follow its §2 (process) exactly; §4 is the storage contract between classic and the new app. |
| `docs/roadmap-review.md` | The Opus review rounds of the roadmap and how every finding was resolved. |
| `docs/progress/` | One progress file per sub-version (format in its README), the checkpoint log `checkpoints.md`, and **`state.md`**: the one-page state of the whole project (what is in flight, the merge order, the time gates, the machine profiles, the known load flakes), rewritten in place. Resume interrupted work from here (roadmap §2.5). |
| `docs/agents/` | How the parent runs agents: `README.md` (roles, workflow shapes, result fields, caps, the fallback, planning a version), `rules.md` (the rules block every agent prompt includes) and `new-machine.md` (a fresh clone or a new machine, the first message for a new session, worker sizing). |
| `tools/look.mjs` | The look check of a UI version: serves a base tree and a head tree (each its own `mp-server`), screenshots the same scenes at 1440, 1024 and 390 px in Midnight and Soft Light, and compares them pixel for pixel. The parent runs it in Finalize (its header says how); its output goes to the git-ignored `test-results-look/`, which no test run empties. |
| `tools/check-host.mjs` | The deploy check (v1.1.6): `node tools/check-host.mjs --origin <url> --repo .` judges a running server (the pre-check on the homelab, a local production server) and `--public <https://host>` the same site through Cloudflare, against the repository's own files and `server/lib/{headers,allowlist,mime,tombstone}.mjs`. One line per **check id** (`content-type`, `cache-control`, `security-headers`, `hsts`, `csp`, `private-paths`, `sw-js`, `bytes`, `health`, plus `etag` and `gzip` in origin mode, `https-redirect` and `cache-as-delivered` in public mode); tests assert on ids, never on prose. Raw `node:http(s)` (no `fetch`), TLS verified, at most 4 requests in flight, no body, header value or machine path in any detail; `--json` gives `[{ id, ok, detail }]`; exit 0, 1 (a check failed), 2 (a usage error). It fails on a `--dev` server, a Report-Only CSP, a `Clear-Site-Data`, a changed byte, an edge's `max-age` and a challenge page. Tests: `tests/unit/check-host.test.js` (canned responses), `tests/server/check-host.test.js` (real servers, each negative case with its exact id set) and `tests/server/check-host-public.test.js` (a proxy that plays Cloudflare). |
| `tools/check-container.mjs` | The container check (Linux only; `--help` is answered everywhere): run **inside the container** from a single-file mount (the README's `docker compose run` command), it checks `user` (not root, no group 0), `data` (a probe file written at 0600 and removed), `resolver` (the image's own `paths.mjs` refuses links out of its root), `pid1` (docker-init or tini running `node server/mp-server.mjs`), `caps` (`CapBnd` and the other `Cap*` fields zero, `NoNewPrivs: 1`: a zero `CapBnd` is what proves `cap_drop: [ALL]`) and `read-only` (`EROFS`; `EACCES` fails). Self-contained (it imports only the image's `paths.mjs`); a probe file is `.mp-check-<pid>-<hex>` in the data folder, a name v1.8 must ignore. `tests/unit/check-container.test.js`. |
| `tools/doctor.mjs` | `npm run doctor`: a read-only report of the machine (OS and shell, Node against `engines.node`, git and the pinned `live1.0` commit and tags, `@playwright/test` against the pin and the four browser executables, CPUs, RAM, disk, the repo path) with a fix command under each failure, and the suggested `MP_WORKERS` (new-machine.md's formula with a divisor of 2.5, capped at 8). It prints no git output, user name, host name or home folder (`~`). `npm run doctor -- --watch -- npm test` runs the command, counts the load-class failure strings and reports the lowest free RAM and the wall time. `tests/unit/doctor.test.js`. |
| `deploy/`, `.dockerignore` | The production image and how it runs (v1.1.6; nothing here is served). `deploy/Dockerfile` (one stage, `node:24.22.3-trixie-slim`, no npm, the `server/` folder and one `COPY` per `SITE` entry owned by root and read-only, `USER 1000:1000`, `CMD ["node", "server/mp-server.mjs"]` with no `--dev`), `.dockerignore` (`*`, then one `!` line per `SITE` entry and `!server`), `deploy/docker-compose.mp.yml` (project `mp`, `pull_policy: build`, `init: true`, read-only, `cap_drop: [ALL]`, one data bind at `/data`, the tunnel address, a healthcheck on `/api/health`), `deploy/.env.example` (`CSP_MODE`, `MP_DATA_DIR`) and `deploy/README.md` (setup, the two pre-checks, Cloudflare, cutover, rollback, redeploy). **A version that adds a served path changes `server/lib/allowlist.mjs`, `deploy/Dockerfile` and `.dockerignore` in one commit**; `tests/unit/deploy-agreement.test.js` (the three agree, the image's instructions), `deploy-compose.test.js`, `deploy-readme.test.js` and `tests/server/deploy-image.test.js` (the image tree started as the image starts it) fail otherwise. Their parsers are `tests/helpers/deploy-parse.js`, which refuses what it doesn't know. No Docker runs in the tests. |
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
  written on load. `hw.tasksSealBroken`: a timestamp, written when classic finds a broken seal on load (a classic 1.0 tab wrote the list).
- `hw.sort`, `hw.autosaveAttachments` ('1'/'0'), `hw.particles` ('1'/'0'), `hw.particlesCount`
- `hw.mp_custom_themes_v1`, `hw.mp_active_theme_v1`
- `mp.pendingDeletes`: `[{ id, notBefore }]` (frozen), the files that an action stopped using, each to be deleted once `notBefore` (the action's time + 24 h) has passed and nothing references the file. `mp.protectedFiles`: `[id]`, written by v2 only; classic reads it and never writes it (roadmap §4.8).
- `noFirstVisit`, `lastLoadedVersion` (un-prefixed). Users from before 2026-01-14 have `noFirstVisit` but **no** `lastLoadedVersion`.

IndexedDB `masterProcrastinator` v1, store `files`: `{ id: 'f_…', blob, name, type }`.
Tasks reference blobs by id, and several tasks may share one (duplicates do).
**An action never deletes a file record that something may still use.** One that stops using a file (deleting a task, the ✕ of an attachment, replacing an icon, Clear completed, an import that overwrites, Put back) appends `{id, notBefore}` to `mp.pendingDeletes` in its `done`, for a `'written'` commit only (`queueFreedFiles` in `js/store.js`: the ids it stopped using minus the ones the written list still references), and `processDueDeletes` deletes a due entry only if neither `hw.tasks` nor `mp.protectedFiles` references it and no later entry for the same id is still in the future. The only immediate deletes are records that nothing ever referenced (the ids of a save, an import or the inline move that didn't commit), through `deleteFileById`, never aborted. File ids are `^f_[a-z0-9]+$` (`isFileId`, `generateFileId`), chosen **before** the put. A save whose own `hw.tasks` write fails (R18) keeps its change on screen, so it deletes nothing at once, but it **queues the records it wrote** like every release: the next mutation or a reload drops the change, and a later write that stores it keeps them (the processor deletes a record only when no stored list references it after 24 h). Its replaced icon is queued only for a `'written'` result. A save that Put back's failed write dropped (`result.dropped`, R3) never ran: it deletes its records at once and keeps its dialog open. The processor also waits **24 hours after a broken seal** (R6): `dueDeletesMayRead` stops the run while `hw.tasksSealBroken` holds a finite number within 24 h of now, behind or ahead of it (one that isn't a finite number is ignored), because another 1.1 tab may still put back a list that references a file the 1.0 list dropped.

Export format: `{ version: 1, exportedAt, tasks }` with blobs inlined as dataURLs (`iconDataURL`, `attachments[].dataURL`).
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
  apply the stored active theme, never write) and a key-less event (both). The item dialog with unsaved input holds adoption back until it
  closes (its `close` event calls `storeFlush`; Save and the dialog's cross are the dialog's own commits and don't wait for it); a card
  with `.dragging` defers only the draw of an adopted list and the Put back question to `dragend`. The dialog's previews use
  `_dialogObjectURLs`, which `render()` doesn't revoke. `loadLocal` reads and draws `hw.tasks` before IndexedDB is opened (the `loading`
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
  `n` shortcut returns while it is open, so New Task never opens on top of an unanswerable question. `storeRespond` records
  `storeAsked = { raw, marker, resealed }` (the stored string it found, `hw.tasksSealBroken` as the tab last saw it, and the strings
  it saw **resealed by a load**); `storeNoteReseal` runs at every look at storage while a question is asked, also while it waits, and
  when the marker has changed and the seal matches it files that string under `resealed` and takes the new marker. A list is
  **resolved by a 1.1 tab** when its string differs from `asked.raw`, its seal matches and it is no `resealed` string: a load's
  reseal is not an answer, but the answer of another 1.1 tab and its edits after a third tab's load are (the marker alone cannot tell
  them apart, and its format is frozen). `storePutBackAnswer(putBack)` runs in the button's click handler and **acts on a fresh read** (so it is a normal
  task, with no dialog before it, and no settle): unreadable, then the unreadable rule; resolved, then adopt and write nothing, whatever
  the answer; otherwise Put back writes the last sealed list (seal first) and Keep writes the stored list's seal when it doesn't match
  (never `hw.tasks`); both show the seal-broken notice, and the live path writes no marker. When Put back's own write fails, the commits
  it drops get `{ status: 'failed', ctx: {}, dropped: true }` (R3): a `done` tells that from its own failed write, which has no `dropped`
  (Save deletes its records and keeps its dialog; the import and the move only clean up). A `storage` event or `storeResync` while the
  question is open runs the same "resolved" check and closes the question with no answer, so an answer in one tab is never overridden by
  another's. A question that waited for the item dialog or a drag (R3) is asked again by `storeDecide` unless the list is resolved by a
  1.1 tab: a string that another tab's load resealed (or Keep did) doesn't end it, a list that a 1.1 tab wrote does.
- **What the load misses, and its errors (v1.1.2, R4 and R5).** `storage` events before `state.loaded` are dropped, so when the load
  finishes, on `pageshow` with `persisted` and on `visibilitychange` to visible, `storeResync()` compares the stored `hw.tasks` string with
  the one the tab holds (`storeLastSealed`) and runs `storeSync()` when they differ (it writes nothing unless that leads to the question).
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
  `js/themeSystem.js` (the editor's Save and Import handlers call them; they are unreachable until B1 is fixed, so tests call them
  through `page.evaluate`; they return the id at once, or `undefined` when the commit waits out the settle, and `done(id)` always gets it); `hw.mp_active_theme_v1` is written only when it changes, never for a custom id the stored list no longer has,
  and never at load or from a `storage` event. The other keys (`hw.sort`, `hw.particles`, `hw.particlesCount`, `hw.autosaveAttachments`)
  are written only by the handler that changes them, and a load writes none.

- No frameworks, bundlers or npm runtime dependencies in the shipped site. Dev-only tooling (e.g. Playwright tests) is fine if kept out of the served files.
- Keep the original **feel**: the typing + glitch title in Share Tech Mono, the particle background, translucent rounded panels, purple→mint gradient buttons. Refactors should look like the same app, grown up.
- The design reference for the new UI is **F3 · Rail** in `proposals/ui-proposals-r2.html` (roadmap §1). Presets use **solid buttons**, not gradients (U4, from v1.3.3); the purple→mint gradient stays in the classic look.
- Theme colors come from CSS variables (`--bg`, `--surface`, `--surface-2`, `--text`, `--muted`, `--primary`, `--primary-500`, `--accent`, `--ring`, `--border`, `--link`, `--card-shadow`). Never hard-code colors in new UI.
- Task text is user content: render it escaped or sanitized. Never feed raw strings to `innerHTML`: a description goes through `renderDescription` (`js/untrusted.js`), a title, a name, an error message and a notice through `textContent`.
- **Stored and imported files are untrusted (v1.1.3, B21).** A file's kind comes from its bytes and its Blob's own type (`fileKind`), never from `rec.type` or an item's `a.type`. An `<img>` gets a `blob:` URL only for a sniffed safe image (PNG, JPEG, GIF, WebP, AVIF) that `createImageBitmap` decodes, as a copy typed with the sniffed type; an SVG, or an `image/*` its bytes don't back up, is rasterized to a 200 px PNG data URL (an off-screen `Image`, never in the document, for the SVG; one decode or raster at a time; `fileInfoCache` is keyed by file id, holds promises only, and never an object URL); every other kind shows `img/placeholder.png` (icon) or `FILE_PLACEHOLDER_SVG` (thumbnail, preview). A pill's `href` is an object URL of a typed copy: a safe kind (the images, PDF, `text/plain;charset=utf-8`) opens in a tab, every other kind is `application/octet-stream` and downloads; `download` stays the file's name and the pill has `rel="noopener noreferrer"`. Each `render()` takes a generation (`renderGen`), the dialog's previews take one (`previewGen`, also taken when the dialog closes), and a file read that resolves for an older generation draws nothing and makes no object URL (B30). The item dialog opens first and its previews fill in as they are ready: `openEditor` builds the preview cards (`renderAttachmentPreview`, before `showModal()`) with each card's final caption, `FILE_PLACEHOLDER_SVG` as its picture and the cross of an attachment with an id, so the dialog opens at the height it keeps (R11); a read only fills a picture in or says "(unavailable)", and a record that is missing leaves its card as built. The dialog fills a control with `''` for a field that isn't a string (R10), and Save patches only what the form changed, so showing such a field writes nothing. The stored record is never changed.
- Bump `VERSION` in `js/globals.js` and add `version-readmes/<major>.<minor>.md` for each user-visible release.
- `index.html` loads **only local files**: the libraries and fonts come from `vendor/` (never from a CDN), there is no inline
  event handler (`window.addEventListener('load', onPageLoad)` in `js/utils.js` replaced the last one), and the only inline thing the CSP
  allows is styling (`style` attributes, `style-src 'unsafe-inline'`). To change a library, pack the new version
  from npm, check its sha512 against the registry's `dist.integrity` before unpacking, add the files and the manifest rows
  under `vendor/` (the unit tests check the manifest), and point `index.html` at them.
- Every local `<script src>` and stylesheet `<link href>` in `index.html` ends in `?v=<major>.<minor>` of `VERSION` (today
  `?v=1.0`), the vendored files included, so a changed file is fetched anew (roadmap §4.4). When `VERSION`'s major or minor
  changes, change every one of them: `tests/unit/index-html.test.js` fails otherwise. The favicon and images are not versioned.
- The app makes **no network requests at all**: no CDN, no fonts host, nothing to another origin. The CSP and the console
  guard both fail on one. Any feature that sends data (feedback, ntfy) must be opt-in and say so in the UI and the README.

## Known pitfalls

- `<form id="theme-editor">` is nested inside the settings `<form>`, so the HTML parser drops it and `getElementById('theme-editor')` is `null`. The theme editor's listeners never attach.
- `state.autosaveAttachments` is saved and shown in settings but never read.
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
`npm test` must pass in each shell the owner uses on that OS: on Windows, Git Bash and PowerShell; in WSL, Linux or macOS, the login shell
(bash). While development runs in WSL, each checkpoint candidate also gets, before the checkpoint message, one `npm test` run on the Windows side of the same machine.

| Command | What it runs |
|---|---|
| `npm test` | unit, then server, then e2e |
| `npm run test:unit` | `node --test "tests/unit/**/*.test.js"`: the guard, the server libs, the specs grep, `index.html` (no inline handler, local URLs only, `?v=`), the `vendor/` manifest and `fonts.css`, and the hidden-character scan (`hidden-chars.test.js`: no U+E000, U+E001, U+2028 or U+2029 in a tracked `.md` or `.js` file outside `vendor/` and `tests/fixtures/`; build one with `String.fromCharCode`). From v1.1.6 also the deploy files (`deploy-*`), the three tools (`check-host`, `check-container`, `doctor`, `tools-syntax`: every tool's `--help` and import), and the repository's own hygiene: `line-endings.test.js` (no tracked file stored CRLF or mixed), `case-references.test.js` (every local reference matches a tracked path in its case), `machine-paths.test.js` (no home folder, Windows user path, app-data folder or e-mail address in a tracked file, with an exact allow-list: an entry that matches nothing fails) and `docs-commands.test.js` (new-machine.md has no version marker and every command and path it names exists). The three repository tests use git and fail, naming the cause, when git cannot run. No browser, no server. |
| `npm run test:server` | `node --test "tests/server/**/*.test.js"`: real `mp-server` processes on free ports (traversal, query rule, `Host` check, dev-only features, the CSP, the ref-copy rewrite, global setup; from v1.1.6 also `deploy-image` and `check-host*`, which start the image tree and a production server and judge them). |
| `npm run test:e2e` | Playwright, all projects, then the `@timing` pass on one worker (empty so far). Extra arguments go through. |
| `npx playwright test <files> --project=desktop --output=<dir>` | One spec in one project, without the timing pass. |
| `npm run doctor` | The machine report and the suggested `MP_WORKERS` (`tools/doctor.mjs`); `npm run doctor -- --watch -- npm test` runs the command and reports the lowest free RAM, the wall time and the counts of the load-class failure strings. Exit 0 nothing failed, 1 a prerequisite is missing, 2 a usage error. |
| `npm run stamp`, `npm run check:stamp` | Print "not yet (v1.3.1)" and exit 0 until the stamp tool exists. |

- **Projects.** `desktop` 1440, `tablet` 1024 and `mobile` 390x844 (touch) run every spec. `forcedark` (Chromium Force Dark) and
  `nowebgl` (`--disable-3d-apis`) run only the tests tagged `@forcedark` or `@nowebgl`. `firefox` and `webkit` (both 1440x900)
  run only the tests tagged `@smoke`: classic loads under the CSP, Settings and the item dialog open and close, a real
  `<form method="dialog">` submit closes its dialog (so `form-action 'none'` is exercised), a task
  survives a reload, an image thumbnail shows (`blob:` under `img-src`), the vendored fonts load, and the blocked-network load
  and the guard's own planted-script tests pass in every engine. Tags are additive, so a `@smoke` test also runs in desktop,
  tablet and mobile. A check an engine cannot run for a reason outside our code is skipped there with its reason, or run
  reduced with an `untestable` annotation; either way it is listed under "Untestable here" in the progress file.
- **The CSP is on in every test.** The e2e server is `mp-server --dev`, which sends classic's CSP (see Running it), so a
  violation is a failing test. The few allowances (the hostile theme value in
  `look-custom-themes` and three.js's own error in the one `bugs-b05` test where the renderer fails on purpose) say why in their spec;
  none loosens the policy. Playwright's trace recorder can report a `connect-src` violation for the revoked blob: URL of an image
  that fails to load as an SVG, so `untrusted-svg-error` turns tracing off (`test.use({ trace: 'off' })`) and allows nothing.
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
  Never edit `guard.js` to allow something; v1.1.5 owns that file.
- **Fixtures** (`tests/fixtures/v1-*.json`; `.gitignore` has `!tests/fixtures/**`) are data, never code, and can be hostile:
  classic data (legacy shapes, inline data, 300 tasks, shared files, corrupt `hw.tasks`), hostile input (HTML/SVG files,
  `__proto__`, themes), one export file per historical shape, and a near-quota `hw.tasks` (5.1 MB). Seed them with
  `seed(page, { local, files })` from `tests/helpers/seed.js`, then `page.goto(CLASSIC_URL)`.
- **Ports.** Each run uses `MP_PORT` or a free port the config picks, with `reuseExistingServer: false`, and a global setup
  checks that the server answers with this worktree's `X-MP-Root`. Specs use relative URLs. Several runs at once need their
  own `--output=<dir>`. Playwright uses at most half the cores: don't pass `--workers`. The parent runs at most 2 e2e suites
  at once across worktrees. Worker sizing on another machine and a fresh clone's one-time setup: `docs/agents/new-machine.md`.
- **Entry URLs and paths.** `page.goto(CLASSIC_URL)` from `tests/helpers/urls.js` (add a query or hash with `withQuery` /
  `withHash`), never `page.goto('/')`; only `/__dev/` and `/tests/harness/` URLs may be written out. To read classic's files
  from disk use `classicPath()` from `tests/helpers/paths.js`, never `readFileSync('index.html')`.
  `tests/unit/specs-grep.test.js` fails on either, and the switch-over (v1.3) changes both files instead of every spec.
- **The mobile project.** Classic's page is about 880 px wide on the 390 px screen, and its title block covers the header
  buttons, so Playwright's pointer clicks are refused there. The specs click through a helper that dispatches the click event on
  mobile (`tap` or `press` in each spec group's support file). A real touch tap is untested here.
- The look and feel, real phones and real user data are checked by the owner at the checkpoints. When a change touches the UI,
  also check it by hand in a browser (add, edit, drag, export and import, themes, a reload, the console), with WebGL on and off.
  The parent also runs `tools/look.mjs` in Finalize (base: `main`'s worktree, head: the branch's; roadmap DoD 5).
- **Readiness (v1.1.2).** A render no longer means classic has loaded: the commit refuses every mutation until `state.loaded` is true.
  `waitForApp` (in `tasks-support.js` and `files-support.js`), `waitForLoaded` and `gotoClassic` (`tests/e2e/classic/ready.js`) wait for
  the first render **and** `state.loaded`; a spec that goes to classic by hand uses one of them. The two-page, stale-tab, classic 1.0
  and paused-clock specs are `tests/e2e/classic/store-*.spec.js` with `store-support.js`; the storage layer's unit tests load
  `js/store.js` into a `vm` context with `tests/helpers/store-vm.js` (and compute seals with `tests/helpers/seal.js`). The sync specs are
  `sync-storage-events`, `sync-save-as-new`, `sync-load` (an `indexedDB.open` that fails or never settles, on a fake clock) and
  `sync-notices`, `sync-load-errors` (R4, R5) and `sync-notice-rows` (R6); `store-putback` is the Put back question (R2, R3), answered by clicking its dialog (`expectQuestion` and `answerQuestion` in `store-support.js`; `watchDialogs` records the browser dialogs a test must not see); the pages of the store, sync and rest specs have no WebGL (`noWebGL` in `store-support.js`: software WebGL on every page
  makes two-page tests time out when the workers share the machine; see the helpers README); `tests/unit/notice-css.test.js` keeps hard-coded colors out of the notice's and the Put back dialog's CSS, and `tests/unit/store-putback.test.js` pins the answer rules (the vm helper's `s.questions`, `s.answer(true|false)`). The rest specs: `rest-stamps`,
  `rest-drag`, `rest-themes` (two tabs with one held stale) and `rest-settings-writes` (a `Storage` spy over the settings keys).
- The test helpers' own guide, with examples: `tests/helpers/README.md`.
