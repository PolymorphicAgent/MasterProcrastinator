# Roadmap to v2.0.0

The plan for every change in the 2.0 overhaul, from today's v1.0 to **v2.0.0**. It is organized by version
`v<major>.<minor>.<sub>`: each sub-version is one branch, reviewed and tested before it merges to `main`.

- **Inputs:** [decisions.md](decisions.md) (the owner's answers), the approved design
  [`proposals/ui-proposals-r2.html`](../proposals/ui-proposals-r2.html) variant **F3 · Rail** (with the slider change),
  the kickoff bug review, and the owner's long-standing TODO list. Item IDs (O1, B4, …) are defined in
  [§10 Traceability](#10-traceability).
- **Revision 2**, after the first Opus review (requirements, data, process and security lenses). Every finding and
  how it was resolved is in [roadmap-review.md](roadmap-review.md).
- **Status** lives in this file (the checkboxes in §7) and in one progress file per sub-version under
  [`docs/progress/`](progress/). An agent resuming work follows §2.5.
- **Who reads this:** the owner, and every agent working on the overhaul. Agents: follow §2 exactly.

Legend: ★ = high stakes, gets an Opus review (high effort) · 🚩 = checkpoint (the owner deploys and tests) ·
∥ = may run in parallel with the versions named.

---

## 1. Goals and constraints

1. Ship the F3 design with every approved feature and fix, keeping the original **feel**: typing + glitch title in
   Share Tech Mono, the three.js particle field, translucent rounded panels, the Midnight palette.
2. **Never lose user data.** The site is public and has users besides the owner. Every change to stored data comes
   with a backup, fixtures and tests. Classic and the new app share the same storage (§4) and must not corrupt each other.
3. **No build step, no runtime dependencies.** The shipped site is plain HTML, CSS and ES modules. Dev-only tooling
   (`package.json`, Playwright) is allowed and never served: the server serves an explicit allowlist (v1.1.5).
4. **`main` always works.** Every merge leaves a deployable site, but the owner deploys only checkpoint builds (§2.8).
   Agents commit only, never push.
5. Classic stays available at `/v1/` (A6), with a setting to open it.
6. **The site keeps its origin, `https://todo.polimorph.dev`, for good.** Browser storage belongs to the origin, so a
   new hostname, scheme or port would hide every user's data. Moving hosts means moving that hostname (§2.9).

## 2. How the work runs

### 2.1 Branches, commits, tags

- One branch per sub-version, named `v<maj>.<min>.<sub>-<slug>` (e.g. `v1.1.0-test-harness`), cut from `main`, in
  its own git worktree under `.claude/worktrees/`.
- The progress file with the brief is the **first** commit on the branch. Ticking §7, the progress Summary and the
  version stamp are the **last** (§2.4). The parent's `--no-ff` merge commit is the only commit made directly on `main`.
- Small, frequent commits. Each message ends with the agent's `Co-Authored-By` trailer.
- **Tags** (annotated, in the existing `vX.Y` format of `v1.0`) only on the public releases that change the hosting or
  the app generation: `v1.1` (homelab), `v1.3` (the new app), `v2.0` (D7). A tag is set only after the owner signs off
  the checkpoint, on the merge commit of that release's last version (checkpoint fixes included). Other checkpoints
  record their merge commit in the progress file.
- Never push. Never force-push or rewrite `main`.

### 2.2 Roles and models (owner's policy)

| Role | Model | Does |
|---|---|---|
| Parent | Opus (the orchestrating session) | Plans, writes briefs, quick-checks every diff at merge, does the look-and-feel review, merges, keeps this file current. Deep reviews are delegated (below). |
| Implementer | Sonnet | Builds one sub-version in its worktree, writes its tests and docs. |
| Reviewer / verifier / fixer / rechecker | Sonnet | Review dimensions, adversarial verification, fix loops. |
| ★ Reviewer | Opus, effort **high** (never higher) | A second, independent review of ★ versions. |
| Chores | Haiku | Menial work: fixture permutations, renames, table updates, image resizing scripts. |

### 2.3 Definition of Done (every sub-version)

1. The scope in §7 is implemented. Anything deferred is written into the progress file with a reason.
2. Tests cover the new behaviour (§6). `npm test` (unit, server, e2e) passes on the branch **after the current `main`
   has been merged into it**. No test is skipped without a written reason. A known bug is a `test.fail()` naming its B-id.
3. The console guard passes (§6).
4. The review passed (§2.4). Mandatory dimensions:
   - correctness and tests, for every version;
   - **data safety and classic coexistence**, for every version that reads or writes stored data;
   - **security**, for every version that handles untrusted input, network, the server or deploy files;
   - UI fidelity to F3, accessibility and feel, for UI versions.

   ★ versions add the Opus reviewer. Confirmed findings are fixed and rechecked; minors left open are listed.
5. UI versions: the parent's look-and-feel review against F3 at 1440 / 1024 / 390 px in Midnight and Soft Light (from
   v1.3.3, every preset is screenshotted too).
6. Docs updated:
   - `CLAUDE.md` when architecture or conventions change;
   - `ABOUT.md` when user-visible behaviour changes;
   - `README.md` for features, development, deploy and privacy;
   - the version notes (§2.7).
7. The progress file has its Summary, the rollback target (§2.9), and anything the agents could not test (it goes on
   the next checkpoint's list). §7 is ticked and, from v1.3.1, `npm run stamp` has run.

### 2.4 One sub-version, step by step

1. **Brief** (parent):
   - cut the branch and worktree;
   - write `docs/progress/vX.Y.Z.md` (format in [progress/README.md](progress/README.md)): the scope copied from §7, acceptance criteria, the files likely touched (and, for ∥ work, the files this branch owns), the review dimensions, ★ or not, and the rollback target;
   - commit it as the branch's first commit.
2. **Build** (Sonnet implementer): commits often, and adds a Log line to the progress file after each commit.
3. **Review** (one Workflow):
   - Sonnet reviewers take the brief's dimensions, and an adversarial Sonnet verifier checks each finding;
   - ★ versions add an Opus reviewer at high effort;
   - as soon as the workflow returns, the parent writes every finding to `docs/progress/vX.Y.Z.findings.md` with its status (open, confirmed, rejected, fixed + commit) and commits it.
4. **Fix** (Sonnet fixer and rechecker): the fixer works through confirmed findings; the rechecker re-runs every repro plus a regression sweep. At most two loops; after that the parent fixes, defers with a reason, or asks the owner.
5. **Finalize** (parent, on the branch):
   - merge `main` into the branch;
   - run the full `npm test`;
   - `npm run stamp`;
   - tick §7 and write the progress Summary;
   - commit.
6. **Merge** (parent):
   - quick check of the full diff;
   - the look-and-feel check for UI versions;
   - `git merge --no-ff`;
   - remove the worktree. Merged branches are kept.

### 2.5 Surviving usage limits

- The progress file is the source of truth for an interrupted run: what is done, what is next, the branch and
  worktree, and the workflow run ID if one is running.
- **Resume procedure** for a new parent session:
  1. Read the agent memory note, then run `git worktree list` and `git branch --list "v*" --no-merged main`.
  2. For each unmerged branch, read its `docs/progress/vX.Y.Z.md` and `.findings.md` and run `git log --oneline main..<branch>`.
  3. Continue at the step the Log names. A workflow run can be resumed (by run ID) only from the session that started
     it. Otherwise that step is run again, with the findings already recorded passed in as known so they are not reviewed twice.
- Implementers commit work in progress before long test runs.

### 2.6 Parallel work

- ∥ versions run in separate worktrees. Each brief lists the files its branch owns. A branch never edits a file that
  another open branch owns. It records the change it needs in its progress file, and the change is made after the owning branch merges.
- Every worktree's tests start their own server on their own port (§6). Ports are never shared.
- Merge order: of two ∥ versions, the one listed first in §7 merges first unless it is blocked. The other merges
  `main` into itself and re-runs the full suite before its own merge (DoD 2).

### 2.7 Versions shown to users

- **Classic:** `VERSION` keeps its shape `{major, minor, ver}` and becomes `1.1` at v1.1.6, with notes in
  `version-readmes/1.1.md`. The `/v1/` snapshot stays at 1.1.
- **New app:** `src/version.js` exports the semver of the last merged sub-version that changed shipped files.
  `version.json` mirrors it.
  - Both are written by `npm run stamp` (`tools/stamp.mjs`). From v1.7.1 it also writes the service worker's precache list and content hash.
  - A unit test fails if they disagree, or if the hash doesn't match the files.
- **What's new:**
  - Every minor from 1.3 on has `version-readmes/<major>.<minor>.md`. The first sub-version of that minor with user-visible changes creates it, and later sub-versions extend it.
  - A unit test checks that a notes file exists for every minor from 1.3 up to the current one.
  - The new app shows the notes for every minor between `mp.lastSeenVersion` and the current version.
  - `2.0.md` (an outdated draft today) is rewritten at v2.0.0.

### 2.8 Checkpoints and deploys 🚩

- **Deploy policy (D21):** `main` is always deployable, but the owner deploys only checkpoint builds. Between
  checkpoints, nothing new reaches users.
- At a checkpoint the parent stops starting work that the checkpoint can affect (each checkpoint in §8 names what may
  continue). From the progress files' "untestable" lists the parent compiles, for the owner:
  - the deploy steps;
  - a checklist of **only** what the agents could not test (real devices, real data, real deployments, subjective feel);
  - any decisions to confirm.

  Already-tested items never appear.
- Before deploying a checkpoint build, the owner exports a backup from the live site.
- Problems found at a checkpoint become a fix sub-version (the next free ID in that minor), which goes through the full
  recipe. The release tag, if any, is set after sign-off.

### 2.9 Release and rollback

1. **Forward compatibility:** every release reads and writes data written by the next release without loss.
   - Unknown fields are preserved at item, settings, theme and export level (§4).
   - `hw.schema` changes only for a non-additive change, and none is planned.
   - Tests load "future" fixtures (§6).

   So redeploying the previous release is always safe for data.
2. Each release's progress file records its **rollback target** (the previous checkpoint's merge commit or tag) and any special steps.
3. The runbook in `deploy/README.md`: a rollback is deploying the target commit.
   - From v1.7.1 the service worker needs care.
     - A target with an older `sw.js` installs like any update, because the bytes differ.
     - A target without `sw.js` is deployed together with `tools/sw-tombstone.js` served as `/sw.js` (v1.7.1), so the
       installed worker removes itself.
4. Users can undo a bad release's writes themselves from Settings › Data, using the daily backups (§4.9).
5. Before v1.3.8 the steps back to classic 1.1 at the root are written down, and an e2e test checks that classic 1.1
   renders and edits v2-written data correctly.
6. **Hosting:** the homelab serves the same origin.
   - A cutover changes only where the `todo.polimorph.dev` route points.
   - The old host stays ready until the new one is verified, so a rollback is switching the route back.
   - There is never a redirect to another hostname (§1.6).

## 3. Target architecture (v2)

```
index.html              entry: classic until v1.3.8, then the new app
next.html               the new app in preview mode (v1.3.1–v1.3.7); afterwards the server redirects it to /
src/
  boot/classic.js       plain script: if mp.classic = '1', go to /v1/ before anything else loads (v1.3.8)
  main.js               boot: storage mode → settings → theme → migrate → render → particles → service worker
  version.js            written by tools/stamp.mjs
  core/   adapters store schema migrate undo db blobs refs backups time markdown io themeschema storage ids bus
  ui/     shell header progress toolbar list card pointer-drag md-dom select-mode menus toasts dialogs
          dialog-task settings/* dialog-feedback calendar/{month,week} rail keyboard preview-banner
  theme/  presets engine editor shadow forcedark
  fx/     particles
  net/    updates reminders feedback
styles/   tokens.css base.css layout.css + one file per component group
vendor/   three/0.149.0/ · marked/15.0.12/ · fonts/{share-tech-mono,inter}/5.3.0/ (woff2 + OFL) · MANIFEST.json
img/      originals + resized logo and icons
v1/       classic snapshot, self-contained (index.html, js/, css/, img/, vendor/, ABOUT.md, version-readmes/)
sw.js · manifest.webmanifest · version.json
server/   mp-server.mjs + lib/ (headers allowlist paths mime static log addr limiter keys devices schedules
          scheduler ntfy feedback-proxy) — Node, no dependencies
deploy/   Dockerfile · docker-compose.mp.yml · .env.example · README.md   (.dockerignore sits at the repo root)
tests/    unit/ server/ e2e/ fixtures/ helpers/ harness/ (dev-only pages)
tools/    stamp.mjs · check-host.mjs · sw-tombstone.js
docs/     decisions.md roadmap.md roadmap-review.md progress/
```

**Modules**
- **ES modules** (`<script type="module">`) with no bundler. **Static imports only** (no `import()`), so a running page
  never mixes files from two releases (v1.7.1).
- Pure logic in `src/core/` has no DOM access. `localStorage` and IndexedDB reach it through adapters: the real ones,
  Map-backed fakes for unit tests, and the preview adapters (§4.10).

**Untrusted text**
- **User text never becomes HTML.**
  - `core/markdown.js` returns a token tree, not HTML. `ui/md-dom.js` builds it with `createElement` and `textContent`.
  - A link's `href` is set from a `URL` object that `new URL()` accepted with protocol `http:` or `https:`. Links get `rel="noopener noreferrer"`.
  - Toasts, menus, chips, dialogs and the rail take text, never HTML.
- `marked` renders only the project's own Markdown files (ABOUT, What's new), through the single Trusted Types policy `mp-md`.
- Source greps (unit tests):
  - only that renderer may use `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `document.write`;
  - `fetch` is called only with same-origin relative URLs;
  - there is no `alert()`, `confirm()` or `prompt()` in v2 (in-app dialogs and Undo toasts replace them).

**Policy and headers**
- **No inline scripts or event-handler attributes**, in v2 or in classic (classic's last one goes in v1.1.1). Styles may be inline.
- **Content-Security-Policy from v1.1.1.** It is defined once in `server/lib/headers.mjs` and sent by the dev server
  too, so every e2e test runs under the production policy.
  - Classic documents (the root until v1.3.8, and `/v1/`):
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`
  - New-app documents: the same, plus `worker-src 'self'; manifest-src 'self'; require-trusted-types-for 'script'; trusted-types mp-md`.
  - If a vendored library turns out to need an HTML sink, Trusted Types is dropped with a written reason, and the grep test stays.
- Other headers on every response:
  - `X-Content-Type-Options: nosniff`;
  - `Referrer-Policy: no-referrer`;
  - `Cross-Origin-Opener-Policy: same-origin`;
  - a `Permissions-Policy` that turns off camera, microphone, geolocation and similar.
- The server never sends `Clear-Site-Data` with `"storage"`, `"cookies"` or `"*"`, which would delete everyone's tasks.
  At most it sends `"cache"`.

## 4. Data model and the classic/v2 coexistence contract

Classic (at the root until v1.3.8, then at `/v1/`) and the new app run on the **same origin**, so they share
`localStorage` and IndexedDB. These rules keep both working on the same data. Formats marked **frozen** are read by
classic code that never changes after v1.3.0, so they can never change.

### 4.1 Storage

1. **`hw.tasks` stays the single item store:** a JSON array whose order is the manual order, with active and completed
   items mixed. v2 only **adds** fields; it never renames or removes them.
2. **IndexedDB stays `masterProcrastinator` version 1 with the single `files` store.** Raising the version would make
   classic's `open(…, 1)` fail with `VersionError`. Record kinds by id prefix:
   - `f_…` files: `{id, blob, name, type}`, **frozen**. v2 adds `addedAt` to records it writes.
   - `b_…` backups (v2 only, §4.9).

   Classic only gets, puts and deletes records by id; it never enumerates the store.
3. **New settings use new keys under `mp.*`** (§4.5). Classic keys (`hw.sort`, `hw.particles`, `hw.particlesCount`,
   `hw.particlesMax`, `hw.autosaveAttachments`, `noFirstVisit`, `lastLoadedVersion`) are read once to seed v2 and are
   never written by v2. Theme keys are shared (§4.7).

### 4.2 Item fields (in `hw.tasks`)

| Field | Type | Notes |
|---|---|---|
| `id` | `'t_…'` | Unchanged format. |
| `kind` | `'task' \| 'event'` | **New.** Missing means `'task'`. |
| `title`, `description`, `color` | string | Unchanged. |
| `iconId` | `'f_…' \| null` | Unchanged. |
| `attachments` | `[{id,name,type}]` | **Frozen** at exactly these three fields: classic rebuilds them in this shape on every save. |
| `due` | `'YYYY-MM-DD' \| ''` | Task due date, or event date (D12). Format unchanged. |
| `dueTime` | `'HH:MM' \| ''` | **New.** Task due time, or event start time. |
| `endTime` | `'HH:MM' \| ''` | **New.** Events only. |
| `location` | string | **New.** Events only. |
| `reminders` | `int[]` | **New.** Minutes before due or start, de-duplicated and sorted (24 h becomes the 1-day preset). |
| `completed` | bool | Task done, or event dismissed. Unchanged meaning for tasks. |
| `completedAt` | `ms \| null` | **New.** Set on completing, cleared on un-completing, by both apps (§4.3). |
| `createdAt` | `ms \| null` | Existing; missing on some old or imported items (shown as unknown). |
| `updatedAt` | `ms` | **New.** Set on every content change by both apps (§4.3). Missing means unknown. |

**Normalization.** v2 normalizes on every read. Nothing is rewritten until the item itself changes.
- A missing `kind` means `'task'`. Missing `dueTime`, `endTime`, `location` and `reminders` mean empty.
- `completedAt` is meaningful only when `completed` is true. A completed item without it shows "completed (date
  unknown)". v2 never stamps it with the current time on read.
- An event with an empty `due` (possible after a classic edit) shows as an **undated event** with a "set a date" note.
  It is never silently turned into a task.
- Unknown fields are kept exactly as they are. Keys named `__proto__`, `constructor` and `prototype` are dropped wherever
  data is parsed.
- v2 never stores extra attachment fields, and never uses the names `iconDataURL`, `iconName` or `iconType` outside exports.

### 4.3 Mutation stamps (both apps; classic from v1.1.2)

- Every **content change** sets `updatedAt = Date.now()`: an edit, completing or un-completing (drag between lists
  included), an icon change, or an attachment removal. Reordering is not a content change.
- Completing sets `completedAt = Date.now()`; un-completing sets it to `null`.
- A **duplicate** gets:
  - a fresh `id`, `createdAt` and `updatedAt`;
  - `completedAt` = now if it is completed, else `null`;
  - the original's `reminders`. Nothing server-side is copied.

### 4.4 Multi-tab safety (classic from v1.1.2, v2 from v1.2.1)

- **Read-modify-write.**
  - Every mutation re-reads `hw.tasks`, applies its change as a patch by id (insert, remove, update fields, move), and writes it back, all in one synchronous step.
  - Between v2 tabs it also holds the Web Lock `mp.tasks`.
  - Nothing writes `hw.tasks` except a mutation: no saves on render, focus, visibility change or unload.
- **Another tab wrote (a `storage` event).** The tab replaces its in-memory list with what is stored and keeps only
  UI drafts (an open dialog, a drag in progress). Classic waits while a dialog has unsaved input and applies the change
  when the dialog closes.
- **Saving a draft whose item another tab deleted:** v2 offers "Save as new" or "Discard". Classic asks whether to
  save it as a new task.
- **Old tabs.** A tab still running v1.0 (open since before the CP-1 deploy) can overwrite the list from memory.
  - v2 detects this: an item it knew loses fields that only v2 writes.
  - It then keeps a `foreign` backup of what it had (§4.9), re-reads, and shows "An older tab overwrote your tasks — Restore".
  - At least 14 days pass between the CP-1 deploy and the switch-over (v1.3.8), so such tabs are rare.
- Accepted remaining risk: two tabs mutating within the same few milliseconds.

### 4.5 Settings keys

| Key | Holds |
|---|---|
| `mp.settings` | view, calendar mode, show-created, default color and icon, particles `{on, count, max}`, last light and dark theme, sort and filter, toolbar search, include attachments. Unknown fields are kept. |
| `mp.tiles` | `{colors: [hex], icons: [fileId]}` |
| `mp.lastSeenVersion`, `mp.welcomed` | What's new and the one-time Welcome (v1.3.8). |
| `mp.classic` | `'1'` or absent: "Always open classic". **Frozen**. v2 sets it; classic's "Try the new version" clears it. |
| `mp.reminders` | `{enabled, includeTitles, defaults, allDayTime}` |
| `mp.reminders.device` | `{token, deviceId, topic}`. **Secret:** never exported, backed up or sent in feedback. |
| `mp.pendingDeletes`, `mp.protectedFiles`, `mp.cleanupCandidates` | File lifetime (§4.8). |
| `mp.preview.*` | Preview mode only (§4.10). |
| `hw.schema` | `'2'` once v2 has taken its pre-2.0 backup. A build that finds a higher value opens read-only with "Reload to update". |

**Seeding on the first v2 load:**
- Particles:
  - count = `hw.particlesCount` if it is an integer ≥ 0, else 5,000;
  - max = `hw.particlesMax` if set (classic 1.1), else the larger of 10,000 and count;
  - count is clamped to max;
  - on unless `hw.particles` is `'0'`.
- Sort: `hw.sort` (manual, dueAsc, dueDesc, title).
- `mp.lastSeenVersion`: see v1.3.8.

### 4.6 Events in classic

v2 stores a dismissed event as `completed: true`, so classic shows it under Completed. An event that is over but not
dismissed shows in classic as an overdue task. A classic edit that clears an event's date leaves an undated event (§4.2).

### 4.7 Themes

- `hw.mp_custom_themes_v1` and `hw.mp_active_theme_v1` are used by both apps. v2 adds fields to theme objects (shadow,
  extra variables), which classic ignores.
- **Every theme value is validated before it is applied**, on load and on import:
  - colors must parse as colors;
  - shadows must match a strict pattern;
  - no `url(` or `image-set(`;
  - at most 64 characters.

  Invalid values are skipped, never written back.
- v2 writes `hw.mp_active_theme_v1` only when the user picks a theme. An unknown or invalid active id shows Midnight
  without overwriting the key.

### 4.8 File lifetime

- **Holders.** A file record is in use if its id appears in `hw.tasks` (`iconId`, `attachments[].id`) or in
  `mp.protectedFiles`. That second key (**frozen**: a JSON array of ids) lists every id held by v2-only data:
  - saved icon tiles;
  - the default icon;
  - every backup.

  v2 recomputes it from that data, so every v2 tab computes the same list. It writes the list before the change that adds or removes a holder.
- **Deferred deletion.** Nothing is deleted at the moment of an action.
  - An action that stops using a file appends `{id, notBefore: now + 24 h}` to `mp.pendingDeletes` (**frozen** format).
  - Any tab of either app (classic from v1.1.2) processes due entries on load and every 20 minutes.
  - For each due entry it re-reads `hw.tasks` and `mp.protectedFiles`, deletes the record only if neither references it, and drops the entry either way.
  - If either key cannot be parsed, it deletes nothing.
- The 24 hours cover undo windows, other tabs and dialogs left open. Known limit: if a classic edit dialog stays open
  for more than a day while another tab deletes that task, saving brings the task back without its files.
- **Sharing.** Several items, tiles and the default icon may share one file (classic duplicates already do). There are no copies.
- **Old orphans** (files nothing references, left by v1.0) are removed only by the manual, two-phase cleanup (v1.7.2, D4).

### 4.9 Backups (v2)

- **Where.** Backups live in IndexedDB `files` as `{id: 'b_<kind>_<timestamp>', blob, name, type: 'application/json', kind, createdAt, size}`.
  The blob is JSON `{format: 'mp-backup', version: 1, kind, createdAt, app, keys: {<key>: <raw string>}}`. It holds
  every `hw.*` key, `noFirstVisit`, `lastLoadedVersion` and the `mp.*` keys, except:
  - `mp.reminders.device`;
  - `mp.preview.*`;
  - `mp.pendingDeletes`, `mp.protectedFiles` and `mp.cleanupCandidates`.
- **Kinds, and how many are kept:**

  | Kind | Taken | Kept |
  |---|---|---|
  | `pre2` | once, before v2 first writes anything | until the user deletes it |
  | `daily` | on the first v2 load of each day | the newest 3 |
  | `preimport` | before every import | the newest 3 |
  | `prerestore` | before every restore | the newest 3 |
  | `foreign` | when an older tab's overwrite is detected (§4.4) | the newest 3 |

- Backups hold their files (§4.8) until they are deleted or roll off.
- **No backup, no action.** If a backup cannot be written, the action that needed it does not run: no migration without
  `pre2`, no import without `preimport`, no restore without `prerestore`. The user is told why and offered "Export now".
- **Restore** (Settings › Data) is a Replace:
  - a `prerestore` backup first;
  - a confirmation with counts;
  - an Undo toast;
  - a list of the items whose files are missing.
- Settings › Data lists the backups with their date, item count and size, each with Restore, Export and Delete.

### 4.10 Preview mode (v1.3.1–v1.3.7)

Before the switch-over the new app runs at `/next.html` in preview mode, so nothing it does can touch real data.
- **The copy.** On first open, and on "Reset from real data", it copies the `hw.*` keys, `noFirstVisit` and
  `lastLoadedVersion` into `mp.preview.*` keys. It then runs the same first-load steps (v1.2.1) on the copy.
- **Keys.** It reads and writes only `mp.preview.*` keys.
- **Files.** It reads real file records (read-only), and writes and deletes only in a separate database, `mpPreview`
  (version 1, store `files`), which it checks first.
- **Banner:** "Preview: changes here don't affect your real tasks", with "Reset from real data" and "Open the real app".
- Files deleted later in the real app may show as missing in the preview.
- After the switch-over, preview data is left alone. If it exists, Settings › Data lists it with Export and Delete.

### 4.11 Write failures

- A failed `localStorage` write (quota) is fatal for that action:
  - v2 rolls the in-memory state back;
  - shows a persistent error with "Export now";
  - never reports success.
- Imports check the projected size before writing anything.
- Classic 1.1 shows an alert instead of failing silently (B20).

### 4.12 Frozen cross-app formats

| Key or record | Format | Read by | Written by |
|---|---|---|---|
| `hw.tasks` | item array (§4.2) | both | both, by read-modify-write |
| `attachments[]` | `{id,name,type}` | both | both |
| IndexedDB `f_…` | `{id, blob, name, type}` (+ `addedAt` from v2) | both | both |
| `mp.pendingDeletes` | `[{id, notBefore}]` | both | both |
| `mp.protectedFiles` | `[id]` | both | v2 |
| `mp.classic` | `'1'` or absent | both | v2 sets, classic clears |
| `hw.particlesMax` | integer string | classic (v2 once, to seed) | classic |
| `hw.mp_custom_themes_v1`, `hw.mp_active_theme_v1` | as today, plus v2 fields | both | both |

A unit test pins these formats. Changing one needs a §9 decision and a classic compatibility patch.

### 4.13 Export v2 and import

**Export:** `{format: "master-procrastinator", version: 2, app: "<semver>", exportedAt, tasks, tiles, defaults, themes, settings}`.
- Tiles have their icons inlined as dataURLs. Settings leave out secrets (`mp.reminders.device`).
- Files are inlined as in v1 exports (`iconDataURL`, `attachments[].dataURL`).
- With "Include attachments" off:
  - attachments become `{name, type, omitted: true}`, with no id;
  - the icon becomes `iconOmitted: true`, with no `iconId`.

  Both importers then drop the reference cleanly.
- Classic can import a v2 export, because it reads only `data.tasks` and ignores unknown keys.

**Import (v2)** accepts every export shape ever made (one fixture per shape, §6). File types outside the safe lists
(v1.1.3) are stored as `application/octet-stream`.
- **A preview comes before anything is written**, e.g. "12 new, 3 updated, 2 conflicts, 40 unchanged; tasks you deleted
  here come back if they're in the file". It also says whether tiles, themes and settings come along (a checkbox,
  off by default for settings).
- **Merge, by id:**
  - **Identical content** (every field except `updatedAt`; files compared by name, type and SHA-256): skipped.
  - **Different content, and the imported `updatedAt` is strictly newer:** the imported item wins.
  - **Different content, and the two `updatedAt` are equal or either is missing:** both are kept. The imported copy gets a new id and " (imported)" after its title, and is listed as a conflict.
  - **Ids missing locally** are inserted: active items after the last active item, completed items at the end.
- **Replace:** replaces the whole list.
- **For both:**
  - a `preimport` backup first;
  - files are written only for items that are inserted or win;
  - files no longer used go to deferred deletion (§4.8);
  - an Undo toast. Undoing a Replace restores the backup and warns that changes made since the import are discarded.
- **Size guard:** nothing is written, and the user is told why, if the new `hw.tasks` would pass about 4.5 MB or the
  files would pass the storage estimate.

## 5. Feature specifications that the mockup doesn't settle

- **Particles (U1, U10):** the original three.js field, ported faithfully: camera, spread, size, texture, additive
  blending, rotation, mouse parallax and repulsion, click ripples, hue cycling, elastic pullback, and each preset's
  particle colors.
  - Settings:
    - an on/off switch;
    - **Amount** is a drag bar from 0 to Max, styled like the opacity slider with its value bubble. Default 5,000;
    - **Max** is a number field, default 10,000, that sets the slider's upper bound. It accepts an integer ≥ 1; invalid input reverts. Lowering it below Amount clamps Amount;
    - "Reset to 5,000";
    - every value persists, seeded from classic as in §4.5.
  - Reduced motion draws a static field. Without WebGL, the controls are disabled with an explanation, and nothing throws.
- **Reminders (O24, A3, U3):**
  - Lead times: 1 day, 1 hour, or a custom number of minutes, hours or days. An item can have several; Notifications sets the defaults.
  - A date-only item counts as due at the **all-day reminder time** (a setting, default 09:00 local), so "1 day before" fires the day before at 09:00.
  - Completed and dismissed items have no reminders.
  - The client computes absolute fire times and sends its whole schedule, so a time-zone change is handled at the next sync.
  - Reminders are sent only by the site's own server: same origin, no server-URL field (D17). Details in v1.8.0–v1.8.2.
- **Theme toggle 🌗 (B12):** switches between the last-used light theme and the last-used dark theme, so a picked theme isn't lost.
- **Search, filter and sort (O26):** they live in the ⋯ menu.
  - Sort: manual (the default), due date ascending or descending, title.
  - Filter by text, plus a type filter (All, Tasks, Events) from v1.4.0.
  - A toolbar Search button can be switched on in Settings (off by default).
  - Drag reordering is disabled while a filter or a non-manual sort is active.
- **Week start:** Sunday, as in the mockup.
- **"Autosave attachments" (B7):** it never did anything. It becomes **"Include attachments in exports"** (default on).
- **Clear completed:** in Settings › Data, with a count and Undo.
- **Events (A7):**
  - An event leaves the active list when it is dismissed, or automatically once it is over: after its end time, else its start time, else the end of its date.
  - Dismissed and past events are listed under **"Past & dismissed events (n)"**.
  - A dismissed event that is not over yet can be restored.
- **Bulk actions (A8):** each has one Undo.
  - Complete: tasks only. Selected events are left alone, and the bar says so.
  - Move ▾: to the top or the bottom of Active.
  - Delete.
  - Set color: applies to every selected item.
- **Feedback (O23, A2):** the dialog builds the exact report it shows in its preview: kind, text, steps (problems
  only), optional email, and technical details only when ticked.
  - It uses Folio's report shape: the fields and limits of Folio's `validate()`, plus its honeypot `website`, `elapsed` and a 30-second cooldown.
  - The technical details are the build, browser, OS, viewport and the last 5 errors, scrubbed: quoted text over 20 characters, `blob:` and `data:` URLs and query strings are removed, and each message is capped at 500 characters.
  - Task data is never included.
- **Privacy promise (SEC-9).** From v1.7.0, ABOUT, README and the About tab carry this text (each version adjusts it as features arrive):

  > Your tasks stay in this browser. The app checks this site for updates. Two features are off until you turn them on,
  > and send data only when you use them: **reminders** (due times, titles only if you choose, and your ntfy topic;
  > stored on the reminder server and delivered through ntfy.sh, where anyone who knows the topic can read them) and
  > **feedback** (exactly what its preview shows). The site is served through Cloudflare, which carries this traffic.
  > The server keeps no access logs.

## 6. Testing strategy

| Layer | Tool | What |
|---|---|---|
| Unit | `node --test "tests/unit/**/*.test.js"` (Node 24, no dependencies) | `src/core` through adapters (Map-backed fakes for storage and IndexedDB), the server libs, the tools (stamp, vendor manifest), the frozen formats (§4.12) and the source greps (§3). |
| Server | `node --test "tests/server/**/*.test.js"` | Real HTTP on a free port, a fake ntfy upstream and a fake clock (`node:test` mock timers): static serving and headers, auth, limits, schedules, firing, persistence across restart. |
| E2E | `@playwright/test` pinned to **1.64.1** (it reuses the installed Chromium build 1248), against `mp-server --dev` | Every feature at 1440 / 1024 / 390 px under the production CSP. Fixtures seed `localStorage` and IndexedDB. |
| Special e2e | Playwright projects | **forcedark:** `channel: 'chromium'` with `--enable-features=WebContentsForceDark` and its variants. **nowebgl:** an init script nulls `getContext`. **touch:** `hasTouch` and CDP `Input.dispatchTouchEvent`. Also offline, reduced motion, and two pages in one context (multi-tab, classic + v2). |
| Harness | dev-only pages in `tests/harness/`, served only with `--dev` | Core modules on real IndexedDB and `localStorage` before the UI exists. |
| Characterization | Playwright against classic | Pins classic's behaviour at the root (v1.1.0) and at `/v1/` (v1.3.0). |

- `npm test` runs unit, server and e2e. The test scripts quote their globs, because `node --test tests/unit` treats a
  directory as a single file and npm runs scripts in `cmd.exe` on Windows.
- **Console guard** (`tests/helpers/guard.js`). A test fails on any of these:
  - a console error or page error;
  - from v1.1.1: a `securitypolicyviolation` event;
  - from v1.1.1: a request to another origin (in v1.1.0 only classic's CDN hosts are allowed).

  Allowed messages are listed in the guard, each with a reason. Today the only one is the GPU driver performance
  warning that headless Chromium prints for WebGL.
- **Fixtures** (`tests/fixtures/`, named `v1-*.json` and `v2-*.json`; `.gitignore` gets `!tests/fixtures/**`):
  - Classic data:
    - every legacy item shape (inline `iconDataURL` and `attachments[].dataURL`, missing `createdAt`, missing fields);
    - `noFirstVisit` without `lastLoadedVersion`, and the empty first visit;
    - long URLs; 300 tasks;
    - tasks sharing file ids (classic duplicates);
    - a legacy `hw.tasks` with inline data near the 5 MB quota.
  - Coexistence:
    - v2 items after classic edits (stale `updatedAt` and `completedAt`, events with an empty `due`);
    - custom themes with v2 fields, and with hostile values;
    - "future" data (unknown fields everywhere, `hw.schema` = `'3'`).
  - Hostile and edge input:
    - `__proto__` payloads;
    - HTML and SVG attachments and icons;
    - particle counts (negative, 20,000, text).
  - Exports: one file per historical export shape, taken from the git history of the export code.
- **Ports:** each run uses `MP_PORT` or a free port, with `reuseExistingServer: false`. A global setup checks that the
  server it reached serves this worktree.

## 7. Versions

### v1.1 — Foundations, classic 1.1 and the homelab

Classic gets its fixes and moves to the homelab. The live UI is unchanged apart from the fixes. The v1.2 core work may
run ∥ with v1.1.5–v1.1.6 (separate files).

- [ ] **v1.1.0 — Dev tooling, shared headers, characterization tests**
  - `package.json`:
    - private, `"type": "module"`, devDependency `@playwright/test@1.64.1` only, `package-lock.json` committed;
    - scripts `test`, `test:unit`, `test:server` and `test:e2e` (globs quoted, §6), plus `serve` (`node server/mp-server.mjs --dev`).
  - `server/mp-server.mjs`, dev grade:
    - static files from the repo root with safe path resolution, bound to 127.0.0.1;
    - `--port 0` picks a free port and prints it;
    - `--dev` adds an `X-MP-Root` header (a hash of the served directory) for the test setup.

    `server/lib/headers.mjs` holds the header set (§3); its CSP part is switched on in v1.1.1.
  - `playwright.config.js`:
    - projects desktop 1440, tablet 1024, mobile 390×844 with touch, forcedark, and nowebgl;
    - its `webServer` starts mp-server on `MP_PORT` or a free port, with `reuseExistingServer: false`;
    - a global setup checks `X-MP-Root` against the worktree.
  - `tests/helpers/`: the console guard and storage seeding for `localStorage` and IndexedDB. `tests/fixtures/` as in §6.
  - **Characterization e2e of classic:**
    - add, edit, duplicate, delete, complete, drag between lists, reorder, sort and filter, clear completed;
    - attachments and icons, the export → import round trip;
    - theme presets and custom themes, particles on/off and count;
    - reload persistence, first-visit About.

    It also pins exactly what classic does with fields it doesn't know: it keeps item fields; it rebuilds attachments
    as `{id,name,type}`; it deletes `iconDataURL`, `iconName` and `iconType` on save and import; it drops attachments
    that have neither a dataURL nor an id.
  - Known bugs are `test.fail()` with their B-id, so each fix turns its test green. The CDN hosts classic loads today
    (`cdn.jsdelivr.net`, `fonts.googleapis.com`, `fonts.gstatic.com`) are allowed in the guard until v1.1.1.
  - `CLAUDE.md`:
    - the Testing section;
    - pointers to this roadmap and to `docs/progress/`;
    - the conventions name F3 as the design reference and solid buttons in presets;
    - tags as in §2.1.
  - No app code changes.
- [ ] **v1.1.1 — Vendored libraries, robust startup, CSP for classic**
  - **Vendoring.** Files come from the npm registry, each tarball checked against the registry's `dist.integrity` (sha512):
    - `three@0.149.0` → `build/three.min.js`;
    - `marked@15.0.12` → `marked.min.js`, the version the live CDN URL serves today, so ABOUT renders the same;
    - `@fontsource/share-tech-mono@5.3.0` and `@fontsource/inter@5.3.0` (weights 400, 600, 800), with the subsets Google Fonts serves today, `unicode-range` rules, and their OFL texts.

    Paths are versioned (`vendor/<name>/<version>/…`).
  - `vendor/MANIFEST.json` records each file's package, version, tarball URL, license, sha256 and date. A unit test
    re-hashes every vendored file against it.
  - `index.html` loads only local files. The inline `onload` attribute becomes a listener in a script; it was the last inline handler.
  - **B5:** `particles.js` no longer throws when WebGL is unavailable (`renderer` is null), and the particle globals are
    defined before theme code reads them.
  - The dev server sends the classic CSP (§3). From here the guard fails on CSP violations and on any request to another origin.
  - E2E: no-WebGL loads without errors; with every external request blocked, the app loads fully, fonts included.
- [ ] **v1.1.2 — Classic multi-tab and data safety** ★
  - **B19:** classic follows §4.4.
    - Read-modify-write per mutation.
    - No saves on render (today `render()` saves), focus, visibility or unload.
    - `storage` events re-read, and wait while a dialog has unsaved input.
    - Saving an edit of a task deleted in another tab asks whether to save it as a new task.
  - Mutation stamps (§4.3): `updatedAt`, `completedAt`.
  - **B13:** a duplicate gets a fresh id, `createdAt` and `updatedAt` (§4.3). **B10:** Save is disabled while saving, so
    one click makes one task.
  - **B8:** deferred deletion (§4.8).
    - Today classic deletes files at once when a task is deleted or an attachment is removed (`js/app.js`), checking
      only its own in-memory list, which may be stale. Other actions never free their files at all (Clear completed,
      import, replacing an icon).
    - From 1.1, every action that stops using a file queues it in `mp.pendingDeletes`, and nothing deletes immediately.
      Those actions are deleting a task, removing an attachment, replacing an icon, Clear completed and import (overwrite).
    - Classic processes due entries on load and in its 20-minute task, checking `hw.tasks` and `mp.protectedFiles`.
    - No automatic cleanup of old orphans (D4).
  - **B20:** a failed save shows "Couldn't save: browser storage is full. Export your tasks now." instead of failing silently.
  - Other classic keys are written only when they change.
  - Unit tests pin the frozen formats (§4.12). E2E with two pages in one context:
    - a delete against a stale tab;
    - a reorder against an edit;
    - an edit against a delete;
    - waiting while a dialog is open;
    - no write on focus or unload;
    - deferred deletion honouring `mp.protectedFiles`.
- [ ] **v1.1.3 — Classic untrusted content** ★
  - **B6, B2:** links and escaping.
    - Descriptions are escaped before the mini-Markdown runs.
    - `[text](url)` and bare URLs become links only after `new URL()` accepts them with `http:` or `https:`.
    - Attributes are escaped, quotes included. Links get `rel="noopener noreferrer"`.
  - **B21:** files from imports can no longer run script on the site.
    - Attachments open in a new tab only for a safe list of types (PNG, JPEG, GIF, WebP, AVIF, PDF, plain text), through an object URL of that type.
    - Every other attachment downloads as `application/octet-stream` under its file name.
    - Icons of any other type (SVG included) are drawn off-screen into a canvas and shown as PNG. The stored file is unchanged.
  - Error messages in the About and notes dialogs are shown as text.
  - Tests:
    - an XSS corpus for the mini-Markdown (OWASP filter-evasion strings, entity-encoded schemes, `[a](b)` inside a bare URL);
    - e2e: an imported HTML attachment and an imported SVG icon, opened in a new page, run nothing (a window flag stays unset).
- [ ] **v1.1.4 — Classic crash, render and input fixes**
  - **B3, O4, O13:** long URLs wrap (`overflow-wrap: anywhere`, `min-width: 0`). The description textarea gets a thin styled scrollbar.
  - **B4:** a missing `lastLoadedVersion` no longer throws; pre-2026 users see the 1.1 notes once. **B17:** version notes
    are fetched by relative path.
  - **B1:** the nested theme-editor form becomes a `<div>`, so the editor works. **B11:** settings buttons get
    `type="button"`, and Enter in a settings field doesn't close the dialog.
  - **O2/B15:** `n` is ignored while typing in any field, with modifiers, on key repeat, during IME composition, and while any dialog is open.
  - **B14, as the owner specified:**
    - the count is an integer from 0 to Max;
    - a new **Max** field (`hw.particlesMax`) sets the upper bound. Its default is the larger of 10,000 and the stored count, so nobody's count is cut;
    - the default and Reset are 5,000;
    - lowering Max clamps the count.
  - **B7:** the dead "Autosave attachments" checkbox is removed (its stored key is left alone).
  - **O3/B16:** export is single-flight with a busy state: the button is disabled and shows "Exporting…" while files are
    encoded. One click gives one download, tested with large attachments too.
    - A timeboxed attempt to reproduce the double click on large fixtures is recorded in the progress file.
    - The real-data check goes to CP-1.
  - E2E for every item.
- [ ] **v1.1.5 — Production static server** ★ (∥ v1.1.2–v1.1.4; owns `server/` and `tests/server/`; merges after v1.1.4)
  - **An explicit allowlist** (`server/lib/allowlist.mjs`).
    - Today: `index.html`, `js/`, `css/`, `img/`, `vendor/`, `ABOUT.md` and `version-readmes/`.
    - Everything else is 404: `package.json`, `server/`, `deploy/`, `tests/`, `docs/`, `proposals/`, `.git/`,
      `node_modules/`, `latest.json`, dotfiles.
    - A version that adds served paths adds them to the allowlist, the Dockerfile and `.dockerignore` in the same
      commit; the agreement test from v1.1.6 enforces this. Those versions are v1.3.0 (`v1/`), v1.3.1 (`next.html`,
      `src/`, `styles/`, `version.json`) and v1.7.1 (`sw.js`, the manifest, the icons).
  - **Path resolution** is ported from Folio's `sitePath()` (`../Folio/server/feedback.js`):
    - decode inside `try`;
    - reject NUL, backslash, dot-segments and dotfiles;
    - resolve and check the prefix;
    - `realpath` and check again, so symlinks can't escape.
  - **A fixed MIME map:**
    - `.html`;
    - `.js` and `.mjs` as `text/javascript; charset=utf-8`;
    - `.css`;
    - `.md` as `text/markdown; charset=utf-8`;
    - `.json`, `.webmanifest`, `.woff2`, `.png`, `.jpg`, `.webp`, `.svg`, `.ico`.

    Anything else is `application/octet-stream`. `nosniff` goes on every response.
  - **Caching:** `no-cache` with ETag (so 304s) for everything except the versioned `vendor/` paths, which are immutable
    for a year. gzip for text types, with `Vary: Accept-Encoding`.
  - The headers come from `server/lib/headers.mjs`, with the CSP chosen per document (§3). `CSP_MODE=report-only` is an
    emergency switch (deploy README).
  - Only GET and HEAD; anything else gets 405. `/api/health` returns only `{ok:true}`.
  - `requestTimeout` 15 s, `headersTimeout` 10 s, `keepAliveTimeout` 5 s, as in Folio. `HOST` defaults to 127.0.0.1.
  - **Logging policy:** no access logs. Only a start line and errors, never URLs, addresses, keys or user data. Tested.
  - Server tests:
    - traversal (`/..%2f`, `%5c`, `%00`, `/.git/HEAD`, `/deploy/.env`, a symlink out of the root);
    - every private path is 404;
    - the Content-Type of every allowlisted file;
    - the exact CSP strings;
    - ETag/304, gzip/`Vary`, 405, and no request logging.
- [ ] **v1.1.6 — Deploy files and release 1.1** ★ 🚩 CP-1 · tag `v1.1`
  - **`deploy/Dockerfile`:**
    - on the official Node 24 image (slim), running as an unprivileged user;
    - it copies only `server/` and the allowlisted site paths, never `COPY . .`;
    - a `.dockerignore` at the repo root denies everything and lists the same paths;
    - a unit test checks that the Dockerfile, `.dockerignore` and the allowlist agree.
  - **`deploy/docker-compose.mp.yml`:**
    - the port is published only on the address cloudflared reaches, like Folio's tunnel target (e.g. `172.18.0.1:8385:8080`);
    - `user: "1000:1000"`;
    - a data volume (used from v1.8);
    - a restart policy.

    Plus `deploy/.env.example`. Inside the container the server listens on `HOST=0.0.0.0`; the compose port binding
    decides who can reach it.
  - **`deploy/README.md`**, in the style of Folio's:
    - setup and updating;
    - first, check the container on the LAN with `tools/check-host.mjs`;
    - **the cutover:** point the existing `todo.polimorph.dev` route at the homelab. Same hostname, same https origin;
      never a new hostname or a redirect. Keep the Oracle host serving until the new one is verified, then retire it;
    - **Cloudflare settings for this hostname:**
      - off: Rocket Loader, Email Address Obfuscation, automatic Web Analytics injection, Zaraz and any other HTML rewriting. Use a Configuration Rule scoped to `todo.polimorph.dev` if other sites on the zone need these settings;
      - a Cache Rule that bypasses the cache for HTML, `sw.js`, `version.json` and `/api/*`;
    - rollback (§2.9).
  - **`tools/check-host.mjs <url>`** checks:
    - Content-Types;
    - Cache-Control;
    - the CSP and the other headers;
    - that private paths are 404;
    - that the served `index.html` has the same scripts as the repo's, which catches Cloudflare injecting or rewriting scripts.
  - Release: `VERSION` 1.1, `version-readmes/1.1.md`, and `ABOUT.md` where behaviour changed.
  - Rollback target: the Oracle host (switch the route back).
  - Checkpoint CP-1 (§8).

### v1.2 — v2 core modules (no UI change)

Pure modules with injected adapters, unit-tested in Node. Real IndexedDB is tested through the dev-only harness pages.
∥ v1.1.5–v1.1.6.

- [ ] **v1.2.0 — IndexedDB, files, references, backups** ★
  - `core/db.js`:
    - `masterProcrastinator` version 1, store `files`, never upgraded;
    - get, put and delete by id; listing by prefix (`b_`) is for v2 only;
    - adds `addedAt` to the records it writes;
    - a preview adapter (§4.10).
  - `core/blobs.js`: an object-URL cache with release (**B18**: no re-reading every file on each render). Display URLs
    follow v1.1.3's safe lists, icon rasterizing included; downloads are always `application/octet-stream`.
  - `core/refs.js`: references from `hw.tasks`, `mp.tiles`, the default icon and backups. It writes `mp.protectedFiles` (§4.8).
  - Deferred deletion (§4.8): queue and process, on load and every 20 minutes, under the `mp.tasks` lock. It never
    deletes when the data can't be parsed.
  - `core/backups.js`: create, list, delete, and retention per kind (§4.9). Restore comes in v1.2.3.
  - Tests:
    - unit tests with Map-backed fakes, including classic's queue entries and a backup holding a file that a task dropped;
    - harness e2e on real IndexedDB, with classic processing a v2 queue.
- [ ] **v1.2.1 — Store, schema, migration, undo** ★
  - `core/schema.js`: normalization (§4.2), unknown-field preservation, dropping `__proto__`, `constructor` and `prototype`.
  - `core/store.js`:
    - adapters for `localStorage`, the Map fake and preview;
    - read-modify-write patches under the `mp.tasks` lock;
    - `storage` events replace state and keep drafts;
    - writes only on change;
    - write failures handled as in §4.11;
    - read-only when `hw.schema` is newer;
    - foreign-write detection (§4.4).
  - `core/migrate.js`, the first-load steps:
    1. take the `pre2` backup, and abort if it fails;
    2. move any inline dataURLs into IndexedDB, as classic does;
    3. set `hw.schema`.

    Nothing else is rewritten, since items are normalized on read. It is idempotent, and preview mode runs the same steps on its copy.
  - `core/undo.js`: undo as inverse patches through the store. It re-inserts at the recorded neighbour, restores only the
    fields the action changed, and moves items back.
  - `core/ids.js`, `core/bus.js`.
  - Unit tests on every fixture:
    - round trips (v1 → v2 → classic edit → v2);
    - future fixtures and `__proto__` payloads;
    - a quota failure and a foreign write;
    - undo after an intervening change;
    - two store instances on one fake storage: delete vs stale tab, reorder vs edit, edit vs delete.
- [ ] **v1.2.2 — Time and Markdown** (∥ v1.2.0–v1.2.1)
  - `core/time.js`:
    - local-date math;
    - "due today / tomorrow / in N days / overdue N days";
    - formatting;
    - week grids (Sunday start);
    - the all-day reminder time.
  - `core/markdown.js`:
    - a token tree (text, link, bold, italic, code, line break), never HTML;
    - links only `http(s)`, through `new URL()`;
    - **R3:** long links display as the hostname plus a shortened path, and the full URL stays for `href` and `title`;
    - a linear-time tokenizer: a 100 KB pathological input finishes in under 200 ms.
  - Tests: DST transitions, and v1.1.3's XSS corpus, extended.
- [ ] **v1.2.3 — Import, export, restore, storage** ★
  - `core/io.js`:
    - export v2 and import, exactly as in §4.13: preview, Merge, Replace, conflicts, backups, Undo, size guard, type normalization;
    - the dated file name `todo-list-YYYY-MM-DD.json`;
    - restore from a backup (§4.9).
  - `core/themeschema.js`: the theme value validators (§4.7), shared by the theme engine and theme import.
  - `core/storage.js`: `navigator.storage.persist()` and `estimate()` (S1).
  - Tests:
    - unit tests on every fixture and every Merge case, including both sides missing `updatedAt`;
    - the round trip classic export → v2 import → v2 export → classic import (e2e, with classic at the root).

### v1.3 — The new UI at parity, in preview, then the switch-over

The new app is built at `/next.html` in preview mode (§4.10) until it can do everything classic does (the parity
table in v1.3.8). The root stays classic until v1.3.8.

- [ ] **v1.3.0 — Classic snapshot** (∥ v1.2.x)
  - Copy classic (with the 1.1 fixes) to `v1/` with its own `vendor/`, `img/`, `ABOUT.md` and version notes. Paths
    become relative, and it is served with the classic CSP.
  - The characterization suite runs against `/v1/` as well as the root.
- [ ] **v1.3.1 — Preview harness and shell**
  - `next.html` in preview mode (§4.10), with its banner. The v2 CSP with Trusted Types applies from the first commit.
  - `src/version.js`, `version.json` and `tools/stamp.mjs` (`npm run stamp`), with the agreement test (§2.7).
  - Design tokens and base styles from F3 (Midnight and Soft Light here; every preset in v1.3.3), solid buttons, thin scrollbars.
  - Header: logo, the typing + glitch title with reserved width so nothing moves, "+ New" with an `N` hint, 🌗, settings.
  - Progress: the thin accent bar and the labelled strip with **x / y** (tasks only; O12).
  - Toolbar row (U7): Active (n) and ⋯ for now. List | Calendar, Select and + Event appear with their features (v1.5.0, v1.4.2, v1.4.0).
  - The F3 grid uses one width variable with `clamp()` (O25). The rail column stays `display: none` until v1.5.3, so
    the page is a single centred column until then.
  - The footer as the original, with shortcut hints.
  - Basic Force Dark protection: `<meta name="color-scheme">` and `:root { color-scheme }` follow the theme.
  - A fallback block, shown until the app boots (and in `<noscript>`), links to the real app.
  - Unit tests: the source greps (§3).
- [ ] **v1.3.2 — UI components**
  - The dialog (focus trap, Esc, focus return, inert background; R2).
  - Toasts with Undo (R1, S3).
  - Menus with keyboard navigation.
  - The custom `<select>`, with no default arrow and a hover state (O22).
  - An in-app confirm.

  All take text, never HTML.
- [ ] **v1.3.3 — Settings shell and themes**
  - **The Settings dialog** with tabs:
    - General;
    - Appearance;
    - Notifications ("needs a reminder server", until v1.8.2);
    - Data (v1.3.7);
    - About: ABOUT.md through `marked`, the version, links to classic.

    No button closes it by accident, and Enter in a field never closes it (B11).
  - `theme/presets.js`:
    - the app's 10 real presets with solid buttons (U4);
    - the mockup's contrast nudges, listed in ABOUT;
    - black button text where white fails 4.5:1;
    - each preset's particle colors.
  - `theme/engine.js`: applies the presets and the user's custom themes from `hw.mp_custom_themes_v1`, validated (§4.7).
    🌗 switches between the last-used light and dark themes (B12).
  - Appearance shows the preset and custom theme tiles. Editing and theme import/export say "coming in 1.6; until then,
    use the classic version" with a link to `/v1/` (D16).
  - E2E:
    - every preset;
    - a classic custom theme applies;
    - an unknown or invalid active theme shows Midnight and leaves the key unchanged.
- [ ] **v1.3.4 — Particles**
  - `fx/particles.js` per §5 (U1, U10), seeded as in §4.5.
    - Without WebGL the controls are disabled with an explanation, and nothing throws (B5).
    - Reduced motion shows a static field.
  - Appearance › Particles: on/off, the Amount drag bar with its value bubble, the Max field, and Reset to 5,000.
- [ ] **v1.3.5 — Cards, list, drag, sort and filter** ★
  - F1-style cards in F3:
    - title;
    - a safe Markdown description (`ui/md-dom.js`);
    - the due label, color and icon;
    - attachments, with display rules from `core/blobs.js`;
    - long URLs wrap (O13).
  - Complete, delete and duplicate, with Undo toasts; a duplicate follows §4.3 (B13). The Completed accordion.
  - `ui/pointer-drag.js`, one pointer-event drag engine for mouse and touch (O14, S7):
    - a click-versus-drag threshold and a drop line;
    - edge autoscroll;
    - Esc to cancel, and Undo.

    The calendar reuses it (v1.5.2). A reorder is a move patch.
  - ⋯: sort and filter (§5).
  - E2E with two tabs (v2 + v2, and v2 + classic): a delete against a stale tab, a reorder against an edit, an edit against a delete.
- [ ] **v1.3.6 — Task dialog and attachments** ★
  - Fields: title, date, description (thin scrollbar, O4), color, icon (with remove), and attachments, staged until Save (B9).
  - Saving (B10):
    - Save is guarded against double submit;
    - Enter never activates Cancel;
    - Ctrl+Enter saves.
  - Files follow v1.1.3's safe-type rules for previews and downloads. A draft whose task was deleted elsewhere offers
    "Save as new" or "Discard".
  - Keyboard (O2): `N` opens a new task, with the same guards as v1.1.4; Esc closes.
  - E2E:
    - every guard (typing, modifiers, repeat, IME, an open dialog);
    - double submit;
    - imported HTML and SVG files.
- [ ] **v1.3.7 — Data tab** ★ 🚩 CP-2a
  - **Export:**
    - Ctrl+S anywhere (U8);
    - single-flight with progress: one click, one download (O3);
    - "Include attachments" (default on).
  - **Import:** the preview, then Merge or Replace (§4.13).
  - **Clear completed**, with a count and Undo.
  - **Backups:** list, restore, export, delete (§4.9).
  - **Storage:** space used and quota; persistent-storage status and request (S1).
  - Checkpoint CP-2a (§8).
- [ ] **v1.3.8 — Switch-over** ★ 🚩 CP-2b · tag `v1.3`
  - **Preconditions:** CP-2a is signed off, and the CP-1 deploy has been live for at least 14 days (§4.4).
  - `index.html` becomes the new app in real mode. Classic leaves the root (it lives on in `v1/`), and the server
    redirects `/next.html` to `/`.
  - **Classic switch:**
    - `src/boot/classic.js` is a plain script loaded first: if `mp.classic` is `'1'`, it goes to `/v1/` before anything else loads;
    - About offers "Open classic version" and "Always open classic" (which sets `mp.classic`);
    - `/v1/` gets "Try the new version →", which clears `mp.classic` (a compatibility patch).
  - **First real load** (§4.9, v1.2.1): the `pre2` backup, then the migration. If the backup fails, the app opens
    read-only with Export and the classic link.
  - **Who sees what:**
    - A returning user (`noFirstVisit` set, or a non-empty `hw.tasks`) gets the "Welcome to the new look" dialog once
      (`mp.welcomed`), with the classic links. A missing `lastLoadedVersion` causes no error (B4).
    - A first-time visitor gets About once.
    - After either, `mp.lastSeenVersion` is set to the current version, and What's new (§2.7) works from then on.
  - The fallback block now links to `/v1/`.
  - **Parity (RT-1):** every classic capability has a new-app equivalent, each checked by e2e.

    | Classic 1.1 | New app at 1.3.8 |
    |---|---|
    | Add, edit, delete, duplicate, complete | The same, with Undo |
    | Due date, description, color, icon, attachments | The same; icons can be removed |
    | Drag to reorder | Pointer drag with autoscroll |
    | Drag between Active and Completed | The checkbox, with Undo |
    | Sort (manual, due ↑↓, title), filter by title | The ⋯ menu |
    | Clear completed | Settings › Data, with Undo |
    | Export; import (overwrite) | Ctrl+S or Data; import Merge or Replace |
    | 10 presets, custom themes, 🌗 | The same; 🌗 remembers your last light and dark themes |
    | Theme editor, theme import/export | In classic (`/v1/`) until 1.6; themes are shared (D16) |
    | Particles on/off and count | On/off, the Amount bar, Max |
    | About, What's new, first-visit About | The same |
    | Keys: `N`, Enter | `N`, Ctrl+Enter, Ctrl+S, Esc |

  - **Rollback (§2.9):** the steps back to 1.1 are recorded. An e2e test serves classic 1.1 (from the `v1.1` tag) at
    the root over v2-written data, and checks that it renders and edits correctly.
  - `version-readmes/1.3.md`. `ABOUT.md` rewritten for the new app.
  - E2E:
    - the first load from every fixture;
    - classic and the new app side by side (edit in one, see it in the other);
    - the always-classic redirect;
    - a failed module load shows the fallback;
    - screenshots compared with F3.
  - Checkpoint CP-2b (§8).

### v1.4 — Items and list tools

All four versions touch stored data, so their briefs name the data safety and classic coexistence dimension.

- [ ] **v1.4.0 — Tasks vs events, due times, reminder fields** ★
  - **Events (O6):**
    - a Task | Event toggle in the dialog, and + Event in the toolbar;
    - events have a required date, optional start and end times, and a location;
    - a date badge, the EVENT tag and the ◷ marker.
  - **Dismissing (A7, §5):** dismiss, the automatic move once an event is over, "Past & dismissed events (n)", and Restore.
    Events are left out of **x / y** and out of bulk Complete. Undated events are shown as in §4.2.
  - **Tasks:**
    - an optional due time (O7);
    - "overdue N days" and "completed Dec 2" (S4);
    - a small animation on completing (R4);
    - the "Show date created" setting (O16).
  - **Reminder lead times per item (U3):** 1 day, 1 hour, or a custom number + unit; several, de-duplicated. Stored
    only for now; the field says "sending starts in 1.8".
  - The type filter in ⋯ (All / Tasks / Events).
  - E2E with classic: an event edited, completed and date-cleared in classic.
- [ ] **v1.4.1 — Insert line, move, swap, card menu**
  - "+ New task here" between cards: on hover or focus, and always visible on touch devices (O5).
  - The card ⋯ menu: Move to top, Move to bottom, and Swap with… (O15), each with Undo.
- [ ] **v1.4.2 — Multi-select and bulk actions**
  - Select in the toolbar; click and shift-click.
  - The bulk bar (§5): Complete, Move ▾, Delete, Set color, each with one Undo.
  - Esc leaves select mode (O8, A8).
  - The toolbar Search setting (§5).
- [ ] **v1.4.3 — Saved tiles and defaults**
  - Saved color and icon tiles (O10, O11, U5):
    - apply, "save current", and remove with × or the keyboard, with Undo;
    - icon tiles reference files by id and count as holders in `mp.protectedFiles` (§4.8).
  - General: a default task color and a default icon (O9).

### v1.5 — Calendar and rail

∥ v1.6. v1.5 owns `src/main.js`, the shell and toolbar, `src/ui/calendar/`, `src/ui/rail.js` and their styles.

- [ ] **v1.5.0 — Month view**
  - List | Calendar appears in the toolbar and is remembered across reloads (O21, U2, U7).
  - The month grid (the week starts on Sunday), navigation and Today.
  - Colored chips ordered by time; completed and dismissed styling; notes for undated and overdue items.
  - On phones: dots with a 26 px hit area and a tap-a-day agenda.
- [ ] **v1.5.1 — Week view**
  - The 7-day strip from round-1 proposal C, with navigation. Month | Week is remembered (U2).
- [ ] **v1.5.2 — Drag to reschedule**
  - `ui/pointer-drag.js` on the calendar (A9, S7). The time is kept, and the move can be undone.
  - Keyboard alternative: "Move to date…" in the card menu.
- [ ] **v1.5.3 — F3 rail**
  - At 1200 px and wider (A11, U9):
    - Upcoming events (the next 7 days);
    - the mini week strip, whose days open Calendar › Week on that day.
  - Below 1200 px it folds into a collapsible block above the list.
  - The rail and the block are hidden in Calendar view.

### v1.6 — Theme editor and Force Dark

∥ v1.5. v1.6 owns `src/theme/`, `src/ui/settings/appearance.js` and `styles/tokens.css`.

- [ ] **v1.6.0 — Theme editor** (O1, R5)
  - All 11 variables, the particle color, the opacity slider, the shadow-direction picker (the math from
    `shadowPicker.js`) and the shadow color. The shadow is saved in the theme (B12).
  - Live preview; Save as custom (✦ tiles, deleted with Undo); Reset.
  - Theme import/export: reads v1 `mp-theme` files, validated (§4.7).
  - The "use classic" notes from v1.3.3 go.
- [ ] **v1.6.1 — Force Dark resistance** (U6)
  - The off-screen probe (`light-dark()` and `Canvas`), as in Folio's `src/look.js`. It re-checks on focus, on
    `visibilitychange` and when `prefers-color-scheme` changes.
  - If forcing is detected, the app falls back to the last dark theme and shows the Appearance note. Pre-inverted swatches.
  - The forcedark e2e project covers the flag's variants (inversion method, image behaviour).

### v1.7 — Updates, offline, storage tools

- [ ] **v1.7.0 — Update check** (O17–O20, R6)
  - `version.json` (replacing `latest.json`, which is deleted) is checked every 20 minutes and on focus.
  - "A new version is available — Reload".
  - About shows the last check. Repeated failures give one quiet toast.
  - The privacy promise (§5) goes into ABOUT, README and the About tab.
- [ ] **v1.7.1 — Offline and installable** ★ (S2, S6)
  - `manifest.webmanifest` with icons made from the logo.
  - **Smaller images (S6):** the 697 KB logo becomes 140 / 280 px versions, and the 206 KB favicon a small set.
  - **`sw.js`**, registered with `updateViaCache: 'none'`:
    - **Atomic precache.** The whole app (HTML, modules, styles, vendor, images) is precached into a cache named after
      the version and content hash (`npm run stamp`). Install fetches every file with `cache: 'reload'` and fails if
      any one is not ok, so a broken release never installs.
    - **What is served from where.**
      - Precached files are served only from the active cache.
      - `version.json`, `/api/` and `/v1/` always go to the network and are never cached.
      - Nothing is cached except same-origin GET responses that are `ok` and of type `basic`.
    - **Updates.**
      - A new worker waits until the Reload toast activates it (`skipWaiting`).
      - On `controllerchange` every tab reloads, told through a BroadcastChannel.
      - A tab with an open dialog shows "Update ready — reloads when you close this" instead, and reloads then.
      - Old caches are removed on activate.
      - Static imports only (§3), so a page never loads a module from another release.
  - **Kill switch:** `tools/sw-tombstone.js`, served as `/sw.js`, deletes the caches, unregisters itself and reloads its
    pages. The deploy README says when and how to use it. `"killSW": true` in `version.json` is a second switch, for
    when the app itself still runs.
  - E2E:
    - loading offline;
    - the update flow with two tabs, one with a dialog open;
    - a broken precache doesn't install;
    - the tombstone over a working worker leaves the pages uncontrolled, with their data intact.
  - The allowlist, the Dockerfile and `.dockerignore` gain `sw.js`, the manifest and the icons (v1.1.5).
- [ ] **v1.7.2 — Storage tools** ★ (D4, B7)
  - **"Clean up unused files"** works in two phases:
    1. A scan records the candidates with a timestamp in `mp.cleanupCandidates` and shows their count and size.
       Candidates are files that no holder references; files written by v2 count only once they are older than 48 hours.
    2. At least 24 hours later, on the user's confirmation, it re-reads every holder under the `mp.tasks` lock. It
       deletes only the candidates that are still unreferenced.

    It never deletes anything if any holder can't be read.
  - The Data tab also shows the files waiting for deferred deletion, and the preview copy if there is one.
  - E2E: a cleanup racing a slow classic import.

### v1.8 — Reminders

v1.8.0–v1.8.1 ∥ v1.4–v1.7; they own `server/` and `tests/server/`. The server ports Folio's proven pieces from
`../Folio/server/feedback.js` instead of reinventing them: `clientAddr()` and `who()`, `Limiter`, `eq()`,
`readBody()`, its timeouts and its `DATA_DIR` check.

- [ ] **v1.8.0 — Reminder server: keys, devices, limits** ★
  - **Access keys.** `node server/mp-server.mjs --new-key <label>` prints a new random key (32 bytes, base64url) once,
    plus the line `label:sha256` to add to `MP_KEYS`. The server refuses to start on a malformed entry.
  - **`POST /api/reminders/unlock {key, topic}`:**
    - compares the key's hash with each configured one in constant time;
    - on success it creates a device with a server-chosen `deviceId` and that topic, and returns a random 256-bit token;
    - the server stores only the token's hash, the key label, the deviceId, the topic and timestamps;
    - every failure gets the same answer.
  - **Auth.** Every other call sends `Authorization: Bearer <token>`, never in a URL or a cookie, so CSRF doesn't apply.
    - Removing a label from `MP_KEYS` revokes its devices at the next start.
    - `DELETE /api/reminders/device` forgets the calling device.
  - **Topic:** `^[A-Za-z0-9_-]{16,64}$`, one per device, changed with `PUT /api/reminders/topic`.
  - **Limits:**
    - unlock is limited to 10 tries per 10 minutes per client address, plus a global hourly cap (Folio's `tries`
      limiter), answering 429 with `Retry-After`;
    - at most 10 devices per key;
    - body caps of 4 KB for unlock and 256 KB for schedules.
  - **The client address** is the socket peer. `CLIENT_IP_HEADER` (`cf-connecting-ip`) is used only when the peer is in
    `TRUSTED_PROXY_CIDRS`. Compose publishes the port only to the tunnel (v1.1.6).
  - Logs: key labels and counts only.
  - Server tests:
    - the key tool;
    - token auth and revocation;
    - isolation between keys and between devices;
    - limits and 429s;
    - spoofed forwarding headers from an untrusted peer;
    - the body caps.
- [ ] **v1.8.1 — Reminder schedules and the ntfy scheduler** ★
  - **Schedules.**
    - `PUT /api/reminders/schedule {reminders: [{rid, fireAt, title?}]}` replaces the calling device's schedule.
    - At most 1,000 per device, `fireAt` within 400 days, titles at most 120 characters with control characters removed.
    - A global cap of 50,000 reminders.
    - `GET /api/reminders/status` returns the device's topic, count, last sync, sends today and last error.
  - **Sending.**
    - Through ntfy's JSON publish API: `POST NTFY_SERVER` (default `https://ntfy.sh`) with the body `{topic, title, message, click, tags}`.
    - User text goes only in the body. `NTFY_TOKEN` is supported.
    - The click URL is `PUBLIC_URL` from the config, never from the client.
    - One device's reminders due in the same minute become one message ("3 items are due"). Titles are included only if
      the device sent them; descriptions and locations never are.
  - **Budgets:**
    - 200 messages a day per key;
    - a global daily budget (`NTFY_DAILY_BUDGET`, default 200; set it below your ntfy tier's limit);
    - at least 10 s between messages to one topic.

    Messages over budget are dropped and counted in status.
  - **Late sends:** after downtime, reminders up to 6 h late go out marked "(late)", spaced out; older ones are dropped and counted.
  - **Failures:** an ntfy 4xx other than 429 is permanent: no retry, and it is recorded in status. A 429, a 5xx or a
    network error is retried with backoff, at most 5 tries.
  - **Expiry:** a device that hasn't synced for 30 days is deleted with its schedule. Fired and removed reminders are
    deleted, titles included.
  - `POST /api/reminders/test`: 3 per 10 minutes per key.
  - **State:** `DATA_DIR/reminders.json`, written atomically (a temp file, then rename) with mode 0600. `DATA_DIR`
    writability is checked at start, as in Folio.
  - Server tests with a fake clock and a fake ntfy:
    - firing and merging;
    - budgets and late sends;
    - permanent and transient failures;
    - titles with emoji, RTL text and CR/LF, and the 120-character cap;
    - expiry, and persistence across a restart.
- [ ] **v1.8.2 — Reminders in the app** (O24, U3; after v1.7.2 and v1.8.1)
  - **Notifications tab:**
    - the access key and Unlock. The key field is then cleared, and only the token is stored, in `mp.reminders.device`;
    - the topic, with Generate (16 random bytes from `crypto.getRandomValues`, base64url). Nothing is pre-filled.
      Hand-typed topics need 16 or more characters, and the tab says that anyone who knows the topic can read the reminders;
    - Test;
    - default lead times, custom included;
    - the all-day reminder time;
    - "Include titles" (off);
    - Pause (sends an empty schedule) and Forget this device.
  - **Sync:**
    - the device's full schedule after changes (debounced), on load, and daily. The daily sync is the heartbeat that
      keeps the device from expiring;
    - an offline retry queue;
    - status text from `/status`.
  - Turning on "Always open classic" while reminders are on asks: "Reminders update only while the new version is open.
    Pause them?"
  - The task dialog shows an unlock hint while reminders are locked.
  - **Secrets:** `mp.reminders.device` never appears in exports, backups or feedback (a unit test checks this).
  - The privacy promise (§5) is updated in ABOUT, README and the About tab. `/v1/ABOUT.md` gets one line pointing to
    it (a compatibility patch).
- [ ] **v1.8.3 — Release 1.8** 🚩 CP-3 (security review dimension)
  - Deploy README:
    - keys (`--new-key`);
    - the settings `MP_KEYS`, `NTFY_SERVER`, `NTFY_TOKEN`, `NTFY_DAILY_BUDGET`, `PUBLIC_URL`, `CLIENT_IP_HEADER` and `TRUSTED_PROXY_CIDRS`;
    - subscribing a phone in the ntfy app;
    - backing up `reminders.json` as sensitive data: it holds topics, titles and token hashes.

    `.env.example` is updated to match.
  - The version notes for 1.4–1.8 are complete.
  - Checkpoint CP-3 (§8).

### v1.9 — Feedback (Folio unification last, per A2)

- [ ] **v1.9.0 — Feedback dialog** (O23)
  - The dialog and the report from §5, ported in spirit from Folio's `feedback.js`. Its preview equals the payload, with
    Copy and Download as fallbacks.
  - The last 5 uncaught errors are kept (scrubbed), with "Report this" on error toasts.
  - The dialog's wording follows Folio's: only what the preview shows is sent.
  - Tests: unit tests for the builder and scrubber, with Folio's `validate()` test vectors; e2e for the dialog.
- [ ] **v1.9.1 — Unify with Folio's feedback service** ★ (A2)
  - **Gate:** the questions go out in the CP-3 message: is Folio's refactor done, where does its feedback service live
    now, and may agents branch the Folio repo? So the answer is in hand when v1.9.1 starts.
  - **If Folio is ready**, the MP server proxies `POST /api/feedback` to Folio's service on the homelab network.
    - It runs Folio's `validate()` (shared test vectors), and forwards only the re-serialized allowed fields, plus
      `app: "mp"` and the client address from `who()` in its own header.
    - It strips incoming forwarding headers, cookies and `Authorization`, caps the body at 64 KB, and has its own
      limiter and an 8 s timeout.
    - Folio's service accepts and stores `app`, and trusts the address header only from the MP container's address.
      Its review panel shows reports by app and filters them.
    - Folio changes go on a branch in the Folio repo, with tests in both repos.
  - **If Folio is not ready**, the owner chooses: v2.0.0 waits, or it ships with MP's own minimal `POST /api/feedback`
    (Folio's payload and validation, stored in `DATA_DIR`, an optional ntfy alert to the owner) and the unification
    moves to 2.0.x.

### v2.0.0 — Final review, test, release ★ 🚩 CP-4 · tag `v2.0`

- Work happens on the branch `v2.0.0-rc`. Every fix is its own branch, merged into the rc after review. The rc merges
  to `main` after CP-4.
- **The review workflow**, by dimension:
  - correctness;
  - data safety and migration (every fixture);
  - coexistence with classic;
  - security: XSS, CSP and Trusted Types, server auth and limits, the privacy promise against actual behaviour;
  - accessibility;
  - performance;
  - offline and updates;
  - themes and Force Dark;
  - mobile and touch;
  - keyboard.

  Each dimension gets Sonnet reviewers and one Opus reviewer at high effort. Every blocker and major gets a 3-vote
  adversarial verification on Sonnet. At most 4 rounds; whatever is left after that, the parent takes to the owner.
  - Performance targets: 500 items render in under 200 ms; particles run at 10,000.
- **The full e2e matrix:** widths × themes × views × dialogs, plus a soak test of the scheduler under a fake clock.
- **Docs:**
  - README: the 2.0 features, development, deploy, privacy;
  - ABOUT: the user guide;
  - CLAUDE.md: the architecture;
  - `version-readmes/2.0.md`, rewritten;
  - the status in decisions.md.
- `npm run stamp` → 2.0.0. Then CP-4, then the tag `v2.0`.

## 8. Checkpoints

Each list is finalized at the time from the agents' untestable notes. These are the items expected now. The agents'
tests (fixtures, emulated touch, headless browsers, a fake ntfy) stand in for everything that isn't listed.

**CP-1 (after v1.1.6): homelab hosting and classic 1.1.** Test at the LAN address first, then https://todo.polimorph.dev.
While waiting, v1.2.x and v1.3.0 may continue.
1. Export a backup from the live site.
2. Deploy on the homelab with `deploy/README.md`, and run `node tools/check-host.mjs <LAN address>`. Then switch the
   `todo.polimorph.dev` route to the homelab (same hostname) and run check-host against the live site.
3. On your real profile after the cutover, all your tasks, icons and attachments are there.
4. Export your real data once: one click gives one file.
5. In DevTools on the live site, the console shows no CSP errors (Cloudflare can inject scripts).
6. Use the site normally for a few days, then retire the Oracle host.

Decisions to confirm (§9): D2, D7, D14, D16 and D19.

**CP-2a (after v1.3.7): the new app in preview.** Test at https://todo.polimorph.dev/next.html. The root stays classic.
While waiting, v1.8.0–v1.8.1 may continue.
1. Deploy `main`, then run check-host.
2. On your real profile, open `/next.html`. Your data (a copy) looks right: fields, order, icons, attachments, your
   theme (preset or custom) and your particle settings.
3. Feel check at your usual window sizes: does it still feel like Master Procrastinator?
4. Drag reordering on your phone or tablet (real touch).
5. Particle smoothness on your own machines.

**CP-2b (after v1.3.8): the switch-over.** Only once the CP-1 deploy has been live for 14 days. While waiting,
v1.8.0–v1.8.1 may continue.
1. Export a backup, deploy, and run check-host.
2. On each device you use (each browser keeps its own storage), open the site once. Your data is there and looks as it
   did in the preview.

Then the tag `v1.3`.

**CP-3 (after v1.8.3): reminders and offline.** While waiting, v1.9.0 may continue.
1. Generate your key(s) with `--new-key`, set the environment, deploy, and run check-host.
2. Unlock reminders on your phone and your computer, and subscribe to your topic in the ntfy app. The test
   notification and a real reminder both arrive, at the right local time.
3. Install the app on your computer and your phone, and open it in airplane mode.
4. Calendar drag on your phone.
5. Answer the v1.9.1 gate questions: is Folio's refactor done, where does its feedback service live now, and may agents
   create a branch in the Folio repo?

**CP-4 (v2.0.0-rc): final.**
1. With 1.8.3 open in a tab, deploy the rc and run check-host. Within 20 minutes the open tab shows the update toast,
   and Reload brings up the new version (this exercises real Cloudflare caching).
2. Feedback from Master Procrastinator arrives in Folio's panel labelled as MP, or in MP's own store, per the v1.9.1 decision.
3. Everything new on the untestable lists from v1.9–v2.0.
4. Final sign-off on the feel. Then the tag `v2.0`.

## 9. Decisions the planner made (the owner may overrule any)

| # | Decision | Why |
|---|---|---|
| D1 | Classic and the new app share storage under the contract in §4. | Both run on one origin, and "open the old version" has to work on the same data. |
| D2 | Classic gets the data-safety, security, crash and cheap fixes (v1.1.2–v1.1.4), then is frozen apart from compatibility patches. B9 (staged attachment removal) and B12 (🌗 memory, saved shadow) are fixed only in the new app. | Classic is the fallback. Those two need UI that the rebuild brings. |
| D3 | Backups live in IndexedDB (§4.9), can be restored from Settings › Data, and keep their files until deleted. | Public users: migration bugs, bad releases and mistakes must be recoverable, files included. |
| D4 | Old orphan files are never deleted automatically. A manual, two-phase "Clean up unused files" handles them. | Automatic deletion of user files is the riskiest operation in the app. |
| D5 | Date-only items remind at a configurable all-day time (default 09:00). | Otherwise "1 hour before" a date with no time means nothing. |
| D6 | "Autosave attachments" becomes "Include attachments in exports". Classic's dead checkbox is removed. | The old setting did nothing, while export size is a real choice. |
| D7 | Interpretation of "tag major commits only": tags only on the public releases that change the hosting or the app generation (`v1.1`, `v1.3`, `v2.0`), in the existing `vX.Y` format. Owner to confirm at CP-1. | Fewer tags than releases; each one is a rollback anchor. |
| D8 | Search and sort live in ⋯, with the toolbar Search button off by default. | The owner never uses them, but they stay reachable. |
| D9 | Feedback reaches Folio's service through a same-origin proxy on the MP server, confirmed at the v1.9.1 gate. | Strict CSP, no CORS, one panel for both apps. |
| D10 | Fonts and libraries are vendored, pinned to what the live site loads today (three.js 0.149.0, marked 15.0.12, the fonts from Fontsource 5.3.0). | Offline/PWA, a CSP of `'self'`, and the same rendering as today. |
| D11 | ES modules, no bundler, static imports only. | No build step (an owner constraint), real modules for structure and tests, and no mixed releases in one page. |
| D12 | An event needs a date. An event whose date was cleared in classic shows as an undated event until it gets one. | A dateless event can't be placed on the calendar or dismissed meaningfully. |
| D13 | B19, B20 and B21 are new bugs found while planning. They are fixed in v1.1.2 and v1.1.3, although they weren't on the approved list. | The owner asked for new bugs to be brought up and planned. B19 and B21 can lose data or run foreign script. |
| D14 | Hosting moves first (CP-1), before any new-app code reaches users. | Headers, caching and the CSP must be under our control before ES modules and a service worker ship. |
| D15 | The new app is tested on the real origin in a sandbox (a copy of the data) before the switch-over (CP-2a). | Only the real origin has the owner's real profile, and the sandbox can't harm it. |
| D16 | The switch-over (v1.3.8) happens at parity. Until v1.6, themes are edited and imported in classic (`/v1/`), which shares them. | Users lose nothing at the switch, and the full editor stays one version. |
| D17 | Reminders only talk to the site's own server, so there is no server-URL field. Anyone who wants their own reminder server deploys their own copy of the site. | It keeps `connect-src 'self'`, needs no CORS, and can't be abused to send someone's key elsewhere. |
| D18 | The browser keeps a per-device token, never the access key. | Tokens can be revoked per device, and the key never sits in storage. |
| D19 | Every file deletion is deferred by 24 hours and re-checked by whichever tab processes it. | It covers undo windows, other tabs and open dialogs in both apps with one simple rule. |
| D20 | Trusted Types on new-app pages. | The browser itself then enforces "never raw HTML". |
| D21 | The owner deploys only checkpoint builds. | Every public change is one the owner has tested. |

## 10. Traceability

Every owner item, and the version that delivers it.

**Original list (O)**

| ID | Item | Version |
|---|---|---|
| O1 | Complete color theme system | v1.1.4 (classic editor fix), v1.3.3, v1.6.0, v1.6.1 |
| O2 | `n` key double-trigger / typing "n" | v1.1.4, v1.3.6 |
| O3 | Export needs two clicks | v1.1.4, v1.3.7, CP-1 |
| O4 | Description box scrollbar | v1.1.4, v1.3.6 |
| O5 | "New task here" between tasks | v1.4.1 |
| O6 | Tasks vs events | v1.4.0 |
| O7 | Optional due time | v1.4.0 |
| O8 | Multi-select move/delete/complete | v1.4.2 |
| O9 | Custom default icon/color | v1.4.3 |
| O10 | Saved icon tiles | v1.4.3 |
| O11 | Saved color tiles | v1.4.3 |
| O12 | x / y on the progress bar | v1.3.1 |
| O13 | Long descriptions widen the page | v1.1.4, v1.3.5 |
| O14 | Autoscroll while dragging | v1.3.5, v1.5.2 |
| O15 | Move to top / swap with | v1.4.1 |
| O16 | Date created, with a display setting | v1.4.0 |
| O17–O20 | App version, update check, reload prompt, What's new | v1.3.1 (semver), v1.3.8 (What's new), v1.7.0, v1.7.1 |
| O21 | Calendar view | v1.5.0–v1.5.3 |
| O22 | Select arrow styling | v1.3.2 |
| O23 | Feedback like Folio | v1.9.0, v1.9.1 |
| O24 | ntfy reminders | v1.4.0 (data), v1.8.0–v1.8.2 |
| O25 | Width calculation refactor | v1.3.1 |
| O26 | Search/sort moved somewhere inconspicuous | v1.3.5, v1.4.0 (type filter), v1.4.2 (toolbar setting) |
| O27 | Keep the original feel | Every UI version (DoD 5), CP-2a, CP-4 |

**README TODO (R)**

| ID | Item | Version |
|---|---|---|
| R1 | In-app notifications (custom push notification system) | v1.3.2 (toasts), v1.7.0 |
| R2 | Custom dialogs instead of `alert`/`confirm`/`prompt` | v1.3.2 |
| R3 | Auto-shorten links | v1.2.2 |
| R4 | Animation when checking off a task | v1.4.0 |
| R5 | Save/load/edit custom themes | v1.3.3 (apply), v1.6.0 (edit, import, export) |
| R6 | Tell the user when the version check fails | v1.7.0 |
| R7 | Pomodoro timer | Out of scope (owner: "wayyy in the future") |
| R8 | Polls to users | Out of scope |

**Owner answers (A)**

| ID | Item | Version |
|---|---|---|
| A1 | Move hosting to the homelab | v1.1.5, v1.1.6, CP-1 |
| A2 | Unify feedback with Folio, late in the roadmap | v1.9.1 |
| A3 | Reminders gated by an access key; the server sends to ntfy.sh | v1.8.0–v1.8.2 |
| A4 | The overhaul ends at v2.0.0; outdated notes are rewritten | v2.0.0 |
| A5 | README / ABOUT split | Done (before this roadmap) |
| A6 | Other users: safe migrations, open the old version | §4, §2.9, v1.3.0, v1.3.8 |
| A7 | Dismissable events in their own section | v1.4.0 |
| A8 | Multi-select without "add" | v1.4.2 |
| A9 | Calendar drag to reschedule | v1.5.2 |
| A10 | Playwright dev tests | v1.1.0 |
| A11 | Design: B, then F3 | v1.3.x, v1.5.3 |

**UI notes (U)**

| ID | Item | Version |
|---|---|---|
| U1 | Original particles; no negatives; editable max (10,000); default 5,000 | v1.1.4 (classic), v1.3.4 |
| U2 | Month and week views, remembered | v1.5.0, v1.5.1 |
| U3 | Custom reminder lead time | v1.4.0, v1.8.2 |
| U4 | Solid buttons in presets | v1.3.3 |
| U5 | Remove saved colors and icons | v1.4.3 |
| U6 | Force Dark resistance like Folio | v1.3.1 (basic), v1.6.1 |
| U7 | List \| Calendar under the progress strip | v1.3.1 (row), v1.5.0 (the switch) |
| U8 | Ctrl+S exports everything | v1.3.7 |
| U9 | F3 Rail chosen | v1.3.1 (grid), v1.5.3 (rail) |
| U10 | Particle Amount is a drag bar; Max sets its bound | v1.3.4 |

**Approved suggestions (S)**

| ID | Item | Version |
|---|---|---|
| S1 | Persistent storage + usage readout | v1.2.3, v1.3.7 |
| S2 | Vendored libraries, offline PWA | v1.1.1, v1.7.1 |
| S3 | Undo toasts | v1.2.1 (undo), v1.3.2 (toasts) |
| S4 | `completedAt`, "overdue N days" | v1.1.2 (classic stamps), v1.2.1, v1.4.0 |
| S5 | Dated exports, merge import | v1.2.3, v1.3.7 |
| S6 | Smaller images | v1.7.1 |
| S7 | Pointer drag with autoscroll | v1.3.5, v1.5.2 |

**Bugs (B)**

| ID | Bug | Version |
|---|---|---|
| B1 | Theme editor dead (nested form) | v1.1.4, v1.6.0 |
| B2 | `[text](url)` links garbled | v1.1.3, v1.2.2 |
| B3 | Long URL widens the page | v1.1.4, v1.3.5 |
| B4 | Version-check crash for pre-2026 data | v1.1.4, v1.3.8 |
| B5 | No-WebGL / CDN-offline crashes | v1.1.1, v1.3.4 |
| B6 | Raw HTML in descriptions | v1.1.3, v1.2.2 |
| B7 | Unused autosave setting | v1.1.4 (classic checkbox removed), v1.3.7, v1.7.2 (D6) |
| B8 | Orphaned blobs | v1.1.2, v1.2.0, v1.7.2 |
| B9 | Attachment removal applies on Cancel; no icon removal | v1.3.6 (D2) |
| B10 | Double save; Enter saves with Cancel focused | v1.1.2, v1.3.6 |
| B11 | Settings Enter / reset / About close the dialog | v1.1.4, v1.3.3 |
| B12 | 🌗 discards the theme; shadow not saved | v1.3.3, v1.6.0 (D2) |
| B13 | Duplicate copies `createdAt` | v1.1.2, v1.3.5 |
| B14 | Particle count unbounded | v1.1.4, v1.3.4 |
| B15 | = O2 | |
| B16 | = O3 | |
| B17 | Absolute fetch paths | v1.1.4 |
| B18 | Every render re-reads every blob | v1.2.0 |
| B19 | **New:** a stale tab overwrites changes made in another tab (classic saves its in-memory list on render, focus and unload) | v1.1.2, v1.2.1 |
| B20 | **New:** a failed save (storage full) is silently ignored | v1.1.2, v1.2.1 |
| B21 | **New:** an imported HTML or SVG file, opened from its pill or icon, runs script on the site | v1.1.3, v1.2.0, v1.3.6 |

## 11. Out of scope

- Pomodoro timer (R7) and polls (R8).
- Syncing data across devices was never requested. Each browser keeps its own data, and export/import moves it.
- Changing the hostname. It would need its own plan, with an export prompt on the old origin before any move (§1.6).
