# State of the work

The one file a new session reads first to learn where the work stands. It is **rewritten in place, never a log**: the
history is in the progress files (`docs/progress/vX.Y.Z.md`), `checkpoints.md` and `git log`.

**Memory rule.** An agent memory note, if a session has one, is only a cache. Where it disagrees with this file, **the
repo wins**. A memory folder copied from another machine never overrides what is written here.

**Who edits it.** Only a Finalize commit (merges are serial, so no conflict) or a `chore/*` or `docs/*` branch. Never a
brief or build commit of a branch that runs in parallel with another. An owner event between merges is committed at once
(roadmap §2.8: a Log line on its branch, or the checkpoint log on a `docs/owner-events-<yyyy-mm-dd>` branch), and reaches
this file at the next Finalize.

**As of 2026-12-20 06:10, UTC** (v1.3.7's Finalize, on the new machine: Windows 11 with WSL 2, Ubuntu,
28 logical CPUs, about 62 GB RAM).

## Now

- **CP-1 is signed off (2026-12-13).** The homelab serves classic 1.1 at `todo.polimorph.dev` (`deploy/README.md`; cloudflared
  on the host network reaches `127.0.0.1:8385`), and the annotated tag `v1.1` is on the sign-off merge. The owner pushes
  `main` and `v1.1`.
- **Pending with the owner:** retire the Oracle host once 1.1 has been in use for a few days (CP-1 step 10; until then it
  is the rollback target, §2.9). The owner has said they will retire it soon; remind them until it is done.
- **v1.2.0, v1.2.1, v1.2.2, v1.2.3, v1.2.4 and v1.2.5 are merged, so the v1.2 chain is complete** (time and Markdown; adapters, schema,
  ids, locks; IndexedDB, files, references, backups; the store and the fresh-read guard; the first-load steps, the inline-data move and
  undo; export v2, import, restore, the theme validators and the storage readout: `src/core/` and `src/ui/raster.js`, nothing shipped
  imports them yet, and no served file changed). **D30 is accepted**
  (the owner, 2026-12-15): v2's "keep" writes the marker as classic's Keep does. **D31 is accepted** (the owner,
  2026-12-15): a profile with no key a backup would hold takes no `pre2`, `prerelease` or `daily` and gets `hw.schema`
  `'2'` at once, no `daily` is taken on a day that already has a `pre2`, `prerelease` or `daily`, and no backup is
  deleted while a newer `hw.schema` is stored.
- **Owner events of v1.2.5 (2026-12-16):** the four told fills were accepted (an imported file keeps its type only for the safe lists;
  Replace and restore keep the items whose files never moved; a theme color is hex or comma `rgb()`/`hsl()`; an import or restore holds
  other new-app tabs' saves), and the owner allowed **one exception to the two-loop fix cap, for v1.2.5's FX5-19 only** (the cap stays 2
  for every other version; `docs/decisions.md`).
- **v1.3.0 (Classic snapshot) is merged:** `v1/` is a byte-for-byte copy of classic 1.1, served at `/v1/` with the classic CSP (one `SITE`
  entry, one Dockerfile line, one `.dockerignore` line; `/v1/vendor/` is `no-cache`, not immutable) beside the unchanged root classic.
  `tests/unit/v1-snapshot.test.js` keeps the two equal until the switch-over, so **a classic fix edits both copies in one commit**. 22
  classic specs now run at `/` and at `/v1/` (`characterize()` and its entry check; the e2e first pass is about 18 minutes, up from about
  12), the source-subject unit tests loop over `CLASSIC_DIRS`, and nothing links to `/v1/` yet. Its fix loop 1 also made the v1.2.5 io tests
  count work (`WORK` in `src/core/io.js`) instead of timing it. `/v1/` first reaches users with CP-2a's deploy.
- **v1.3.1 (Preview and real-mode infrastructure, ★) is merged:** the new app's page `next.html` (preview mode: the banner, the fallback
  block, the mode marker `<meta name="mp-mode">`) with `src/main.js` (the boot over the v1.2 store: the single-tab lock `mp.preview`, the
  copy of the real profile in `mpPreview`'s `kv`, written back by `createCopyWriter`, Reset from real data, a page that gave the lock up
  writes nothing more), `src/core/preview.js`, `src/ui/preview-banner.js`, `styles/`, and the dev-only **`/real.html`** (the same page in
  real mode, for the real-mode e2e of every later version). `next.html`, `version.json`, `src/` and `styles/` joined the allowlist, the
  Dockerfile and `.dockerignore` in one commit, under the new-app CSP with Trusted Types; **nothing links to the preview yet** (it first
  reaches users with CP-2a's deploy). The isolation fixture (`tests/helpers/isolation.js`) judges every preview e2e test, and
  `tools/stamp.mjs` with `npm run stamp -- <X.Y.Z>` and `npm run check:stamp` exists: **every Finalize from now on stamps its own ID**
  (roadmap §2.7; implementers never stamp, and the stamp refuses a dirty tree). The committed stamp is `1.3.1`. Told, not asked (the row
  in `docs/decisions.md`): Reset asks once in the banner and replaces the whole preview, the preview needs Web Locks and IndexedDB, the
  new app's version starts at 1.3.1 with no What's new file (`version-readmes/1.3.md` comes with v1.3.3).
- **v1.3.2 (Shell and UI components) is merged:** `next.html` is the F3 shell as static markup (the header with the typing and glitch title
  in its reserved slot, the progress bar and the x / y strip, the toolbar row with Active (n) and ⋯, the grid with the rail hidden, the
  classic footer with shortcut hints, the toast host), under seven sheets (`styles/`: `tokens.css` with Midnight and Soft Light is the only
  one with color literals; solid buttons and thin scrollbars; the focus ring is the new `--focus` token, outside the eleven theme variables,
  so v1.3.3's engine must give each preset its own), `src/theme/forcedark.js` (basic Force Dark: `dark` / `only light` on `:root` and in the
  meta; **Chromium's forced dark still darkens Soft Light**, pinned, and v1.6.1's probe and fallback protect the light themes),
  `src/ui/shell.js`, `header.js`, `progress.js`, `toolbar.js`, and the components every later version uses, each text only: `dialogs.js`
  (the dialog and the in-app confirm), `toasts.js` (Undo with Ctrl+Z), `menus.js`, `select.js`. 🌗 switches Midnight and Soft Light for the
  page and stores nothing; "＋ New", settings and ⋯ → Settings answer with a not-yet toast; the `N` hints are unbound until v1.3.7. No
  storage key, stored shape, server or deploy file changed, and the page still reaches users only with CP-2a's deploy. Review: 11
  findings, 9 confirmed, all fixed in one loop. The no-movement test (`@timing`) records the shell's boxes through the title's animation at
  1440, 1024 and 390 px. The owner's look at the new shell, in both themes and on a real phone, is at CP-2a. Committed stamp `1.3.2`.
- **v1.3.3 (Settings, themes and first-load dialogs on the new app) is merged:** the Settings dialog (`src/ui/settings/`: General, Appearance,
  Notifications, Data and About, five tabs with the tab column outside the scrolling panel, no `<form>`, B11), the theme engine (`src/theme/engine.js`,
  `presets.js`: the ten presets with solid buttons and F3's contrast nudges, a classic user's custom themes validated by `themeschema.js`, an unknown
  or invalid active id shows Midnight and leaves the key; **a pick is the only theme write**, through the store, and it records B12's last light and
  last dark theme in `mp.settings` for 🌗), About with "What's new in 1.3" and the links to `/v1/`, and the three first-load dialogs (About, Welcome,
  What's new: real mode only, on a writable store, marked when they close) with `firstLoadPlan` (`src/core/whatsnew.js`) and the store's
  **`tx.markSeen`**, the one writer of the new keys `mp.welcomed` and `mp.lastSeenVersion` (both frozen in §4.12; `isEmptyProfile` ignores them).
  `src/ui/project-md.js` is the one module with the `mp-md` Trusted Types policy and an HTML sink (the project's own Markdown through `marked`,
  checked first). `version-readmes/1.3.md` and `src/ABOUT.md` are the new app's notes and About text (the root `ABOUT.md` stays classic's until the
  switch-over); `v1-snapshot.test.js` was narrowed for the notes. **The screenshot matrix** exists (`npm run test:matrix`, `@matrix`,
  `tests/helpers/passes.js`, `tests/run-matrix.mjs`: 10 presets x 6 scenes x 3 widths = 180 PNGs in the parent's look review; `npm test` never runs it).
  `next.html` gains `settings.css` (eight sheets); `tokens.css` is unchanged. Review: 2 minor findings, both confirmed and fixed (the §4.12 rows; a
  long custom theme name); fix loop 1 fixed the long name in the tile and the focus ring that showed around a dialog title holding the first focus (a
  finding of the parent's look check).
  Told, not asked (the row in `docs/decisions.md`): thirteen fills, among them the pressed tile as a `--focus` ring with a check and no tint, the
  selected tab's 20% tint, fixed-height panels, `--danger` `#fca5a5` in Solar Warm and High Contrast, and **a light-theme user sees a short Midnight
  frame before the module applies the stored theme** (accepted; looked at again at CP-2a). No server or deploy file changed, and the page still reaches
  users only with CP-2a's deploy. The owner's look at the Settings dialog, the ten presets and the first-load dialogs is at CP-2a. Committed stamp `1.3.3`.
- **v1.3.4 (Particles) is merged:** classic's three.js particle background on the new app and its Settings. `src/fx/particles.js` is the one module that imports three.js (the module build) and names a WebGL context (`core-greps`' three rule): classic's simulation as pure functions, proven against classic's own `animate` and `repelParticles` in a vm (`fx-particles-parity.test.js`, `tests/helpers/classic-fn.js`), and `createField`, which makes the context first and hands it to the renderer, so nothing throws or logs without WebGL (B5); the field runs only while on, with points and without reduced motion, in the active theme's particle colors from the first frame. `src/fx/control.js` reads `mp.settings`' `particles` per field, seeds each field that is not stored from classic's `hw.particles`, `hw.particlesCount` and `hw.particlesMax` (read each time, **never written**), follows other tabs and classic (and, in real mode, a page shown again from the back/forward cache: `lookAgain`), and **writes only on a user's change in Settings, through `store.mutateKey`; the first change writes all three fields** (`particlesOf`, `nextParticles`, `particlesPatch` in `schema.js`). Settings › Appearance › Background particles (`src/ui/settings/particles.js`): the switch, Amount as a drag bar with the value bubble, the Max field (1,000,000 at most) and "Reset to 5,000"; without WebGL all four are disabled with one sentence that says why. `next.html` gains the `#particles` canvas. **The matrix has a seventh scene (`settings-particles`): 10 presets x 7 scenes x 3 widths = 210 PNGs**, with the field in every PNG (seeded `Math.random`, reduced motion). **From now on every app e2e spec that runs a fake clock forward or opens several pages holds the file-level `noWebGL(context)` `beforeEach`** (`app-webgl.test.js`): a fake clock steps a running field once per frame, and software WebGL made multi-page specs ten times slower. Review: seven minor findings confirmed and two refuted, no security finding; fix loop 1 fixed six (the tests' hardening, Q1 and Q8a stepping frames with `page.clock`, a drag released at its start value, `lookAgain`) and deferred two (D4-2: v1.3.8's import and restore UI compares the particle leaves with `particlesOf`; U4-2: text contrast over the densest overlap of the field is classic's own). Told, not asked (the row in `docs/decisions.md`): the theme's colors from the first frame (classic shows its two built-in colors until a theme is picked), seeding per field until the first change, the disabled controls with their sentence, the bubble always shown, Reset the smaller of 5,000 and Max. No server, deploy, classic or vendor file changed, and the page still reaches users only with CP-2a's deploy. The owner's look at CP-2a: the field against classic's in the ten presets, Settings by hand, a real touch drag of Amount on a phone, and whether Soft Light and High Contrast keep classic's field opacity (U4-2). Committed stamp `1.3.4`.
- **v1.3.5 (Pointer-drag engine) is merged:** `src/ui/pointer-drag.js`, the one drag engine of the new app, pointer events only (mouse, pen and touch; no HTML5 drag and drop), built for v1.3.6's list and v1.5.2's calendar; **v1.3.6's `src/ui/list.js` is its first importer**, and it reads and writes no stored value. `createPointerDrag(doc, { container, item, mode, targets, onDrop, canStart, onStart, onEnd, onRefuse, insets })` starts a drag only from a `.drag-handle` (touch included) after 6 px (mouse, pen) or 10 px (touch), with `canStart` asked at the threshold and a refusal reported once through `onRefuse`; one pointer is held per page across every engine. List mode reports `{ item, items, slot }` and draws a 3 px drop line in the gap (above the ghost, visible in forced colors); cells mode reports the cell under the pointer and marks one `data-drop-target`; `dropPlace(idsWithoutSource, slot)` is the bridge to `moveInList`. The ghost is a `cloneNode` copy in `<body>` held by inline `important` declarations (never a `style` string), edge autoscroll runs at 1080 px a second (F3's 18 px a frame at 60 Hz, the same on a 120 Hz screen), Esc, blur, a redraw under the drag (`removed`) and a modal dialog (`dialog`) cancel it, the click after a drag is swallowed, and `dragActive()` tells v1.3.6 and v1.3.7 a drag is on. `styles/overlays.css` gains one block (the eight sheets are unchanged). Tests: `ui-pointer-drag` (over `tests/helpers/fake-drag-dom.js`, 33 mutations shown failing), `touch-helper`, the "one pointer engine" rule of `core-greps`, the drag harness page `tests/harness/drag.html` with `tests/e2e/core/pointer-drag.spec.js` (PD1 to PD17 with the mouse, PT1 to PT4 and PT2b with CDP touch through `tests/helpers/touch.js` in the `mobile` project, 10 PT skips in desktop and tablet), and **the matrix has two more scenes, `drag-list` and `drag-cells`: 10 presets x 9 scenes x 3 widths = 270 PNGs**. Review: fix loop 1 fixed eight (the line above the ghost, the end gap from the full target list, the ghost's look against a card rule and the chip ghost's `--card-shadow`, callbacks that cancel or destroy their own engine, PD14's forced-colors probes, two spec claims, unit gaps, the fake's style Proxy). Told, not asked (the row in `docs/decisions.md`): handle-only start, 10 px on touch, 1080 px a second, the line in the gap, the chip ghost's shadow. No server, deploy, classic or vendor file changed, and the page still reaches users only with CP-2a's deploy. **The owner's look at CP-2a (step 4, real touch):** a drag of a handle on a phone and a tablet, and the look point that the drop line now crosses the full-width list ghost's text (F3's ghost is 210 px wide). Committed stamp `1.3.5`.
- **v1.3.6 (Cards, list, sort and filter, ★) is merged:** the new app's list. `src/ui/list.js`, `list-model.js`, `card.js`, `actions.js`, `searchbar.js`, `sort.js` and `md-dom.js`, `src/theme/usercolor.js` (`applyUserColor`, the one helper for user colors) and `styles/list.css` (**the ninth sheet**; `html { scrollbar-gutter: stable }` takes 10 px from the page's layout box in Playwright's Chromium, so two specs compare with `<html>`'s own box) draw F1's cards in F3's layout into `#list` on `next.html`: title, the description as safe Markdown nodes (a link only for http or https), the due label, color, icon and attachments (a pill downloads whatever its kind), with complete, delete, duplicate, set color (F3's six swatches) and drag reordering, **each a store operation with an Undo toast that shows its own result's text**, the Completed accordion, the card's action bar and ⋯ menu, the toolbar ⋯ menu (Search, Filter, Sort, Settings) and the search bar with the stored sort. The store gains `duplicateItem` (never completed, ` (copy)`, right after the original; B13) and `undo.js` `undoDuplicate`; `schema.js` gains `SORTS`, `sortOf` and `sortPatch`: **the sort is seeded from classic's `hw.sort` until the first change in the new app, which writes `mp.settings`' `sort` and never `hw.sort`**. Cards whose files never moved show a marker and block every control but Delete, which asks first; **Delete is refused for a repeated id and for an id-less card with an identical twin** (its Undo could never bring it back; delete those in the classic version). Nothing is drawn while a drag is active, and a card that stays keeps the focus. `toasts.js`' Ctrl+Z leaves only text fields alone (`isTextEntry`). Tests: seven new unit files and eight extended, five e2e specs (`list`, `list-files`, `list-inline`, `list-tabs`, `list-preview`) in real mode with two tabs, classic at the root, classic 1.0 and the legacy inline fixture under a quota fake, and in preview under the isolation fixture; **the matrix has twelve scenes: 10 presets x 12 scenes x 3 widths = 360 PNGs** (`drag-list` was replaced by `card-menu`, `search`, `completed` and `drag-cards`). In WebKit every store opens read-only here, so the writes of the list are proven in the three Chromium projects and WebKit proves the read side. Fix loop 1 made seven fixes (FX6-1 to FX6-7). Told, not asked (the row in `docs/decisions.md`, twelve points). No server, deploy, classic or vendor file changed, and the page still reaches users only with CP-2a's deploy. **The owner's look at CP-2a:** the cards in the ten presets, a drag on a phone and a tablet, the drop line over the full-width card ghost's text, every card's ⋯ on its top border on touch tablets (561 to 1024 px), the 10 px scrollbar-gutter strip, and "x / y done" counting tasks only while "Active (n)" and "Completed (n)" count events too (until v1.4). Committed stamp `1.3.6`.
- **v1.3.7 (Task dialog and attachments, ★) is merged:** the new app's task dialog. ＋ New and `N` open New, and **Edit is first in each card's action bar** and opens Edit task (or the read-only View task, with the reason, for an item that can't change: files not in storage, a read-only or blocked page, a repeated id after its first occurrence, an id-less task with an identical twin). Title, due date, description, color, icon (with remove) and attachments; **every file change is staged until Save** (B9) and a removal asks nothing and can be taken back; a Save is guarded by one in-flight flag and `dialogs.js`' `setBusy` (B10) and saved by Enter in the title or date and by Ctrl+Enter; a toast `Saved` or `Added` with Undo; a task deleted in another tab offers Save as new (every field, at the top) or Discard; files are shown and downloaded by v1.1.3's rules (nothing opens in a tab, B21). **Core:** the store gains `attachmentChanges` (an option of `updateItem` and `addItem`, applied by id on the fresh item), `addItem(fields, place, { from, attachmentChanges })` with `place: { top: true }` (index 0 of the fresh list in the lock) and `json` in its result, and `itemJSON(index)`; `undo.js` gains `undoAdd`; **`src/core/tasksave.js` `saveTask`** is the one sequence of a dialog save (the request checked whole before any file id, the puts outside the lock, one store call, the attempt's records kept only when written; an id-less target is found by its JSON in the step that writes, a repeated id's by `{ id, json }`). **UI:** `src/ui/dialog-task.js`, `task-model.js` (`TASK_WORDS`), `keyboard.js` (`N`'s guards), card.js' `showFile` and `filePill`, `styles/task.css` (**the tenth sheet**; `next.html` has eleven stylesheet links), the notes. A new task with no chosen color writes no `color` (classic stored `#6d28d9`). Fix loop 1 made nine fixes (FX7-1 to FX7-9) and loop 2 one test (FX7-10). Told, not asked (the row in `docs/decisions.md`, fourteen points). Tests: five new unit files and six extended, six e2e specs (`task-dialog`, `task-keys`, `task-files`, `task-inline`, `task-tabs`, `task-preview`) in real mode with two tabs (v2 + v2 and v2 + classic), hostile files and the legacy inline fixture, and in preview under the isolation fixture; **the matrix has fifteen scenes: 10 presets x 15 scenes x 3 widths = 450 PNGs**. In WebKit every store opens read-only here, so the dialog's writes are proven in the three Chromium projects and Firefox's `@smoke` run, and WebKit runs the reduced tests. No server, deploy, classic or vendor file changed, and the page still reaches users only with CP-2a's deploy. **The owner's look at CP-2a:** the dialog in the ten presets (attachment rows, the "Theme color" caption, the title's error, view mode), the file picker and a download on a real phone, and `npm test` on Windows. Committed stamp `1.3.7`.
- **Next step for a parent:** plan v1.3.8 (Data tab, ★ 🚩 CP-2a) from roadmap §7 and its Pins in `docs/progress/v1.3.7.md`: export (Ctrl+S joins `keyboard.js` with its own guards; single-flight, "Include attachments"), import (the preview, then Merge or Replace), Clear completed, backups, the inline-files notice (`WORDS.inlineDelete`, `WORDS.full` and `fileFull` point to the new app's Export; the dialog's file failures may offer "Manage backups" and the storage readout, §4.4), storage, the unreadable-data notices, the `pendingForeign` question and the preview copy's deletion. The dialog's sentences are `TASK_WORDS` and `WORDS`, changed in those places only. **The preview-isolation review dimension (§2.3) applies to every version until the switch-over**, every preview e2e test uses the isolation fixture (`preview-isolation.test.js` enforces it), and **an app spec that runs a clock forward or opens several pages gets the `noWebGL` `beforeEach` (`app-webgl.test.js`)**. A UI version adds its scenes to `matrix.spec.js` and the parent runs `npm run test:matrix` in Finalize (roadmap §2.4). **v1.3.8 ends in CP-2a, the first checkpoint that shows the new app** (the owner checks a real export, import and restore there, which v1.2.5 could not, and the look of every screen since v1.3.2): roadmap §8's rules apply: the checkpoint message names the commit to deploy and the one to roll back to, and **one `npm test` run on the Windows side of the same machine comes before any checkpoint message** (roadmap §2.3 item 4, `docs/agents/new-machine.md` section 8), with the skip counts of that OS.
- Accepted at CP-1: Cloudflare Web Analytics stays on for the zone; its beacon is blocked by the CSP (one console error),
  and `check-host --public` warns on it (`docs/decisions.md`).

## Open branches

None.

Merged branches are kept and not listed here. Worktrees live under `.claude/worktrees/<dir>` (the branch name with
`/` replaced by `-`); recreate one on a new machine as `docs/agents/new-machine.md`, section 5, says.

## Merged so far

| Version | Merge commit on `main` | Notes |
|---|---|---|
| v1.1.0 test harness | 50103a0 | dev server, Playwright, helpers, console guard, characterization suite |
| v1.1.1 vendored libraries and CSP | 8f9df95 | `vendor/`, classic's CSP on in every test, Firefox and WebKit `@smoke` |
| v1.1.2 classic multi-tab and data safety | 5f7d165 | `js/store.js`, the seal, the settle, the Put back question; B29 deferred to v1.1.4 |
| v1.1.3 classic files and untrusted content | the merge after 58f6d4c | late file deletion (`mp.pendingDeletes`, the processor's 24 h hold), the inline move and its notice entry, import references, `js/untrusted.js`; B33 and B34 planned in v1.1.4 |
| v1.1.4 classic crash, render and input fixes | the merge after c0f2062 | B29's Put back rule (events classified, the third case, Keep's marker), the phone layout (B26), the settings fixes (B1, B11, A12's version choice, B14's Max), export from parts (I3), one object URL per file (I1); `tools/look.mjs --viewports` with 320 px |
| v1.1.5 production static server | 78cff10 | the allowlist, ETag/304/gzip and the cache rules, `CSP_MODE`, the reminders hook and `/api/health`, shutdown and logging, the `/sw.js` tombstone and `/__dev/fault`, the `sw` project, `MP_WORKERS`; no classic file changed |
| v1.1.6 deploy files and release 1.1 (★, CP-1) | the merge after d5baaa8 | `deploy/` (Dockerfile, compose, README), `tools/check-host.mjs`, `check-container.mjs`, `npm run doctor`, the repository checks, `VERSION` 1.1 and its notes, `compat-live1.spec.js` (classic 1.0 over 1.1 data) |
| v1.2.0 time and Markdown | the merge after its Finalize commit | `src/core/time.js`, `src/core/markdown.js` (a token tree, classic's link scan, R3, B37 in the new app, `- ` lists), the parity and budget tests, `tests/harness/time-markdown.*` and `tests/e2e/core/`; no classic file changed |
| v1.2.1 adapters, schema, ids, locks (★) | the merge after its Finalize commit | `src/core/adapters.js` (the only module that touches browser storage, the read-only preview form, the Web Lock helper, the seal), `schema.js` (views never written, patches, the verdict per key, `mp.settings`), `ids.js`, `bus.js`, `semver.js`; the fakes of the browser's storage, the adapter contract (Node and three engines), the source greps, the `v2-*` fixtures; no classic file changed |
| fix/b30-flake | 6e079fc | `bugs-b30.spec.js` item 24's test waited on the request count, not on the held events, and failed about 1 run in 5 alone (on `main` too); it now disarms the held reads only when both are held; a test change only |
| v1.2.2 IndexedDB, files, references, backups (★) | the merge after its Finalize commit | `src/core/db.js` (the file store over `masterProcrastinator` and the preview's `mpPreview`, fresh puts with their deadlines), `blobs.js` (kinds by their bytes, display and download URLs, one read and one URL per file while shown), `refs.js` (the holder set, `mp.protectedFiles`, the queue and the processor, classic's rules), `backups.js` (create, copy, list, delete, retention), `src/ui/raster.js`, the lock token and `mpPreview` in `adapters.js`, backup ids in `ids.js`; the harness page `files.html` and `files.spec.js`; no classic file changed |
| v1.2.3 store (★) | the merge after its Finalize commit | `src/core/store.js` (the one writer of `hw.tasks`, the seal, the marker, `mp.sealBrokenHandled` and the group keys: the load, the pair rule, `foreign` backups and `pendingForeign` with D30, the pipeline, the operations, the inline guard, `run`/`tx`, "Export raw data"), the list positions in `schema.js`, and **the fresh-read guard** in `adapters.js` (`withTasksLock(fn, { local })`: `mp.lockGen` and the receipt locks `mp.tasks.gen:<n>`, `StaleReadError`; `refs.js` and `backups.js` follow it) after §7's check found stale reads right after the lock's grant in Firefox and WebKit; `store-world.js`, the harness page `store.html`, `stale-read.spec.js` and `store.spec.js`; no classic file changed |
| v1.2.4 migration and undo (★) | the merge after its Finalize commit | `src/core/migrate.js` (the `backups` and `migrate` hooks of the store's load: `pre2` as a hard gate, `prerelease` and `daily`, the pressure roll-off, `hw.schema`; `daily` and `dailyTick`), `inline.js` (classic's decoder, `casPatch`, `moveInlineFiles`: puts outside the lock, a compare-and-swap patch per item), `undo.js` (`undoUpdates` with a compare-and-swap per field, `undoRemoval`, `undoMoves`); the store gains `moveInlineItem` (the inline guard's one exception), `run`'s `wait`, `listBackups`, `deleteBackup`, `noteBackupFailure` and `hw.schema` checked again in the lock, `schema.js` the three first-load keys; `classicCommit` in `store-world.js`, the harness page `migrate.html` and `migrate.spec.js`; D31; no classic file changed |
| v1.2.5 import, export, restore, storage (★) | the merge after its Finalize commit | `src/core/io.js` (`createIO`: export v2, import with its preview, Merge and Replace, selective restore, a backup's export and the Undo of each; identical content as an alignment of the attachment lists; the size guards; one `mp.tasks` hold for backup, puts, commit and groups), `themeschema.js` (§4.7's validators), `storage.js` (`estimate`, `persisted`, `persist`); the store gains `tx.setActiveTheme` (the one writer of `hw.mp_active_theme_v1`) and `run`'s `counted`, `createBackup` gains `keep`; the harness page `io.html`, `io.spec.js` and the fixture `v2-export-v2.json`; the owner's one-off exception to the fix-loop cap (FX5-19); no classic file changed |
| v1.3.0 classic snapshot | the merge after its Finalize commit | `v1/` (classic 1.1 byte for byte, 66 files, served at `/v1/` with the classic CSP; `SITE`, the Dockerfile and `.dockerignore` in one commit), `tests/unit/v1-snapshot.test.js`, `V1_URL`, `CHARACTERIZATION_URLS`, `CLASSIC_DIRS` and `classicPathIn`, `characterize()` and the entry check (22 specs at `/` and `/v1/`), the unit tests over both folders, `tests/server/v1.test.js`, `v1-coexist.spec.js`, `sw/tombstone-v1.spec.js`; fix loop 1: a depth-0 rule for the set test and `WORK` in `io.js` (the io tests count work, not time); no root classic file changed |
| v1.3.1 preview and real-mode infrastructure (★) | the merge after its Finalize commit | `next.html`, `src/main.js` (the boot: statuses `ready`, `second-tab`, `unsupported`, `failed`; the 20-minute tick; Reset), `src/core/preview.js` (the copy, the memory storage with its quota, the write-back), `src/ui/preview-banner.js`, `styles/`; `adapters.js`'s `batch` (`mpPreview` only), `db.js`'s `kv.entries`, `kv.write` and `replacePreview`; the dev-only `/real.html` (`realpage.mjs`, step 7b) and the new-app CSP for both pages; `SITE`, the Dockerfile and `.dockerignore` gain `next.html`, `version.json`, `src/`, `styles/` (`src/` leaves `DEV_ONLY`); the isolation fixture, `tests/e2e/app/`, `PREVIEW_URL` and `REAL_URL`; the §3 source greps and `newapp-imports.test.js`; `tools/stamp.mjs`, `src/version.js`, `version.json` (stamped `1.3.1`); no classic file changed |
| v1.3.2 shell and UI components | the merge after its Finalize commit | `next.html`'s shell (header, typing title in its slot, progress, toolbar, grid, footer, toast host), the seven sheets of `styles/` (`tokens.css`: Midnight, Soft Light, `--focus`), `src/theme/forcedark.js`, `src/ui/{shell,header,progress,toolbar}.js`, the components `src/ui/{dialogs,toasts,menus,select}.js`, `main.js`'s theme mode, shell and not-yet toasts; `shell`, `components`, `shell-preview` and `no-movement` specs, `ui-shell`, `ui-components`, `newapp-contrast` and the colors rule of `core-greps`; stamp `1.3.2`; no storage, server or deploy change |
| v1.3.3 settings shell and themes | the merge after its Finalize commit | `src/ui/settings/` (the Settings dialog: five tabs, Appearance's tiles, About), `src/ui/tabs.js`, `project-md.js` (the `mp-md` policy and the one HTML sink), `firstload.js`, `src/theme/presets.js` and `engine.js` (ten presets, custom themes, B12's 🌗, a pick the only theme write), `src/core/whatsnew.js` (`firstLoadPlan`, `NOTES_MINORS`), `tx.markSeen` and the keys `mp.welcomed` and `mp.lastSeenVersion` (§4.12 rows), `isEmptyProfile` ignoring them, `styles/settings.css`, `version-readmes/1.3.md`, `src/ABOUT.md`, `tests/helpers/passes.js` and `tests/run-matrix.mjs` (`npm run test:matrix`, `@matrix`), the seen-key seeding of `tests/e2e/app/support.js`, five new specs (`themes`, `settings`, `firstload`, `themes-preview`, `matrix`), seven new unit files; stamp `1.3.3`; no server, deploy or classic file changed |
| v1.3.4 particles | the merge after its Finalize commit | `src/fx/particles.js` (the one three.js importer; classic's simulation as pure functions with a vm parity test; the context made first and handed to the renderer), `src/fx/control.js` (the values per field, seeded from classic's three keys, written only on a user's change through `store.mutateKey`), `src/ui/settings/particles.js` (the switch, Amount with its bubble, Max, Reset, the no-WebGL state), `schema.js`' `particlesOf`, `nextParticles` and `particlesPatch`, `io.js`' `userParticleMax` through them, `next.html`'s `#particles` canvas, `forms.css`' switch, range and bubble, `main.js`' field, control, `boot.particles` and `lookAgain`, the matrix's seventh scene (210 PNGs), `tests/helpers/classic-fn.js`, `app-webgl.test.js` and the `noWebGL` rule of the app specs, `particles.spec.js` Q1 to Q14, five new unit files; stamp `1.3.4`; no server, deploy, classic or vendor file changed |
| v1.3.5 pointer-drag engine | the merge after its Finalize commit | `src/ui/pointer-drag.js` (the one drag engine: pointer events, a handle-only start, a 6 px or 10 px threshold, the ghost, the drop line in the gap or a drop cell, edge autoscroll at 1080 px a second, Esc and the other cancels, the swallowed click, `dropPlace`, `dragActive()`; no page imports it yet), `overlays.css`' drag block, `tests/helpers/touch.js` and `fake-drag-dom.js`, the harness page `tests/harness/drag.html`, `pointer-drag.spec.js` (PD1 to PD17, PT1 to PT4 and PT2b), the matrix's two drag scenes (270 PNGs), the pointer rule of `core-greps`, `ui-pointer-drag`, `touch-helper`; stamp `1.3.5`; no storage, server, deploy, classic or vendor file changed |
| v1.3.6 cards, list, sort and filter (★) | the merge after its Finalize commit | `src/ui/list.js`, `list-model.js`, `card.js`, `actions.js`, `searchbar.js`, `sort.js`, `md-dom.js`, `src/theme/usercolor.js`, `styles/list.css` (the ninth sheet), `store.duplicateItem` and `undoDuplicate`, `sortOf` and `sortPatch`, the swatch items of `menus.js`, `isTextEntry`, the toolbar menu and `#list` on `next.html`; `ui-list`, `ui-list-model`, `ui-sort`, `md-dom`, `usercolor`, `core-store-duplicate`, `core-sort` and five `list*` e2e specs; the matrix's twelve scenes (360 PNGs); stamp `1.3.6`; no server, deploy, classic or vendor file changed |
| v1.3.7 task dialog and attachments (★) | the merge after its Finalize commit | `src/core/tasksave.js` (`saveTask`), the store's `attachmentChanges`, `addItem`'s `from`, `json` and `place: { top: true }`, `itemJSON`, `undoAdd`, `dialogs.js`' `setBusy`, `src/ui/dialog-task.js`, `task-model.js`, `keyboard.js`, card.js' Edit, `showFile` and `filePill`, list.js' `onEdit` and `openNew`, `main.js`' ＋ New and `N`, `styles/task.css` (the tenth sheet), `list-model.js`' `editReason`; five new unit files and six `task-*` e2e specs, `tabs-support.js`; the matrix's fifteen scenes (450 PNGs); stamp `1.3.7`; no server, deploy, classic or vendor file changed |

## Merge order (roadmap §7)

1. v1.3.6 onward, in §7's order.

## Time gates

- **The drain** (`checkpoints.md`): CP-1's cutover could come from 2026-12-12 19:53 UTC; that time has passed.
- **The Oracle host** is retired only after CP-1 has been in use for a few days (roadmap §8, CP-1 step 10). It stays
  pending until then; remind the owner.
- CP-2b needs the CP-1 deploy to have been live for 14 days (roadmap §8).

## Machine profiles

Counts and wall times of the last full `npm test`. A new machine adds its row after its first clean baseline run (roadmap
§6 Load, `docs/agents/new-machine.md`). Skip counts differ by OS: the POSIX-only tests are skipped on Windows.

| Machine | CPUs | RAM | Workers | Commit | Unit | Server | E2E | Wall time |
|---|---|---|---|---|---|---|---|---|
| Original (Windows 11), Git Bash | 16 logical | 31.5 GB | 8 (the default, half the cores) | v1.1.3 540e361 | 493 | 70 | 1903 passed, 12 skipped | 15.9 min |
| Original (Windows 11), PowerShell | 16 logical, 12 by the process's affinity | 31.5 GB | 6 (half of 12) | v1.1.3 540e361 | 493 | 70 | 1903 passed, 12 skipped | 11.9 min |
| Original, v1.1.5's branch alone | 16 logical | 31.5 GB | 8 | v1.1.5 e06228a | 389 | 376 passed, 4 skipped (2 POSIX signals, 2 file symlinks) | not run for this row | not recorded |
| New machine (WSL 2, Ubuntu), bash | 28 logical (i7-14700K) | about 62 GB | 8 (`taskset -c 0-15`), the two baselines | `main` 5e83056 | 493 | 70 | 1903 passed, 12 skipped | 10.7 and 10.5 min |
| New machine, v1.1.5 with `main` merged | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.1.5 e94f1bd | 701 | 380 (none skipped on Linux) | 1933 passed, 12 skipped | 8.9 min |
| New machine, v1.1.4's Finalize | 28 logical | about 62 GB | 14 (`taskset -c 0-27`) | v1.1.4 c0f2062 | 597 | 70 | 2524 passed, 102 skipped | 11.8 min |
| New machine, v1.1.5's Finalize | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.1.5 5c7bce2 | 805 | 380 (none skipped on Linux) | 2554 passed, 102 skipped; timing pass 6 passed, 2 skipped | 14.1 min (e2e normal pass 12.6) |
| New machine, v1.1.6's Finalize | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.1.6 d3b0ddc | 1059 | 421 (none skipped on Linux) | 2626 passed, 102 skipped, 2 failed (one load-related, one older test race fixed in d5baaa8); timing pass 6 passed, 2 skipped | 11.6 min |
| New machine, v1.2.0's fix loop 1 | 28 logical | about 62 GB | 7 (`MP_WORKERS`), with v1.2.1's suite at 7 at the same time | v1.2.0 fa94c54 | 1317 | 421 | 2653 passed, 102 skipped; timing pass 11 passed, 2 skipped | e2e 19.5 min (two suites at once) |
| New machine, v1.2.1 with `main` merged | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.2.1 8806960 | 1668 | 421 | 2833 passed, 102 skipped; timing pass 11 passed, 2 skipped | e2e 10.3 min |
| New machine, v1.2.2's fix loop 1 | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.2.2 218f9e7 | 1989 | 421 | 2875 passed, 102 skipped; timing pass 16 passed, 2 skipped | e2e 12.0 min |
| New machine, v1.2.3's fix loop 2 | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.2.3 f6cfa4f | 2352 | 421 | 2920 passed, 104 skipped, 1 load failure (`bugs-b21:677`, 3 of 3 alone); timing pass 21 passed, 2 skipped | not recorded (the integrate run at 9a1d9bc: e2e 11.0 min) |
| New machine, v1.2.4's fix loop 1 | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.2.4 0f87e9d | 2656 | 421 | 2939 passed, 105 skipped, 1 load failure (webkit `store-putback-events:62`, 3 of 3 alone); timing pass 26 passed, 2 skipped | 12.7 min (e2e normal pass; timing pass 3.0 min) |
| New machine, v1.2.5's one-off fix | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.2.5 b1c25fe (code at 7d35929) | 3023 | 421 | 2966 passed, 108 skipped, 1 load failure (webkit `infra/guard:125`, 3 of 3 alone); timing pass 26 passed, 2 skipped | 11.8 min (e2e first pass) |
| New machine, v1.3.0's fix loop 1 | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.3.0 4207437 (code at f97b418) | 3197 | 436 | 3793 passed, 108 skipped, 1 load failure (webkit `store-settle.spec.js:62`, 3 of 3 alone); timing pass 27 passed, 2 skipped (run alone) | e2e first pass about 18 to 19 min (integrate's run: 18.5 min, whole `npm test` 22 min 21 s; timing pass 3.3 min) |
| New machine, v1.3.1's fix loop 2 | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.3.1 1eabe8f (code at f6bb263) | 3396 | 457 | 3917 passed, 110 skipped, 0 failed; timing pass 27 passed, 2 skipped | 16.4 min (e2e first pass; timing pass 3.2 min) |
| New machine, v1.3.2's fix loop 1 | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.3.2 c35ccec (code at 6d1460d) | 3475 | 457 | 4074 passed, 110 skipped, 0 failed; timing pass 33 passed, 2 skipped | 16.9 min (e2e first pass; timing pass 4.2 min) |
| New machine, v1.3.3's fix loop 1 | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.3.3 3fb8c43 (code at 26852c5) | 3686 | 457 | 4279 passed, 110 skipped, 3 load failures (`[desktop] bugs-b21.spec.js:677`, `[webkit] bugs-b21.spec.js:258`, `[webkit] store-putback.spec.js:112`, each 3 of 3 alone); the matrix (`npm run test:matrix`, outside `npm test`) 30 passed, 180 PNGs | not recorded |
| New machine, v1.3.4's fix loop 1 | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.3.4 1914067 | 3833 | 457 | 4357 passed, 112 skipped, 0 failed; timing pass 33 passed, 2 skipped; the matrix (`npm run test:matrix`, outside `npm test`) 30 passed, 210 PNGs | 17.2 min (e2e first pass; timing pass 4.7 min) |
| New machine, v1.3.5's fix loop 1 | 28 logical | about 62 GB | 12 (`MP_WORKERS`) | v1.3.5 69c112a | 3975 | 457 | 4425 passed, 122 skipped (the 112 of v1.3.4 and the 10 touch tests of `pointer-drag.spec.js`, which skip outside the mobile project and Chromium), 0 failed; timing pass 33 passed, 2 skipped; the matrix (`npm run test:matrix`, outside `npm test`) 30 passed, 270 PNGs | 15.3 min (e2e first pass; timing pass 4.1 min) |
| New machine, v1.3.6's fix loop 1 | 28 logical | about 62 GB | 12 (`MP_WORKERS`) | v1.3.6 4796511 | 4253 | 457 | 4595 passed, 127 skipped (the 122 of v1.3.5 and 5 more, the list specs' skips by project: their reasons are under "Untestable here" in `docs/progress/v1.3.6.md`), 0 failed; timing pass 33 passed, 2 skipped; the matrix (`npm run test:matrix`, outside `npm test`) 60 passed, 360 PNGs | 18.0 min (e2e first pass; timing pass 4.1 min) |
| New machine, v1.3.7's fix loop 1 | 28 logical | about 62 GB | 12 (`MP_WORKERS`) | v1.3.7 7636995 | 4438 | 457 | 4771 passed, 127 skipped (the 127 of v1.3.6; no skip of a v1.3.7 spec), 3 load failures (the classic `bugs-b21.spec.js`, each 28 passed alone in desktop and webkit three times); the matrix (`npm run test:matrix`, outside `npm test`) 90 passed, 450 PNGs | 18.1 min (e2e first pass) |

Skips by OS. Server: on Windows 4 skip (2 POSIX signals, 2 file symlinks; from v1.1.5), on Linux none of them. E2E: the 12
skips are the same on every OS, because the tests skip themselves by project, with their reason
(`grep -rn "test.skip(" tests/e2e`: the two `bugs-b05` tests outside the `nowebgl` project, 6; `bugs-b21`'s PDF viewer
test outside `forcedark`, 3; `bugs-b26` outside `mobile`, 2; one `rest-drag` case in `mobile`, 1); a WebKit check that
cannot store a Blob is an `untestable` annotation, not a skip. So a new machine's e2e total (passed plus skipped) must
equal the row above for the same commit. v1.1.4 adds tests that skip by project (its own layout, settings and decode
specs), so from v1.1.4 the count is 102. From v1.3.5 the 10 touch tests of `pointer-drag.spec.js` skip in desktop and tablet (CDP touch runs in the mobile project, Chromium only), so the count is 122; v1.3.6 adds 5 skips by project (the list specs' touch, classic 1.0 and WebKit cases, each with its reason), so the count is 127; v1.3.7 adds none (its specs skip nothing of their own: WebKit's reduced tests are `untestable` annotations), so it is still 127. The final `state.md` (roadmap §8, CP-1 item 11.2) lists the skipped tests by suite, with the reason
for each, so the new machine's baseline can be compared against it.

At the default 8 workers, one full run took this machine's free RAM from 10.6 GB to under 1 GB (v1.1.2's Finalize). With
v1.1.3's 1915 e2e tests it runs out at the peaks: in v1.1.3's PowerShell run 3, sampled every 5 s, free RAM fell from 19.5 GB
to 97 MB and free commit to 645 MB, with up to 209 browser processes, and each of the three PowerShell runs at 8 workers had
one load-related failure (Known load flakes, below). At 6 workers (run 4, its process limited to 12 CPUs, so the config took
half of 12) free RAM never fell below 14.8 GB, with at most 43 browser processes, and the run was the fastest of all. So
this machine's number is 6. That is why workers are sized per machine (`docs/agents/new-machine.md`, roadmap §6 Load) and
never copied from this row. **Two full runs
at once are too many for this machine:** when two rechecks of v1.1.3's fix run each ran `npm test` (8 workers each),
Playwright workers exited with Windows error 0xC0000142 and pages crashed ("Target crashed", 152 failures). Run full
suites there one at a time; CLAUDE.md's "at most 2 e2e suites at once" assumes fewer workers each.

The e2e first pass grew from about 12 to about 18 to 19 minutes at v1.3.0, because the characterization run puts 22 specs at `/v1/` as well
(1,629 characterized tests against 816 before, 3902 listed against 3075).

**The new machine (WSL 2):** 14 workers is its number (min(floor(28 / 2), floor((free GB - 2) / 2.5)) = 14; three clean
runs at 14 on 2026-12-12 and 2026-12-13, free RAM never under 48 GB, at most 182 browser processes, no load-class
failure). Two suites at once fit when their workers add up to 14 (v1.1.4's build at 8 with v1.1.6's at 6). The look
tool's same-tree noise here is not zero: `main` against itself has differed by up to 49 pixels in one scene (Settings at
1440, Soft Light, the dialog's lower shadow edge), inside the default noise floor of 64 (v1.1.6's review, F-2).

## Known load flakes and their verdicts

Failures that appeared in full runs and never reproduced alone. A new one is first re-run alone; if it never reproduces, it is
logged here as load-related and no test is loosened (`docs/agents/rules.md`).

- **v1.1.1 (Deferred):** three one-off failures in nine full runs, each a different test: `tasks-persistence` [desktop]
  got a `text/plain` stylesheet (the cause was assigned to v1.1.5's server: any file-system error looked like a 404),
  `bugs-b21` [mobile] timed out opening a popup (its helper retries since 120ccef), `tasks-unknown-fields` [mobile] saw an empty
  list after an import (alone 90 of 90).
- **v1.1.2 Finalize, Git Bash run 1 on e98a396:** two failures out of 1447: a Playwright trace-file open error at context close
  (`tasks-persistence` [desktop]) and `ERR_BLOB_OUT_OF_MEMORY` (`tasks-unknown-fields` [mobile]). Diagnosis (workflow
  `wf_1fa6adfe-e27`, an Opus analyst and an Opus skeptic): **infrastructure**, I/O and memory pressure at 8 workers. Alone:
  30 of 30, 150 of 150, and both files 333 of 333 in desktop, tablet and mobile. Run 2 on the same commit passed. If
  `ERR_BLOB_OUT_OF_MEMORY` recurs, run the two specs on `main` under load before deciding.
- **`NotReadableError` on stored blobs, more often since v1.1.3's B21** (one entry, not one-offs). A stored file that a
  test (`readFiles`, three attempts) and the app could no longer read, in Chromium under full-run load, each time passing
  alone: in v1.1.3's build after B21, `sync-save-as-new:62` [desktop], `tasks-submit-once:56` [tablet] and
  `tasks-unknown-fields:145` [mobile] (all four files of the page at once); in its Finalize, PowerShell run 1 on 540e361,
  `tasks-submit-once:38` [desktop] (alone 270 of 270 for the spec). None in the build's three full runs before B21. The
  kind is older: once in v1.1.0's fix loop 2 (`infra/seed.spec.js`, no classic code) and once in v1.1.2's fix loop 1
  (with `ERR_BLOB_OUT_OF_MEMORY`), both while two suites ran at once. Diagnosis `wf_d644ea41-e44` (an Opus analyst and
  an Opus skeptic): load-related, Chromium's blob reading under memory pressure (a broken blob in the registry, or a
  page that can no longer read any blob; the evidence can't tell them apart), and no classic path produces it. The
  parent's audit `wf_38e87b86-d46`: v1.1.3's blob work adds no load that matters (nothing grows, a draw reads no more
  bytes than `main`'s), but its 32-byte head read, the first byte read while drawing, can show a failing blob store in
  more tests. When it recurs: from v1.1.4, `readFiles`' message says whether a fresh blob reads in the page and whether
  the record reads in a new page; sample free memory during the full runs (as in v1.1.2's and v1.1.3's Finalize), and
  note the failure's time.
- **v1.1.3 (build, review, fix loops and Finalize), each passed alone:**
  - the build: `tasks-persistence:245` [desktop] (logged then as the click timeout it ended) and `sync-save-as-new:62`
    [mobile], both "Unexpected end of JSON input";
  - the review's sweep: two Firefox `bugs-b21` teardown errors (`browserContext.close` after the test bodies passed;
    alone, and in three more runs of the file);
  - fixer A's run of the classic folder in desktop: `queue-processor:454` "a queue append that fails" ("Unexpected end
    of JSON input"), `store-two-tabs` "an accepted confirm removes the attachment at once", `untrusted-svg-error`; and two
    tablet console-guard failures from `ERR_NETWORK_CHANGED` (a network change on the machine; 18 of 18 alone);
  - loop 1's recheck: `sync-notices:117` [desktop] (`download.path: canceled`), `rest-settings-writes:94` [tablet] (a
    60 s click timeout), `tasks-persistence:104` [mobile] ("Unexpected end of JSON input"), each 3 of 3 alone;
  - loop 2's: `untrusted-odd-fields:90` [desktop], no card 10 s after an import (alone 3 of 3, and 100 of 100 repeated).
    It passed in every run of v1.1.3's Finalize; if it fails again, look for a race in the import first;
  - Finalize, on 540e361 at 8 workers: PowerShell run 2, `tasks-persistence:50` [tablet], "Unexpected end of JSON
    input" while the page loaded; run 3, `tasks-submit-once:47` [tablet], a page load that never finished in 60 s, at a
    memory peak (each alone 90 of 90). PowerShell run 1's failure is the `NotReadableError` entry above. Run 4 at 6
    workers passed.
- **"Unexpected end of JSON input" has never been a test's own error.** Playwright's worker gets it as an uncaught
  error whose stack holds no frame of the test's code, fails whichever test is running, at any step ("Close context"
  included), and stops; the test's own steps may run on and pass. Three times in v1.1.2's runs and five in v1.1.3's,
  each time a different test, each passing alone. Where it comes from inside Playwright isn't known.
- **v1.1.4 (build and fix loop 1), on the new machine at 8 workers:** WebKit `store-putback-events` C4 and C9, each a
  60 s `page.goto` timeout while two worktrees ran suites, each 3 of 3 alone. Finalize's run at 14 workers, alone, was
  clean.
- **v1.1.6 (build, integrate and Finalize), at 14 workers:** WebKit `store-putback-events` C9 (a 60 s `page.goto`),
  `[desktop] bugs-b09:108` (the item dialog still open after 10 s), `[mobile] inline-readonly:45` (a completion not stored in
  10 s) and `[webkit] bugs-b21:427` (no download in time), each passing alone (3 of 3, 10 of 10 repeated). Not load:
  `[desktop] untrusted-broken-image:146` failed 5 of 200 alone on `main` too, a test race in the spec (two valid orders of
  a shared info object), fixed in d5baaa8.
- **v1.2.2 (integrate and fix loop 1), at 14 workers:** `[desktop] bugs-b21:677` (a live blob URL after closing the dialog) in one full
  run and `[webkit] bugs-b21:258` ("an octet-stream URL gives a download") in another, each once under full load and 3 of 3
  alone; the fix loop's full run was clean. **`bugs-b30:144` ("a stale draw's read for a file that no card shows any more")
  is fixed:** it failed about 1 run in 5 alone, on `main` as on the branch, because the test waited on the request count
  and not on the held events; `fix/b30-flake` (6e079fc) waits until both reads are held.
- **v1.2.3 (integrate and fix loops), at 14 workers:** `[desktop] bugs-b21:677` ("a read held across two dialogs") seen again
  once under a full load in fix loop 2's run (v1.2.2's entry above has it too), 3 of 3 alone; integrate's run and fix
  loop 1's were clean. If it recurs, look at its blob reads before calling it load.
- **v1.2.4 (fix loop 1), at 14 workers:** `[webkit] store-putback-events:62` (C6, a 60 s `page.goto` timeout) seen once under a full load, 3 of 3
  alone; its sibling cases C4 and C9 had the same kind in v1.1.4's and v1.1.6's entries above. The first pass failing stopped the
  timing pass, which was then run alone and passed.
- **v1.2.5 (fix loop 1 and the one-off fix), at 14 workers:** `[desktop] bugs-b21:677` (seen in v1.2.2's and v1.2.3's entries too) and `[tablet] sync-load:146`, each seen once under fix loop 1's full load and 3 of 3 alone; `[webkit] infra/guard:125` seen once in the one-off fix's full run, 3 of 3 alone. Integrate's run and fix loop 2's were clean. A failed first pass stops `npm run test:e2e` before the timing pass, which is then run alone (`MP_E2E_PASS=timing npx playwright test --output=<dir>`; `tests/run-e2e.mjs` sets and clears that variable itself and always runs both passes in order, so the shell variable does nothing there).
- **v1.3.0 (fix loop 1), at 14 workers:** `[webkit] store-settle.spec.js:62` (a 60 s `page.goto` timeout) seen once under a full load, 3 of 3 alone; the
  first pass failing stopped the timing pass, which was run alone and passed. **v1.2.5's `core-io-import` wall-clock budget failures under load**
  (`< 4000` and `< 2000` ms; seen in four of v1.3.0's part runs at load averages of 37 to 88, so load-related) **are fixed** in v1.3.0 by FX0-2: the
  io tests count work (`WORK`) and no longer read the clock.
- **v1.3.1 (integrate run 1), at 14 workers:** `[webkit] tests/e2e/classic/bugs-b21.spec.js:342` ("an octet-stream URL gives a download", a wait for a download) seen once under a full load, passing 3 of 3 alone (12 of 12 tests each time); that run stopped before the timing pass, so `npm test` was run again whole and passed. Fix loop 1's and loop 2's full runs were clean. The same spec failed in v1.1.6's (`bugs-b21:427`) and v1.2.2's (`bugs-b21:258`) entries above.
- **v1.3.3 (integrate and fix loop 1), at 14 workers:** integrate's full run had `[webkit] themes-preview.spec.js` P1 (a 60 s `page.goto` timeout, 3 of 3 alone in 2.1 to 2.4 s); fix loop 1's had `[desktop] bugs-b21.spec.js:677` (seen in v1.2.2's, v1.2.3's and v1.2.5's entries too), `[webkit] bugs-b21.spec.js:258` (v1.2.2's entry) and `[webkit] store-putback.spec.js:112` (the `store-putback-events` family of v1.1.4's, v1.1.6's and v1.2.4's entries, here the question's own spec), each 3 of 3 alone in desktop and webkit. Classic specs v1.3.3 does not touch. The first pass failing stops `npm run test:e2e` before the timing pass. (`migrate.spec.js` test 1 failing in five projects in integrate's run was a real failure, the pinned export list of `migrate.js` lacking `NOT_COUNTED_KEYS`, fixed.)
- **v1.3.4 (integrate and fix loop 1), at 14 workers:** integrate's full run had `[desktop] sync-load.spec.js:146` (`#notice` still visible; seen as `[tablet]` in v1.2.5's entry), fix loop 1's had `[tablet] queue-processor.spec.js:609` ("an expired put aborts") and `[webkit] bugs-b21.spec.js:245` (v1.2.2's entry has `:258`), each passing alone. Not load: integrate's `particles.spec.js` Q1 and Q8a failures (a ripple's 89 frames and a frame count read from real software-WebGL frames, which a loaded machine draws few of) were frame-rate dependence, fixed by FX4-4 (`page.clock` over a light field). A fix-loop unit pass that showed 24 stack-depth failures (a nested 20,000-deep stringify) ran under Node 26, the shell's default `node`; every full run is under Node 24 (`export PATH=...v24...`), where they pass.
- **v1.3.5 (integrate and fix loop 1), at 12 workers:** both full runs were clean (no failure, no load-class message); `pointer-drag.spec.js` passed three times in a row in the five projects (62 passed, 10 skipped each).
- **v1.3.6 (integrate and fix loop 1), at 12 workers:** integrate's first run failed three specs that listed the store's exports or compared a width with `clientWidth` (adapted, not load); its second full e2e run had one load-class failure, `[desktop] sync-load.spec.js:146` (classic, untouched: "IndexedDB never settles", the notice stayed 10 s), 3 of 3 alone; fix loop 1's full run was clean.
- **v1.3.7 (integrate and fix loop 1), at 12 workers:** integrate's full run had two WebKit 1.0 minute timeouts, `[webkit] components.spec.js` T9 and `[webkit] themes-preview.spec.js` P3 (each passing alone, three runs); fix loop 1's had three failures in the untouched classic `bugs-b21.spec.js` (`[desktop]` the held read across two dialogs, `[webkit]` the PDF pill and the hostile fixtures' blob URLs), each 28 passed and 1 skipped alone in desktop and webkit, three runs. (`migrate.spec.js` test 1 failing in five projects in integrate's run was a real failure, the pinned export list lacking `undoAdd`, fixed.)
- The load-class failure strings to grep a log for: `ERR_BLOB_OUT_OF_MEMORY`, `NotReadableError`, `UNKNOWN: unknown error`,
  `Close context`, `Target crashed`, `0xC0000142`, `ERR_NETWORK_CHANGED`, `download.path: canceled`, `Unexpected end of
  JSON input`, and 60 s timeouts.

## Open owner items

The owner's pending questions, with the default that applies, are in the table "Open owner items" at the end of
[docs/decisions.md](../decisions.md). Read it before asking the owner anything, and do not re-ask what is marked there.
The owner's standing instructions are in the same file, "Standing instructions".
