# Roadmap to v2.0.0

The plan for every change in the 2.0 overhaul, from today's v1.0 to **v2.0.0**. It is organized by version
`v<major>.<minor>.<sub>`: each sub-version is one branch, reviewed and tested before it merges to `main`.

- **Inputs:** [decisions.md](decisions.md) (the owner's answers), the approved design
  [`proposals/ui-proposals-r2.html`](../proposals/ui-proposals-r2.html) variant **F3 · Rail** (with the slider change),
  the kickoff bug review, and the owner's long-standing TODO list. Item IDs (O1, B4, …) are defined in
  [§10 Traceability](#10-traceability).
- **Status** lives in this file (the checkboxes in §7) and in one progress file per sub-version under
  [`docs/progress/`](progress/). An agent resuming work reads both first.
- **Who reads this:** the owner, and every agent working on the overhaul. Agents: follow §2 exactly.

Legend: ★ = high-stakes, gets an Opus review (high effort) · 🚩 = checkpoint (work pauses for the owner) ·
∥ = may run in parallel with the versions named.

---

## 1. Goals and constraints

1. Ship the F3 design with every approved feature and fix, keeping the original **feel**: typing + glitch title in
   Share Tech Mono, the three.js particle field, translucent rounded panels, the Midnight palette.
2. **Never lose user data.** The site is public and has users besides the owner. Every change to stored data has a
   migration, fixtures and tests. The classic v1 and the new app share the same storage (§4) and must not corrupt each other.
3. **No build step, no runtime dependencies.** The shipped site is plain HTML, CSS and ES modules. Dev-only tooling
   (`package.json`, Playwright) is allowed and never served.
4. **`main` always works.** Every merge leaves a deployable site. The owner deploys; agents commit only, never push.
5. Classic v1 stays available at `/v1/` (decision A6), with a setting to open it.

## 2. How the work runs

### 2.1 Branches, commits, tags

- One branch per sub-version, named `v<maj>.<min>.<sub>-<slug>` (e.g. `v1.1.0-test-harness`), cut from `main`.
  Agents work in their own git worktree.
- Small, frequent commits. Each message ends with the agent's `Co-Authored-By` trailer.
- Merge to `main` with `--no-ff` only when the Definition of Done (§2.3) holds. The parent agent does the merge.
- **Tags (annotated)** only on checkpoint releases and the final release: `v1.1.3`, `v1.3.3`, `v1.8.3`, `v2.0.0`.
- Never push. Never force-push or rewrite `main`.

### 2.2 Roles and models (owner's policy)

| Role | Model | Does |
|---|---|---|
| Parent | Opus (the orchestrating session) | Plans, writes briefs, reviews every diff, does the look-and-feel review, merges, keeps this file current. |
| Implementer | Sonnet | Builds one sub-version in a worktree, writes its tests and docs. |
| Reviewer / verifier / fixer / rechecker | Sonnet | Review dimensions, adversarial verification, fix loops. |
| ★ Reviewer | Opus, effort **high** (never higher) | Second, independent review of ★ versions. |
| Chores | Haiku | Menial work: fixture permutations, renames, table updates, image resizing scripts. |

### 2.3 Definition of Done (every sub-version)

1. Scope below is implemented; anything deferred is written into the progress file with a reason.
2. Tests added for the new behaviour (unit and/or e2e, §6). `npm test` passes; no test is skipped without a written reason.
3. The console-error guard passes (no console errors or page errors in e2e runs).
4. Review passed: Sonnet review with adversarial verification; ★ versions also an Opus review. Confirmed findings fixed
   and rechecked; remaining minors listed in the progress file.
5. UI versions: the parent's look-and-feel review against F3 at 1440 / 1024 / 390 px, in Midnight and Soft Light.
6. Docs updated: `CLAUDE.md` when architecture or conventions change, `ABOUT.md` when user-visible behaviour changes,
   version notes when the version is a release (§2.6).
7. This file's checkbox ticked, the progress file closed with a summary, and anything the agents could not test
   appended to the next checkpoint's "untestable" list.

### 2.4 One sub-version, step by step

1. **Brief.** The parent writes `docs/progress/vX.Y.Z.md`: scope (copied from §7), acceptance criteria, files likely touched, review dimensions.
2. **Build.** A Sonnet implementer works on the branch in a worktree and commits often. After every commit it updates the progress file: done, next, open questions.
3. **Review.** Sonnet reviewers take the dimensions named in the brief (e.g. correctness, data safety, UI fidelity, a11y). Each finding gets an adversarial Sonnet verifier. ★ versions also get an Opus reviewer at high effort.
4. **Fix.** A Sonnet fixer works through confirmed findings; a Sonnet rechecker re-runs every repro plus a regression sweep. At most two loops; after that the parent decides.
5. **Merge.** The parent reviews the full diff, runs `npm test`, does the look-and-feel check for UI versions, then merges, ticks §7 and closes the progress file.

Agents run in the background, so this repeats through §7. Independent sub-versions (marked ∥) may run at the same
time in separate worktrees, but only if their file sets don't overlap.

### 2.5 Surviving usage limits

- The progress file is the source of truth for an interrupted run: what is done, what is next, the current branch and
  worktree, and the workflow run ID if one is running.
- Commit work-in-progress before long test runs. A restarted agent reads the progress file and `git log` first.
- Workflows are resumed with their run ID, never restarted from scratch.

### 2.6 Versions shown to users

- **Classic (v1 code, through v1.3.0):** `VERSION` keeps its old shape `{major, minor, ver}`. It becomes `1.1` at v1.1.3, with notes in `version-readmes/1.1.md`.
- **New app (v2 code, from v1.3.1):** `src/version.js` exports a semver string equal to the roadmap ID of the last merged sub-version that changed shipped files. `version.json` at the root mirrors it, and a unit test keeps the two equal.
- **What's new:** notes are written per minor release (`version-readmes/<major>.<minor>.md`). The new app shows the notes for every minor release between the last version the user saw (`mp.lastSeenVersion`) and the current one. `2.0.md` (an outdated draft today) is rewritten at v2.0.0.

### 2.7 Checkpoints 🚩

At a checkpoint the parent stops, tags the release, and gives the owner a checklist of **only** what the agents
could not test themselves (real devices, real data, real deployments, subjective feel). It is compiled from the
"untestable" lists in the progress files. Already-tested items never appear. Work resumes when the owner reports back.
Planned checkpoints: CP-1 after v1.1.3, CP-2 after v1.3.3, CP-3 after v1.8.3, CP-4 before tagging v2.0.0 (§8).

Before testing any checkpoint build with real data, the owner exports a backup from the live site.

## 3. Target architecture (v2)

```
index.html              v2 entry (until the v1.3.3 switch-over it lives at next.html)
src/
  boot/classic.js       tiny classic script: if "always open classic" is set, redirect to v1/ before anything loads
  main.js               boot: settings → theme → migrate → render → particles → service worker
  core/   store.js schema.js migrate.js db.js blobs.js time.js markdown.js undo.js io.js storage.js ids.js bus.js
  ui/     shell, header, progress, toolbar, list, card, dnd (list drag), select (multi-select), menus, toasts,
          dialogs (focus trap), dialog-task, settings/*, dialog-feedback, calendar/{month,week,drag}, rail, keyboard
  theme/  presets.js engine.js editor.js shadow.js forcedark.js
  fx/     particles.js
  net/    version.js reminders.js feedback.js
styles/   tokens.css base.css layout.css + one file per component group
vendor/   three/0.149.0/three.min.js · marked/<pinned>/marked.min.js · fonts/ (Share Tech Mono, Inter; OFL)
img/      originals + resized logo/icons
v1/       classic snapshot (its own index.html, js/, css/, img/, vendor/, ABOUT.md, version-readmes/)
sw.js · manifest.webmanifest · version.json
server/   mp-server.mjs + lib/ (Node, no dependencies)
deploy/   Dockerfile · docker-compose.mp.yml · .env.example · README.md
tests/    unit/ e2e/ server/ fixtures/ helpers/
tools/    serve.mjs (static dev server, no dependencies)
docs/     decisions.md roadmap.md progress/
```

- **ES modules** (`<script type="module">`) with no bundler. Pure logic in `src/core/` has no DOM access, so Node's
  built-in test runner can import it directly.
- **Task text is never put into the page as raw HTML.** It goes through `core/markdown.js`, which escapes first and then
  applies an allowlist; links must be `http(s)` and get `rel="noopener noreferrer"`. `marked` is used only for the
  project's own Markdown files (ABOUT, What's new).
- No `alert()`, `confirm()` or `prompt()` anywhere in v2 (a test greps for them). Use in-app dialogs and undo toasts.
- No inline scripts, so a strict Content-Security-Policy can be applied (§7, v1.8.0). Styles may be inline.

## 4. Data model and the classic/v2 coexistence contract

Classic (`/v1/`) and the new app run on the **same origin**, so they share `localStorage` and IndexedDB. These rules
keep both working on the same data:

1. **`hw.tasks` stays the single item store.** It keeps its array shape and order (the array order is the manual order). v2 only **adds** fields; it never renames or removes them. Classic keeps unknown fields when it edits (`Object.assign`), duplicates (JSON copy) and exports (`{...t}`); a test enforces this.
2. **IndexedDB stays `masterProcrastinator` version 1 with the single `files` store.** Raising the version would make classic's `open(…, 1)` fail with `VersionError`. Anything new is stored in `localStorage` under `mp.*`, or in `files` as plain blob records.
3. **Events in classic.** v2 stores a dismissed event as `completed: true`, so classic shows it under Completed. An event that is past but not dismissed shows in classic as an overdue task. Both are acceptable.
4. **New settings use new keys** (`mp.settings`, `mp.tiles`, `mp.lastSeenVersion`, `mp.backup.*`). Classic keys (`hw.sort`, `hw.particles*`, `noFirstVisit`, `lastLoadedVersion`) are read once to seed v2 and are never rewritten by v2.
5. **Themes share keys.** `hw.mp_custom_themes_v1` and `hw.mp_active_theme_v1` are used by both. v2 adds fields to theme objects (shadow, extra vars), which classic ignores or applies harmlessly.
6. **Blobs are only deleted when nothing references them.** References come from tasks, saved icon tiles and the default icon. Classic only knows about tasks, so tiles and defaults own **their own blob copies**: applying a tile copies the blob into a new record for the task. Classic can then never delete a blob v2 still needs.
7. **Multi-tab safety.** Both apps must re-read storage before writing after another tab changed it, and must write only on real changes. Classic today saves its stale in-memory list on focus/unload (bug B19); v1.1.2 fixes that. v2 listens for `storage` events and merges by `id` + `updatedAt`.
8. **Pre-migration backup.** On the first v2 load, the raw `hw.tasks` string is copied to `mp.backup.v1` (once, kept). Settings › Data can restore it.

### Item schema v2 (stored in `hw.tasks`)

| Field | Type | Notes |
|---|---|---|
| `id` | `'t_…'` | Unchanged format. |
| `kind` | `'task' \| 'event'` | **New.** Missing means `'task'`. |
| `title`, `description`, `color` | string | Unchanged. |
| `iconId` | `'f_…' \| null` | Unchanged. |
| `attachments` | `[{id,name,type}]` | Unchanged. |
| `due` | `'YYYY-MM-DD' \| ''` | Task due date, or event date (required for events). Format unchanged. |
| `dueTime` | `'HH:MM' \| ''` | **New.** Task due time, or event start time. |
| `endTime` | `'HH:MM' \| ''` | **New.** Events only. |
| `location` | string | **New.** Events only. |
| `reminders` | `int[]` | **New.** Minutes before due/start, de-duplicated and sorted (24 h becomes the 1-day preset). |
| `completed` | bool | Task done, or event dismissed. Unchanged meaning for tasks. |
| `completedAt` | `ms \| null` | **New.** Set when completed or dismissed. |
| `createdAt` | `ms \| null` | Existing; missing on some old or imported items (shown as unknown). |
| `updatedAt` | `ms` | **New.** Used by merge import and cross-tab merges. Defaults to `createdAt ?? 0`. |

`hw.schema = "2"` marks migrated data. `mp.settings` holds the v2 settings (view, calendar mode, show-created,
default color/icon, particles `{on, count, max}`, theme memory, reminders config, classic preference, toolbar search).
`mp.tiles` holds `{colors: [hex], icons: [fileId]}`.

**Export v2:** `{format: "master-procrastinator", version: 2, app: "<semver>", exportedAt, tasks}`, with blobs inlined
like v1 exports (`iconDataURL`, `attachments[].dataURL`). Classic can import it, since it ignores unknown keys. v2
imports every v1 export shape and offers Merge (by `id`; newer `updatedAt` wins; new items are appended) or Replace
(an automatic `mp.backup.preImport` first, plus an Undo toast).

## 5. Feature specifications that the mockup doesn't settle

- **Particles (U1, U10):** the original three.js field ported faithfully (camera, spread, size, texture, additive blending, rotation, mouse parallax and repulsion, click ripples, hue cycling, elastic pullback; each preset's particle colors). Settings:
  - on/off switch;
  - **Amount** is a drag bar from 0 to Max, styled like the opacity slider with its value bubble; default 5,000;
  - **Max** is a number field, default 10,000, that sets the slider's upper bound. It is validated (an integer ≥ 1; invalid input reverts). Lowering it below Amount clamps Amount;
  - "Reset to 5,000";
  - all values persist.
  - Reduced motion draws a static field. Without WebGL, the controls are disabled with an explanation and nothing throws.
- **Reminders (O24, A3, U3):** lead times of 1 day, 1 hour, or a custom number of minutes, hours or days; several per item; Notifications sets the defaults. A date-only item counts as due at the **all-day reminder time** (setting, default 09:00 local), so "1 day before" fires the day before at 09:00. Completed or dismissed items have no reminders. The client computes absolute fire times and sends the whole schedule to the server, so a change of time zone is handled at the next sync.
- **Theme toggle 🌗 (B12):** switches between the last-used light theme and the last-used dark theme, so a picked theme isn't lost.
- **Search and sort (O26):** live in the ⋯ menu, with manual order as the default. A toolbar Search button can be switched on in Settings (off by default). Drag-reordering is disabled while a filter or sort is active.
- **Week start:** Sunday, as in the mockup.
- **"Autosave attachments" (B7):** the setting never did anything. It is replaced by **"Include attachments in exports"** (default on).
- **Feedback (O23, A2):** the dialog builds the exact report it shows in its preview: kind, text, steps (problems only), optional email, and technical details only when ticked (build, browser, OS, viewport, the last 5 errors, scrubbed). Task data is never included. With no server it offers Copy and Download.

## 6. Testing strategy

| Layer | Tool | What |
|---|---|---|
| Unit | `node --test tests/unit` (Node 24, no deps) | Everything in `src/core` and the server libs: schema/migrate on every legacy fixture, blob refcounts, dates and times (DST edges), markdown (XSS payloads), undo, import/export, reminder fire-time math, semver and notes selection, report builder and scrubber. |
| E2E | `@playwright/test` pinned to **1.64.1** (it reuses the installed Chromium build 1248) | Every feature in §7 at 1440 / 1024 / 390 px, both themes. Fixtures seed `localStorage` and IndexedDB, and a console guard fails any test with console or page errors. |
| Special e2e | Playwright projects | Force Dark: `channel: 'chromium'` with `--enable-features=WebContentsForceDark` (proven to work during the round-2 review). No-WebGL: an init script nulls `getContext`. Touch: `hasTouch` and CDP `Input.dispatchTouchEvent`. Also offline (`context.setOffline`), reduced motion, and classic + v2 in one context. |
| Server | `node --test tests/server` | Real HTTP on an ephemeral port, a fake ntfy upstream and a fake clock: auth, limits, schedule replace, firing, late firing, persistence across restart, CSP and headers. |
| Characterization | Playwright against classic | Pins v1 behaviour (v1.1.0), so the classic fixes and the `/v1/` snapshot don't regress. |

`npm test` runs unit, server and e2e tests. `npm run serve` starts `tools/serve.mjs`, which the server from v1.8.0 replaces.

## 7. Versions

### v1.1 — Foundations and classic fixes

The live UI is unchanged apart from bug fixes. Everything here also protects the classic app, which lives on at `/v1/`.

- [ ] **v1.1.0 — Dev tooling and characterization tests**
  - `package.json` (private; devDependency `@playwright/test@1.64.1` only) with scripts `test`, `test:unit`, `test:e2e`, `test:server`, `serve`.
  - `tools/serve.mjs`: a static dev server with no dependencies, correct MIME types and no-cache headers.
  - `playwright.config.js` with projects default, mobile (390×844, touch) and forcedark; a console-guard fixture; storage-seeding helpers.
  - `tests/fixtures/`: v1 data in every legacy shape (inlined `iconDataURL`, `attachments[].dataURL`, missing `createdAt`, no `lastLoadedVersion` with `noFirstVisit` set, the empty first visit, long URLs, 300 tasks).
  - Characterization e2e of today's app: add, edit, duplicate, delete, complete, drag between lists, attachments and icons, export→import round trip, theme presets, reload persistence, first-visit About.
  - `CLAUDE.md` § Testing updated. No app code changes.
- [ ] **v1.1.1 — Vendored libraries and robust startup** (∥ none)
  - Vendor three.js 0.149.0 and a pinned `marked`, plus the Share Tech Mono and Inter fonts (OFL, woff2), under `vendor/`. `index.html` loads them locally.
  - Fix B5: guard `particles.js` when `renderer` is null; define the particle globals before any theme code reads them (the CDN-failure TDZ crash).
  - E2E: no-WebGL loads with no errors; offline (all external requests blocked) loads fully.
- [ ] **v1.1.2 — Classic data-safety and crash fixes** ★
  - **B19:** classic writes `hw.tasks` only on real changes, re-reads storage when the tab becomes visible, and reloads on `storage` events. This ends the stale-tab overwrite.
  - **B6, B2:** descriptions are escaped before the mini-Markdown runs; bare URLs are linked without breaking `[text](url)`; only `http(s)` links.
  - **B3:** long URLs wrap (`overflow-wrap: anywhere`, `min-width: 0` on the grid content); **O4:** a thin styled scrollbar on the description textarea.
  - **B4:** missing `lastLoadedVersion` no longer throws. **B17:** version notes are fetched by relative path.
  - **B8:** blobs freed by the user's own actions are deleted (Clear completed, import-replace, replacing an icon), counting references from all tasks plus `mp.tiles` and `mp.settings` (so v2 data is safe). **No automatic cleanup of old orphans** (§9 decision D4).
  - **B13:** a duplicate gets a fresh `createdAt`. **B10:** the Save button is disabled while saving (no double tasks).
  - **B1:** the nested theme-editor form becomes a `<div>`, so the editor works. **B11:** settings buttons get `type="button"` and Enter in a settings field no longer closes the dialog.
  - **O2/B15:** `n` is ignored while typing in any field, with modifiers, on key repeat, during IME composition, or while any dialog is open. **B14:** the particle count is clamped to 0–10,000.
  - **O3/B16:** reproduce "export needs two clicks", fix the root cause, and test that one click gives one download.
  - E2E for every item; multi-tab test (two pages, one context).
- [ ] **v1.1.3 — Release 1.1** 🚩 CP-1 · tag `v1.1.3`
  - `VERSION` becomes `{major:1, minor:1, ver:1.1}`, and `version-readmes/1.1.md` lists the fixes. ABOUT.md is adjusted if behaviour changed.
  - Checkpoint CP-1 (§8).

### v1.2 — v2 core modules (no UI change yet)

The shipped page is still classic. These modules are built and unit-tested first, then used from v1.3.1.

- [ ] **v1.2.0 — Store, schema, migration** ★ (∥ v1.2.2, v1.3.0)
  - `core/store.js`: state, change events, write-on-change persistence to `hw.tasks` and `mp.*`, `storage`-event merge.
  - `core/schema.js` + `core/migrate.js`: normalize items to schema v2 (additive), carry the v1 dataURL→IndexedDB migration over, set `hw.schema`, take the `mp.backup.v1` copy. Idempotent: running it twice changes nothing.
  - `core/ids.js`, `core/bus.js`. Unit tests on every fixture, including round trips (v1 → v2 → classic edit → v2).
- [ ] **v1.2.1 — Blobs and references** ★
  - `core/db.js` (DB v1 forever) and `core/blobs.js`: an object-URL cache (no re-reading every blob on each render, B18), and reference counting across tasks, tiles and defaults.
  - Deferred deletion: blobs freed by an action are deleted only after its undo window closes (pending deletions persist in `mp.pendingDeletes` and are processed on the next load); tiles own their copies.
  - Unit tests with a fake IndexedDB, plus e2e for real IndexedDB.
- [ ] **v1.2.2 — Time, Markdown, undo** (∥ v1.2.0)
  - `core/time.js`: local-date math, "due today / tomorrow / in N days / overdue N days", formatting, week grids, all-day reminder time.
  - `core/markdown.js`: the safe renderer, plus R3 auto-shortened link text for long URLs (the full URL stays in `href` and `title`).
  - `core/undo.js`: snapshot undo for toasts. Unit tests, including XSS payloads and DST transitions.
- [ ] **v1.2.3 — Import, export, storage** ★
  - `core/io.js`: export v2 (dated file name `todo-list-YYYY-MM-DD.json`, include-attachments option), import of every v1/v2 shape with Merge or Replace (backup first), and size guards.
  - `core/storage.js`: `navigator.storage.persist()` and `estimate()` (S1).
  - Unit tests on all fixtures; round trip: classic export → v2 import → v2 export → classic import.

### v1.3 — New UI shell at v1 parity, then the switch-over

- [ ] **v1.3.0 — Classic snapshot** (∥ v1.2.x)
  - Copy the classic app (with the v1.1 fixes) to `v1/` with its own `vendor/`, `img/`, `ABOUT.md` and version notes; paths become relative.
  - Replace the inline `onload` attribute (needed for CSP), and add a "Try the new version →" link (it clears the "always classic" preference).
  - The characterization e2e suite runs against `/v1/` too. The root still serves classic.
- [ ] **v1.3.1 — Shell, design system, particles** (developed at `next.html`)
  - Design tokens and styles ported from F3: Midnight and Soft Light first, solid buttons, custom `<select>` with no default arrow and a hover state (O22), thin scrollbars.
  - Header: logo, typing + glitch title with reserved width so nothing moves, "+ New" with an `N` hint, 🌗 toggle, settings.
  - Progress: the thin accent bar plus the labelled strip with **x / y** (tasks only; O12).
  - Toolbar row (U7): Active (n) · List | Calendar · Select · + Event · ⋯.
  - F3 grid (one width variable with `clamp()`; O25): the column plus the rail area (empty until v1.5.3) and the folded block below 1200px.
  - Footer as the original, with shortcut hints.
  - Toasts with Undo (R1, S3), the in-app dialog component (focus trap, Esc, focus return; R2), and menus.
  - Particles per §5 (U1, U10).
  - Basic Force Dark protection: `<meta name="color-scheme">` and `:root{color-scheme}` follow the theme.
- [ ] **v1.3.2 — Cards, list, dialogs, data**
  - F1-style cards in F3; complete / delete / duplicate with undo toasts; the Completed accordion.
  - Pointer-based drag reorder from the handle (mouse and touch), with a drop line, edge autoscroll, Esc to cancel, and undo (O14, S7).
  - Task dialog: title, date, description (safe Markdown, thin scrollbar), color, icon (with **remove**), attachments (staged: added or removed only on Save; B9). Save is guarded against double submit, and Enter never activates Cancel (B10).
  - Settings shell with tabs:
    - General;
    - Appearance (presets and particles);
    - Notifications ("needs a reminder server", explained);
    - Data (export, import Merge | Replace, storage used and quota, persistent storage status / request, restore pre-2.0 backup);
    - About (ABOUT.md, version, classic version).
  - Keyboard: N, Ctrl+S exports everything (U8), Esc.
  - Long URLs wrap (O13).
  - E2E parity with the classic characterization suite.
- [ ] **v1.3.3 — Switch-over** ★ 🚩 CP-2 · tag `v1.3.3`
  - `next.html` becomes `index.html`; the classic files leave the root (they live in `v1/`).
  - First v2 load runs the migration and backup. Returning users get a one-time "Welcome to the new look" dialog with a link to classic; first-time visitors get About.
  - "Use the classic version" (About): "Open classic version" plus an "Always open classic" toggle (`src/boot/classic.js` redirects early; the classic link back clears it) (A6).
  - `VERSION` is `1.3.3`; `version.json` and `version-readmes/1.3.md` are added.
  - E2E: migration from every fixture; classic and v2 side by side (edit in one, see it in the other); screenshots compared with F3.

### v1.4 — Items and list tools

- [ ] **v1.4.0 — Tasks vs events, dates and reminders data**
  - Task | Event toggle (O6). Events have a required date, optional start and end time, and a location, plus a date badge, EVENT tag and ◷ marker.
  - Dismissing an event before it happens (A7) moves it to **"Past & dismissed events (n)"**, separate from Completed. Events are left out of x / y.
  - Optional due time for tasks (O7); "overdue N days" and "completed Dec 2" (S4); a small animation on completing (R4).
  - "Show date created" setting (O16).
  - Per-item reminders field: 1 day, 1 hour, or custom number + unit; several allowed, de-duplicated (U3). Stored only for now; sending starts at v1.8.2, and the field says so.
- [ ] **v1.4.1 — List tools**
  - "+ New task here" insert line between cards, on hover or focus, and always visible on touch devices (O5).
  - Move to top; Swap with… (O15). The card ⋯ menu.
  - Multi-select: select mode, click / shift-click, a bulk bar with Complete · Move · Delete · Set color, and Esc (O8, A8).
  - Search, filter and sort in ⋯, plus the toolbar-search setting (O26, §5).
- [ ] **v1.4.2 — Saved tiles and defaults**
  - Saved color and icon tiles: apply, "save current", and remove with × or the keyboard, with undo; tiles own their blobs (O10, O11, U5).
  - General: default task color and default icon (O9).

### v1.5 — Calendar and rail (∥ v1.6 on separate files)

- [ ] **v1.5.0 — Month view**
  - Month grid (week starts Sunday) with navigation and Today; colored chips ordered by time; completed and dismissed styling; notes for undated and overdue items.
  - On phones: dots with a 26 px hit area plus a tap-a-day agenda.
  - List | Calendar is remembered (O21, U2).
- [ ] **v1.5.1 — Week view**
  - The 7-day strip from round-1 C, with navigation; Month | Week remembered (U2).
- [ ] **v1.5.2 — Drag to reschedule**
  - Mouse and touch through pointer events, with a click-versus-drag threshold, edge autoscroll and Esc to cancel. The time is kept and the move can be undone (A9, S7).
  - Keyboard alternative: "Move to date…" in the item menu.
- [ ] **v1.5.3 — F3 rail**
  - At 1200px and wider: Upcoming events (next 7 days) and the mini week strip, whose days open Calendar › Week on that day. Below 1200px it folds into a collapsible block above the list (A11, U9).

### v1.6 — Complete theme system (∥ v1.5)

- [ ] **v1.6.0 — Presets**
  - The app's 10 real presets with solid buttons (U4) and the contrast nudges from the mockup, listed in ABOUT.
  - Button text switches to black where white fails 4.5:1. Each preset's particles; the 🌗 last-light / last-dark memory (B12).
- [ ] **v1.6.1 — Theme editor**
  - All 11 variables, particle color and the opacity slider, the shadow-direction picker (the math from `shadowPicker.js`) and shadow color. The shadow is saved in the theme (B12).
  - Live preview; Save as custom (✦ tiles with delete + undo); Reset; theme Import/Export (reads v1 `mp-theme` files) (O1, R5).
- [ ] **v1.6.2 — Force Dark resistance** (U6)
  - The off-screen probe (`light-dark()` and `Canvas`), re-checked on focus, `visibilitychange` and `prefers-color-scheme` change, as in Folio's `src/look.js`.
  - If forcing is detected, fall back to the last dark theme and show the Appearance note; pre-inverted swatches.
  - Forcedark e2e project.

### v1.7 — Versioning, offline, storage tools

- [ ] **v1.7.0 — Versioning** (O17–O20, R6)
  - `version.json` (replacing `latest.json`) is checked every 20 minutes and on focus.
  - "A new version is available — Reload" toast. What's new after an upgrade: the notes for every minor release since `mp.lastSeenVersion`.
  - About shows the last check; a check that fails repeatedly shows one quiet toast.
- [ ] **v1.7.1 — Offline and installable** ★ (S2)
  - `manifest.webmanifest` with icons made from the logo. Shrunk images (S6): the 697 KB logo becomes 140 / 280 px versions, and the 206 KB favicon a smaller set.
  - `sw.js`:
    - a versioned precache whose asset list a test keeps complete;
    - network-first for pages, cache-first for assets;
    - `/v1/`, `/api/` and `version.json` bypass the cache;
    - old caches are removed on activate;
    - "update ready" ties into the reload toast;
    - a **kill switch** (`"killSW": true` in `version.json` unregisters it).
  - E2E offline and update flow.
- [ ] **v1.7.2 — Storage tools**
  - Settings › Data: "Clean up unused files" (shows the count and size, asks first, honours all references; D4) and "Include attachments in exports" (B7).

### v1.8 — Homelab server and reminders (v1.8.0–v1.8.1 ∥ v1.4–v1.7: separate files)

- [ ] **v1.8.0 — Server** ★ (A1)
  - `server/mp-server.mjs` (Node, no dependencies): serves the site and `/v1/` with correct MIME types and caching (`no-cache` for HTML, `sw.js` and `version.json`), gzip, and `/api/health`.
  - Security headers: CSP `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`, plus nosniff, referrer-policy and permissions-policy.
  - Settings are environment variables. Server tests.
- [ ] **v1.8.1 — Reminders API** ★ (A3)
  - Access keys are configured as `label:sha256` pairs and never logged.
  - Endpoints:
    - `POST /api/reminders/unlock` checks a key;
    - `PUT /api/reminders/schedule` replaces one device's whole schedule (`{deviceId, topic, reminders:[{rid, fireAt, title?}]}`);
    - `DELETE` removes it;
    - `POST /api/reminders/test` sends a test.
  - Limits: topic `^[A-Za-z0-9_-]{8,64}$`, at most 10 devices per key and 1,000 reminders per device, `fireAt` within the next 400 days, titles at most 120 characters, rate limits per IP and per key.
  - The scheduler fires each reminder to `NTFY_SERVER/topic` (title "Master Procrastinator", a click URL, the item title only if the device sent one), retries with backoff, sends up to 6 h late marked "(late)" and drops older ones.
  - State is written atomically to `DATA_DIR/reminders.json` and survives restarts.
  - Tests with a fake clock and a fake ntfy.
- [ ] **v1.8.2 — Reminders in the app** (O24, U3)
  - Notifications tab:
    - server (default: same origin);
    - access key and Unlock;
    - topic with "generate random" (20 characters, unguessable);
    - test;
    - default lead times including custom;
    - all-day reminder time;
    - "include titles" (off by default).
  - Debounced full-schedule sync on every change, an offline retry queue, and status text.
  - The task dialog shows an unlock hint while locked. ABOUT explains what is sent and stored, and where.
- [ ] **v1.8.3 — Deploy** ★ 🚩 CP-3 · tag `v1.8.3`
  - `deploy/`, written in the same style as Folio's deploy files:
    - Dockerfile on the official Node image;
    - compose snippet with a data volume;
    - `.env.example`;
    - README: setup, Cloudflare Tunnel route, ntfy subscription, updating, backups, and moving from the Oracle host.
  - The owner deploys at CP-3.

### v1.9 — Feedback (Folio unification last, per A2)

- [ ] **v1.9.0 — Feedback dialog** (O23)
  - The dialog and report builder from §5, ported in spirit from Folio's `feedback.js`: preview equals payload, Copy / Download fallback.
  - The last 5 uncaught errors are kept, with "Report this" on error toasts.
  - Unit tests for the builder and scrubber; e2e for the dialog.
- [ ] **v1.9.1 — Unify with Folio's feedback service** ★ (A2)
  - **Gate:** before starting, ask the owner whether Folio's refactor is finished and how its feedback service looks now.
  - Plan (to confirm then):
    - the MP server proxies `POST /api/feedback` to Folio's service on the homelab network, adding `app: "mp"` and the trusted client address. This keeps CSP same-origin and needs no CORS;
    - Folio's service accepts and stores `app`;
    - its review panel shows and filters by app.
  - Folio changes go on a branch in the Folio repo. Tests in both repos.

### v2.0.0 — Final review, test, release ★ 🚩 CP-4 · tag `v2.0.0`

- **Exhaustive review workflow** across correctness, data safety and migration (every fixture), coexistence with classic, security (XSS, CSP, server auth, privacy), accessibility, performance, offline/update, themes and Force Dark, mobile and touch, and keyboard.
  - Performance targets: 500 items render in under 200 ms; particles at the 10,000 cap.
  - Blockers get a 3-vote adversarial verification; findings loop until two rounds come back dry.
- **Full e2e matrix:** widths × themes × views × dialogs. A soak test of the reminder scheduler under a fake clock.
- **Docs:** README (2.0 features, development, deploy), ABOUT (user guide), CLAUDE.md (architecture), `version-readmes/2.0.md` (rewritten), decisions.md status.
- `VERSION` and `version.json` become `2.0.0`. CP-4, then tag `v2.0.0`.

## 8. Checkpoints

Each list is finalized at the time from the agents' "untestable" notes. These are the items expected now.

**CP-1 (v1.1.3), classic fixes on real data**
1. Export a backup from the live site.
2. Import your real export into the local build, or deploy 1.1 to the live site, and check that every task, icon and attachment appears.
3. On your real browser profile, which has pre-2026 data, the 1.1 What's new appears exactly once.
4. Use the site normally for a day. Anything odd?

**CP-2 (v1.3.3), the new UI with real data and devices**
1. Your real data appears correctly in the new UI (fields, order, icons, attachments).
2. `/v1/` still shows the same data.
3. Feel check: does it still feel like Master Procrastinator?
4. Drag reordering on your phone or tablet (real touch).
5. Particle smoothness on your own machines.

**CP-3 (v1.8.3), homelab and reminders**
1. Deploy with `deploy/README.md`. The site works from outside your network.
2. Unlock reminders with your key, subscribe your phone to your topic, and check that a test notification and a real reminder arrive at the right local time.
3. Chrome's Force Dark flag in your own Chrome: light themes fall back to dark, and Midnight looks unchanged.
4. Calendar drag on your phone.
5. Install the app on desktop and phone; load it offline (airplane mode).
6. Cloudflare doesn't cache `sw.js` or `version.json`: after a deploy, an open tab shows the update toast.

**CP-4 (v2.0.0 release candidate), final**
1. Feedback from both apps arrives in Folio's panel, labelled by app.
2. Everything new on the untestable lists from v1.9–v2.0.
3. Final sign-off on the feel. Then the tag `v2.0.0`.

## 9. Decisions the planner made (the owner may overrule any)

| # | Decision | Why |
|---|---|---|
| D1 | Classic and v2 share storage under the contract in §4 (additive schema, IndexedDB v1 forever, dismissed event = `completed`). | Both apps run on one origin; "open the old version" has to work on the same data. |
| D2 | Classic gets only data-safety, crash and cheap fixes (v1.1.2), then is frozen apart from compatibility patches. | Classic is the fallback, and the UI fixes come with the rebuild. |
| D3 | The first v2 load keeps a raw backup (`mp.backup.v1`), which can be restored from Settings › Data. | Public users; migration bugs must be recoverable. |
| D4 | No automatic cleanup of old orphan blobs; a manual "Clean up unused files" instead. | Automatic deletion of user files is the riskiest operation in the app. |
| D5 | Date-only items remind at a configurable all-day time (default 09:00). | "1 hour before" a date with no time otherwise means nothing. |
| D6 | "Autosave attachments" becomes "Include attachments in exports". | The old setting did nothing, while export size is a real choice. |
| D7 | Tags only at checkpoint releases and v2.0.0. | "Tag major commits only." |
| D8 | Search and sort in ⋯, with the toolbar Search button off by default. | The owner never uses them, but they stay reachable. |
| D9 | Feedback reaches Folio's service through a same-origin proxy on the MP server (confirmed at the v1.9.1 gate). | Strict CSP, no CORS, and one panel for both apps. |
| D10 | Fonts and libraries are vendored. | Offline/PWA and CSP `'self'`. |
| D11 | ES modules, no bundler. | No build step (owner constraint), with real modules for structure and unit tests. |
| D12 | An event needs a date. | A dateless event can't be placed on the calendar or dismissed meaningfully. |

## 10. Traceability

Every owner item, and the version that delivers it.

**Original list (O)**

| ID | Item | Version |
|---|---|---|
| O1 | Complete color theme system | v1.1.2 (classic editor fix), v1.6.0–v1.6.2 |
| O2 | `n` key double-trigger / typing "n" | v1.1.2, v1.3.2 |
| O3 | Export needs two clicks | v1.1.2, v1.3.2 |
| O4 | Description box scrollbar | v1.1.2, v1.3.2 |
| O5 | "New task here" between tasks | v1.4.1 |
| O6 | Tasks vs events | v1.4.0 |
| O7 | Optional due time | v1.4.0 |
| O8 | Multi-select move/delete/complete | v1.4.1 |
| O9 | Custom default icon/color | v1.4.2 |
| O10 | Saved icon tiles | v1.4.2 |
| O11 | Saved color tiles | v1.4.2 |
| O12 | x / y on the progress bar | v1.3.1 |
| O13 | Long descriptions widen the page | v1.1.2, v1.3.2 |
| O14 | Autoscroll while dragging | v1.3.2, v1.5.2 |
| O15 | Move to top / swap with | v1.4.1 |
| O16 | Date created, with a display setting | v1.4.0 |
| O17–O20 | App version, update check, reload prompt, What's new | v1.3.3 (semver), v1.7.0, v1.7.1 |
| O21 | Calendar view | v1.5.0–v1.5.3 |
| O22 | Select arrow styling | v1.3.1 |
| O23 | Feedback like Folio | v1.9.0, v1.9.1 |
| O24 | ntfy reminders | v1.4.0 (data), v1.8.1–v1.8.2 |
| O25 | Width calculation refactor | v1.3.1 |
| O26 | Search/sort moved somewhere inconspicuous | v1.4.1 |
| O27 | Keep the original feel | Every UI version (DoD 5), CP-2, CP-4 |

**README TODO (R)**

| ID | Item | Version |
|---|---|---|
| R1 | In-app notifications (custom push notification system) | v1.3.1 (toasts), v1.7.0 |
| R2 | Custom dialogs instead of `alert`/`confirm`/`prompt` | v1.3.1 |
| R3 | Auto-shorten links | v1.2.2 |
| R4 | Animation when checking off a task | v1.4.0 |
| R5 | Save/load/edit custom themes | v1.6.1 |
| R6 | Tell the user when the version check fails | v1.7.0 |
| R7 | Pomodoro timer | Out of scope (owner: "wayyy in the future") |
| R8 | Polls to users | Out of scope |

**Owner answers (A)**

| ID | Item | Version |
|---|---|---|
| A1 | Move hosting to the homelab | v1.8.0, v1.8.3, CP-3 |
| A2 | Unify feedback with Folio, late in the roadmap | v1.9.1 |
| A3 | Reminders gated by an access key; the server sends to ntfy.sh | v1.8.1, v1.8.2 |
| A4 | The overhaul ends at v2.0.0; outdated notes are rewritten | v2.0.0 |
| A5 | README / ABOUT split | Done (before this roadmap) |
| A6 | Other users: safe migrations, open the old version | §4, v1.3.0, v1.3.3 |
| A7 | Dismissable events in their own section | v1.4.0 |
| A8 | Multi-select without "add" | v1.4.1 |
| A9 | Calendar drag to reschedule | v1.5.2 |
| A10 | Playwright dev tests | v1.1.0 |
| A11 | Design: B, then F3 | v1.3.x, v1.5.3 |

**UI notes (U)**

| ID | Item | Version |
|---|---|---|
| U1 | Original particles; no negatives; editable max (10,000); default 5,000 | v1.3.1 |
| U2 | Month and week views, remembered | v1.5.0, v1.5.1 |
| U3 | Custom reminder lead time | v1.4.0, v1.8.2 |
| U4 | Solid buttons in presets | v1.3.1, v1.6.0 |
| U5 | Remove saved colors and icons | v1.4.2 |
| U6 | Force Dark resistance like Folio | v1.3.1 (basic), v1.6.2 |
| U7 | List \| Calendar under the progress strip | v1.3.1 |
| U8 | Ctrl+S exports everything | v1.3.2 |
| U9 | F3 Rail chosen | v1.3.1 (grid), v1.5.3 (rail) |
| U10 | Particle Amount is a drag bar; Max sets its bound | v1.3.1 |

**Approved suggestions (S)**

| ID | Item | Version |
|---|---|---|
| S1 | Persistent storage + usage readout | v1.2.3, v1.3.2 |
| S2 | Vendored libraries, offline PWA | v1.1.1, v1.7.1 |
| S3 | Undo toasts | v1.2.2, v1.3.1 |
| S4 | `completedAt`, "overdue N days" | v1.2.0, v1.4.0 |
| S5 | Dated exports, merge import | v1.2.3, v1.3.2 |
| S6 | Smaller images | v1.7.1 |
| S7 | Pointer drag with autoscroll | v1.3.2, v1.5.2 |

**Bugs (B)**

| ID | Bug | Version |
|---|---|---|
| B1 | Theme editor dead (nested form) | v1.1.2 |
| B2 | `[text](url)` links garbled | v1.1.2, v1.2.2 |
| B3 | Long URL widens the page | v1.1.2, v1.3.2 |
| B4 | Version-check crash for pre-2026 data | v1.1.2 |
| B5 | No-WebGL / CDN-offline crashes | v1.1.1 |
| B6 | Raw HTML in descriptions | v1.1.2, v1.2.2 |
| B7 | Unused autosave setting | v1.7.2 (D6) |
| B8 | Orphaned blobs | v1.1.2, v1.2.1, v1.7.2 |
| B9 | Attachment removal applies on Cancel; no icon removal | v1.3.2 |
| B10 | Double save; Enter saves with Cancel focused | v1.1.2, v1.3.2 |
| B11 | Settings Enter / reset / About close the dialog | v1.1.2 |
| B12 | 🌗 discards the theme; shadow not saved | v1.6.0, v1.6.1 |
| B13 | Duplicate copies `createdAt` | v1.1.2 |
| B14 | Particle count unbounded | v1.1.2, v1.3.1 |
| B15 | = O2 | |
| B16 | = O3 | |
| B17 | Absolute fetch paths | v1.1.2 |
| B18 | Every render re-reads every blob | v1.2.1 |
| B19 | **New:** a stale tab overwrites changes made in another tab (classic saves its in-memory list on focus and unload) | v1.1.2 |

## 11. Out of scope

Pomodoro timer (R7) and polls (R8). Syncing data across devices was never requested: each browser keeps its own data,
and export/import moves it.
