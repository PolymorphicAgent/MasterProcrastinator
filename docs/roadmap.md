# Roadmap to v2.0.0

The plan for every change in the 2.0 overhaul, from today's classic 1.0 to **v2.0.0**. It is organized by version
`v<major>.<minor>.<sub>`: each sub-version is one branch, reviewed and tested before it merges to `main`.

- **Inputs:**
  - [decisions.md](decisions.md), the owner's answers;
  - the approved design [`proposals/ui-proposals-r2.html`](../proposals/ui-proposals-r2.html), variant **F3 · Rail** (with the slider change);
  - the kickoff bug review;
  - the owner's long-standing TODO list.

  Item IDs (O1, B4, …) are defined in [§10 Traceability](#10-traceability).
- **Revision 12**, after eleven rounds of Opus review (requirements, data, process and security lenses). Every finding
  and how it was resolved is in [roadmap-review.md](roadmap-review.md).
- **Classic 1.0** means the code the live site serves today: commit `8a5ced6` (checked on 2026-12-04 against the live
  files, §6). The `v1.0` tag is an older commit (2025-12-03) and is used only as a source of legacy data shapes.
- **Status** lives in this file (the checkboxes in §7), in one progress file per sub-version under
  [`docs/progress/`](progress/), and in the checkpoint log `docs/progress/checkpoints.md`. An agent resuming work follows §2.5.
- **Who reads this:** the owner, and every agent working on the overhaul. Agents: follow §2 exactly.

Legend: ★ = high stakes, gets an Opus review (high effort) · 🚩 = checkpoint (the owner deploys and tests) ·
∥ = may be built in parallel with the versions named (merges still happen in order, §2.6).

---

## 1. Goals and constraints

1. Ship the F3 design with every approved feature and fix, keeping the original **feel**: typing + glitch title in
   Share Tech Mono, the three.js particle field, translucent rounded panels, the Midnight palette.
2. **Never lose user data.** The site is public and has users besides the owner. Every change to stored data comes
   with a backup, fixtures and tests. Classic and the new app share the same storage (§4) and must not corrupt each other.
3. **No build step, no runtime dependencies.** The shipped site is plain HTML, CSS and ES modules. Dev-only tooling
   (`package.json`, Playwright) is allowed and never served: the server serves an explicit allowlist (v1.1.5).
4. **`main` always works.** Every merge leaves a deployable site, but the owner deploys only the commit named for a
   checkpoint (§2.8). Agents commit only, never push.
5. Classic stays available at `/v1/` (A6), with a setting to open it. Classic 1.1 has the matching choice between
   staying on 1.1 and moving to the new app when it replaces classic at the switch-over (A12, D26).
6. **The site keeps its origin, `https://todo.polimorph.dev`, for good.** Browser storage belongs to the origin, so a
   new hostname, scheme or port would hide every user's data. Moving hosts means moving that hostname (§2.9), and
   plain http is always redirected to https (v1.1.6).

## 2. How the work runs

### 2.1 Branches, commits, tags

- One branch per sub-version, named `v<maj>.<min>.<sub>-<slug>` (e.g. `v1.1.0-test-harness`), in its own git worktree
  under `.claude/worktrees/`. It is cut from `main`, or from its base branch when it is stacked (§2.6).
  - Two exceptions to the name: the switch-over's branch is `v1.3-switch-over`, because its ID is fixed only when it
    merges (§2.8), and fix branches during v2.0.0 are `v2.0.0-fix-r<N>-<dimension>` (a review round) and
    `v2.0.0-fix-cp4-<slug>` (CP-4).
- **What lands where on `main`:**
  - The progress file with the brief is the **first** commit on the branch.
  - The Finalize step (§2.4) makes the **last** commits.
  - The parent's `--no-ff` merge commit is the only commit made directly on `main`, except the parent's status line on the open
    version's §7 entry (decisions.md, "Roadmap status").
- Small, frequent commits. Each message ends with the agent's `Co-Authored-By` trailer.
- **Tags** (annotated, in the existing `vX.Y` format of `v1.0`) mark only the public releases that change the hosting or
  the app generation: `v1.1` (homelab), `v1.3` (the new app) and `v2.0` (D7).
  - A tag is set only after the owner signs off the checkpoint.
  - It goes on the signed-off merge commit, checkpoint fixes included.
  - Other checkpoints are recorded in the checkpoint log (§2.8).
- Never push. Never force-push or rewrite `main`.

### 2.2 Roles and models (owner's policy)

| Role | Model | Does |
|---|---|---|
| Parent | Opus (the orchestrating session) | Plans, writes briefs, quick-checks every diff, does the look-and-feel review, performs downloads, merges, keeps this file and the checkpoint log current. Deep reviews are delegated (below). |
| Implementer | Sonnet | Builds one sub-version in its worktree, writes its tests and docs. |
| Reviewer / verifier / fixer / rechecker | Sonnet | Review dimensions, adversarial verification, fix loops. |
| ★ Reviewer | Opus, effort **high** (never higher) | A second, independent review of ★ versions. |
| Chores | Haiku | Menial work: fixture permutations, renames, table updates, image resizing scripts. |

The working shapes of these roles (workflows, result fields, caps) and the fallback when the Workflow tool or a model is
unavailable are in `docs/agents/README.md`; the rules every agent prompt carries are in `docs/agents/rules.md`.

### 2.3 Definition of Done (every sub-version)

1. The scope in §7 is implemented. Anything deferred is written into the progress file with a reason.
2. Tests cover the new behaviour (§6). `npm test` (unit, server, e2e) passes on the branch **after the current `main`
   has been merged into it**. No test is skipped without a written reason. A known bug is a `test.fail()` naming its B-id.
3. The console guard passes (§6).
4. The review passed (§2.4). Mandatory dimensions:
   - correctness and tests, for every version;
   - **data safety and classic coexistence**, for every version that reads or writes stored data;
   - **preview isolation**, for every version from v1.3.1 up to the switch-over, CP-2a fixes included;
   - **security**, for every version that handles untrusted input, network, the server or deploy files;
   - UI fidelity to F3, accessibility and feel, for UI versions.

   ★ versions add the Opus reviewer. Confirmed findings are fixed and rechecked; minors left open are listed.
5. UI versions: the parent's look-and-feel review against F3 at 1440 / 1024 / 390 px in Midnight and Soft Light (from
   v1.3.3, every preset is screenshotted too). For classic: `tools/look.mjs`, base `main`, head the branch; its exit code
   and summary go in the progress file.
6. Docs updated:
   - `CLAUDE.md` when architecture or conventions change;
   - `ABOUT.md` when user-visible behaviour changes;
   - `README.md` for features, development, deploy and privacy;
   - the version notes (§2.7).
7. The Finalize step (§2.4) is complete:
   - the stamp written, and `npm run check:stamp` (from v1.3.1) and `npm run test:sw-prod` (from v1.7.1) pass;
   - §7 ticked;
   - the Summary, the rollback target (§2.9), and the untestable items for the next checkpoint, in the progress file;
   - `docs/progress/state.md` updated (an agent memory note, if the session has one, is only a cache: where it
     disagrees with `state.md`, the repo wins).

### 2.4 One sub-version, step by step

1. **Brief** (parent):
   - cut the branch and worktree;
   - write `docs/progress/vX.Y.Z.md` (format in [progress/README.md](progress/README.md)): the scope copied from §7,
     acceptance criteria, the **base** (`main`, or the branch it stacks on, §2.6), the files likely touched (and, for ∥
     work, the files this branch owns), the review dimensions, ★ or not, the rollback target, and **every download the
     version needs**;
   - perform downloads only in the main session. Subagents can't approve downloads. Every download is listed in the
     hand-off message (§8), approved once, and performed before v1.1.0's Build:
     - the npm install of v1.1.0;
     - `npm cache add` of v1.1.1's vendor tarballs, which v1.1.1 then takes from the cache, plus their saved
       `npm view … dist` output and the Google Fonts CSS (`tests/fixtures/vendor-sources/`, §8);
     - Playwright's Firefox and WebKit builds, if the owner approves them.

     Each new worktree runs `npm ci --offline`, so a cache miss fails loudly instead of downloading. The installed
     Chromium is reused: `npx playwright install` is never run for it. **The one exception is the one-time setup of a
     new machine** (the online `npm ci` and Playwright's browsers: `docs/agents/new-machine.md`): the parent runs it
     after the owner approves it in chat, with source and size, and subagents never do;
   - commit the brief as the branch's first commit.
2. **Build** (Sonnet implementer): commits often, and adds a Log line to the progress file after each commit.
   Implementers never run the stamp; only Finalize does (§2.7). In v2.0.0 the Cut, Integrate and a fix branch's
   Finalize step run it too.
3. **Review** (one Workflow) of `git diff <base>...HEAD`:
   - Sonnet reviewers take the brief's dimensions, and an adversarial Sonnet verifier checks each finding;
   - ★ versions add an Opus reviewer at high effort;
   - as soon as the workflow returns, the parent writes every finding to `docs/progress/vX.Y.Z.findings.md` with its status (open, confirmed, rejected, fixed + commit) and commits it.
4. **Fix** (Sonnet fixer and rechecker): the fixer works through confirmed findings; the rechecker re-runs every repro plus a regression sweep. At most two loops; after that the parent fixes, defers with a reason, or asks the owner.
5. **Finalize** (parent, on the branch). It runs only when the version is next to merge (§2.6), in this order:
   1. merge `main` into the branch (during v2.0.0, `v2.0.0-rc`);
   2. a quick check of the full diff against `main` (or the rc), and the look-and-feel check for UI versions, so both
      see the code that will merge. The dev server for a manual check runs from this version's worktree, and the root
      it prints at start must be that worktree (§6). From v1.7.1, manual checks also run in a browser context with
      service workers blocked, or after unregistering the worker and deleting its caches, and only once About shows
      the build that the server printed;
   3. `npm run stamp -- <X.Y.Z>` (from v1.3.1, §2.7);
   4. `npm test`, then `npm run check:stamp` (from v1.3.1) and `npm run test:sw-prod` (from v1.7.1), and
      `npm run test:matrix` for UI versions (from v1.3.3). `npm test` must pass in each shell the owner uses on that OS:
      on Windows, Git Bash and PowerShell; in WSL, Linux or macOS, the login shell. While development runs in WSL, each
      checkpoint candidate also gets, before the checkpoint message, one `npm test` run on the Windows side of the same
      machine (`docs/agents/new-machine.md`, section 8),
      so the Windows code paths keep passing. Expected skip counts differ by OS and are recorded per machine in
      `docs/progress/state.md`;
   5. tick §7; write the progress Summary; update the checkpoint log if a checkpoint changed; update
      `docs/progress/state.md` (the memory rule above applies);
   6. commit.

   Any change after this step starts it again, with one exception: a commit that touches only `docs/progress/` and
   §7's checkboxes, after which `npm run check:stamp` still passes (no shipped file, so no `build`, changed). v2.0.0's
   closing uses it to record the CP-4 sign-off before the merge.

   **If a Finalize check fails,** the parent first discards the uncommitted stamp output with
   `git restore src/version.js version.json`, plus `sw.js` from v1.7.1 (before that, naming the missing file would make
   git restore nothing), and checks that `git status --porcelain` lists none of them. Only Finalize's own commit ever
   contains the stamp output. The branch then
   goes back to step 4 (Fix): the fix's diff is reviewed on the brief's dimensions (with the Opus reviewer for ★
   versions), and Finalize starts again from its first step.
6. **Merge** (parent): `git merge --no-ff` only, then remove the worktree. Merged branches are kept.

**Before v1.1.0:** once the roadmap passes its Opus review, the parent merges `docs/roadmap` into `main`. The stale
round-1 worktree (`.claude/worktrees/agent-a027f8c3f8f2a83d0`, locked) is unlocked and removed with the owner's OK
(done on 2026-12-05).

### 2.5 Surviving usage limits

- The progress file is the source of truth for an interrupted run: what is done, what is next, the branch and
  worktree, and the workflow run ID if one is running.
- **Resume procedure** for a new parent session:
  1. Read `docs/progress/state.md` and the checkpoint log (on `main`, or on the newest open branch if it is newer). An
     agent memory note, if the session has one, is only a cache: where it disagrees with `state.md`, the repo wins.
  2. List the work in flight:
     - `git worktree list`. **From a fresh clone it lists only the main checkout**, and only `main` is a local branch, so
       listing the local branches would print nothing and the session would wrongly conclude that nothing is in flight.
       Use the remote branches (below);
     - `git fetch --tags` first, only if the owner approved network access (otherwise skip it and say so in the parent's
       first message to the owner);
     - `git branch -r --no-merged origin/main`, leaving out `origin/v2.0.0-fix-*` (those merge into the rc, not `main`);
       in a clone that has the branches locally, `git branch --list "v*" --no-merged main` does the same;
     - during v2.0.0, also the `v2.0.0-fix-*` branches that are not merged into `v2.0.0-rc`.

     Check each branch tip against the table in `state.md`: a tip that is behind the table means the owner's push is
     incomplete (ask), and one that is ahead means work happened after `state.md` was written (read its Log).
     Recreate each worktree with `git worktree add .claude/worktrees/<dir> <branch>` (`<dir>` is the branch name with
     `/` replaced by `-`) and `npm ci --offline` (`docs/agents/new-machine.md`, section 5).
  3. For each unmerged branch, read its progress file and `.findings.md`, and run `git log --oneline <base>..<branch>`
     with the base the progress file records (`main` once the base has merged).
  4. Continue at the step the Log names. A workflow run can be resumed (by run ID) only from the session that started
     it. **In any session that did not start the run, after a machine move included, a run ID is history only:** run the
     Log's step again, with the findings already recorded passed in as known so they are not reviewed twice.
- Implementers commit work in progress before long test runs.

### 2.6 Parallel work and merge order

- **∥ means built in parallel; merges to `main` happen in §7 order.** A version merges only after every version listed
  before it has merged. The one exception is checkpoint fixes (§2.8).
- ∥ versions run in separate worktrees. Each brief lists the files its branch owns. A branch never edits a file that
  another open branch owns. It records the change it needs in its progress file, and the change is made after the owning branch merges.
- **Stacked branches.** A version may start before the version it builds on has merged (during a checkpoint hold, or
  along a chain). It is then cut from the tip of that version's branch, its **base**.
  - The brief and the progress file record `Base: <branch>`.
  - Reviews and quick checks cover `git diff <base>...HEAD` only, so the base is never reviewed twice.
  - When the base changes (a fix loop, Finalize), the stacked branch merges the base again and re-runs its tests. It may
    edit files its base owns and resolves any conflicts itself. Once the base has merged to `main`, the stacked branch
    merges `main`, and its base becomes `main` (a Log line records it). Never rebase.
  - **A stacked branch receives `main` only through its base.** To bring main-line work into a stack, the stack's root
    merges `main`, then each branch above it merges its base in turn, each with a Log line. A branch never merges
    `main` while its base is unmerged, or its review diff (`<base>...HEAD`) would fill with code already on `main`.
    Before a stacked version is cut, its brief checks that its base contains the main-line work its scope needs.
  - At most 3 unmerged branches in one stack.
  - Chains, marked in §7: v1.2.1 → v1.2.5, v1.4.0 → v1.4.4, v1.5.0 → v1.5.3, v1.6.0 → v1.6.1, v1.8.0 → v1.8.3.
- Every worktree's tests start their own server on their own port (§6). Ports are never shared.
- A branch waiting to merge merges `main` into itself and re-runs the full suite first (DoD 2).

### 2.7 Versions shown to users

- **Classic:** `VERSION` keeps its shape `{major, minor, ver}` and becomes `1.1` at v1.1.6, with notes in
  `version-readmes/1.1.md`. The `/v1/` snapshot stays at 1.1.
- **New app:**
  - `src/version.js` exports `{version, build}`, and `version.json` holds the same two values.
    - `version` is the semver of the last merged sub-version that changed **shipped client files**: the allowlisted
      site paths, not `server/` or `deploy/`. Server-only versions (v1.8.0, v1.8.1) leave it unchanged.
    - `build` is a hash of the shipped client files, except the two that the stamp writes whole (`src/version.js` and
      `version.json`). `sw.js` (from v1.7.1) counts with its generated block (below) replaced by a fixed placeholder,
      so a change to its hand-written logic changes `build`, and re-stamping doesn't. Text files are hashed with line
      endings normalized to LF, so a checkout with CRLF gives the same hash. The update check compares `build` (v1.7.0).
    - From v1.7.0 the shape of two fields of `version.json` is frozen: `version`, a SemVer string, and `build`, 16
      lower-case hex digits. The open tabs of every later build read them, and a stamp of another shape would never
      reach them. New fields may be added.
  - Both are written by `npm run stamp -- <X.Y.Z>` (`tools/stamp.mjs`). Finalize passes the ID from the progress file's
    header (for the switch-over, the `Final ID` its Finalize step writes there first).
    - The stamp computes `build`. If it differs from the current one, it writes the new `build` and `<X.Y.Z>`.
      Otherwise it keeps both and rewrites nothing, so server-only and test-only versions leave the version unchanged
      by themselves.
    - `npm run stamp -- <X.0.0> --release` writes the version even when `build` is unchanged. It is allowed only for a
      major release (`X.0.0`): the cut of `v2.0.0-rc`, which carries the 2.0 notes and `NOTES_MINORS`, in a commit before
      the stamp.
    - It refuses to write a version lower than the current one; an equal version is allowed. Unit cases cover the
      changed and the unchanged build, `--release` (accepted for 2.0.0, refused for 1.9.2), and from v1.7.1 `sw.js`:
      a change outside its generated block changes `build`, and re-stamping, which rewrites only the block, doesn't.
    - v2.0.0's fix branches pass `2.0.0`.
    - From v1.7.1 it also writes the service worker's precache list and cache name (`mp-<version>-<build>`), in one
      generated block of `sw.js`. Each entry is `{url, sha256}`, hashed from the file's **raw bytes exactly as served**
      (unlike `build`, which is normalized), so the worker's install check compares like with like. A unit case: a
      file containing a CR gets a different precache hash than its LF form.
    - The list is the allowlist module's **`precacheFiles`** export: the shipped client files except `sw.js`,
      `version.json` and `v1/`, which the worker leaves to the network. A unit case checks that none of the three is
      listed, and a server test that every entry is served as itself (200, not redirected).
    - **One exported function** returns the full text of the three stamped files for a given root and version, with
      the shipped-file list taken from the allowlist module (v1.1.5). The stamp writes its output and the dev server
      serves it live (§6), so the two never differ. A unit test stamps a fixture tree and checks that dev mode serves
      the three files byte for byte as committed.
  - **Versions are compared numerically** by one module, `src/core/semver.js` (v1.2.1), used by the stamp, What's new
    and the backups. Unit cases: 1.3.10 > 1.3.9, 1.10.0 > 1.9.4, 2.0.0 > 1.10.0.
    - **From v1.7.1, three more rules of the stamp.**
      - `--kill-sw` adds `"killSW": true` to `version.json` (§7 v1.7.1); the next stamp without the flag takes it out.
        `build` doesn't change.
      - With a `sw.js`, a text file holding CR LF is refused by the stamp and is a problem of `check:stamp`, each naming
        the first file: the server would send other bytes from a fresh clone, and no browser could install. The
        function that returns the three texts hashes the raw bytes and never refuses for it.
      - `sw.js`'s hand-written part holds `HEADERS`, a hash of the new app's CSP and the production security headers.
        A unit test fails until it matches, so a changed policy changes `build` and reaches every served browser.
  - `npm test` checks that `version.js`, `version.json` and `sw.js` agree. It also accepts `sw.js`'s fixed placeholder
    block, which only v1.7.1's Build commits and `check:stamp` always refuses, so the first real block is written by
    v1.7.1's Finalize. `npm run check:stamp` checks that `build` matches the files, and from v1.7.1 that the precache
    URL set equals `precacheFiles`, that each entry's sha256 matches the file's bytes, and that `sw.js` compiles as a
    classic script (`new vm.Script`); it runs in Finalize, right after the stamp. A unit test stamps, commits, checks
    the commit out in a fresh `git worktree`, and runs `check:stamp` there.
  - **`npm run test:sw-prod`** (from v1.7.1, in Finalize after `check:stamp`): `mp-server` in production mode, on
    loopback, serves the stamped worktree, and a Chromium page registers the committed `sw.js`, installs it, is
    controlled after a reload, and reloads offline into the app. It isn't part of `npm test`, because before the stamp
    the committed precache list doesn't match the files.
- **What's new:**
  - Every minor from 1.3 on has `version-readmes/<major>.<minor>.md`. The first sub-version of that minor with user-visible changes creates it (for 1.3 that is v1.3.3, the first version whose new-app change users can see; its unit test arrives with it), and later sub-versions extend it.
  - A unit test checks that a notes file exists for every minor from 1.3 up to the current client version.
  - The notes are per minor: a patch of a minor already seen shows nothing.
  - The new app shows the notes for every minor between `mp.lastSeenVersion` and the current version.
    `mp.lastSeenVersion` only ever moves up, so a rollback never shows notes a second time.
  - `2.0.md` (an outdated draft today) is rewritten at v2.0.0.

### 2.8 Checkpoints and deploys 🚩

- **Deploy policy (D21):** the owner deploys only the commit the parent names for a checkpoint. Between checkpoints,
  nothing new reaches users.
- **While a checkpoint is open (D22):** later versions may be built and reviewed on their branches, but nothing merges
  to `main` except that checkpoint's fixes until the owner signs off.
- **What the owner gets.** From the progress files' "untestable" lists the parent compiles:
  - the commit to deploy and the deploy steps;
  - a checklist of **only** what the agents could not test (real devices, real data, real deployments, subjective feel);
  - any decisions still open.

  Already-tested items never appear.
- **Before deploying**, the owner exports a backup from the live site.
- **Fix sub-versions.** Problems found at a checkpoint go into a fix sub-version (normally one per checkpoint round). It
  takes the next free ID after the checkpoint's version and goes through the full recipe. A fix version is ★ when it
  changes files of a ★ version or code that writes stored data.
  - Only CP-2a sits before a planned version of the same minor. Its fixes take v1.3.9 onward, and the switch-over
    takes the next free ID after them (v1.3.9 if there are none).
  - "The switch-over" in this file means that version, whatever its final ID. Because it may be built while CP-2a is
    open, its branch and progress file are named by role, `v1.3-switch-over` and `docs/progress/v1.3-switch-over.md`,
    and never collide with a fix. They keep that name for good. Its Finalize step fixes the ID and writes it into the
    progress file's header as `Final ID: v1.3.N`, then the stamp writes it.
  - **CP-4 fixes** are `v2.0.0-fix-cp4-<slug>` branches merged into `v2.0.0-rc` (v2.0.0), never v2.0.1.
- **Checkpoint log** (`docs/progress/checkpoints.md`):

  | CP | Commit deployed | Deployed on | Signed off on | Fix versions | Notes |
  |---|---|---|---|---|---|

  The parent commits each owner event at once: a Log line in the progress file of the open branch it concerns (a
  docs-only commit, allowed at any time, so a usage limit cannot lose it) and, for a checkpoint event, the checkpoint log in
  the same commit. It reaches `main` with that branch's merge. If no branch is open, or a workflow is writing that
  branch's worktree at the moment, commit the event on a new `docs/owner-events-<yyyy-mm-dd>` branch from `main` instead,
  and write it **only in `docs/progress/checkpoints.md`** (its CP row, or the "Before CP-N" heading below the table), never
  in a branch's progress file: that file may not exist on `main` yet, and its Log belongs to the branch. Merge that branch
  `--no-ff` before the next Finalize; once the workflow has stopped, add a Log line on the branch that points to the entry.
  `docs/progress/state.md` takes the event at the next Finalize (only a Finalize commit or a `chore/*` or `docs/*` branch
  edits that file). A memory note, if the session keeps one, is only a cache.
  Owner events outside a checkpoint (the drain, the SRI pin, the hand-off answers) go under a "Before CP-N" heading
  below the table.

### 2.9 Release and rollback

1. **Forward compatibility:** every release reads and writes data written by the next release without loss.
   - Unknown fields are preserved at item, settings, theme and export level (§4).
   - `hw.schema` changes only for a non-additive change, and none is planned.
   - Tests load "future" fixtures (§6).

   So redeploying an earlier release is always safe for data.
2. Each release's progress file records its **rollback target** (the previous checkpoint's commit) and any special steps.
3. **The runbook** (`deploy/README.md`). An emergency rollback is deploying the previous checkpoint's commit, as it is.
   - Open tabs move to it, because the update check compares build hashes, not version numbers (v1.7.0). The waiting
     service worker activates through the Reload toast.
   - **A target without a service worker retires the installed ones by itself.** From v1.1.5 the server answers
     `/sw.js` with a built-in tombstone whenever the site has no `sw.js` file, so every checkpoint commit from CP-1 on
     can serve it. Installed workers update to the tombstone, which unregisters them (v1.1.5, tested end to end in v1.7.2).
     - A running app that answers the tombstone's retire message reloads through its own safe path: it waits for saves
       and imports, and for open dialogs to close.
     - Only visible pages that don't answer within 10 s (an app that failed to boot) are navigated. Hidden or frozen
       pages are left alone and get the message when they resume. Pages the old worker didn't control are never
       touched.
   - **What a rollback does in a served browser (from v1.7.1).** To a target that has its own `sw.js`, a refresh
     never moves it: it moves when Reload is pressed or all the site's tabs were closed. Only a page that didn't start
     takes the new build by itself, after a refresh.
     - A checkpoint without `sw.js` (every one before v1.7.1) moves it by itself, through the tombstone above: at the
       running app's next check or at a refresh.
     - A host without `sw.js` and without `version.json` but with a page (classic 1.0 on the Oracle host) makes the
       cached app drop its worker at its first check, without a message; the next load gets that page.
     - A browser with "Always open classic" is sent to `/v1/` before any check runs: on the Oracle host it lands on a
       404 and keeps its worker, and `--kill-sw` does not reach it either. Opening `/?v2` once, waiting a few seconds,
       then `/` frees it.
   - **A release that fails to boot is rolled back**, not fixed forward. A forward fix's worker would wait behind the
     broken one; from v1.7.2 the boot watchdog activates it anyway, but rollback is the documented path.
   - Afterwards a revert sub-version brings `main` to the same state, keeping the version order (roll forward).
4. **Users can undo a bad release themselves** from Settings › Data: a `prerelease` backup is taken on the first load
   of each new build, before it writes anything. Rollback loads take none, and every prerelease backup from the last
   30 days is kept, storage permitting (§4.9).
5. **Back to classic.** Before the switch-over, the steps back to classic 1.1 at the root are written down. An e2e test
   serves classic 1.1 (the signed-off CP-1 commit, tag `v1.1`, as `/__dev/ref/cp1/`, §6) over new-app data and checks
   that it boots fully, renders and edits correctly.
6. **Hosting:** the homelab serves the same origin.
   - A cutover changes only where the `todo.polimorph.dev` route points.
   - The old host stays ready until the new one is verified, so a rollback is switching the route back.
   - There is never a redirect to another hostname (§1.6).
   - Falling back to Oracle means classic 1.0 (`8a5ced6`). It keeps every field of 1.1-written data (tested in v1.1.6
     against that commit) but brings back B8 (a deleted task's files are deleted at once, ignoring `mp.pendingDeletes`
     and `mp.protectedFiles`), B19, B20, B22, B23 and B24, and three shapes it mishandles: its first load writes `[]`
     over an `hw.tasks` that 1.1 found unreadable (export the raw data from 1.1 first), a `null` attachment stops it
     from starting, and an item whose `iconId` still carries an old `iconDataURL` gets the old icon back. With no CSP on
     that host, B6 and B21 return too. It has no `version.json`, so no open tab learns of the move or stops its
     background work (v1.7.0). So close the site's other tabs first, and purge Cloudflare's cache before any tab
     is reloaded. The Oracle host keeps the cache headers from the drain (§8, before CP-1) for as long as it can serve
     the site. Coming back, the first 1.1 load shows the seal-broken notice and deletes no file for 24 hours; that is
     expected.

## 3. Target architecture (v2)

```
index.html              entry: the new app in real mode (since the switch-over, v1.3.9; it was classic's page); the preview page
                        next.html (v1.3.1 to v1.3.8) is gone and the server answers a 308 from /next.html to /
ABOUT.md                the new app's About text (moved from src/ABOUT.md at the switch-over)
src/
  boot/classic.js       plain script, first in index.html: the mp.classic redirect ("Always open classic" in v2, "Stay on 1.1"
                        in classic, A12; built in the switch-over; never for a ?v2 load), online-only from v1.7.1,
                        the retire listener and the boot watchdog (v1.7.2)
  main.js               boot: storage mode → settings → theme → migrate → render → inline move → particles → service worker
  version.js            written by tools/stamp.mjs
  core/   adapters schema ids semver store migrate inline undo db blobs refs cleanup backups time markdown io themeschema
          storage bus reminders (v1.8.2)
  ui/     shell header progress toolbar list card pointer-drag md-dom select-mode menus toasts dialogs update-prompt
          dialog-task settings/* dialog-feedback calendar/{month,week} rail keyboard preview-banner
          raster (the icon rasterizer: an off-screen image and a canvas, injected into core/blobs.js, v1.2.2)
  theme/  presets engine draft library color forcedark usercolor
  fx/     particles
  net/    updates worker reminders (v1.8.2) feedback feedback-send (v1.9.1)
styles/   tokens.css base.css layout.css + one file per component group
vendor/   three/0.149.0/{three.min.js,three.module.js} · marked/15.0.12/{marked.min.js,marked.esm.js}
          fonts/{share-tech-mono,inter}/5.3.0/ (woff2 + OFL) · MANIFEST.json
img/      the resized logo, the icons and the favicon (the 1920 px original is v1/img/1920.png, the same file)
v1/       classic 1.1, the only copy since the switch-over, self-contained (index.html, js/, css/, img/, vendor/, ABOUT.md,
          version-readmes/); the root js/ and css/ are gone
sw.js · manifest.webmanifest · version.json
server/   mp-server.mjs + lib/ (headers allowlist paths mime static tombstone log addr limiter keys devices
          schedules scheduler ntfy feedback-proxy report body) + routes/reminders.mjs — Node, no dependencies
deploy/   Dockerfile · docker-compose.mp.yml · .env.example · README.md   (.dockerignore sits at the repo root)
tests/    unit/ server/ e2e/ fixtures/ helpers/ harness/ (dev-only pages)
tools/    stamp.mjs · check-host.mjs · check-container.mjs
.gitattributes            LF line endings; vendor/ and images byte-exact (v1.1.0)
docs/     decisions.md roadmap.md roadmap-review.md progress/ (incl. checkpoints.md)
```

**Modules**
- **ES modules** (`<script type="module">`) with no bundler. **Static imports only** (no `import()`), so a running page
  never mixes files from two releases (v1.7.1). The new app imports the ES-module builds of three.js and marked.
- **Storage goes through adapters.** `src/core/adapters.js` is the only module that touches `localStorage`,
  `sessionStorage`, `indexedDB`, `navigator.locks` or the `storage` event. A source-grep unit test enforces this.
  - One exception, the plain boot script `src/boot/classic.js`: it reads `localStorage`'s `mp.classic`, and from v1.7.2
    it reads, sets and removes one `sessionStorage` flag, `mp.bootReload` (the guard against a reload loop). The grep
    allows exactly those calls.
  - The adapters are: the real ones; Map-backed fakes for unit tests; and, in preview mode, read-only real adapters
    that throw on any write (§4.10).
  - The adapters take the browser objects they wrap as arguments, the page's globals by default; the unit tests pass
    fakes of the browser API (`tests/helpers/fake-storage.js`, `fake-indexeddb.js`), so the real adapter code runs in
    Node.
  - Pure logic in `src/core/` has no DOM access (a grep test, from v1.2.1: no `document` or `window` outside
    `adapters.js`).
- **Storage mode** comes from the page: the root `index.html` declares real mode, and no page declares preview mode since the
  switch-over (v1.3.9; `next.html` and the dev-only `/real.html` are retired, §4.10, §6). Preview mode's code stays, dormant.

**Untrusted text**
- **User text never becomes HTML.**
  - `core/markdown.js` returns a token tree, not HTML. `ui/md-dom.js` builds it with `createElement` and `textContent`.
  - A link's `href` is set from a `URL` object that `new URL()` accepted with protocol `http:` or `https:`. Links get `rel="noopener noreferrer"`.
  - Toasts, menus, chips, dialogs and the rail take text, never HTML.
- **Two Trusted Types policies, each created in one module:**
  - `mp-md` (HTML), used only by the renderer for the project's own Markdown files (ABOUT, What's new), through `marked`;
  - `mp-sw` (`createScriptURL` only), which accepts exactly `'/sw.js'` and throws otherwise (v1.7.1).
- **Source greps** (unit tests):
  - only `mp-md`'s renderer may use `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `document.write`;
  - `trustedTypes.createPolicy` appears only in those two modules;
  - `fetch` is called only with same-origin relative URLs;
  - there is no `alert()`, `confirm()` or `prompt()` in v2 (in-app dialogs and Undo toasts replace them).
  - only `ui/pointer-drag.js` names the move, touch and HTML5 drag events or calls `scrollBy` (v1.3.5).

**Policy and headers**
- **No inline scripts or event-handler attributes**, in v2 or in classic (classic's last one goes in v1.1.1). Styles may be inline.
- **Content-Security-Policy from v1.1.1.** It is defined once in `server/lib/headers.mjs` and sent in dev mode too, so
  every e2e test runs under the production policy.
  - Classic documents (`/v1/` and the page the server shows for a 404 or 5xx under it; the root until the switch-over):
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`
  - New-app documents (the root page, `/` and `/index.html`, only; `cspKindFor`): the same, plus `worker-src 'self'; manifest-src 'self'; require-trusted-types-for 'script'; trusted-types mp-md mp-sw`.
  - Trusted Types may be dropped only with a written reason the parent approves, and never to work around one of our own sinks.
- Other headers on every response:
  - `X-Content-Type-Options: nosniff`;
  - `Referrer-Policy: no-referrer`;
  - `Cross-Origin-Opener-Policy: same-origin`;
  - a `Permissions-Policy` that turns off camera, microphone, geolocation and similar;
  - in production, `Strict-Transport-Security: max-age=31536000`.
- The server never sends `Clear-Site-Data` with `"storage"`, `"cookies"` or `"*"`, which would delete everyone's tasks.
  At most it sends `"cache"`.

## 4. Data model and the classic/v2 coexistence contract

Classic (at the root until the switch-over, since v1.3.9 only at `/v1/`) and the new app run on the **same origin**, so they share
`localStorage` and IndexedDB. These rules keep both working on the same data. Formats and behaviours marked
**frozen** belong to classic code that never changes after v1.3.0, so they can never change.

### 4.1 Storage

1. **`hw.tasks` stays the single item store:** a JSON array whose order is the manual order, with active and completed
   items mixed. v2 only **adds** fields; it never renames or removes them.
2. **`hw.tasksSeal`** (**frozen**) is a short fingerprint of the exact `hw.tasks` string: length and FNV-1a hash, as
   `"<length>:<8 hex>"`. The length is the JavaScript string length of the stored string; the hash is 32-bit FNV-1a
   over its UTF-16 code units (start at `0x811c9dc5`; for each `charCodeAt(i)`, XOR it in, then multiply by
   `0x01000193` modulo 2^32), as 8 lowercase hex digits. The vectors in `tests/fixtures/seal-vectors.json` (**frozen**,
   from v1.1.2) are read by classic's seal test and by v2's (v1.2.1). It is written by every writer from 1.1 on (§4.4). **`hw.tasksSealBroken`** (**frozen**, a
   timestamp in ms) tells v2 that classic found a broken seal on load, or from v1.1.4 that its Keep accepted an older
   tab's list (B33, §4.4).
3. **IndexedDB stays `masterProcrastinator` version 1 with the single `files` store.** Raising the version would make
   classic's `open(…, 1)` fail with `VersionError`. v2 opens it only with the literal `1`, enforced by a grep test.
   Record kinds by id prefix:
   - `f_…` files: `{id, blob, name, type}`, **frozen**. v2 adds `addedAt` to records it writes. File ids match
     `^f_[a-z0-9]+$`, and only such ids are ever deleted (§4.8).
   - `b_…` backups (v2 only, §4.9).

   Classic only gets, puts and deletes records by id; it never enumerates the store. The preview has its own database (§4.10).
4. **New settings use new keys under `mp.*`** (§4.5). Classic keys (`hw.sort`, `hw.particles`, `hw.particlesCount`,
   `hw.particlesMax`, `hw.autosaveAttachments`, `noFirstVisit`, `lastLoadedVersion`) are read to seed v2 (the particle keys each time they are shown, until the first change in the new app writes
   `mp.settings.particles`, v1.3.4) and are never written by v2. Theme keys are shared (§4.7).

### 4.2 Item fields (in `hw.tasks`)

| Field | Type | Notes |
|---|---|---|
| `id` | `'t_…'` | Unchanged format. |
| `kind` | `'task' \| 'event'` | **New.** Missing means `'task'`. |
| `title`, `description`, `color` | string | Unchanged. |
| `iconId` | `'f_…' \| null` | Unchanged. |
| `attachments` | `[{id,name,type}]` | **Frozen** at exactly these three fields: classic rebuilds them in this shape on every save. The shape applies to stored attachments; a legacy attachment that still holds inline data keeps its fields until it is moved (§4.4). |
| `due` | `'YYYY-MM-DD' \| ''` | Task due date, or event date (D12). Format unchanged. |
| `dueTime` | `'HH:MM' \| ''` | **New.** Task due time, or event start time. |
| `endTime` | `'HH:MM' \| ''` | **New.** Events only. |
| `location` | string | **New.** Events only. |
| `reminders` | `int[]` | **New.** Minutes before due or start, de-duplicated and sorted (24 h becomes the 1-day preset). |
| `importedFrom` | `'t_…'` | **New.** Set on a Merge conflict copy (§4.13). |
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
  data is parsed. No field of any version is ever named `__proto__`, `constructor` or `prototype`; classic keeps such
  keys as data, v2 drops them (v1.2.1).
- **Unknown values in known fields** (a future `kind`, an enum value in `mp.settings` added by a later build) are shown
  as the default but never written back unless the user changes that field. An unknown `kind` shows as a task and is
  kept as it is. So a rollback or a `/v1/` tab never resets a newer build's choice.
- v2 never stores extra attachment fields, and never uses the names `iconDataURL`, `iconName` or `iconType` outside
  exports, except that it keeps a legacy item's inline data unchanged until that data is moved (§4.4).

### 4.3 Mutation stamps (both apps; classic from v1.1.2)

- Every **content change** sets `updatedAt = Date.now()`: an edit, completing or un-completing (drag between lists
  included), an icon change, or an attachment removal. Undo is a content change too (the undo of an edit; the undo of
  a delete re-inserts the item byte for byte, and moving items back is a reorder, v1.2.4). Reordering is not.
- Completing sets `completedAt = Date.now()`; un-completing sets it to `null`.
- A **duplicate** gets:
  - a fresh `id`, `createdAt` and `updatedAt`, `completed: false` and `completedAt: null` (it is never completed);
  - the title plus ` (copy)`;
  - the original's `reminders`. Nothing server-side is copied;
  - it is placed right after the original (v1.3.6, classic's rule).

### 4.4 Multi-tab safety (classic from v1.1.2, v2 from v1.2.3)

- **Read-modify-write, for every shared key that holds a list or an object.** That means `hw.tasks`,
  `hw.mp_custom_themes_v1`, `mp.settings`, `mp.tiles`, `mp.pendingDeletes` and `mp.protectedFiles`.
  - A mutation re-reads the key, applies its change as a patch (by id or by field), and writes it back. Once the seal
    matches (below), the read, patch and write happen in one synchronous step.
  - **After a browser dialog the read waits.** A commit that follows a dialog (`confirm`, `alert`, `prompt`) reads
    storage only 250 ms after the dialog closed, and waits in the queue until then. Chromium and WebKit give the page
    another tab's write that landed while the dialog was open only later: Chromium in the next task, WebKit up to tens
    of milliseconds later. An earlier read would match its stale seal (found in v1.1.2; reads inside the `mp.tasks`
    lock: "Fresh reads inside the lock", below).
  - **On a seal mismatch the mutation waits.** It is queued in order, and later mutations queue behind it (classic
    shows a brief busy state; v2 keeps holding the `mp.tasks` lock). After the asynchronous 250 ms re-read decides,
    each queued patch applies to the list read then. Busy-waiting is forbidden: another tab's writes arrive as
    separate tasks, so a synchronous wait never sees them land.
  - Between v2 tabs it also holds the Web Lock `mp.tasks`. Inside the same critical section v2 recomputes
    `mp.protectedFiles` from the freshly read data whenever a file holder changes (§4.8: written before any reference
    is removed, and shrunk only on a complete view).
  - **Fresh reads inside the lock (v2, v1.2.3).** A `localStorage` read right after the grant may not show the
    previous holder's writes yet (found in Firefox and WebKit, and once in Chromium). So a v2 hold that wrote writes
    `mp.lockGen` (§4.5) last and takes the lock `mp.tasks.gen:<counter>` before it releases `mp.tasks`, and the next
    holder reads `navigator.locks.query()` and reads again, in later tasks, until the stored counter has reached the
    newest such lock or the lock is its own. After about 10 s, counted from before that query, the step fails and writes
    nothing. A counter or a receipt number above `MAX_SAFE_INTEGER - 4` reads as 0 (a page waits and fails stale at worst), and a hold
    never makes a counter or a receipt at or above it: when its next number would be, or the stored counter is unreadable, it takes
    one past the largest listed receipt below it, so a hostile counter lasts one hold and the counter goes back to a number every
    page reads (a counter hand-edited to within a few of that bound can still let a lagging page pass until the pages reload:
    accepted, since a counter climbs by one per write). Classic takes no lock and never writes the counter: its writes stay the seal's job. Accepted
    remaining risk: a holder whose tab closes or crashes within milliseconds of its release.
  - **Deadlines inside the lock.** Every IndexedDB operation started while `mp.tasks` is held has a deadline of about
    10 s. On expiry the transaction is aborted, the step counts as failed (soft backups as in §4.9, hard gates refuse,
    a deletion waits for the next tick), and the lock is released once the clean-up below has started.
    - **A write that timed out never lingers.** Every record's id is chosen before its write. On expiry `abort()` is
      called inside try/catch (an `InvalidStateError` means the write may already be committing, so its id is deleted
      all the same; the step still counts as failed), and a delete of that id is started in a new transaction before
      the lock is released. IndexedDB runs
      that delete only after the aborted transaction has finished, and every later transaction on `files`, from any
      tab, only after the delete. So a write that commits late leaves nothing behind, and no other tab ever sees it (a
      late `b_pre2` can never pass for "already migrated"). The clean-up delete of the timed-out id applies only to a
      write-once record whose id was chosen for that put (`fresh`, v1.2.1); a put that rewrites a key only aborts.
    - A mutation waiting for the lock shows the busy state after 1 s, and after the deadline an error that says why (20 s in v2, v1.2.3; v2's load and background work wait with no deadline and say so after 20 s);
      it never waits silently.
  - Nothing writes these keys except a mutation: no saves on render, focus, visibility change or unload.
  - **Nothing writes before the load has finished.** A tab reads `hw.tasks` before it opens IndexedDB, and a failed or
    slow IndexedDB open never leaves it holding an empty list that a later write could save (B23). Until the load has
    finished, mutations are refused.
    - **Classic:** the load has finished once `hw.tasks` has been read and the inline-data move (below) has run or been
      skipped. The move's deadlines keep this to seconds.
    - **v2:** the load has finished once `hw.tasks` has been read and the first-load steps (§4.9) have run. Its
      inline-data move runs afterwards, in the background, after the first render (§3).
    - IndexedDB is opened with a timeout of about 5 s. A timeout counts as a failure (Safari has shipped opens that
      never settle): file features show as unavailable and say why, the inline-data move is skipped for this load,
      soft backups fail as in §4.9 and hard gates refuse. File-free mutations of the loaded list work normally, except
      on items whose inline data is still waiting to move (next point).
  - **Inline files are never lost (frozen, both apps).** Legacy items can still hold inline data (`iconDataURL`,
    `attachments[].dataURL`) from before classic kept files in IndexedDB. Today classic's move drops an attachment
    whose put fails, and every save deletes `iconDataURL` and rebuilds attachments as `{id,name,type}`, so data whose
    move failed is lost at the next write (and classic's export skips an attachment that has no `id`).
    - **The move runs on every load** where a loaded item still holds inline data, as classic does today; it is never
      part of a run-once migration (§4.9).
    - It is atomic per item: it patches only the items whose files were all stored. A failed put leaves that item's
      inline fields byte for byte as they were, and never drops an attachment. Records already written for that item
      are deleted at once (nothing ever referenced them, §4.8), so retries on a full disk never pile up copies.
    - **Its patch is a compare-and-swap per entry**, on the freshly read item: it replaces an attachment entry only
      while that entry still holds the identical `dataURL`, and sets `iconId` only while the identical `iconDataURL` is
      still there. If another tab moved the item first, nothing matches, and this tab deletes the records it wrote.
    - **Deadlines.** Each put has a deadline, about 5 s in classic and 10 s in v2. The first expiry ends the move for
      that load: the item it was moving and every item not yet tried count as failed. The expired put's transaction is
      aborted, and since every id is chosen before its put (classic 1.1 passes it into `putFileBlob`), the timed-out
      put's id joins the item's records to delete and is deleted with them, in a transaction that
      runs only after the aborted one has finished (`abort()` inside try/catch, and the delete started at once, as
      above). v2 runs the puts outside the `mp.tasks` lock and takes the lock only for each item's compare-and-swap
      patch, so a slow disk never holds up other tabs or the rest of the list.
    - No writer removes inline data that hasn't been moved: `iconDataURL` goes only once `iconId` is set, and an
      attachment with a `dataURL` but no `id` is kept exactly as it is. Export passes such data through unchanged. The
      only exceptions are a delete after its own confirmation and classic's replacing import, after its own question
      (both below; v1.1.3, D27).
    - **The items that still hold unmoved inline data are read-only** (no edit, completion, duplication or move) until
      a move succeeds: while v2's move is still running, and for the rest of the load once it has failed for them. The
      rest of the list stays writable, since no writer can strip that data. Whole-list actions (Clear completed, bulk
      actions) skip those items, and so do v2's Replace import and restore, which keep them (v1.2.5), and say how many
      they skipped. Classic's replacing import doesn't skip them: it asks its own question first (v1.1.3, D27). A notice names the cause, storage full or file storage unavailable, and
      offers Export; in v2 it also offers "Manage backups" and the storage readout (S1), since backups share the quota.
      The move is retried on the next load.
    - **Deleting such an item is allowed, after its own confirmation.** It says that the item's files were never moved
      into storage and will be lost with it, and offers Export first. That is the user's decision, not the silent loss
      this rule prevents, and it keeps an item that can never move (a quota that never recovers, a browser without
      IndexedDB) from being stuck for good. v2 can undo it within the session. The other exception is classic's
      replacing import, after its own question (v1.1.3, D27): classic keeps no backups, so it asks instead of skipping
      the items.
    - Import and restore move inline data the same way, and write in a fixed order: every file put (tasks' and
      tiles'), then `hw.tasks`, **the commit**, then v2's other groups (themes, `mp.tiles`, `mp.settings`). v2's import
      and restore run their puts inside the same `mp.tasks` hold as their backup and commit (each put with its
      deadline), so the backup holds exactly the state the commit replaces; another v2 tab's save waits and fails after
      20 s with its reason (v1.2.5).
      - If they fail before the commit, at a put or at the `hw.tasks` write itself (a full `localStorage`), or end
        there without committing (the commit was refused, or the user cancelled at the import's question), they
        change nothing, in storage or on screen: the records written during that attempt are deleted at once (§4.8),
        and the `preimport` or `prerestore` backup stays.
      - A failure after the commit isn't rolled back (§4.11). The tab re-reads storage and reports what was saved
        ("Tasks imported; tiles and themes couldn't be saved: storage is full", with Export). The action's Undo still
        reverts every group it wrote. Still inside the `mp.tasks` lock, it deletes at once the records it wrote that
        nothing it wrote references (§4.8: fresh ids no other key has ever held); records that the committed
        `hw.tasks` or a saved group references are in use and stay. No `localStorage` write is needed for this, so a
        full `localStorage` can't leave them behind.
  - Classic 1.1 does this for `hw.tasks`, its theme saves (§4.7) and `mp.pendingDeletes`.
- **Another tab wrote (a `storage` event).**
  - For `hw.tasks` and `hw.tasksSeal`, the tab checks the seal first (below) and adopts the stored list only once it matches.
  - A tab replaces its in-memory copy with what is stored and keeps only UI drafts (an open dialog, a drag in progress).
  - Classic waits while a dialog has unsaved input, and applies the change when the dialog closes. Its listener acts
    only on the keys it owns.
- **Saving a draft whose item another tab deleted:** v2 offers "Save as new" or "Discard". Classic asks whether to
  save it as a new task. v2's Save as new (v1.3.7) keeps every field of the copy read when the dialog opened, with a
  fresh `id`, `createdAt = updatedAt = now`, `completedAt` now when it is completed, at the top of the list (index 0 of the
  fresh list, whatever it starts with: `place: { top: true }`); Discard writes nothing. A draft's target is its item's id; an item
  with no id, or whose id an earlier item also holds, is found by its JSON as the dialog opened it, in the step that writes
  (an id-less target after the file puts), so another tab's delete, reorder or rename of a twin never sends the edit to a
  different item: if the first item with that id (or an id-less item with that JSON) is no longer the opened one, the draft
  is treated as deleted.
- **The seal** (`hw.tasksSeal`, §4.1) catches old code.
  - **Writing.** Every 1.1+ writer writes the new seal, then `hw.tasks`. If the `hw.tasks` write fails, it puts the old
    seal back.
  - **Checking.** Both apps compare the seal with the stored string on load, after each `hw.tasks` or `hw.tasksSeal`
    storage event, and inside every read-modify-write before its patch applies.
    - A mismatch is read again after 250 ms, because another tab's two writes may not both have landed, and only then
      declared. This holds on load too.
    - A missing seal is written on load when `hw.tasks` is present, readable and not `''`. An absent or `''`
      `hw.tasks` writes nothing at load; a seal left over without `hw.tasks` is ignored (the list is empty, nothing to
      check), and the first mutation writes both.
    - A confirmed mismatch means code older than 1.1 (a classic 1.0 tab still open) or a hand edit wrote the list.
  - **Order on a confirmed mismatch:**
    1. the tab keeps, as the previous state, the last list it adopted under a matching seal. That is what it shows,
       unless it deferred an adoption for a dialog with unsaved input or a drag; then it shows that list first. In
       classic from v1.1.4, a list it received as a 1.1 write while it was deciding counts as such an adoption;
    2. it responds (below);
    3. only then does it adopt the stored list. A mutation that was waiting runs after that, on the adopted list.
  - **v2's response:** it keeps a `foreign` backup of the previous state (§4.9), reseals, and shows "An older tab
    replaced your tasks — Restore" (from memory; on load, from the `shadow`, with no one-click Restore, below). The previous state comes from its memory if a tab was open, or from the `shadow`
    backup on load. If the `foreign` backup can't be written (IndexedDB unavailable or full), it doesn't adopt
    silently: like classic, it offers "Put back the tasks shown here" from memory, and "Export them".
    v2 tells another 1.1+ tab's write from old code as classic does by the `storage` events (a seal event followed by a
    list event whose seal it is), and also treats a sealed list as old code when its string arrived unpaired, or when a
    new `hw.tasksSealBroken` value appeared since it last looked (a classic tab resealed it); a removed marker never
    counts. An unreadable, removed or `''` list that replaces a non-empty one counts as old code too. On load, the
    `foreign` copy of a `shadow` is never offered as a one-click Restore, with or without the marker (that shadow can be
    weeks old): the notice gives its date and the count of items changed since. A load that can't copy its `shadow`
    writes no seal and refuses task writes until the user keeps the list, so the next load's `shadow` can't replace that
    copy. A live tab that keeps a `foreign` backup while a marker written during that incident is set records the marker
    in `mp.sealBrokenHandled`. When the `foreign` backup can't be written, v2's "keep" writes `hw.tasksSealBroken`
    before it reseals, as classic's Keep does (D30) (v1.2.3).
  - **Classic 1.1's response:**
    - Live: it asks "Another tab running an older version just replaced your tasks. Put back the tasks shown here?",
      offering the list it held before the change.
      - The question is a dialog of the page (`#putBackDialog`: "Put back" or "Keep the other tab's list"; `Esc`
        doesn't answer it), never `confirm()`, which a browser may answer by itself in a background tab. While it is
        open nothing is written, and mutations wait in the queue.
      - The answer acts on a fresh read. A list that another 1.1 tab wrote after answering is adopted with nothing
        written. Such a write also closes an open question without an answer, so one tab's answer is never
        overridden by another's, and a question that closes without its own answer shows the seal-broken notice.
      - From v1.1.4 (B29) the tab tells such a write from the old tab's by the `storage` events of `hw.tasks` and
        `hw.tasksSeal`, in the order they arrive, not by when it looks: a seal event followed by a list event whose
        seal it is (a pair) is a 1.1 write; any other list event is the old tab's, and so is a list read with a
        mismatched or missing seal. The tab remembers the seals of the old tab's strings for the page's life, across
        every re-ask, so the old tab's list resealed (by a load, or by another tab's Keep) or written again still
        asks, about the string stored then. So does a list that a load reseals before the question exists, within
        the 250 ms re-read or before the tab has read at all (its events handed over late, in a batch).
      - A fresh read that matches nothing the tab received (its events were late or lost: a bfcache restore, a
        frozen tab, `localStorage.clear()`) waits 250 ms for them. Then it resolves if `hw.tasksSealBroken` hasn't
        changed since the tab last looked at a sealed list, or if an item's `updatedAt` or `completedAt` is newer
        than the question; otherwise it asks. A change that stamps nothing (a delete, a reorder, Clear completed, an
        import), made in such a gap after a third tab's load, is undone by Put back: an accepted risk, which loses no
        task data. An answer whose fresh read is a string the tab hasn't received, sealed or not, is held for those
        250 ms too and decided on the re-check's read. No stored key is added.
      - Keep writes `hw.tasksSealBroken` with the current time before it reseals the stored list, as a load does (from
        v1.1.4, B33, D29), so the processors' 24 h hold (§4.8) also follows a live answer. A tab whose marker write
        fails (storage full) still reseals, and holds its own processor for 24 h.
    - On load: it writes `hw.tasksSealBroken` with the current time, reseals, and says to close the site's other tabs
      (a marker write that fails: as for Keep, above).
      The next v2 load checks the marker before anything else and turns its `shadow` backup into a `foreign` one.
      That shadow can be weeks old (a user who stays in `/v1/`), so v2 never offers a one-click Restore here. It
      counts the items changed or added since the shadow was taken (by `updatedAt`) and shows a non-blocking notice:
      "Your tasks were changed by an older tab on <marker date>. A copy from <shadow date> is in Settings › Data."
      Then it clears the marker, but only once the marker is more than 24 h old, so the processors' hold (§4.8) holds
      in both apps; until then it handles the same marker only once (it keeps the marker it handled in
      `mp.sealBrokenHandled`, written in the same critical section as the `foreign` backup and removed with the marker;
      v1.2.2's decision, built in v1.2.3). With no `shadow`, it only clears the marker, by the same rule.
  - **Prevention:**
    - **Tabs:** at least 14 days pass between the CP-1 deploy and the switch-over. CP-1 asks the owner to reload or
      close every open tab of the site, and the 1.1 notes ask every user to do the same.
    - **HTTP caches.** Today the old host sends HTML with no `Cache-Control` (browsers cache it heuristically, for 10%
      of its age), and Cloudflare adds `max-age=14400` to JS, CSS and images and caches them at its edge (measured
      on 2026-12-04 and 2026-12-05). A cached 1.0 document or script could otherwise run 1.0 code after CP-1, or mix
      1.0 and 1.1 scripts in one page. So:
      - the **drain**: the old host sends `Cache-Control: no-cache` on every response at least 7 days before the CP-1
        cutover (§8). Cloudflare's 4-hour `max-age` on JS, CSS and images is accepted: on scripts and styles because of
        the next point, and on images because they carry no code and classic 1.1 changes none (a later image change
        ships after the cutover's purge and its "Respect origin" rule). Cloudflare keys its edge cache on the query
        string: the 2026-12-05 check's cache-busted request missed;
      - classic 1.1 requests its local scripts and styles with a version query (v1.1.1), so a 1.1 page never runs a
        cached 1.0 script or stylesheet;
      - Cloudflare's cache is purged right after the cutover (v1.1.6);
      - back/forward and session restore can still revive a cached 1.0 page, because `no-cache` doesn't stop history
        loads. That is the stale-tab case, which the seal (above) and the reload-every-tab step cover.
- **Unreadable data.** If `hw.tasks` can't be parsed or isn't an array, nothing writes it.
  - Classic says "Your saved tasks couldn't be read; nothing was changed", offers "Export raw data", and blocks every mutation.
  - v2 opens read-only with the same offer.
  - Classic writes `hw.tasks` at load only when its inline-dataURL migration actually changed something.
  - **The same holds for `hw.mp_custom_themes_v1`, `mp.settings` and `mp.tiles`:** a key that doesn't parse to its
    expected type is never overwritten by a patch. That mutation is refused with an error, and v2 offers "Export raw
    data", then "Reset this group to defaults" (after a `prerestore` backup, since a reset restores the defaults).
    Classic 1.1's theme save no longer falls back to an empty list (today `loadCustomThemes()` does, so one save would
    wipe a malformed key).
  - **`''` counts as an empty value for every key but `mp.protectedFiles`, which classic reads as unreadable (v1.2.1).**
  - **Keys that hold no user data are replaced, never blocking.** `mp.protectedFiles` is derived: v2 recomputes it
    whole from the holders. A malformed `mp.pendingDeletes` is logged and replaced by an array holding only the new
    entries; any lost entries leave orphan files for the manual cleanup (v1.7.3). No user action is ever refused
    because of either key.
  - **A way out for `hw.tasks`.** Restore from a backup and Replace import stay available while `hw.tasks` is
    unreadable, after a confirmation: they replace the key as a whole, and their `prerestore` or `preimport` backup
    keeps the unreadable raw string.
  - **"Export raw data"** writes only the raw strings of the keys that failed to parse, each labelled with its key name.
    It never includes any other key, and never `mp.reminders*` (whose device token is a bearer secret).
- Accepted remaining risk: two tabs mutating within the same few milliseconds.

### 4.5 Settings keys

| Key | Holds |
|---|---|
| `mp.settings` | view, calendar mode, show-created, default color and icon, particles `{on, count, max}`, last light and dark theme, sort and filter, toolbar search, include attachments. Unknown fields are kept. Validated by one schema (types, enums, ranges) on load and on import. |
| `mp.tiles` | `{colors: [hex], icons: [fileId]}` |
| `mp.welcomed` | `'1'` once the one-time Welcome has been shown, else absent. **Frozen.** Per browser: never exported, imported or restored (built in v1.3.3, at the root from the switch-over). |
| `mp.lastSeenVersion` | The version string as `src/version.js` holds it (SemVer, e.g. `'1.3.3'`), the newest version whose What's new or first-load dialog was shown or silently marked; it only moves up. **Frozen.** Per browser: never exported, imported or restored (v1.3.3). |
| `mp.lastBackupBuild`, `mp.lastBackupVersion` | The build and version that took the last `prerelease` (or `pre2`) backup (§4.9). |
| `mp.lastRollOff` | `{build, date}` of the last pressure roll-off (`date`: its start, in decimal milliseconds; written before its first deletion, v1.2.4), which runs at most once per build (§4.9). |
| `mp.classic` | `'1'` or absent: stay on classic (A12, D26). **Frozen**. Only an explicit choice writes it: v2's "Always open classic" and classic 1.1's "Stay on 1.1" set it; v2's toggle, classic 1.1's "Move me to the new version" ("Open the new version" at `/v1/`) and `/v1/`'s "Try the new version →" link clear it. Only v2's boot script acts on it, from the switch-over on, and never for a `?v2` load; classic never redirects. Per browser: never exported, imported or restored. |
| `mp.reminders` | `{enabled, paused, includeTitles, defaults, allDayTime}`; an absent `paused` counts as false. With a device, `enabled: false` is turned off here with the server's data not yet deleted, and any other value than `enabled: true` with `paused` absent or `false` (a `paused` of another type, a missing or malformed value) counts as paused (v1.8.2). **Never exported or imported.** |
| `mp.reminders.device` | `{token, deviceId, topic}`, valid only with a token `^[A-Za-z0-9_-]{43}$`, an id `^[0-9a-f]{16}$` and a topic `^[A-Za-z0-9_-]{16,64}$`; anything else is no device (v1.8.2). **Secret:** never exported, imported, backed up or sent in feedback. |
| `mp.pendingDeletes`, `mp.protectedFiles` | File lifetime (§4.8). |
| `mp.cleanupCandidates` | `{"scannedAt": <ms>, "bytes": <n>, "ids": ["f_…", …]}`, ids sorted, unique, at least one: what the manual cleanup's last look found (§4.8, v1.7.3). Anything else, or a `scannedAt` after now, is no look. v2 only: never backed up, exported or restored. |
| `mp.lockGen` | A 16-digit decimal counter that v2 writes last in each hold of the `mp.tasks` lock that wrote anything, with the receipt lock `mp.tasks.gen:<counter>`, so the next holder can prove its reads fresh (§4.4, v1.2.3). v2 only: classic never reads or writes it. Never backed up, exported, imported or restored. |
| `mp.sealBrokenHandled` | The `hw.tasksSealBroken` value v2 has handled (§4.4), so a marker is turned into one `foreign` backup and one notice. Removed when v2 clears the marker. |
| `hw.schema` | `'2'` once v2 has taken its pre-2.0 backup (or at once on a profile with no key a backup would hold, v1.2.4; v2 checks it again inside the `mp.tasks` lock before any first-load step). A build that finds a higher value opens read-only with "Reload to update". |

**The `mp.settings` fields** (v1.2.1). The table names the fields, their valid values and their defaults; later versions
extend it (unknown fields are kept, so adding a field is safe; a rename after the switch-over is not).

| Field | Valid | Default |
|---|---|---|
| `view` | `'list'`, `'calendar'` | `'list'` |
| `calendarMode` | `'month'`, `'week'` (U2) | `'month'` |
| `showCreated` | boolean | `false` |
| `defaultColor` | a 3- or 6-digit hex color, or `null` | `null` |
| `defaultIconId` | a file id, or `null` (a file holder, §4.8) | `null` |
| `particles` | an object; its fields below | `{}` |
| `particles.on` | boolean | `true` |
| `particles.count` | a safe integer; shown clamped to 0..1,000,000 (D28) and then to at most `max` | 5,000 |
| `particles.max` | a safe integer; shown clamped to 0..1,000,000 | the larger of 10,000 and the count |
| `lastLightTheme`, `lastDarkTheme` | a string of 1 to 200 UTF-16 units (a theme id), or `null` | `null` |
| `sort` | `'manual'`, `'dueAsc'`, `'dueDesc'`, `'title'` (classic's `hw.sort` values) | `'manual'` |
| `filterType` | `'all'`, `'tasks'`, `'events'` (the type filter, v1.4.0) | `'all'` |
| `toolbarSearch` | boolean | `false` (D8) |
| `includeAttachments` | boolean | `true` (D6) |

**Seeding on the first v2 load:**
- Particles:
  - count = `hw.particlesCount` if it is a decimal integer string (`/^[0-9]+$/`), else 5,000;
  - max = `hw.particlesMax` if it is one (classic 1.1), else the larger of 10,000 and count;
  - both are capped at 1,000,000 (D28), and count is clamped to max;
  - on unless `hw.particles` is `'0'`.
  - Particles are seeded when shown: each of `on`, `count` and `max` that `mp.settings.particles` doesn't hold with a valid type comes from classic's keys by the rule above, read each time; the first change in the new app writes all three (v1.3.4). Nothing is written at load.
- Sort: `hw.sort` (manual, dueAsc, dueDesc, title) (seeded when shown, read each time; the first change in the new app writes `sort`, v1.3.6).
- `mp.lastSeenVersion` and `mp.welcomed` are never seeded: they are written only when a first-load dialog closes, or by the silent raise (v1.3.3, `firstLoadPlan`), in real mode, and only upward. A later planner adds no seed from `lastLoadedVersion`, which would suppress Welcome.
- Seeding is per field: a v1.3.3 `mp.settings` that holds only `lastLightTheme` and `lastDarkTheme` doesn't stop v1.3.4's or v1.3.6's seeding of the other fields.

### 4.6 Events in classic

v2 stores a dismissed event as `completed: true`, so classic shows it under Completed. An event that is over but not
dismissed shows in classic as an overdue task. A classic edit that clears an event's date leaves an undated event (§4.2).
Classic 1.1's "Clear completed" removes only completed items whose `kind` is absent or `'task'`, and keeps every item
with `kind: 'event'` and any kind a later version adds (**frozen** behaviour, v1.1.3), so clearing tasks in classic
never deletes events.

### 4.7 Themes

- `hw.mp_custom_themes_v1` and `hw.mp_active_theme_v1` are used by both apps.
- **v2 keeps its additions in top-level fields of a theme object** (`shadow`, and a `v2: {…}` object), never as new keys
  inside `vars`.
- **Classic 1.1's theme saves are read-modify-write** (**frozen** behaviour, v1.1.2). Save, delete and import re-read
  the key and patch by id. Overwriting a theme merges `vars` (`{...existing.vars, ...edited.vars}`) and keeps the other
  fields, so a classic re-save never strips what v2 added.
- **Every theme value is validated before it is applied**, on load and on import:
  - colors must parse as colors (v2: hex with 3, 4, 6 or 8 digits, and `rgb()`/`rgba()` and `hsl()`/`hsla()` with
    commas; no named colors and no space-separated syntax, v1.2.5);
  - shadows must match a strict pattern;
  - no `url(` or `image-set(`;
  - at most 64 characters.

  Invalid values are skipped, never written back.
- v2 writes `hw.mp_active_theme_v1` only when the user picks a theme. An unknown or invalid active id shows Midnight
  without overwriting the key.
- What the new app stores (v1.6.0): the eleven `vars` as `#rrggbb`, the four particle numbers, and `shadow` where the
  theme has one. An overwrite in the editor replaces a known value it can't read, after saying so. A save and an import
  count as the user's pick of what they stored, and deleting the active theme leaves the active key.

### 4.8 File lifetime

- **Holders.** A file record is in use if its id appears in `hw.tasks` (`iconId`, `attachments[].id`) or in
  `mp.protectedFiles`. That second key (**frozen**: a JSON array of ids) lists every id held by v2-only data:
  - saved icon tiles;
  - the default icon;
  - every backup.

  v2 recomputes it inside the `mp.tasks` lock, from a fresh listing: on load, every 20 minutes, and whenever a holder
  changes (§4.4). A backup's ids come from its record's `fileIds` (§4.9); no backup blob is ever parsed for this.
  Classic 1.1 trusts this key alone for every file outside `hw.tasks`, so:
  - **It shrinks only on a complete view:** `hw.tasks`, `mp.tiles` and `mp.settings` each parse to their expected
    type, IndexedDB is available, the `b_` listing succeeds and every record can be read. Otherwise the recompute only
    adds ids (a union with the stored value, plus a conservative `f_[a-z0-9]+` scan of any raw string that didn't
    parse) and never removes one. An unreadable `mp.protectedFiles` protects every file (both processors stop on
    it), so only a complete recompute replaces it.
  - **Protection comes before removal.** Within a critical section, the new value (the union of the old and new
    holders) is written before any reference leaves `hw.tasks`; if that write fails, the action is rolled back
    (§4.11). A new backup's `fileIds` are added before its record is written, in the same lock; if that fails,
    nothing is written and the backup counts as failed (v1.2.2: so no tick can delete a file the new record holds).
- **The set of holders is frozen from v1.2.2:** `hw.tasks`, the icon tiles, the default icon and the `b_` records
  (through their `fileIds`). A rolled-back build recomputes `mp.protectedFiles` from the holders it knows, so a holder
  added later would lose its protection. A new holder therefore needs a §9 decision and must be visible to the rollback
  floor's `refs.js`.
- **Deferred deletion.** Nothing is deleted at the moment of an action. There are four exceptions, all records that
  nothing ever referenced (§4.4): those written for an item whose inline-data move failed or lost its compare-and-swap;
  those written for a save that then didn't commit (a failed or expired put, a refused commit, a commit that classic's
  inline gate declines or that a failed Put back write drops, a cancelled save-as-new; `sync-save-as-new` pins it;
  a save whose own `hw.tasks` write fails is not among them: its change stays on screen (§4.11), so classic from
  v1.1.3 queues its new records like any release; in v2, the records of a dialog save whose result is anything but
  written, a failed `hw.tasks` write included (v2 rolls back, §4.11), and every attempt puts its files afresh
  (v1.3.7)); those written by an import or restore
  attempt that ended before it wrote `hw.tasks` (it failed, was refused, or the user cancelled at its question); and,
  after a failure past that commit, the records the action wrote that nothing it wrote references.
  - An action that stops using a file appends `{id, notBefore: now + 24 h}` to `mp.pendingDeletes` (**frozen** format).
  - Any tab of either app (classic from v1.1.3) processes due entries on load and every 20 minutes.
  - For each due entry it re-reads `hw.tasks` and `mp.protectedFiles` (v2 also checks the tiles, the default icon and
    every backup's `fileIds`), deletes the record only if nothing references it, and drops the entry either way.
  - **A due entry deletes nothing while the queue holds another entry for the same id whose `notBefore` is still in
    the future**, wherever it sits in the queue (the due entry is dropped all the same). That entry decides, so a file
    is deleted no sooner than 24 h after its last release (**frozen**, both apps: classic from v1.1.3, v2 from v1.2.2;
    D27).
  - It deletes only ids matching `^f_[a-z0-9]+$` and drops any other entry (**frozen**, both apps). A stray reference
    to a backup record, e.g. an imported `iconId: "b_pre2_…"`, can therefore never delete the backup.
  - If any holder can't be parsed or read, it deletes nothing. A backup counts as readable when its record's `fileIds`
    is valid, whatever its blob holds, so a `preimport` taken while `hw.tasks` was unreadable never stops deletion.
  - **It deletes nothing while `hw.tasksSealBroken` holds a finite number within 24 h of now**, either way; it checks
    before the first delete and before each entry, and a value that isn't a finite number is ignored (**frozen**,
    both apps: classic from v1.1.3, v2 from v1.2.2; D27). Only a classic 1.0 tab's write leads to the marker (a 1.1
    load that finds the broken seal writes it, and from v1.1.4 Keep too, B33), and within that window a 1.1 tab may
    still put back a list that references a file the 1.0 list dropped. So v2's load, which clears the marker (§4.4),
    leaves it in place until it is 24 h old: the hold holds in both apps. A classic tab whose marker write fails
    (storage full) holds its own processor for 24 h.
- **Roll-off and deletion.** When a backup rolls off its retention or the user deletes it, the ids that only it held
  are queued in `mp.pendingDeletes` before its record is deleted (a failed append keeps the record). A record that can't
  be read is deleted all the same (a timeout excepted); it queues the ids of `mp.protectedFiles` and of the queue that no
  other holder holds (v1.2.2).
- The 24 hours cover undo windows, other tabs and dialogs left open. Known limit: if a classic edit dialog stays open
  for more than a day while another tab deletes that task, saving brings the task back without its files. The new app
  checks, after protecting it, that a saved icon's record still exists before it writes a reference to it (v1.4.4).
  A second known limit: a classic import that names a stored file by its bare id, and is still between its check of
  that id and its commit when the file's queue entry falls due (a slow put, or a question left open that long), loses
  the file. Classic takes no lock, so the new app can't close it.
  A third, new with the cleanup (v1.7.3): a classic save or import that has stored its new files and waits at a
  question ("Save your changes as a new task?", or the import's inline or marker question) names them nowhere yet, and
  classic records carry no `addedAt`, so a look counts them as unused. If the question stays open through the look, the
  press a day later and the 24 h after it, OK writes a task whose files are gone.
- **Sharing.** Several items, tiles and the default icon may share one file (classic duplicates already do). There are no copies.
- **A record is written once.** A file record is written under a fresh id and never again under an id that has
  held a record: a changed file is a new record with a new id. Classic caches a file's kind and raster per id for the
  page (v1.1.3) and keeps one object URL per file id while a card shows it (v1.1.4), so a record rewritten in place
  would show its old bytes, typed by its old kind, until a reload. Both classic versions write each record under a new
  random id (1.0: 8 base-36 characters from `Math.random`; 1.1: 12 from `crypto.getRandomValues`) with `put` and no
  existence check. (Frozen, both apps.)
- **Old orphans** (files nothing references, left by v1.0) are removed only by the manual, two-phase cleanup (v1.7.3, D4):
  a look records them in `mp.cleanupCandidates`; at least a day later a press, confirmed by the user, reads every holder
  again and puts those still unused into the queue above. The press deletes nothing itself.

### 4.9 Backups (v2)

- **Where.** Backups live in IndexedDB `files` as `{id: 'b_<kind>_<timestamp>', blob, name, type: 'application/json', kind, createdAt, app, build, size, fileIds}`. `<timestamp>` is `createdAt` in decimal milliseconds; a second backup of one kind in the same millisecond takes the next one. v2 adds `addedAt` (the put's time) to every record it writes.
  - `fileIds` is the sorted list of `f_` ids the backup's keys reference, computed once when it is written. For a key
    that doesn't parse (a `preimport` taken while `hw.tasks` was unreadable), it comes from a conservative scan of the
    raw string for `f_[a-z0-9]+`. It is part of the frozen holder set (§4.8).
  - The blob is JSON `{format: 'mp-backup', version: 1, kind, createdAt, app, build, keys: {<key>: <raw string>}}`.
    It never leaves the browser in this form (Export converts it, below). It holds every `hw.*` key, `noFirstVisit`,
    `lastLoadedVersion` and the `mp.*` keys, except `mp.reminders.device`, `mp.pendingDeletes`, `mp.protectedFiles`,
    `mp.cleanupCandidates` and `mp.lockGen`.
- **Kinds, and how many are kept:**

  | Kind | Taken | Kept |
  |---|---|---|
  | `pre2` | once, before v2 first writes anything, and before anything else on that load; never a second time. It also counts as that build's `prerelease` (it sets `mp.lastBackupBuild` and `mp.lastBackupVersion`), so that load writes one backup, not two. A profile with no key a backup would hold takes none (nothing to back up); that load still sets `hw.schema` and the two build keys (v1.2.4). | until the user deletes it |
  | `prerelease` | on the first load of each new build (`mp.lastBackupBuild` differs), so every deploy gets one, rc builds of one version included. A **rollback** load (its version is lower than `mp.lastBackupVersion`) takes none and leaves both keys alone. A profile with no key a backup would hold takes none either, and still sets the two build keys (v1.2.4). | the newest 3, plus every one from the last 30 days |
  | `daily` | on the first load or 20-minute tick of each local day (none on a day that already has a `pre2`, `prerelease` or `daily` backup, or while a `daily` is dated ahead of the clock, or for a profile with no key a backup would hold, v1.2.4) | the newest 3 |
  | `preimport` | before every import | the newest 3 |
  | `prerestore` | before every restore | the newest 3 |
  | `foreign` | when the seal catches old code (§4.4) | the newest 3 |
  | `shadow` | after v2's own writes (debounced 5 s; not while a marker v2 hasn't handled is set, v1.2.3), and on each load where the seal matches and no `hw.tasksSealBroken` marker is set | 1 |

- **Order on load.** Every automatic backup is taken before the store accepts writes, before the migration and
  before the deferred-deletion tick. In v2 they run in the store's one load critical section: v1.2.4's backups, then the
  marker and the seal checks, then the `shadow`, then the migration (v1.2.3).
- **One tab at a time.** The first-load steps (the automatic backups, the migration, and setting `hw.schema`,
  `mp.lastBackupBuild` and `mp.lastBackupVersion`) run inside the `mp.tasks` Web Lock. Each condition is checked
  again inside the lock (the last backup's build, the day of the last `daily`, a `b_pre2` record, `hw.schema`, the
  `hw.tasksSealBroken` marker and the seal), and its result is recorded before the lock is released. The `daily` check
  on the 20-minute tick does the same. So several tabs reloading together (an update, the switch-over) take one
  backup, run one migration, and turn a marker's `shadow` into one `foreign` backup. IndexedDB work inside the lock
  has deadlines (§4.4).
- Backups hold their files (§4.8) until they are deleted or roll off.
- **No backup, no action, for the hard gates only.** If `pre2`, `preimport` or `prerestore` can't be written, the
  action that needed it doesn't run: no migration, import or restore. The user is told why and offered "Export now".
  When `pre2` fails, the read-only notice also lists any existing backups with Delete, to free space and reload.
- **The other automatic backups** (`prerelease`, `daily`, `shadow`) never lock the app.
  - If a `prerelease` or `daily` backup fails with a quota error (`QuotaExceededError`; often a full disk, since
    browsers shrink an origin's quota with free space), a **pressure roll-off** may run. A timeout, an abort or any
    other error never runs it: it only shows the notice below and leaves `mp.lastBackupBuild` unchanged.
    - It deletes one eligible backup at a time, oldest first, and retries the failed write after each. It stops as soon
      as the write succeeds, a retry fails with anything but a quota error, or nothing eligible is left.
    - A failed `daily` may delete only older `daily` backups. A failed `prerelease` may delete `daily` backups first,
      then `prerelease` backups other than the newest; one from the last 30 days only once every `daily` is gone.
    - It never deletes `pre2`, `foreign`, `preimport` or `prerestore`: only the user deletes those.
    - It runs at most once per build, recorded in `mp.lastRollOff`, which is written before its first deletion; a
      roll-off that can't write it doesn't run (v1.2.4), so reloads on a full device never delete more.
  - A failed `shadow` write never triggers a roll-off: the previous shadow stays.
  - If a backup still fails, a persistent notice (shown once per load) says "Couldn't save a safety backup" with the
    cause ("storage is full", or "storage didn't respond"), with Export and "Manage backups". `mp.lastBackupBuild`
    stays unchanged, so the next load retries, and the app continues normally.
  - Deleting backups stays possible in read-only mode (except while a newer `hw.schema` is stored: that build may
    have holders this one doesn't know, so it writes nothing, D31, v1.2.4).
- **Restore** (Settings › Data) is grouped and selective, like import. Each key belongs to exactly one group:

  | Group | Keys | How |
  |---|---|---|
  | Tasks (always) | `hw.tasks` | Replace, through the store's patch path, which writes the seal. Inline dataURLs (in a `pre2` from before classic's IndexedDB step) go through the same move to IndexedDB as an import. |
  | Themes (checkbox, off) | `hw.mp_custom_themes_v1`; `hw.mp_active_theme_v1` | Custom themes merged by id (the backup's theme replaces the local one with its id; local themes it lacks stay). The active theme is restored only if that theme exists. |
  | Tiles and defaults (checkbox, off) | `mp.tiles`; the default color and icon in `mp.settings` | Merged: tiles by value, defaults field by field. |
  | Settings (checkbox, off) | the other `mp.settings` fields | Validated by the `mp.settings` schema, field by field. |
  | Never | `hw.tasksSeal`, `hw.tasksSealBroken`, `hw.schema`, the classic keys (`hw.sort`, `hw.particles`, `hw.particlesCount`, `hw.particlesMax`, `hw.autosaveAttachments`), `noFirstVisit`, `lastLoadedVersion`, `mp.welcomed`, `mp.lastSeenVersion`, `mp.lastBackupBuild`, `mp.lastBackupVersion`, `mp.lastRollOff`, `mp.classic`, `mp.reminders*`, `mp.pendingDeletes`, `mp.protectedFiles`, `mp.cleanupCandidates`, `mp.sealBrokenHandled`, `mp.lockGen` | — |

  - **Safety net:** a `prerestore` backup first; a confirmation with counts for each group; one Undo that covers every
    group written; and a list of the items whose files are missing. The count of items changed since is by content
    (an item the backup lacks or holds differently); an inline file that can't be decoded comes back inline (v1.2.5).
  - The confirmation also says how many items changed or were added since the backup was taken, and so will be
    reverted (e.g. "14 items changed since this copy will go back to how they were").
  - A group key the backup holds as absent or unreadable is not in the backup for that group; the other groups still
    restore (v1.2.5).
- **Export** of a backup produces a standard export v2 (§4.13), with the files it holds inlined, named
  `todo-backup-<kind>-<YYYY-MM-DD>.json`. Import, and classic import for the tasks, can read it like any other export.
  A backup whose `hw.tasks` doesn't parse exports as "Export raw data" of its keys (§4.12's format), so the unreadable
  string it keeps can leave the browser (v1.2.5).
- **Migration runs once:** "already migrated" means `hw.schema` is `'2'` **or** a `b_pre2` record exists. It gates only
  `pre2` and setting `hw.schema`. The inline-data move (§4.4) is not part of it: it runs on every load where a loaded
  item still holds inline data, as classic does, in the background after the first render, taking the `mp.tasks` lock
  only for each item's patch. A `b_pre2` record with no `hw.schema` of `'2'` (its write failed) gets `hw.schema` set
  on the next load; a store that can't list its backups while `hw.schema` isn't `'2'` takes no `pre2` and opens
  read-only, since it can't know that none exists, unless the profile holds no key a backup would hold (v1.2.4).
- **Settings › Data** lists the backups with their date, app version, item count and size, each with Restore, Export
  and Delete. A `prerelease` backup is labelled "Before <version>". The tab also says that Safari may delete a site's
  data after 7 days without a visit unless the app is installed to the Home Screen, so iPhone users should install it
  or export regularly (the same line is in ABOUT).

### 4.10 Preview mode (v1.3.1 to v1.3.8; retired at the switch-over)

Until the switch-over (v1.3.9) the new app ran at `/next.html` in preview mode, so nothing it did could touch real data. **Since the
switch-over no page declares preview mode** (`/next.html` answers a 308 to `/`): the mode's code, its adapters and its unit tests stay,
dormant, until a clean-up; what stays live is the copy's lifecycle below. The text up to "After the switch-over" is the mode as it was.
- **Its own database.** The preview keeps everything in `mpPreview`, a separate IndexedDB with stores `kv` (its copy of
  the keys: `{ key, value }`, keyPath `key`) and `files` (keyPath `id`, as classic's). It writes **nothing** to `localStorage`.
  - At run time the copy lives in memory and is written back to `mpPreview` shortly after each change.
  - Only one preview tab runs at a time (Web Lock `mp.preview`); its in-lock calls take a page-local queue, never `mp.tasks` (v1.2.2); a second one says so (a browser without Web Locks can't run the preview; a page leaving for the back/forward cache releases the lock and reloads when it returns).
- **The copy.** On first open, and on "Reset from real data", it copies the `hw.*` keys, `noFirstVisit` and
  `lastLoadedVersion`, and runs the same first-load steps (v1.2.4) on the copy. The copy lives in `kv` as one record per
  key, with the meta key `preview.copiedAt` (meta keys start with `preview.` and are never copied keys); it is written in one
  transaction, and Reset replaces `kv` and the preview's own `files` (its file and backup records) in one transaction, then
  reloads (v1.3.1).
- **Files:** it reads real file records and writes or deletes only in `mpPreview`, which it checks first.
- **Enforced isolation:**
  - in preview mode the real adapters are read-only and throw on any write (§3);
  - every e2e test that opens `/next.html` uses a fixture that snapshots every `localStorage` key, every
    `masterProcrastinator` record and that database's version before and after, and asserts they are identical.
- **What the preview doesn't exercise:** real-mode storage (the seal, `storage` events, the `mp.tasks` lock, real
  backups, deferred deletion, classic side by side). Those paths were tested in e2e on the dev-only `/real.html` with
  fixture data (§6) from v1.3.1 until the switch-over, and run at `/` since.
- **Banner:** "Preview: changes here don't affect your real tasks", with "Reset from real data" and "Open the real app".
- Files deleted later in the real app may show as missing in the preview.
- **After the switch-over** (the lifecycle was built in v1.3.8 and tested on `/real.html`; the switch-over turned the
  lifecycle and the Welcome offer on at the root, where they now run and are tested):
  - the real app checks whether a preview copy exists without creating one: `indexedDB.databases()` where available,
    otherwise an open of `mpPreview` that aborts its upgrade when `oldVersion` is 0;
  - the Welcome dialog offers to delete the preview copy;
  - otherwise it is deleted automatically 30 days later. The deletion date lives in `mpPreview`'s own `kv` store; it is
    `preview.deleteAfter` in `kv`, written by the first real-mode load that finds the copy (30 days from then); a load at
    or after it deletes the database unless a preview tab holds `mp.preview`, which postpones it;
  - until then Settings › Data lists it with Export and Delete;
  - a browser that is always sent to `/v1/` (`mp.classic` `'1'`, A12) never runs this lifecycle, so its preview copy
    stays until the user opens the new version (then the 30 days start, or the Welcome offers to delete it) or clears
    site data. Accepted: the copy holds nothing the real stores lack.
- **Preview-mode tests retired at the switch-over,** except the tests for detecting and deleting the copy. Every test
  takes its entry URL from `tests/helpers/urls.js` (§6), so the switch-over moved the real-mode tests from `/real.html`
  to `/`, and the classic tests from `/` to `/v1/`, by changing the constants in `urls.js` and `paths.js`. The isolation fixture
  went with the preview specs; `tests/helpers/snapshot.js` with `isolationDiff` (which compares `mpPreview` too) proves that an
  always-classic visit writes nothing.

### 4.11 Write failures

- A failed `localStorage` write (quota) is fatal for that action:
  - v2 rolls the in-memory state back;
  - shows a persistent error with "Export now";
  - never reports success.
- A failure after an action's commit point (an import's or restore's `hw.tasks` write, §4.4) isn't rolled back: the
  tab re-reads storage and reports what was saved and what wasn't.
- Imports check the projected size before writing anything.
- Classic 1.1 shows an alert instead of failing silently (B20).

### 4.12 Frozen cross-app formats and behaviours

| Key, record or behaviour | Format | Read by | Written by |
|---|---|---|---|
| `hw.tasks` | item array (§4.2), read-modify-write | both | both |
| `hw.tasksSeal` | `"<length>:<8 hex>"`: 32-bit FNV-1a over the UTF-16 code units of the exact `hw.tasks` string (§4.1; vectors in `tests/fixtures/seal-vectors.json`), written before `hw.tasks` | both | both |
| `hw.tasksSealBroken` | timestamp in ms; set when classic finds a broken seal on load, and from v1.1.4 when its Keep reseals an older tab's list (B33, D29) | both (classic: the Put back rule, §4.4; the processors' 24 h hold, §4.8) | classic sets; v2's keep after a failed `foreign` backup sets it too (D30); v2 clears it once it is 24 h old (§4.4) |
| `attachments[]` | `{id,name,type}`; a legacy attachment with a `dataURL` and no `id` is kept as it is until moved | both | both |
| IndexedDB `f_…` | `{id, blob, name, type}` (+ `addedAt` from v2) | both | both |
| `mp.pendingDeletes` | `[{id, notBefore}]`, read-modify-write | both | both |
| `mp.protectedFiles` | `[id]`; written before a reference is removed, and shrunk only on a complete view (§4.8) | both | v2 |
| `mp.classic` | `'1'` or absent | both | both, only on an explicit choice (§4.5, D26) |
| `mp.reminders.enabled` | boolean inside `mp.reminders`; a value that doesn't parse counts as off | v2; classic at `/v1/` from v1.8.2 (this field only, D26) | v2 |
| `hw.particlesMax` | a decimal integer string from 0 to 1,000,000; `hw.particlesCount` is read with the same cap (D28) | classic (v2, to seed until the first change, §4.5) | classic |
| `hw.mp_custom_themes_v1` | as today, plus v2's top-level fields; classic saves patch by id and merge `vars` | both | both |
| `hw.mp_active_theme_v1` | theme id | both | both |
| `mp.welcomed` | `'1'` or absent; per browser, never seeded, exported, imported or restored (§4.5) | v2 | v2 (`tx.markSeen`, v1.3.3) |
| `mp.lastSeenVersion` | the version string as `src/version.js` holds it; only moves up; per browser, never seeded, exported, imported or restored (§4.5) | v2 | v2 (`tx.markSeen`, v1.3.3) |
| Deferred deletion | deletes only ids matching `^f_[a-z0-9]+$`; any other entry is dropped; a due entry deletes nothing while the queue holds another entry for the same id whose `notBefore` is still in the future (§4.8) | both | both |
| File references on import | a bare id (no dataURL) is kept only if it is an `f_` id whose record exists; otherwise it is dropped. The export markers `iconOmitted` and `attachments[].omitted` are dropped and never stored | both | both |
| File holders | `hw.tasks`, the icon tiles, the default icon, the `b_` records through their `fileIds` (§4.8, §4.9); a new holder needs a §9 decision | both | — |
| Inline files | the move runs on every load, atomically per item, with a compare-and-swap patch per entry and a deadline per put (an expired put is aborted and its pre-chosen id deleted); a failed move leaves the item's inline data unchanged and deletes the records it wrote; no writer removes inline data that wasn't moved; those items are read-only until moved, except a delete after its own confirmation and classic's replacing import, after its own question (v1.1.3, D27); an import or restore attempt that ended before it wrote `hw.tasks` (it failed, was refused, or the user cancelled at its question) deletes the records it wrote, and after a later failure only those that nothing it wrote references (§4.4) | both | both |
| Unreadable shared keys | `hw.tasks` and the themes key, if they don't parse to their type, are never overwritten by a patch, and the mutation is refused; a malformed `mp.pendingDeletes` is replaced by a fresh array (§4.4) | both | both |
| "Export raw data" | only the raw strings of the keys that failed to parse, labelled by key; never any other key, never `mp.reminders*`. The file is 2-space JSON with the keys in the order `rawExport` (`1`), `exportedAt` (an ISO time), `keys` (key name to raw string), named `master-procrastinator-raw-<YYYY-MM-DD>.json` with the UTC date of `exportedAt` | — | both |
| Classic "Clear completed" | removes only completed items whose `kind` is absent or `'task'`; items with `kind: 'event'`, and any kind added later, stay (§4.6) | — | classic |

A unit test pins these formats, and the characterization suite pins classic's behaviours. Changing one needs a §9
decision and a classic compatibility patch.

### 4.13 Export v2 and import

**Export:** `{format: "master-procrastinator", version: 2, app: "<semver>", exportedAt, tasks, tiles, defaults, themes, settings}`.
- Tiles have their icons inlined as dataURLs.
- `settings` is `mp.settings` only: no `mp.reminders*`, nothing secret. `tiles` is `{colors, icons: [dataURL]}`;
  `defaults` is `{color, icon: dataURL | null}` (the default color and icon, which `settings` leaves out); `themes`
  holds the stored custom themes; a malformed group is left out; with "Include attachments" off, tile and default icons
  are left out too, and inline data still passes through (§4.4) (v1.2.5).
- Files are inlined as in v1 exports (`iconDataURL`, `attachments[].dataURL`).
- With "Include attachments" off:
  - attachments become `{name, type, omitted: true}`, with no id;
  - the icon becomes `iconOmitted: true`, with no `iconId`.

  Both importers then drop the reference cleanly, and neither stores the markers themselves (§4.12): today classic's
  import keeps unknown item fields, so classic 1.1 deletes them explicitly (v1.1.3). v2's export computes them fresh.
  Classic 1.1 writes the same markers while file storage is down, after the user agrees to export without the
  stored files (v1.1.3, the owner's Q1, D27), and from v1.1.4 for a stored file whose bytes can't be read, which it
  names after the download (B35). From v1.1.4 classic writes the file from parts, one `Blob` per stored file's data
  URL, and the bytes are those of one `JSON.stringify(..., null, 2)` of the same tasks.
- **The export's `version` never changes how item fields are read.** A version-1 file from classic 1.1 can carry every
  v2 item field (`kind`, `dueTime`, `updatedAt`, …), and import reads them exactly as in a v2 file.
- Classic can import a v2 export, because it reads only `data.tasks` and ignores unknown keys.

**Import (v2)** accepts every export shape ever made (one fixture per shape, §6), and nothing else. A file in any other
format, including the internal `mp-backup` format (§4.9), is refused with an explanation, and import never writes raw
keys. File types outside the safe lists (v1.1.3) are stored as `application/octet-stream` (the record's type and its Blob's own type; a restore's move keeps a stored
item's types, v1.2.5). File references follow §4.12.
- **A preview comes before anything is written**, e.g. "12 new, 3 updated, 2 conflicts, 40 unchanged; tasks you deleted
  here come back if they're in the file". It also lists the settings that would change, and has checkboxes for tiles,
  themes and settings (settings off by default). The tiles box covers the default color and icon, as §4.9's restore
  group does. An import that would change nothing writes nothing and takes no backup, and one whose ticked group is in
  the file while that group's key is malformed is refused before anything is written; a group the file doesn't hold is
  never checked (v1.2.5). A tile list that holds an entry the schema refuses is left as stored, and the import says
  which (v1.2.5).
- **Settings from a file:**
  - they are validated by the `mp.settings` schema;
  - numbers are clamped to their ranges; a particle max above the user's own max is ignored;
  - nothing that turns on a feature that sends data is ever imported.
- **Merge, by id:**
  - **Identical content** (every field except `updatedAt` and `importedFrom`; files compared by name, type and SHA-256,
    an item's files as its export would write them; files of one import with the same bytes, type and name are one
    record): skipped. The attachment lists are compared as an **alignment** (v1.2.5): each imported entry pairs with a
    local one or stands for nothing, in order, and so does each local one, and the items are the same when every entry
    does either. An imported file pairs only with a local file equal to it. An export marker carries no file and its
    first import stored none, so it pairs with a local entry of its name and stored type (equal types, or both naming
    one stored type under the local record's first 32 bytes: a file classic labels `application/msword` is stored as
    `application/octet-stream` by v2) and otherwise stands for nothing, whatever its neighbours are; an `iconOmitted`
    equals any local icon and none. A local entry whose record is missing pairs with a marker of its name and type or
    stands for nothing (an export with files leaves it out, one without writes it as a marker); a local entry whose
    bytes can't be read pairs with a marker of its name and type only, and an entry that can't be read at all (an
    inline file that doesn't decode) makes the items differ. So `[marker a, marker a, file a]` equals `[file a]`, and a
    marker against a local file of another name differs. A table of the two lists is bounded (1,000,000 cells, and 4,000,000 for all the comparisons of one
    decision); past a bound the items count as different content, so a conflict copy is made, never a silent merge.
  - **Different content, and the imported `updatedAt` is strictly newer:** the imported item wins.
  - **Different content, and the local `updatedAt` is strictly newer:** the local item is kept, counted as "kept (yours
    is newer)".
  - **Different content, and the two `updatedAt` are equal or either is missing:** both are kept, unless some local item
    already has identical content. The imported copy gets a new id, `importedFrom` = the original id, and
    " (imported)" after its title, and is listed as a conflict. Importing the same file twice therefore adds nothing the second time.
    A conflict copy is placed like an inserted item.
  - When the imported item wins or is copied, an export marker keeps the local file in its place with its name and
    type, so an export made with "Include attachments" off never strips the local files (v1.2.5).
  - A file item with no usable id (absent, empty, not a string, or repeated in the file) gets a new id and is inserted
    only when no local item has identical content, so the twice rule holds for it too (v1.2.5).
  - **Ids missing locally** are inserted: active items after the last active item, completed items at the end.
  - **Themes** (when ticked): identical ones are skipped; a theme whose id exists here with different content is added
    as a copy with a new id and " (imported)" after its name. **Tiles:** the union. **Settings:** the rules above.
- **Replace:** replaces the whole list, except the local items whose inline data never moved, which it keeps and counts
  (§4.4) (v1.2.5).
- **For both:**
  - a `preimport` backup first;
  - the writes follow §4.4's order: file puts, then `hw.tasks` (the commit), then themes, tiles and settings. A failure
    after the commit reports a partial result (§4.11);
  - files are written only for items that are inserted or win;
  - files no longer used go to deferred deletion (§4.8);
  - an Undo toast that reverts every group the import wrote: tasks by inverse patches (Merge) or from the backup
    (Replace, with a warning that changes made since the import are discarded), and themes, tiles and settings from the
    `preimport` backup.
- **Size guard:** nothing is written, and the user is told why, if the new `hw.tasks` would pass about 4.5 MB or the
  files would pass the storage estimate, or if the next value of a theme, tile or settings key would pass 512 KiB
  (v1.2.5: a file's theme keeps its unknown fields, so without a bound one import could fill the quota).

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
  - Reduced motion draws a static field. Without WebGL, the controls are disabled with an explanation, and nothing throws
    or logs an error (the renderer is created only after a WebGL context could be made). The renderer is handed the context the module made on the page's canvas (v1.3.4), so three.js never asks for one itself.
- **Reminders (O24, A3, U3):**
  - Lead times: 1 day, 1 hour, or a custom number of minutes, hours or days. An item can have several; Notifications sets the defaults.
  - A date-only item counts as due at the **all-day reminder time** (a setting, default 09:00 local), so "1 day before" fires the day before at 09:00.
  - A lead time's whole days move the date and keep the wall-clock time; the rest counts as elapsed time (v1.2.0).
  - Completed and dismissed items have no reminders.
  - The client computes absolute fire times and sends its whole schedule, so a time-zone change is handled at the next sync.
  - Reminders are sent only by the site's own server: same origin, no server-URL field (D17). Details, including the sending budgets, are in v1.8.0–v1.8.2.
  - **Turning reminders off deletes this device's data from the server** (its topic, schedule and titles). Turning
    "Include titles" off syncs at once without titles. Other devices can be removed from the device list.
- **Theme toggle 🌗 (B12):** switches between the last-used light theme and the last-used dark theme, so a picked theme isn't lost.
- **Force Dark (U6), as Folio does it:**
  - light themes declare `color-scheme: only light`, and dark themes `dark`, on `:root` and in the meta tag;
  - under detected forcing, the app falls back to a dark theme and paints user-chosen colors pre-inverted (v1.6.1). v1.3.2's probe
    found that Chromium's forced dark (`WebContentsForceDark`) darkens a page that declares `only light`: the declaration
    protects the dark themes, and v1.6.1's probe and fallback protect the light ones;
  - with a dark system preference Chromium leaves the app's pages alone; with a light one it repaints dark themes too.
- **Search, filter and sort (O26):** they live in the ⋯ menu.
  - A toolbar Search button can be switched on in Settings › General (off by default); it sits left of Select (v1.4.3).
  - Sort: manual (the default), due date ascending or descending, title.
  - Filter by text, plus a type filter (All, Tasks, Events) from v1.4.0.
  - The text filter matches the title and the description, and an event's location, in Active, Completed and Past (a section that can't
    hold the chosen type is hidden while the type filter is on); the sort orders Active only, with undated
    items last; within a date, items with a time come first in time order and date-only items after them (a date-only
    item is due by the end of its day), and Due date, latest first reverses this; drag reorders Active only (v1.3.6).
  - A toolbar Search button can be switched on in Settings (off by default).
  - Drag reordering is disabled while a filter or a non-manual sort is active; so are Move to top, Move to bottom and Swap with…, and the "＋ New task here" lines are not shown (v1.4.2).
- **Due times (O7):** a task with a due time is overdue from that minute, on its due day too; a date-only task from the next day.
- **Week start:** Monday, in the month grid and in Week alike (the owner, 2026-12-23; v1.5.1). It replaces the mockup's Sunday and its week strip that starts today.
- **Calendar (O21, U2, U7; v1.5.0, the week v1.5.1):**
  - List | Calendar stands right after "Active (n)", and only the calendar is wider than the list, so nothing in the shell moves at a switch or a load.
  - Each tab keeps its own view. The last choice is what a new or reloaded page opens with; a view that comes with an import or a restore shows after a reload.
  - The calendar shows every item, whatever the list's search, type filter and sort. Search, Filter, Sort and Select items in the ⋯ menu go to the list, which is then the
    remembered view. Show date created is disabled in the calendar.
  - Within a day, items with a time come first in time order, then the date-only ones, as in the Due date sort. Completed tasks and dismissed or past events stay on their
    day, struck through; an overnight event shows on the day it starts.
  - Below the month: every overdue task (only while the current month is shown), and the open items with no date.
  - On a phone a dot opens its item, and tapping the day lists it under the month. Two dots fit side by side, so their touch areas share a small strip.
  - Week (v1.5.1) is the week from Monday to Sunday that holds the day shown, this week at first, with today marked. ‹ and › move a week, and Today comes back. What was due
    before Monday is in ‹, in Month or in the overdue note (shown with this week only); an event is on the day it starts. A calendar left on this week moves on when a new
    week begins, as Month does with a new month; one left on another week stays there.
  - The notes stand below the week as below the month, undated items included. Month and Week each keep their own place while the page is open.
  - Month or Week, like the view, is each tab's own; the last choice opens a new or reloaded page, and one from an import or a restore shows after a reload.
  - Drag to reschedule (v1.5.2): everything in the calendar can be dragged to another day, the notes' items too, and only the date changes (a completed or dismissed item
    stays so); dropped on a day that is over, an event is past and a task overdue at once; every move has an Undo. An item that can't move doesn't start and says why, and one
    whose date another tab changed is not moved. At 960 px and narrower a finger or a pen scrolls from a row and drags it by its ⋮⋮; the notes' items are not dragged by finger
    or pen there. A live card's ⋯ has Move to date…, under any search or sort, which only sets a date; there are no arrow keys between days. A line under the calendar says
    items can be dragged or opened, unless nothing can be changed. While another tab is busy a moved item stays on its old day, and can't be moved again until it is saved.
  - At 960 px and narrower the seven days are stacked. On a phone, Month | Week and ‹ Today › take a second row under the title, in the month too.
  - Rail (v1.5.3): from 1200 px it stands right of the list, below that it is a block above the list, closed at every load; both are hidden in Calendar view. Upcoming
    events shows events only (today's, those of the seven days after, and one from yesterday still running; none dismissed or past), and "This week" is Monday to Sunday,
    with up to four dots a day, finished ones hollow. A day opens Calendar › Week with that day outlined, and counts as choosing Calendar and Week. From 1200 px the list
    stands left of the middle in both views and the calendar is 1080 px wide. The list's search, type filter and sort don't change the rail, nothing can be dragged onto
    it, and it scrolls by itself when its events don't fit the window.
- **"Autosave attachments" (B7):** it never did anything. It becomes **"Include attachments in exports"** (default on).
- **Clear completed:** in Settings › Data, with a count and Undo. It removes completed **tasks** only. Dismissed and
  past events have their own "Clear past & dismissed events" (from v1.4.0), also with a count and Undo.
- **Events (A7):**
  - An event leaves the active list when it is dismissed, or automatically once it is over: after its end time, else its start time, else the end of its date (an end time earlier than the start time is the next day; an event is over from that instant).
  - Dismissed and past events are listed under **"Past & dismissed events (n)"**.
  - A dismissed event that is not over yet can be restored.
- **Bulk actions (A8):** each has one Undo.
  - Complete: tasks only. Selected events are left alone, and the bar says so.
  - Move ▾: to the top or the bottom of Active.
  - Delete: asks first, with the count (v1.4.3).
  - Set color: applies to every selected item.
- **Saved tiles and defaults (O9 to O11, U5; v1.4.4):**
  - The task dialog's saved colors and icons start empty and hold only what is saved. "+ Save current" saves at once, even if the dialog is then
    cancelled; the same color or icon again says "Already saved", and the same picture uploaded twice makes two tiles. The six standard colors stay in the
    Set color menus, in the card's menu and the bulk bar's, and the saved colors follow them there.
  - × or Delete removes a tile, with Undo. Tasks that use it keep their color or icon. The picture's file goes 24 hours after nothing uses it any more (a
    backup that lists it keeps it until that backup is gone). While file storage is unavailable, saved icons and the default icon can't be changed.
  - Removing the saved icon that is the default also clears the default, and Undo brings both back. Removing a saved color leaves the default color.
  - Settings › General has a default task color and a default icon. They apply to every new task (＋ New, N, ＋ New task here); a new event takes the color
    only. Edit, Duplicate, Save as new and imports don't use them, and classic doesn't know them. Remove icon and "Use theme color" in the dialog leave a
    default out for one task, and a default icon whose file can't be read is left out silently, so it never stops a save.
  - In General the default icon is a row of pictures with "None" (the mockup's drop-down can't show pictures), "Use theme color" clears the default color,
    and the hint there lists the shortcuts, as in the mockup.
- **Feedback (O23, A2):** the dialog builds the exact report it shows in its preview: kind, text, steps (problems
  only), optional email, and technical details only when ticked.
  - It uses Folio's report shape: the fields and limits of Folio's `validate()`. Its honeypot `website`, `elapsed` and a
    30-second cooldown come with Send (v1.9.1).
  - **What a send adds** (v1.9.1) to the report the preview shows is `v: 1`, `website` and `elapsed` (the seconds since
    the form opened; checked, not kept). The hidden field's own text never leaves the page: `website` is `''` when it is
    blank, else the fixed word `filled`. A report with a filled-in hidden field, or sent in under 3 seconds, is dropped:
    nothing is kept or forwarded, and the answer has no `id`, so the form doesn't say that it was sent.
  - The technical details are the build, browser, OS, viewport and the last 5 errors. Of an error's message only a known
    form is kept; any other message becomes `message left out`. Each message is capped at 500 characters.
  - Task data is never included, but one word of it can turn up in an error's message, which the preview shows.
  - **Where a report goes** (from v1.9.1; v1.9.0 only copies or downloads it): it is kept on the owner's server for up
    to a year, or 30 days once handled (Folio's
    `retain()`: `KEEP_DAYS` 365, `KEEP_DONE_DAYS` 30). The owner's ntfy alert for a report from this app names only its
    kind, never its text or email.
- **Privacy promise (SEC-9).** From v1.7.0, ABOUT, README and the About tab carry this text
  (each version adjusts it as features arrive; v1.7.0 carries it without the two features, and v1.8.2 and v1.9.1 add
  their bullets; its exact words are in `docs/progress/v1.7.0.md`, item 9). v1.8.2 carries it with one feature: "One
  feature is off until you turn it on, and sends data only while it is on:", the Reminders bullet, and "Reminders
  see your network address, used only in memory to limit abuse and never stored." before the Cloudflare sentence
  (`docs/progress/v1.8.2.md`, item 8). v1.9.1 carries it with both, in the words below
  (`docs/progress/v1.9.1.md`, item 6):

  > Your tasks stay in this browser. The app checks this site for updates. Two features send something of yours, each
  > only when you choose it:
  > - **Reminders,** while they are on: due times, titles only if you choose, and your ntfy topic. They are stored on the
  >   reminder server and delivered through ntfy.sh, where anyone who knows the topic can read them. Turning reminders off
  >   deletes this device's data from the reminder server.
  > - **Feedback,** when you press Send: exactly what its preview shows, and how many seconds the form was open, which is
  >   checked and not kept. A report is kept on the owner's server for up to a year (30 days once handled), and the
  >   owner's alert names only its kind.
  >
  > Both see your network address, used only in memory to limit abuse and never stored. The site is served through
  > Cloudflare, which carries this traffic. The server keeps no access logs.

## 6. Testing strategy

| Layer | Tool | What |
|---|---|---|
| Unit | `node --test "tests/unit/**/*.test.js"` (Node 24, no dependencies) | `src/core` through adapters (Map-backed fakes for storage and IndexedDB), the server libs, the tools (stamp, vendor manifest), the frozen formats (§4.12) and the source greps (§3). |
| Server | `node --test "tests/server/**/*.test.js"` | Real HTTP on a free port, a fake ntfy upstream and a fake clock (an injected clock and timers, not `node:test` mock timers): static serving and headers in both modes, auth, limits, budgets, schedules, firing, persistence across restart. |
| E2E | `@playwright/test` pinned to **1.64.1** (it reuses the installed Chromium build 1248), against `mp-server --dev` | Every feature at 1440 / 1024 / 390 px under the production CSP and allowlist. Fixtures seed `localStorage` and IndexedDB. |
| Special e2e | Playwright projects | **forcedark:** `channel: 'chromium'` with `--enable-features=WebContentsForceDark`. **nowebgl:** Chromium with `--disable-3d-apis`: WebGL contexts are null, in workers and on `OffscreenCanvas` too, while 2d canvases keep working (an init script that nulled `getContext` would break those as well). **touch:** the `mobile` project's `hasTouch` and `isMobile`, with CDP `Input.dispatchTouchEvent` from the test (`tests/helpers/touch.js`, v1.3.5; Chromium only). **sw:** the only project that allows service workers (from v1.1.5, for the tombstone; the app from v1.7.1). Each of its tests, and any test in another project that uses `/__dev/fault` or a simulated deploy, gets its own `mp-server` from a fixture (`tests/helpers/swserver.js`), started on a free port that it keeps for every restart within the test (retrying briefly on `EADDRINUSE`, since Windows may hold the port for a moment); `/__dev/fault` switches and simulated deploys act only on that server, and the shared `webServer` is never faulted or restarted. **firefox / webkit:** a CSP smoke subset, if they can be installed (v1.1.0). Also offline, reduced motion, and two pages in one context (multi-tab, classic + v2). |
| Harness | dev-only pages in `tests/harness/`, served only with `--dev` | Core modules on real IndexedDB and `localStorage` before the UI exists. |
| Characterization | Playwright against classic | Pins classic's behaviour at the root (v1.1.0) and at `/v1/` (v1.3.0). |

- **The screenshot matrix** (from v1.3.3, `npm run test:matrix`): 10 presets x 52 scenes x 3 widths of PNGs (1560; v2.0.0 adds `settings-feedback`, `empty`, `read-only`, `confirm`, `update-prompt` and `old-tab`; v1.9.1 adds `feedback-failed`; v1.9.0 adds `feedback` and `feedback-toast`; v1.8.2 added `notify-locked`, `notify-on`, `notify-paused` and `notify-ask`; v1.7.3 added `data-files`; v1.6.0 added `theme-editor` and `theme-effects`; v1.5.3 added `rail` and `rail-week`; v1.5.2 added `move-date` and `cal-drag` and dropped the drag harness's `drag-cells`; v1.5.1 added `cal-week`; v1.5.0 added `cal-month` and `cal-day`; v1.4.4 added `task-tiles`; v1.4.3 added `select-mode`, `bulk-color` and `bulk-skip`; v1.4.2 added `swap-menu` and `insert-line`; v1.4.1 added `task-dates` and `settings-general`; v1.4.0 added `event-cards`, `event-new` and `event-filter`; of the 570 before: v1.3.5 added two scenes on the drag harness, v1.3.6 replaced one with four list scenes, v1.3.7 added three dialog scenes, v1.3.8 added four Data scenes: `data-tab`, `data-top`, `data-import`, `data-notices`), made by `@matrix` specs for the parent's look review in Finalize. It runs only with `MP_E2E_PASS=matrix` (`tests/run-matrix.mjs`, `tests/helpers/passes.js`); the normal and timing passes exclude `@matrix`, so `npm test` never runs it. Each UI version adds its own scenes.
- `npm test` runs unit, server and e2e. The test scripts quote their globs, because `node --test tests/unit` treats a
  directory as a single file and npm runs scripts in `cmd.exe` on Windows. `npm run check:stamp` and, from v1.7.1,
  `npm run test:sw-prod` are separate (§2.7).
- **Console guard** (`tests/helpers/guard.js`). A test fails on any of these:
  - a console error or page error;
  - from v1.1.1: a `securitypolicyviolation` event;
  - from v1.1.1: a request to another origin (in v1.1.0 only classic's CDN hosts are allowed).

  Messages allowed everywhere are listed in the guard, each with a reason. Today the only one is the GPU driver
  performance warning that headless Chromium prints for WebGL. Any other allowance is declared by the spec that needs
  it, through a guard option (`guard({allow: [{match, reason}]})`, built and unit-tested in v1.1.0), with its B-id or
  reason, so versions built in parallel never edit `guard.js` (v1.1.5 owns it until it merges). The version that
  fixes a bug in one app deletes, in its fix commit, the allowances in `tests/e2e/` that cite only that B-id for that
  app, and narrows any that also cite another open bug (a whole-word search finds them, e.g. `grep -rnw B2
  tests/e2e`). An allowance for a `/__dev/ref/` copy of an older commit names the ref in its reason (e.g. "B17,
  live1.0") and is kept; the guard's own tests and examples are not allowances. The review checks that every
  remaining hit is a kept one.
- **Dev-only server features** (refused in production, and tested to be absent there):
  - `tests/harness/`;
  - (`src/` was dev-only from v1.1.5, so the v1.2 harness pages could import it; v1.3.1 moved it, with `styles/`, `next.html`
    and `version.json`, to the production allowlist, so it is no longer on this list);
  - the `X-MP-Root` header;
  - `/real.html` (v1.3.1 to v1.3.8, **retired at the switch-over**: a 404 in both modes, `server/lib/realpage.mjs` deleted): `next.html` with its
    storage mode switched to real. E2E tests used it to exercise real-mode storage on fixture data before the switch-over; the root page
    declares real mode now and they run at `/` (`REAL_URL`);
  - `/__dev/ref/<name>/`, which serves an old commit of the site from a `git archive` copy on the same origin.
    It hosts the classic-1.0 stale writer, the classic-1.0 compatibility test, the classic-1.1 rollback test, the A12
    stay-on-classic test (`cp1`) and the real rollback of the service worker.
    - `<name>` comes from a fixed map in the test config. Anything else is 404. Git runs through `execFile` with an
      argument array, never a shell.

      | Name | Commit | Used from |
      |---|---|---|
      | `live1.0` | `8a5ced6cd1fb22e17640323fd145ccae3582c13b`, the code the live site serves (checked on 2026-12-04: every JS and CSS file, `README.md` and `latest.json` match its blobs; `index.html` matches apart from Cloudflare Fonts' rewrite of the Google Fonts link; since 2026-12-05 it also carries §8's two SRI lines, recorded in the checkpoint log) | v1.1.1 (boot test), v1.1.2, v1.1.6 |
      | `cp1` | tag `v1.1`, the signed-off CP-1 commit | the switch-over |
      | `cp2b` | tag `v1.3`, the signed-off CP-2b commit | v1.7.2 |

      Tags are immutable and present in every worktree, unlike rows of the checkpoint log. A name whose tag doesn't
      exist yet is 404, and a test that needs it fails as a setup error, so such tests belong only in versions merged
      after that checkpoint's sign-off. If the owner changes D7, the map names those commits by hash instead.
    - **The copy runs as it did live.** From v1.1.1, when `vendor/` exists, its CDN `<script>` and `<link>` URLs are
      rewritten to the vendored files of the same versions (a documented rewrite). For `live1.0` that is `three@0.149.0`,
      the unpinned `marked` URL (it serves 15.0.12, checked on 2026-12-04) and the Google Fonts CSS. Its documents are
      served without a CSP, so classic 1.0's inline `onload` runs. Before v1.1.1 the copy loads the CDN, which the
      guard still allows, and no test uses it.
    - Classic 1.0 fetches `/README.md` and `/version-readmes/…` by absolute path (B17). Ref tests seed `noFirstVisit`
      and `lastLoadedVersion`, so the old app makes neither fetch. Any that happens anyway is an allowance with B17.
    - Each test first asserts that the old app booted fully (theme applied, particle canvas present, its start-up code
      ran). It then exercises the app's theme save, particle save, task edit, `visibilitychange` save and 20-minute
      periodic save (with a fake clock).
    - Allowances for an old app's known errors are declared in the test's own spec through the guard option, each
      with its B-id.
    - The `v1.0` tag (2025-12-03) is never served as a running writer. It is only a source of legacy data shapes for
      the fixtures;
  - **live stamped files (from v1.7.1):** the dev server serves `sw.js`, `version.json` and `src/version.js` as the
    stamp would write them for the root it serves (the worktree, or a deploy copy in the `sw` project): the version
    from that root's `version.json`, and `build` and the precache block computed from its files, through the stamp's
    one exported function (§2.7), loaded from `tools/stamp.mjs` only with `--dev`. So every tree it serves is
    consistent with no stamping before Finalize, and an edit made during a manual check brings the Reload toast as a
    deploy would. It prints the build it serves when it starts, next to its root (v1.1.0). Production serves the
    committed files byte for byte, with a server test that it never applies the override;
  - `/__dev/fault`, which changes server behaviour where `page.route` can't reach, e.g. behind a service worker: from
    v1.1.5 it serves a dummy worker at `/sw.js` for the tombstone test; since the switch-over (v1.3.9), `v1-missing` answers
    every `/v1/` path as if `v1/` were absent (so it becomes the `/v1/` page); from v1.7.1 it injects network faults,
    four rows each with a fixed target (`sw-404`: `/sw.js` is a 404; `precache-mixed`: `ABOUT.md` with one line more,
    and `precache-fail`: `ABOUT.md` a 503, both only for a request with `b=`; `beacon`: Cloudflare's tag in `/` and
    `/index.html`); and from v1.7.2 it can serve the built-in tombstone in place of the real `sw.js`. It
    accepts only POST with the header `X-MP-Dev: 1`, which a cross-site page can't send without a CORS preflight, and
    the server answers no preflight. Its body is `{"mode": "<name>", "on": true|false}`; it answers 204 when done,
    403 without the header, 400 for a bad body or an unknown mode and 405 for any other method. The modes are a table
    in `server/lib/fault.mjs` (v1.1.5's one row is `dummy-sw`; later versions add theirs).
- **Dev mode guards (v1.1.0):** `--dev` binds only to loopback, and rejects any request whose `Host` header isn't
  `localhost`, `127.0.0.1` or `[::1]` with the server's port, so a DNS-rebinding page can't reach it.
- **Fixtures** (`tests/fixtures/`, named `v1-*.json` and `v2-*.json`; `.gitignore` gets `!tests/fixtures/**`):
  - **v1.1.0, classic data:**
    - every legacy item shape (inline `iconDataURL` and `attachments[].dataURL`, missing `createdAt`, missing fields);
    - `noFirstVisit` without `lastLoadedVersion`, and the empty first visit;
    - long URLs; 300 tasks;
    - tasks sharing file ids (classic duplicates);
    - a legacy `hw.tasks` with inline data near the 5 MB quota;
    - a corrupt `hw.tasks`.
  - **v1.1.0, hostile input:**
    - HTML and SVG attachments and icons;
    - `__proto__` payloads;
    - hostile theme values;
    - particle counts (negative, 20,000, text).
  - **v1.1.0, exports:** one file per historical export shape, taken from the git history of the export code.
  - **v1.2.1, with the schema:**
    - v2 items after classic edits (stale `updatedAt` and `completedAt`, events with an empty `due`);
    - custom themes with v2 fields;
    - "future" data (unknown fields everywhere, `hw.schema` = `'3'`);
    - future values in known fields (`kind: 'note'`, unknown view, calendar mode and sort values in `mp.settings`);
    - a classic 1.1 export of v2 data: a version-1 file whose items carry every v2 field, including an event with an
      empty `due` and a bare `f_` `iconId` next to an `iconDataURL`;
    - and two permutation files made by Haiku, `v2-perm-items.json` (seedable) and `v2-perm-settings.json`.
- **Platform-aware server tests:**
  - a symlink escape uses a directory junction on Windows and a symlink on POSIX;
  - file-mode checks run on POSIX only (with a written reason);
  - Linux-only behaviour is checked in the container by `tools/check-container.mjs` (v1.1.6).
- **Ports:** each run uses `MP_PORT` or a free port, with `reuseExistingServer: false`. A global setup checks that the
  server it reached serves this worktree.
- **Load:** the e2e worker count is sized per machine (`MP_WORKERS`, from v1.1.5). The owner asked for it on 2026-12-08:
  "please leave the number of workers configurable, and write down that a new chat should test available resources
  and size workers accordingly." **Workers are sized per machine.** A new chat on a new machine first tests the available
  resources (`npm run doctor` (from v1.1.6), or until it exists: logical CPUs, free and total RAM, free disk), sets
  `MP_WORKERS`, runs one full `npm test`, and records the profile and the counts in `docs/progress/state.md`.
  - Starting point: `min(floor(cpus / 2), floor((free RAM in GB - 2) / 2.5))`, at least 1. The 2.5 GB is v1.1.3's suite
    on Windows: at 8 workers a full run took free RAM from 19.5 GB to under 0.1 GB at its peaks, about 2.4 GB per worker
    (`docs/agents/new-machine.md`). "Free RAM" means available memory, in GiB: in Linux the `available` column of
    `free -m` divided by 1024 (not the `free` column, which leaves out the page cache; Node's `os.freemem()` is the same
    figure in bytes, divided by 1024 ** 3), in Windows `FreePhysicalMemory`. `npm run doctor` prints the result and
    suggests `MP_WORKERS` as the smaller of it and 8.
  - Above 8 is unproven: raise it only after two clean full runs with at least 2 GB free at the lowest point and no
    load-class failure (`ERR_BLOB_OUT_OF_MEMORY`, a trace-file `UNKNOWN` error, 60 s timeouts).
  - Never copy another machine's number: this repo was developed on 16 CPUs and 31.5 GB at 8 workers, about 1.2 GB per
    worker (v1.1.2's figure; v1.1.3's was about 2.4 GB), which took free RAM from 10.6 GB to under 1 GB.
  - Never pass `--workers`. Set the variable per command (`MP_WORKERS=4 npm test`; PowerShell: `$env:MP_WORKERS=4; npm test`).
  - Concurrent suites share the budget: the parent runs at most 2 full e2e suites at once across worktrees, the sum of
    their `MP_WORKERS` stays within it, and one worktree never runs two full suites at once. Raising the cap of 2 on a bigger
    machine is the parent's reviewed change, recorded in `docs/progress/state.md`, not a default.

  The timing-sensitive tests (the sw project and the no-movement test) run with one worker; the touch tests step their frames with
  `page.clock` (v1.3.5).
- **Entry URLs** come from `tests/helpers/urls.js`: `CLASSIC_URL` (`'/'`) from v1.1.0; `V1_URL` (`'/v1/'`) and
  `CHARACTERIZATION_URLS` (`[CLASSIC_URL, V1_URL]`) from v1.3.0. The characterization run is the specs that
  `tests/unit/characterization-set.test.js` lists (`tasks-*`, `files-*`, `look-*` and four specs of how classic loads), each
  wrapping its tests in `characterize()` (`tests/helpers/characterize.js`), which fails a test that loads classic at another
  URL than its own. `PREVIEW_URL` and `REAL_URL` from v1.3.1. **The
  switch-over (v1.3.9) changed `CLASSIC_URL` to `'/v1/'`, `REAL_URL` to `'/'` and `CHARACTERIZATION_URLS` to `[V1_URL]`, and removed
  `PREVIEW_URL`**, so every classic and real-mode test moved with those edits and the root characterization run (813 tests) retired.
- **Classic source paths** come from `tests/helpers/paths.js`: `CLASSIC_DIR` (`'.'`) from v1.1.0, and `CLASSIC_DIRS`
  (`['.', 'v1']`) from v1.3.0. Every test that reads classic's files from disk (the versioned-URL test of v1.1.1, the
  mini-Markdown XSS corpus of v1.1.3, the frozen-format tests) uses them. From v1.3.0 the tests whose subject is
  classic's served files, the XSS corpus and the frozen-format describes loop over `CLASSIC_DIRS`; classic's other vm
  behaviour tests read `CLASSIC_DIR`. **The switch-over (v1.3.9) set `CLASSIC_DIR` to `'v1'` and `CLASSIC_DIRS` to `['v1']`, added
  `APP_PAGE` (`'index.html'`, the new app's page) and retired `tests/unit/v1-snapshot.test.js`.**
- **A unit test greps the specs:** every `page.goto` or new-page URL is a `urls.js` constant (optionally with a query
  or hash added by a helper) or starts with `/__dev/` or `/tests/harness/`; and no test reads `index.html`, `js/` or
  `css/` from disk except through `paths.js`.
- **The screenshot matrix** (widths × presets × views × dialogs, from v1.3.3) is tagged `@matrix`. `npm test` skips
  it, with that reason written in the config; `npm run test:matrix` runs it. It runs in Finalize for UI versions
  (DoD 5's screenshots come from it), and on the rc once per review round and before CP-4 (v2.0.0).

## 7. Versions

### v1.1 — Foundations, classic 1.1 and the homelab

Classic gets its fixes and moves to the homelab. The live UI is unchanged apart from the fixes. The v1.2 core work may
be built ∥ with v1.1.5–v1.1.6 and during CP-1 (separate files), and merges after CP-1 sign-off.

- [x] **v1.1.0 — Dev tooling, shared headers, characterization tests**
  - `package.json`:
    - private, `"type": "module"`, devDependency `@playwright/test@1.64.1` only, `package-lock.json` committed;
    - scripts `test`, `test:unit`, `test:server` and `test:e2e` (globs quoted, §6), `serve`
      (`node server/mp-server.mjs --dev`), and `stamp` and `check:stamp`, which print "not yet (v1.3.1)" until the
      stamp tool exists.
  - **Line endings.** This machine's git sets `core.autocrlf=true`, and the repo has no `.gitattributes`, so every
    checkout is CRLF. A `.gitattributes` with `* text=auto eol=lf`, `vendor/** -text`, and `binary` for images and
    fonts is committed together with `git add --renormalize .`.
  - **Other browsers.** The parent installs Playwright's Firefox and WebKit builds for 1.64.1 (a one-time dev download,
    in the main session, with the owner's OK from the hand-off). If that isn't possible, the CSP smoke list (§6) goes to
    CP-1 and CP-2a as untestable items.
  - **Downloads, all at once.** Every download the roadmap needs is listed in the hand-off message with its source and
    size. The parent performs them before v1.1.0's Build: the npm install, the Playwright browsers if approved, and
    `npm cache add` for the vendor tarballs of v1.1.1. Later worktrees run `npm ci --offline`, so a cache miss fails
    loudly instead of downloading.
  - **Running it.** `.claude/launch.json`'s `site` configuration becomes `node server/mp-server.mjs --dev --port 8080`,
    and CLAUDE.md's "Running it" says the same, so the parent's manual and look-and-feel checks see the production
    headers, CSP and allowlist and the dev features (`/real.html`, `/__dev/ref/`). To check a version, the parent runs
    that worktree's own `server/mp-server.mjs` (a launch configuration per worktree, or the command line), which
    serves that worktree by default.
  - **`server/mp-server.mjs`, dev grade:**
    - it serves the folder that contains its own `server/` directory, or `--root <dir>`, and prints its absolute root
      and port at start;
    - static files with safe path resolution; the query string is split off at the first literal `?` of the raw
      target before decoding (the rule v1.1.5 keeps);
    - `--dev` refuses to start unless HOST is a loopback address, and applies the `Host` check (§6);
    - `--port 0` picks a free port and prints it;
    - `--dev` adds the dev-only features (§6), including `/__dev/ref/<name>/` with its fixed name map.

    `server/lib/headers.mjs` holds the header set (§3); its CSP part is switched on in v1.1.1. Server tests: the
    `Host` check, an unknown ref name is 404, and the dev-only features are absent without `--dev`.
  - **`playwright.config.js`:**
    - projects desktop 1440, tablet 1024, mobile 390×844 with touch, forcedark, and nowebgl;
    - its `webServer` starts mp-server on `MP_PORT` or a free port, with `reuseExistingServer: false`;
    - a global setup checks `X-MP-Root` against the worktree.
  - `tests/helpers/` (§6):
    - the console guard, with its per-spec option `guard({allow: [{match, reason}]})` and a unit test that an allowance
      silences only its match (the option must exist before v1.1.5 takes ownership of `guard.js`);
    - storage seeding for `localStorage` and IndexedDB;
    - `urls.js` with `CLASSIC_URL = '/'` and `paths.js` with `CLASSIC_DIR = '.'`, which every classic test uses;
    - the grep test that no spec hard-codes an entry URL or reads classic's files except through `paths.js`.

    The v1.1.0 fixtures from §6.
  - **Characterization e2e of classic:**
    - add, edit, duplicate, delete, complete, drag between lists, reorder, sort and filter, clear completed;
    - attachments and icons, the export → import round trip;
    - theme presets and custom themes, particles on/off and count;
    - reload persistence, first-visit About.

    It also pins exactly what classic does with fields it doesn't know: it keeps item fields; it rebuilds attachments
    as `{id,name,type}`; it deletes `iconDataURL` on save, and `iconDataURL`, `iconName` and `iconType` on import
    (the load deletes all three only when it moves an inline icon into IndexedDB); it drops attachments that have
    neither a dataURL nor an id. The save's deletion of `iconDataURL` shows only after a failed icon move, which is
    B24, so a pin of it cites B24 and v1.1.3 replaces it. Any pin of behaviour that a later version changes on
    purpose names that version in a comment (with the B-id, for a bug) and is listed in the progress file, and that
    version updates it in the same commit.
  - Known bugs are `test.fail()` with their B-id, so each fix turns its test green.
    - B22's test drags a task while the title filter hides others and asserts that every task is still there.
    - B23's test makes `indexedDB.open` fail (an init script), lets the page hide and show and the 20-minute tick run
      (fake clock), and asserts that `hw.tasks` is unchanged.
    - B24's test seeds the legacy inline fixture, makes the second file put fail (an init script), reloads, and asserts
      that every inline icon and attachment is still in `hw.tasks` or in IndexedDB.
    - B25's test replaces the build's two pins of today's throw in `look-toggle.spec.js`: from Midnight a click on 🌗
      switches to Soft Light and a second click back to Midnight, with no page error. Its guard allowance for the
      throw cites B25.
    - B26's test (mobile project) waits for the title's typing animation to finish and asserts that `scrollWidth`
      equals the viewport width (390) and that the title isn't clipped (v1.1.4's check). Then real `locator.tap()`s
      reach New Task (and the item dialog's close button), Settings (and `#closeSettingsBtn`), Export (a `download`),
      Import (a `filechooser`) and 🌗. v1.1.4 widens this (360, 320 and 768 px, the About dialog).
    - B12's fix is new-app only (D2), so classic has no B12 test; it belongs to v1.3.3.
    - Until B26 is fixed, the mobile project clicks through one shared helper that dispatches the click event, and its
      comment cites B26; v1.1.4 deletes it.

    The CDN hosts classic loads today (`cdn.jsdelivr.net`, `fonts.googleapis.com`, `fonts.gstatic.com`) are allowed in
    the guard until v1.1.1.
  - `CLAUDE.md`:
    - the Testing section, and "Running it" (above);
    - the pointers to this roadmap and to `docs/progress/` stay current;
    - the conventions name F3 as the design reference and solid buttons in presets;
    - tags as in §2.1.
  - No app code changes.
- [x] **v1.1.1 — Vendored libraries, robust startup, CSP for classic**
  - **Vendoring.** Files come from the registry tarballs the parent cached at the hand-off. For each package,
    `npm pack <dist.tarball URL> --offline --allow-remote=all --pack-destination <a new folder outside the worktree>`
    copies the cached `.tgz` out of the npm cache; it unpacks nothing. (Checked on 2026-12-05 with npm 12.2.0:
    `npm pack <spec> --offline` fails with ENOTCACHED, because the cached registry document is the full one that
    `npm view` stored, and a tarball URL without `--allow-remote` fails with EALLOWREMOTE.) Each `.tgz`'s sha512 is
    checked against the `dist.integrity` saved in `tests/fixtures/vendor-sources/` (§8) **before** it is unpacked
    with `tar -xzf` in that folder, and only the listed files are copied into the worktree. The command never runs
    without `--offline`, and the implementer makes no network calls:
    - `three@0.149.0` → `build/three.min.js` (classic) and `build/three.module.js` (the new app);
    - `marked@15.0.12` → `marked.min.js` and `lib/marked.esm.js`. This is the version the live CDN URL serves today, so ABOUT renders the same;
    - `@fontsource/share-tech-mono@5.3.0` and `@fontsource/inter@5.3.0` (weights 400, 600, 800), with the subsets and
      `unicode-range` rules of the saved Google Fonts CSS (what Google Fonts serves today), and their OFL texts.

    Paths are versioned (`vendor/<name>/<version>/…`).
  - `vendor/MANIFEST.json` records each file's package, version, tarball URL, license, sha256 and date. A unit test
    re-hashes the raw bytes of every vendored file against it. `vendor/` is `-text` in `.gitattributes`, so no
    checkout changes those bytes.
  - `index.html` loads only local files. The inline `onload` attribute becomes a listener in a script; it was the last inline handler.
  - **Versioned local URLs (§4.4 Prevention).** `index.html` requests every local script and stylesheet with
    `?v=<VERSION>` (e.g. `js/app.js?v=1.1`), so a 1.1 page never runs a script a browser or Cloudflare cached from 1.0.
    The server splits the query off before it resolves a file (v1.1.0, v1.1.5).
    - A unit test checks that every local `<script src>` and `<link href>` in classic's `index.html` carries the query,
      matching `VERSION` (both read through `paths.js`, so the test follows classic to `/v1/`).
    - An e2e test checks that every same-origin script and style request the page makes carries it.
  - **`/__dev/ref/` copies** get their CDN rewrite (§6) now that `vendor/` exists, with a test that the `live1.0` copy
    boots fully and makes no request to another origin.
  - **B5:** `particles.js` no longer throws when WebGL is unavailable (`renderer` is null), and the particle globals are
    defined before theme code reads them. `js/globals.js` creates the renderer only after a WebGL context could be
    made on a scratch canvas, trying `webgl2`, then `webgl`, then `experimental-webgl` as three.js r149 does, with
    default attributes (never `failIfMajorPerformanceCaveat: true`), and then releasing it with
    `getExtension('WEBGL_lose_context')?.loseContext()`. So three.js never logs its own "Error creating WebGL
    context", and v1.1.1 deletes the nowebgl specs' allowances for that log (they cite B5); the `try`/`catch` stays
    for a renderer that fails anyway.
  - The dev server sends the classic CSP (§3). From here the guard fails on CSP violations and on any request to
    another origin. The firefox and webkit smoke projects start here.
  - E2E: no-WebGL loads without errors; with every external request blocked, the app loads fully, fonts included.
- [x] **v1.1.2 — Classic multi-tab and data safety** ★
  - **B19:** classic follows §4.4.
    - Read-modify-write for `hw.tasks`.
    - No saves on render (today `render()` saves), focus, visibility or unload.
    - `storage` events re-read only the keys classic owns, and wait while a dialog has unsaved input.
    - Saving an edit of a task deleted in another tab asks whether to save it as a new task.
  - **The seal (§4.4):** classic writes `hw.tasksSeal` and checks it on load, on `storage` events and inside every
    read-modify-write, in the order §4.4 gives: the 250 ms re-read, then "put back" with the list it held, then
    adopting. On load it writes `hw.tasksSealBroken` before resealing. A mutation that meets a mismatch is queued and
    applied after the re-read, never busy-waited (§4.4).
  - **B23 (new):** today `loadLocal()` awaits `openDB()` before it reads `hw.tasks`. If IndexedDB fails or is slow to
    open, `state.tasks` stays empty, and the next render, tab switch, unload or 20-minute tick saves the empty list
    over the stored tasks.
    - Classic reads `hw.tasks` before it opens IndexedDB. The load finishes once the list is read and the inline-data
      move has run or been skipped; until then mutations are refused (§4.4).
    - IndexedDB is opened with a timeout of about 5 s. If it fails or times out, the list still shows and file-free
      edits work. Icons and attachments show as unavailable, and actions that need files say why they can't run.
      Legacy items with unmoved inline data get their protection in v1.1.3 (B24), which merges before anything deploys.
  - **B22 (new):** a drop no longer rebuilds the list from the visible items, which today deletes every task the title
    filter hides (`js/utils.js` drop handler) and overwrites the manual order with a sorted one.
    - Drag is disabled while the filter or a non-manual sort is active, as in v2 (§5).
    - A drop is a by-id move patch on the freshly read list: the task goes before the next visible task, or after the
      previous one, and between lists it also changes `completed`.
  - **Unreadable data (§4.4):**
    - a corrupt `hw.tasks` blocks mutations and offers "Export raw data";
    - a malformed `hw.mp_custom_themes_v1` blocks the theme saves that would write it, with an error, instead of
      falling back to an empty list;
    - "Export raw data" writes only the raw strings of the keys that failed to parse, labelled by key, and never any
      other key. This is **frozen**: classic can't be patched once v1.8.2 adds the reminder token to the same storage;
    - the load-time write happens only when the dataURL migration changed something.
  - **Theme saves (§4.7):** save, delete and import re-read `hw.mp_custom_themes_v1` and patch by id; overwrite merges `vars`.
  - Mutation stamps (§4.3): `updatedAt`, `completedAt`.
  - **B13:** a duplicate gets a fresh id, `createdAt` and `updatedAt` (§4.3). **B10, part 1:** Save is disabled while
    saving, so one click makes one task.
  - **B20:** a failed save shows "Couldn't save: browser storage is full. Export your tasks now." instead of failing silently.
  - Other classic keys are written only when they change.
  - Unit tests pin the frozen formats (§4.12). E2E with two pages in one context:
    - a delete against a stale tab;
    - a reorder against an edit;
    - an edit against a delete;
    - waiting while a dialog is open;
    - no write on focus or unload;
    - theme saves from two tabs;
    - a classic 1.0 page (`/__dev/ref/live1.0/`, fully booted, §6) writing a stale list while this tab holds newer
      edits, through each of its writers: a render, a `visibilitychange` save, an unload and the 20-minute tick (fake
      clock). "Put back" restores those edits;
    - a seal and list caught between their two writes on load are not reported;
    - a mutation issued between another tab's seal write and its list write is applied after the re-read, with no
      prompt and nothing lost;
    - B22: drag is off while filtered or sorted, and a drop moves exactly one task;
    - B23: with `indexedDB.open` failing, and with it never settling, the list shows and nothing is written until the
      user edits; after the timeout a title edit saves; the B23 test turns green;
    - the corrupt fixture, and a malformed themes key that a theme save leaves untouched;
    - with `mp.reminders.device` seeded and `hw.tasks` corrupt, the raw export contains neither the token nor the topic.
- [x] **v1.1.3 — Classic files and untrusted content** ★ (after v1.1.2; both halves are about files and imports)
  - **B8:** deferred deletion (§4.8).
    - Today classic deletes files at once when a task is deleted or an attachment is removed (`js/app.js`), checking
      only its own in-memory list, which may be stale. Other actions never free their files at all (Clear completed,
      import, replacing an icon).
    - From 1.1, every action that stops using a file queues it in `mp.pendingDeletes` (read-modify-write), and none of
      them deletes a file at once (§4.8's immediate deletes are only records that nothing ever referenced). Those actions
      are deleting a task, removing an attachment, replacing an icon, Clear completed and import (overwrite).
    - A malformed `mp.pendingDeletes` is replaced by an array holding only the new entries, and never blocks an action
      (§4.4).
    - Classic processes due entries on load and in its 20-minute task, checking `hw.tasks` and `mp.protectedFiles`.
      It deletes only `f_` ids and drops any other entry (§4.8). A due entry deletes nothing while the queue holds
      another entry for the same id that isn't due yet (§4.8, D27).
    - Import keeps a bare file reference (no dataURL) only if it is an `f_` id whose record exists, and deletes the
      export markers `iconOmitted` and `attachments[].omitted` before storing (§4.12).
    - "Clear completed" removes only completed items whose `kind` is absent or `'task'`, so events and any kind added
      later stay (§4.6, D27).
    - No automatic cleanup of old orphans (D4).
  - **B24 (new): inline files are never lost (§4.4, frozen).** Today the move drops an attachment whose put fails,
    and the export skips an attachment without an `id` (until v1.1.2, `saveLocal()` also deleted `iconDataURL` and
    rebuilt attachments on every save). It builds on v1.1.2's load order (B23).
    - The move runs on every load where inline data remains, atomically per item, with a compare-and-swap patch per
      entry and a deadline of about 5 s per put (the first expiry ends the move for that load). A failed put leaves the
      item's inline fields as they were, and the records written for that item are deleted at once. Ids are chosen
      before the put (passed into `putFileBlob`), so an expired put is aborted and its id deleted too (§4.4).
    - v1.1.2 removed the whole-list serializer: a write patches only what a mutation changes, and its item normalizer
      never touches `iconDataURL`, so an unmoved inline icon already survives every save (B24's icon test became a
      plain test in v1.1.2, and v1.1.0's pin of the old deletion changed there). The normalizer already keeps an
      attachment that has a `dataURL` but no `id` exactly as it is; any further B24 rule goes there, not into a new
      whole-list pass. The export passes such data through.
    - The items still holding unmoved inline data are read-only for that load, and Clear completed skips them and says
      how many it skipped; the rest of the list stays writable. The notice names the cause (storage full, or file
      storage unavailable) and offers Export. Deleting such an item asks its own confirmation: "This task still holds
      files that couldn't be moved into storage. Deleting it deletes them too, for good. Export first to keep a copy.
      Delete anyway?"
    - An import that fails, at a put or at the final `hw.tasks` write, or that ends at a refused commit or at Cancel on
      its question, deletes the records it wrote during that attempt and shows the stored list again (today the
      records stay as orphans).
    - Export while file storage is down asks, then writes the stored files' references as v2's omitted markers
      (§4.13), and an import of such a file over a list that references files asks first (the owner, 2026-12-07). An
      import over items that hold unmoved inline data asks first (the owner, 2026-12-08; §4.4, D27).
  - **B6, B2:** links and escaping.
    - Descriptions are escaped before the mini-Markdown runs.
    - `[text](url)` and bare URLs become links only after `new URL()` accepts them with `http:` or `https:`.
    - Attributes are escaped, quotes included. Links get `rel="noopener noreferrer"`.
    - A bare URL ends before trailing punctuation: `.` `,` `;` `:` `!` `?` `'` `"` `*`, and a `)` while the URL holds
      more `)` than `(`, trimmed one at a time from the end. The trimmed characters stay as text after the link (the
      owner, 2026-12-07).
  - **B21:** files from imports can no longer run script on the site.
    - Attachments open in a new tab only for a safe list of types (PNG, JPEG, GIF, WebP, AVIF, plain text, and PDF if
      the check below passes), through an object URL of that type.
    - Every other attachment downloads as `application/octet-stream` under its file name.
    - Icons of any other type (SVG included) are drawn off-screen into a canvas and shown as PNG. The stored file is unchanged.
    - Pill thumbnails too: a thumbnail is drawn only for a safe image type whose bytes decode as an image (a record typed
      `image/png` over HTML bytes shows the generic file icon). No `<img>` ever gets a `blob:` URL of bytes that aren't
      an image of a safe type, so v1.1.1's `files-fixtures` "hostile input" allowance (`HTML_BLOB_IMAGE`, B21) is
      deleted (found in v1.1.1: under the CSP such an image logs a `connect-src` violation).
    - **B30 (new, found in v1.1.2's Finalize):** a list read that resolves after the next render draws nothing and
      makes no object URL.
    - A file record without a Blob is a dangling reference, on the card, in the dialog and in Export (found in v1.1.2's
      Finalize).
  - **PDF check.** The parent checks in headed Chromium whether a PDF opened this way renders under the CSP
    (`object-src 'none'` is inherited). If it doesn't, PDFs download instead; the CSP is not loosened.
  - Error messages in the About and notes dialogs are shown as text.
  - Tests:
    - an XSS corpus for the mini-Markdown (OWASP filter-evasion strings, entity-encoded schemes, `[a](b)` inside a bare
      URL), loading classic's code through `paths.js` (§6);
    - e2e (B21): since v1.1.1 the CSP blocks inline script, so "runs nothing" can't tell a fixed app from today's. An
      imported HTML attachment opened from its pill gives a download (no popup document); an imported SVG icon is a PNG
      (its `<img>` src is a `data:image/png` URL or a blob of type `image/png`) or has no URL; in no case does a document
      whose `document.contentType` is text/html, application/xhtml+xml or image/svg+xml load on the site's origin.
      v1.1.1's two rewritten `test.fail()`s in `bugs-b21.spec.js` lose `.fail`; its pin of the blocked inline script
      and its B21 allowance are deleted. The popups are checked in Firefox and WebKit too (v1.1.1 checked Chromium only);
    - e2e with two pages:
      - deferred deletion honouring `mp.protectedFiles`;
      - an imported `b_…` reference that is never deleted;
      - a file freed by a delete survives 24 hours (fake clock) and is deleted after;
      - a malformed queue plus a task delete gives a valid queue and a completed delete;
      - Clear completed keeps events;
      - two loads move the same legacy item while one tab adds an attachment to it: nothing is lost, and the losing
        tab leaves no record behind.
    - B24 (its two remaining `test.fail()`s turn green; v1.1.2 made the inline-icon one a plain test):
      - the legacy inline fixture with the open failing, and with it never settling: the inline items refuse edits and
        stay byte-identical, another task's completion saves, and Export contains every inline icon and attachment;
      - three legacy items with one inline attachment each, and a quota fake that fails the second put: the first and
        third items are moved, the second keeps its inline data byte for byte, and after a reload with storage freed
        it moves too, with nothing lost; an item with two attachments whose second put fails keeps both inline and
        leaves no new file record behind;
      - a quota fake that always fails: complete another task, reload; the inline data is byte-identical and the
        completion is kept. Deleting an inline item shows its own confirmation, and after OK it is gone after a
        reload, with the other items unchanged;
      - puts that never settle: the load finishes after the first deadline (fake clock), the inline items are
        read-only and byte-identical, and another task's completion saves. A put whose `abort()` throws
        `InvalidStateError` and which commits 2 s after its deadline: the handler doesn't throw, and the late record is
        deleted, so the set of `f_` records is unchanged;
      - a quota fake that fails a put during an import, and a `localStorage` fake that throws on the `hw.tasks` write
        after every put succeeded: each import fails, `hw.tasks` and the list shown are unchanged, and the set of `f_`
        records is the same as before.
- [x] **v1.1.4 — Classic crash, render and input fixes**
  - **B3, O4, O13:** long URLs wrap (`overflow-wrap: anywhere`, `min-width: 0`). The description textarea gets a thin styled scrollbar.
  - **B28 (new, found in v1.1.1):** links in a task's description use the theme's `--link` colour, visited ones too
    (`.desc a`, `.desc a:visited`). Today no rule colours them, so they are the browser's default blue (visited:
    purple), nearly unreadable on the dark presets; `--link` reaches only the attachment pill and the checkbox tick.
    E2E: in Midnight and Soft Light, a description link's computed colour equals the theme's `--link`. A unit test of
    the stylesheet pins the `:visited` rule: `getComputedStyle` reports a visited link with its unvisited colour (a
    privacy rule of every engine), and visiting a link would load another origin.
  - **B29 (new, found in v1.1.2):** the Put back question (§4.4) tells another 1.1 tab's answer from the old tab's
    resealed list by a rule that doesn't depend on when the tab looks at storage. Since v1.1.2 a tab that looks late
    takes another tab's answer and edit for a resealed list, and a question asked again forgets the old tab's strings
    (the cases are in `docs/progress/v1.1.2.findings.md`, "Fix loops").
    - **The rule (chosen in v1.1.4's brief, from the v1.1.2 Opus recheck's proposal):** the tab classifies the
      `storage` events by their own key and `newValue`, in order, and keeps the old tab's known strings for the
      page's life, across every re-ask; a read that matches nothing received (a gap) waits 250 ms and then follows
      the marker and the stamps (§4.4). A 1.1 list received while the tab decides is the list its question shows
      and Put back writes. No stored key is added. An explicit record of each answer was rejected: a new cross-app
      key that can't be written in the same step as the seal and the list, and that still can't tell a 1.1 edit
      from the old tab's resealed list.
    - A third tab's load and edit still closes another tab's question without asking, and that tab adopts the
      edited list, now in every timing; a question that closes without its own answer shows the seal-broken notice.
    - **The third case (found while planning v1.1.4):** a load that reseals the old tab's list before the question
      exists (within the 250 ms re-read, or before the tab reads at all, when its events come late in a batch) no
      longer makes the tab adopt it silently: the tab asks.
    - E2E for each sequence, in Chromium, Firefox and WebKit. The question's focus test (focus on `#putBackTitle`;
      Firefox needs `autofocus`) is tagged `@smoke`, and a test fails if `storeResync` stops running the check.
  - **B4:** a missing `lastLoadedVersion` no longer throws; pre-2026 users see the 1.1 notes once. **B17:** version notes
    are fetched by relative path.
  - **B1:** the nested theme-editor form becomes a `<div>`, so the editor works, and Settings' bottom Close button closes
    the dialog (today the nested form's end tag leaves it outside the settings form, so it does nothing in any engine;
    found in v1.1.1); an E2E checks it. **B11:** settings buttons get
    `type="button"`, and Enter in a settings field doesn't close the dialog.
  - **B31 (new, found while planning v1.1.4):** once B1 makes the editor work, an unsaved preview outlives Settings:
    a colour changed in the editor is written inline on `<html>`, and nothing puts the active theme back when
    Settings closes without Save, so the page shows a theme that a reload drops. Closing Settings (its ✕, the bottom
    Close, Esc) applies the active theme again, writing nothing.
  - **B10, part 2:** the item dialog's Cancel gets `type="button"`, and Enter in a field never activates Cancel.
  - **B32 (new, found while planning v1.1.4):** with the Put back question open over an unchanged item dialog, Enter
    on the question's buttons clicks the item dialog's Save behind it instead of answering. Enter clicks Save only in
    the title and the due date, while the item dialog is open and the question isn't.
  - **B33 (new, found in v1.1.3's fix loops):** the processors' 24 h hold after a broken seal (§4.8) misses a live
    answer: Keep reseals the old tab's list and writes no `hw.tasksSealBroken`, so another 1.1 tab's processor may
    delete a file that list dropped, and a later Put back in a third tab restores a reference to it. A load whose
    marker write fails (storage full) leaves the same gap. Keep writes the marker before it reseals, as a load does
    (D29), and a tab whose marker write fails still reseals and holds its own processor for 24 h. E2E with a
    `live1.0` tab and two 1.1 tabs: after Keep in one, Put back in the other restores a task whose file still exists.
  - **B34 (new, found in v1.1.3's fix loops):** stored fields of the wrong type still break three actions: Duplicate
    of a task whose title is an object that can't become a string throws; in Firefox, a drag of a card whose id is an
    object throws in `setData`; and an attachment whose id is an object makes Export ask whether to export without
    files, then write every stored file as a marker. Duplicate titles the copy `(copy)` when the title isn't a
    string, the drag sets only a string id, and Export reads only file ids (§4.8): any other id is left out, as a
    missing record is. E2E on a stored list with such fields: each action works with no page error, and Export
    keeps every real file.
  - **B35 (new, found in v1.1.3's Finalize):** one stored file whose bytes can't be read blocks a full export: Export
    takes it for file storage being down, asks whether to export without files, and on OK leaves every file out.
    Such a file is left out with v2's marker (§4.13), the others are exported in full, and one alert after the
    download names the files left out; a store that is down still gets the question. E2E with one blob whose read
    fails.
  - **B36 (new, found in v1.1.3's Finalize):** a decode or raster that passes its 10 s deadline goes on, and its
    file's cache entry is dropped at once, so a later draw starts a second decode of the same file while the first
    still runs. The entry is dropped only once that work has settled; the deadline still frees the queue for the
    next file. Once `fileInfo` no longer decodes (the improvements below), this concerns the rasters of an SVG or an
    `other-image` only. E2E on a fake clock with one BMP raster held.
  - **The blob audit's three improvements (the owner approved them on 2026-12-11, after the brief commit; items 24
    to 26 of the brief):**
    - **One object URL per stored file across draws:** a map from a file id and the copy's type to its URL; a card
      reuses its file's URL, and at the end of each draw only the URLs of ids that no drawn card uses are revoked, so
      the live URLs are the shown ones after a delete, Clear completed, an adopted list or a filter. A card still reads
      its record on every draw (a record gone since stays dangling), and B30's generation checks stay. The dialog's
      URLs stay its own.
    - **No separate decode before an image is shown:** `fileInfo` reads the head only, a sniffed safe image gets its
      typed URL in its `<img>` at once, and the `<img>`'s `error` (counted only for the current draw and URL) shows the
      placeholder and marks the file as not decoding for the page, revoking nothing. This changes v1.1.3's B21 rule
      above: an `<img>` may now get the `blob:` URL of a file with a safe image's magic that doesn't decode, and it
      ends on the placeholder. A spec with tracing off holds the one such test file.
    - **An export built from parts:** the file's `Blob` is made from the text and one `Blob` per stored file's data
      URL, byte for byte what one `JSON.stringify` of the same tasks writes (sentinels with a count-checked nonce);
      one file's data URL at a time in the page, and no single string holding the whole file.
  - **B9, classic part:** removing an attachment in Edit is staged until Save and discarded on Cancel. Removing an icon
    stays new-app only (D2).
  - **O2/B15:** `n` is ignored while typing in any field, with modifiers, on key repeat, during IME composition, and while any dialog is open.
  - **B14, as the owner specified:**
    - the count is an integer from 0 to Max;
    - a new **Max** field (`hw.particlesMax`) sets the upper bound. Its default is the larger of 10,000 and the stored count, so nobody's count is cut;
    - the default and Reset are 5,000;
    - lowering Max clamps the count;
    - both are capped at 1,000,000, and both are read as decimal integer strings (§4.5, §4.12, D28): tens of
      millions of particles make the typed arrays throw or hang every load.
  - **B7:** the dead "Autosave attachments" checkbox is removed (its stored key is left alone).
  - **B25 (new, found in v1.1.0):** 🌗 reads `state.themeSystem.activeThemeId` instead of an undeclared global, so a
    click no longer throws. It switches to Soft Light from a dark theme and to Midnight from a light one (the first
    preset of the other brightness, which the handler already picks), as `isLightColor` judges the theme's `--bg` (a
    `--bg` that isn't six-digit hex counts as dark, as today), through `selectTheme`, which saves
    `hw.mp_active_theme_v1`. A theme picked in Settings isn't restored on the way back: remembering the last light and
    dark themes is B12, new-app only (D2). E2E: Midnight → Soft Light → Midnight; another light preset → Midnight; a
    custom dark theme → Soft Light and a custom light one (`--bg: #f0f0f0`) → Midnight, both seeded in
    `hw.mp_custom_themes_v1`; no page error, in desktop, mobile, forcedark and nowebgl (in the mobile project through
    the shared click helper until B26's fix deletes it). The B25 `test.fail()` from v1.1.0 turns green, and its guard
    allowance is deleted.
  - **B26 (new, found in v1.1.0):** classic fits the screen at every width below 980 px, the breakpoint where its lists
    already stack (`@media (max-width: 980px)` in `css/styles.css`). Today the header needs about 900 px (898 measured
    on 2026-12-05: the title block 720, the actions 138, the padding 40); the margin covers a desktop scrollbar and
    font differences. All of B26's CSS sits in that query or a narrower one, except `flex-wrap: wrap` on
    `.app-header` at every width, which only takes effect when the actions don't fit, and the header's two inline
    styles that the query must override, moved to CSS with the same values. So the desktop (1440) and tablet (1024)
    pins don't change, and no width depends on hitting the breakpoint exactly.
    - The title scales down with the viewport (its font size a `clamp()` with `vw`) and keeps its typing, cursor and
      glitch in Share Tech Mono, whole at every width. The cursor stays right after the last letter: `max-width:
      max-content` on the title (the animation sets `width`, so a declared width would be overridden; the shared
      `@keyframes` stay as they are). Inside the query the glitch's `text-shadow` offsets may be given in `em`
      (today's ratios at 56 px: 0.054em, -0.071em, 0.089em), so the effect keeps its weight at small sizes. The logo
      may scale with the title.
    - Inside the query the header wraps (the actions below the title; the query forces it, e.g. with a full-width
      basis on the actions, because at 979 px the header still fits on one line) and is `position: static`: wrapped,
      it is about 190 px tall, too tall to stick.
    - The list panels' filter field and sort menu shrink or wrap, so no panel is wider than the screen.
    - E2E, after `document.fonts.ready` and the end of the title's typing animation:
      - `document.documentElement.scrollWidth` is at most the viewport width and at most `clientWidth`, at 390, 360
        and 320 px in the mobile project, at 768 px in the tablet project, and at 979 and 981 px in the desktop
        project (`setViewportSize`), also with `v1-classic-long-urls.json` and `v1-bug-b03-long-url.json` seeded. At
        981 px the header is sticky and on one line; at 979 px it is wrapped and static;
      - at 390, 360, 320 and 768 px, in Midnight and Soft Light, the title is whole and its cursor is right after the
        last letter: the text's width, measured with a Range over its text node, is at most the title's content width
        (its `getBoundingClientRect()` width minus the 3 px cursor border) plus 1 px, and less than 1ch below it; the
        title's `scrollWidth` doesn't exceed its `clientWidth`; and its box is inside the viewport;
      - each dialog (settings, item, About) is inside the viewport with no horizontal overflow;
      - Playwright's `locator.tap()`, never `dispatchEvent`, reaches New Task, 🌗, Settings, Export (a `download`),
        Import (a `filechooser`) and each dialog's close button.

      The B26 `test.fail()` from v1.1.0 turns green.
    - The shared mobile click helper is deleted, and the specs use real taps and clicks. The mobile drag branch, which
      dispatches drag events, goes too if Playwright's `dragTo` works there after the fix; otherwise it stays, with the
      reason in a comment.
    - The parent's look-and-feel check (DoD 5) covers classic here: at 390 and 320 px, in Midnight and Soft Light,
      against 1.0's desktop look.
    - Untestable here, for CP-1: classic on a real phone (iOS Safari, Android Chrome).
  - **A12, the version choice (owner, 2026-12-05; D26, confirmed by the owner the same day):**
    - Settings gets two radio inputs (not buttons, B11) under "When the new version replaces this one:": "Move me to
      the new version" (the default) and "Stay on 1.1", with the line "The new version isn't out yet. This choice
      applies to this browser only, and you can change it at any time."
    - The key is written only in the radios' `change` handler: "Stay on 1.1" writes `mp.classic` = `'1'`, and "Move me
      to the new version" calls `removeItem('mp.classic')`. No other value is ever written (§4.5), and nothing writes
      the key on load, on opening or closing Settings, or in any other save. If the write throws, the radio goes back
      to the stored value and the save-failure message (B20, v1.1.2) shows.
    - Settings shows the stored value each time it opens, so a choice made in another tab is never shown stale. Any
      stored value other than `'1'` shows as the default and is left unchanged until the user chooses.
    - Classic never redirects on it. From the switch-over on, the new app's boot script reads it.
    - The frozen-format unit test (§4.12) gains classic as a writer. The brief names the data-safety and classic
      coexistence dimension, since v1.1.4 writes `hw.particlesMax` and `mp.classic`.
    - The 1.1 notes and `ABOUT.md` introduce it in these words (v1.1.6).
    - E2E: with the key absent, the default is checked; "Stay on 1.1" writes `'1'` and survives a reload; "Move me to
      the new version" leaves the key absent; neither choice navigates or closes the dialog; a second page sets `'1'`
      while Settings is closed, and reopening Settings in the first page shows "Stay on 1.1" without a reload; a stored
      `'true'` shows the default and stays unchanged until a choice; loading the page and opening and closing Settings
      leave an absent key absent; with a `localStorage` fake that throws, the radio reverts and the message shows.
  - **O3/B16:** export is single-flight with a busy state: the button is disabled and shows "Exporting…" while files are
    encoded. One click gives one download, tested with large attachments too.
    - A timeboxed attempt to reproduce the double click on large fixtures is recorded in the progress file.
    - The real-data check goes to CP-1.
  - E2E for every item.
- [x] **v1.1.5 — Production static server** ★ (∥ v1.1.2–v1.1.4). Until it merges it owns `server/`, `tests/server/`,
  `playwright.config.js`, `tests/harness/sw-*`, `tests/e2e/sw/` and `tests/helpers/guard.js`. v1.1.2–v1.1.4 record any
  change they need there in their progress files (§2.6); their guard allowances live in their own specs (§6).
  - **An explicit allowlist** (`server/lib/allowlist.mjs`). It applies in every mode; `--dev` only adds the dev-only features (§6).
    - Today: `index.html`, `js/`, `css/`, `img/`, `vendor/`, `ABOUT.md` and `version-readmes/`.
    - Everything else is 404: `package.json`, `server/`, `deploy/`, `tests/`, `docs/`, `proposals/`, `.git/`,
      `node_modules/`, `latest.json`, dotfiles.
    - A version that adds served paths adds them to the allowlist, the Dockerfile and `.dockerignore` in the same
      commit; the agreement test from v1.1.6 enforces this. Those versions are v1.3.0 (`v1/`), v1.3.1 (`next.html`,
      `src/`, `styles/`, `version.json`), v1.7.0 (the manifest and the icons) and v1.7.1 (`sw.js`). The switch-over
      removes the root `js/` and `css/`.
    - **`src/` is a dev-only path from here** (§6), next to `tests/harness/`, with a server test that production
      answers 404 there. So the v1.2 harness pages can import it and no v1.2 version edits a server file; v1.3.1
      moves it to the production allowlist.
    - **The query string** is split off once, at the first literal `?` of the raw request target, before any decoding
      (not with `new URL()`, which would resolve dot-segments before the checks below). After decoding, a `?` is an
      ordinary character, so `%3F` never splits a path. Classic 1.1's versioned URLs (`?v=1.1`, v1.1.1) work this way.
  - **Path resolution** is ported from Folio's `sitePath()` (`../Folio/server/feedback.js`):
    - decode inside `try`;
    - reject NUL, backslash, dot-segments and dotfiles;
    - resolve and check the prefix;
    - `realpath` and check again, so symlinks can't escape.
  - **A fixed MIME map**, chosen from the path without the query:
    - `.html`;
    - `.js` and `.mjs` as `text/javascript; charset=utf-8`;
    - `.css`;
    - `.md` as `text/markdown; charset=utf-8`;
    - `.json`, `.webmanifest`, `.woff2`, `.png`, `.jpg`, `.webp`, `.svg`, `.ico`.

    Anything else is `application/octet-stream`. `nosniff` goes on every response.
  - **Caching:** `no-cache` with ETag (so 304s) for everything except the versioned `vendor/` paths, which are immutable
    for a year. gzip for text types, with `Vary: Accept-Encoding`.
  - The headers come from `server/lib/headers.mjs`, with the CSP chosen per document (§3) and HSTS in production.
    `CSP_MODE=report-only` is an emergency switch (deploy README).
  - Only GET and HEAD; anything else gets 405. `/api/health` returns `{ok: true, reminders}`: the mounted reminder
    module's `state`, or `'off'` when none is mounted (below).
  - **Built-in tombstone** (`server/lib/tombstone.mjs`). When the site has no `sw.js` file, `GET /sw.js` answers a
    constant worker, as `text/javascript` with `no-cache`:
    - `skipWaiting()` in install;
    - in activate (inside `waitUntil`), **without `clients.claim()`**: the pages the old worker controlled become this
      worker's clients by themselves, and pages it never controlled are never touched;
    - it deletes every cache and unregisters, then takes its controlled window clients
      (`clients.matchAll({type: 'window'})`) and posts `{type: 'mp-retire'}` to each one outside `/v1/`;
    - a client that answers `{type: 'mp-retire-handled'}` within 10 s is left alone: from v1.7.2 the app reloads
      through its own safe path, after saves and imports finish and open dialogs close;
    - after 10 s it calls `clients.matchAll({type: 'window'})` again and navigates, to its own URL without its fragment
      (navigating to the same URL with a `#fragment` reloads nothing), only the clients
      that haven't answered **and** whose `visibilityState` is `'visible'` at that moment (an app that failed to boot,
      in front of the user). A hidden or frozen page is left alone: it gets
      the message when it resumes, and once the registration is gone a manual reload reaches the server. `/v1/` pages
      are never navigated: they are network-only and may be in the middle of a save.

    Nothing registers a worker before v1.7.1, so it is inert until then, and from v1.7.1 the real file takes
    precedence. Deployed as a rollback, every checkpoint commit from CP-1 on therefore retires installed workers by
    itself (§2.9). Because its behaviour is frozen into every checkpoint commit, it is tested end to end here:
    - the `sw` Playwright project starts in v1.1.5, with its per-test server fixture (§6). The guard, which v1.1.5
      owns, accepts the origin of a test's own fixture server in any project, not only the project's `baseURL`;
    - a harness page registers `/sw.js` while a dev-only switch (`/__dev/fault`, §6) serves a dummy worker there. The
      dummy doesn't claim, like the real one: each page that should be controlled reloads after the registration, and
      the test asserts `navigator.serviceWorker.controller` on it before the update. The uncontrolled page is opened
      before the registration and never reloaded;
    - the switch is then turned off, and the page's update installs the tombstone;
    - asserted:
      - a page that answers isn't navigated, and a visible page that doesn't is navigated after 10 s;
      - a page frozen through CDP (`Page.setWebLifecycleState`) isn't navigated, and receives `mp-retire` once
        resumed. The case first asserts that the frozen page's `visibilityState` is `'hidden'` (it fails loudly
        otherwise) and runs on Chromium only, since CDP is Chromium's;
      - an uncontrolled page in scope, with a dialog open, is neither messaged nor navigated;
      - every cache is gone and the registration is removed.
    - The firefox and webkit projects, when those browsers are installed, run the answer, no-answer, navigate and
      uncontrolled-page cases, and skip with a written reason where `'serviceWorker' in navigator` is false. Where they
      can't run, "the tombstone's reply on WebKit" is an accepted risk recorded in D23: a page whose reply is lost is
      treated like one that didn't answer.
  - **Optional modules and shutdown.**
    - `mp-server.mjs` mounts `server/routes/reminders.mjs` when that file exists (calling its `mountReminders(env)`),
      and hands `--new-key` to `server/lib/keys.mjs`, so v1.8 adds only new files.
    - On SIGTERM or SIGINT it stops accepting connections, calls each mounted module's `close()`, and exits.
    - `/api/health` reports the module's `state` (`'on'` or `'misconfigured'`), so v1.8 changes no existing file.
    - Tested with a fake module in a temporary copy of `server/`, including each health state.
  - `requestTimeout` 15 s, `headersTimeout` 10 s, `keepAliveTimeout` 5 s, as in Folio. `HOST` defaults to 127.0.0.1.
  - **Logging policy:** no access logs. Only a start line and errors, never URLs, addresses, keys or user data. Tested.
  - **Server tests**, platform-aware (§6):
    - traversal (`/..%2f`, `%5c`, `%00`, `/.git/HEAD`, `/deploy/.env`, a junction or symlink out of the root);
    - every private path is 404;
    - the Content-Type of every allowlisted file;
    - the exact CSP strings;
    - ETag/304, gzip/`Vary`, 405, and no request logging;
    - `/sw.js` without a file gives 200 and the tombstone, and a real `sw.js` wins;
    - the query string: `/index.html?../../deploy/.env` serves `index.html`; `/js/app.js%3Fv=1.1` and
      `/deploy/.env%3F` are 404; the MIME type comes from the path without the query;
    - the optional-module hook, `/api/health`'s `reminders` field and graceful shutdown;
    - production mode refuses the dev-only features.
- [x] **v1.1.6 — Deploy files and release 1.1** ★ 🚩 CP-1 · tag `v1.1`
  - **`deploy/Dockerfile`:**
    - on the official Node 24 image (slim), running as an unprivileged user;
    - it copies only `server/` and the allowlisted site paths, never `COPY . .`;
    - `CMD ["node", "server/mp-server.mjs"]` in exec form (no npm, no shell) with `ENTRYPOINT []`, so the base image's
      entrypoint script is cleared, Docker's init (`init: true`) is the only process between the container and node, and
      SIGTERM reaches node and the shutdown flush runs;
    - a `.dockerignore` at the repo root denies everything and lists the same paths;
    - a unit test checks that the Dockerfile, `.dockerignore` and the allowlist agree, and that `CMD` is in exec form.
  - **`deploy/docker-compose.mp.yml`:**
    - the port is published only on the address cloudflared reaches, like Folio's tunnel target (e.g. `172.18.0.1:8385:8080`);
    - `user: "1000:1000"`, `read_only: true` with a tmpfs for `/tmp`, `cap_drop: [ALL]` and `security_opt: ["no-new-privileges:true"]`;
    - only the data volume is writable (used from v1.8);
    - a restart policy, and `stop_grace_period: 10s` so a shutdown can finish (v1.1.5).

    Plus `deploy/.env.example`, which shows the emergency switch commented out (`# CSP_MODE=report-only`). Inside the container the server listens on `HOST=0.0.0.0`; the port binding decides who
    can reach it.
  - **`deploy/README.md`**, in the style of Folio's:
    - setup and updating, including creating the data folder with Folio's step
      (`sudo mkdir -p …/mp/data && sudo chown 1000:1000 …`), since the compose file mounts it from the start;
    - **the pre-check on the homelab host**, run from the repo checkout (`tools/` isn't in the image):
      - `docker run --rm --network host -v "$PWD":/repo:ro node:24.22.3-trixie-slim node /repo/tools/check-host.mjs --origin http://172.18.0.1:8385 --repo /repo`
        (the Dockerfile's base image);
      - `docker compose -f deploy/docker-compose.mp.yml run --rm -v "$PWD/tools/check-container.mjs:/t/check-container.mjs:ro" mp node /t/check-container.mjs`
        (an absolute host path: with `-f deploy/...` the project folder is `deploy/`, where a relative `./tools/...` may
        resolve to a folder that doesn't exist, which Docker would create empty);
      - `docker compose -f deploy/docker-compose.mp.yml exec -T mp cat /proc/1/cmdline | tr '\0' ' '`, which must print
        `/sbin/docker-init -- node server/mp-server.mjs`: the PID 1 check of the running container;
    - **the Cloudflare check before the cutover:** add a temporary, unlisted hostname on the same tunnel, covered by
      the same Configuration Rule (e.g. `mp-check.polimorph.dev`), run `check-host --public` against it, then delete the
      hostname. It is never shared: it is a different origin, with empty storage;
    - **the cutover:** point the existing `todo.polimorph.dev` route at the homelab. Same hostname, same https origin;
      never a new hostname or a redirect. Keep the Oracle host serving until the new one is verified, then retire it.
      - Right after the route switch, purge Cloudflare's cache for the zone ("Purge Everything"), so the edge never
        serves a 1.0 script it cached from the old host.
      - If the drain (§8, before CP-1) used a Cloudflare rule rather than the Oracle server's own headers, remove that
        rule now, so the new server's own `Cache-Control` applies.
    - **Cloudflare settings for this hostname:**
      - on: "Always Use HTTPS";
      - off: Rocket Loader, Email Address Obfuscation, automatic Web Analytics injection, Zaraz, **Cloudflare Fonts**
        (on today: it replaces the Google Fonts link with an inline `<style>`) and any other HTML rewriting. Use a
        Configuration Rule scoped to `todo.polimorph.dev` if other sites on the zone need these settings;
      - **Cache Rules scoped to `todo.polimorph.dev`**, never the zone-wide settings: the zone also serves
        `folio.polimorph.dev` and the main site, and nothing here may change their caching. The zone-wide Browser Cache
        TTL stays as it is.
        - One rule bypasses the edge cache for HTML, `sw.js`, `version.json` and `/api/*`.
        - One rule sets Browser TTL to "Respect origin" for the hostname, created at the cutover, when the new server
          sends its own `Cache-Control` on every response. Not before: the old host's files would then fall back to
          heuristic caching.
        - `check-host --public` verifies the delivered `Cache-Control` either way;
    - **rollback** (§2.9), including the note that falling back to Oracle (classic 1.0) brings B8, B19, B20, B22, B23
      and B24 back with the three shapes §2.9 names (the unreadable list overwritten with `[]` among them), and, with no
      CSP, B6 and B21; that the cache purge is required on a rollback, before any tab is reloaded (1.0 loads `js/` and
      `css/` by the same unversioned URLs the homelab served through the edge); and that the first 1.1 load after coming
      back shows the seal-broken notice and holds file deletions for 24 hours;
    - **redeploying:** `docker compose -f deploy/docker-compose.mp.yml stop mp`, then `... logs --tail=5 mp`, which must
      show `mp-server: stopped` (`(deadline)` means the flush didn't finish; without the line, it didn't run), then
      `... up -d --build`. `up -d` alone removes the old container with its log, so the line could no longer be read.
  - **`tools/check-host.mjs`** has two modes:
    - **`--origin <url>`**, for the server itself:
      - Content-Types and Cache-Control;
      - the CSP and the other headers, HSTS included as the server sends it;
      - that a Report-Only CSP is never there without an enforced one, so while the emergency switch
        `CSP_MODE=report-only` is on this check fails on purpose (the switch is never the normal state);
      - that private paths are 404, and that `/sw.js` answers (the tombstone until v1.7.1);
      - that each served HTML document is byte for byte the repo's file (`--repo`, default the current folder);
      - that `/api/health` doesn't report `reminders: 'misconfigured'` (the field exists from v1.1.5).
    - **`--public <url>`**, through Cloudflare: everything in origin mode, plus the http → https 301 on the same host and
      HSTS as delivered.
      - Here the byte-for-byte comparison catches any HTML rewriting by Cloudflare, injected scripts and styles alike.
      - It checks `Cache-Control` as delivered on `/`, `/index.html`, and one script and one stylesheet taken from the
        served HTML (the first same-origin `<script src>` and stylesheet `<link>`, with their query): it must be what
        the server sends, never a `max-age` Cloudflare added. Because the probes come from the HTML, they follow the
        root through the switch-over, which adds the same probes for `/v1/` (with a test against the dev server).
      - v1.7.1 adds the edge-cache checks.
  - **`tools/check-container.mjs`**, run inside the container through a mount, checks:
    - that the user isn't root;
    - that the data folder is writable and a new file there gets mode 0600;
    - that the server's path resolver (imported from `/app/server/lib/paths.mjs`) refuses a symlink in a temporary root
      under `/tmp`, since the site root is read-only;
    - that PID 1 is Docker's init (the compose file's `init: true`, the owner's convention) whose command is
      `node server/mp-server.mjs` (`/proc/1/cmdline`), so signals reach the server through it. Run through
      `docker compose run`, the check itself is PID 1's command, so the README checks the running container's PID 1 with
      `exec` (below);
  - A unit test checks that every path the README's commands use exists in the repo.
  - **E2E:** classic 1.0 (`/__dev/ref/live1.0/`, fully booted, §6) over 1.1-written fixtures keeps every field and
    record while it edits a task, adds and deletes a theme (through its theme import and a tile's ✕: its editor's Save
    writes nothing, B1), saves the particle count, saves on `visibilitychange` and runs its periodic save (the
    20-minute render, which saves). This is what an Oracle fallback would serve (§2.9).
  - **Release:**
    - `VERSION` 1.1;
    - `version-readmes/1.1.md`, which asks users to reload or close every open tab of the site and introduces the
      version choice in Settings (A12) in v1.1.4's words;
    - `ABOUT.md` where behaviour changed, including the version choice.
  - Rollback target: the Oracle host (switch the route back).
  - Checkpoint CP-1 (§8).
  - **Environment and handover** (added with `chore/handover`, 2026-12-08, so that development can continue from a fresh
    clone on the owner's new machine; the setup is `docs/agents/new-machine.md`):
    - **`tools/doctor.mjs`**, run as `npm run doctor` (the script goes into `package.json` after v1.1.5 has merged). Read-only,
      no network, no writes, no dependencies. It prints:
      - the OS, its release and the shell; Node (it fails below 24);
      - git: the version, the HEAD branch, whether `user.name` is set, `git rev-parse --is-shallow-repository` (it fails if
        true, and prints `git fetch --unshallow --tags`), whether the pinned `live1.0` commit
        (`8a5ced6cd1fb22e17640323fd145ccae3582c13b`) and the tag `v1.0` exist, and `v1.1` after CP-1;
      - whether `node_modules/@playwright/test` is 1.64.1, and whether the chromium, headless-shell, firefox and webkit
        executables exist (the paths come from the `playwright-core` registry);
      - the logical CPUs, the total and free RAM, the free disk on the repo's drive, the repo path's length (a warning above
        60) and a warning for a OneDrive or Dropbox path;
      - the suggested `MP_WORKERS` from the formula of §6 Load.

      It exits 1 on a missing prerequisite, with the command that fixes it. An optional `--watch -- <cmd>` runs the command
      and samples the free memory every 5 s, then prints the minimum free RAM, the wall time and the number of load-class
      failure strings in the output (this replaces a separate load-sampling tool). Unit tests cover its pure parts (the
      formula, the argument parsing, the version comparison); `tests/unit/tools-syntax.test.js` runs `node --check` on every
      `tools/*.mjs`. `docs/agents/new-machine.md` names it, and loses its "(from v1.1.6)" markers.
    - **Portability fixes and tests** (each small; none blocks the move):
      - `tests/server/static.test.js` compares `path.resolve(decodeURIComponent(<X-MP-Root>))` with the repo root without
        canonicalizing: use `realpathSync.native` on both sides, lower-cased on win32, as `tests/global-setup.js` does;
      - `tests/unit/line-endings.test.js`: `git ls-files --eol` shows no `i/crlf` or `i/mixed`, and `.gitattributes` keeps
        `* text=auto eol=lf` and `vendor/** -text`;
      - `tests/unit/case-references.test.js`: every local `src` and `href` in `index.html` and every CSS `url()` matches the
        case of a `git ls-files` path, so a mistake is caught before the Linux container does;
      - `locale: 'en-US'` in the Playwright `use` block (no `timezoneId`: date tests compute in the browser's local time);
      - `server/lib/gitref.mjs` logs one stderr line when git fails for a reason other than a missing ref (dubious ownership,
        no git on `PATH`), so `/__dev/ref/` never 404s silently;
      - byte-for-byte tools: `check-host` (v1.1.6) compares the raw bytes served with the raw bytes on disk, never
        normalized, so a CRLF deploy is a finding, which its "line endings only" diagnosis names; v1.3.1's stamp hashes
        text normalized to LF for `build` and raw bytes for the precache (§2.7), and its brief takes this note from here;
      - `tools/look.mjs` gains a 320 px viewport (`--viewports`, default 1440, 1024 and 390; only names the tool knows,
        order kept, a duplicate or an empty list is a usage error; `--scenario notices` takes the flag's widths but
        1024). v1.1.4's Finalize adds it, since v1.1.4's own look check needs 320 px first; v1.1.6 checks the shape once
        its stack has v1.1.4 and adds the `parseArgs` tests.
    - **README's Development section** is rewritten: `npm run serve` (and `PORT=8081 npm run serve` when 8080 is busy), the
      test commands, and a link to `docs/agents/new-machine.md`. It replaces the line that says `py -m http.server`.
    - **A review dimension, "fresh clone"** (a reviewer runs the drill of §8's CP-1 preamble on the branch: a `--no-local`
      clone with `core.autocrlf=true`, `npm ci --offline`, `npm run doctor`, `npm test` with `MP_WORKERS` set, and the
      machine-path grep): a hidden dependency, an untracked helper, a machine path, a document that assumes a memory note
      or a scratchpad.
    - **Acceptance items, "environment and handover":**
      - `MP_WORKERS` (with its argument check and printout in `tests/run-e2e.mjs`), `engines` and `.nvmrc`, and `npm run doctor`
        are present and tested;
      - `docs/agents/new-machine.md` contains no "(from v1.1.x)" marker any more, and every command it gives works as written
        on the branch (the reviewer runs them);
      - `docs/progress/state.md`, `docs/agents/` and `docs/decisions.md`'s "Standing instructions" and "Open owner items"
        are current, and no tracked file contains a machine path, an email address or the owner's personal details.

### v1.2 — v2 core modules (no UI change)

Pure modules with injected adapters, unit-tested in Node. Real IndexedDB is tested through the dev-only harness pages,
which `--dev` serves; they import `src/`, a dev-only path (v1.1.0's dev server serves it, and v1.1.5 lists it among
the dev-only features) until v1.3.1 adds it to the production allowlist. No v1.2 version edits a server or deploy
file. Built ∥ with v1.1.5–v1.1.6 and during CP-1, as stacks (§2.6): v1.2.0 stands alone, and v1.2.1 → v1.2.5 is a
chain. Merged after CP-1 sign-off, in order.

- [x] **v1.2.0 — Time and Markdown** (stands alone)
  - `core/time.js`:
    - local-date math;
    - "due today / tomorrow / in N days / overdue N days" (F3's words: `due in N days`, `overdue 1 day`);
    - formatting (F3's fixed English formats and 12-hour clock);
    - week grids (Sunday start; Monday from v1.5.1) and rolling 7-day strips;
    - the all-day reminder time (`'HH:MM'`, default `09:00`) and the fire time of a lead time (whole days move the date
      and keep the wall-clock time; the rest is elapsed time).
  - `core/markdown.js`, for user text only (the project's own Markdown goes through `marked`, §3):
    - a token tree (text, link, bold, italic, code spans, line break, and list items for lines that start with `- `;
      `* `, `#` and `>` lines stay text: the owner, 2026-12-14), never HTML;
    - links only `http(s)`, through `new URL()`;
    - a bare URL ends before trailing punctuation, by classic 1.1's rule (v1.1.3, the owner, 2026-12-07), so both
      apps link the same text alike;
    - **R3:** long links display as the hostname plus a shortened path, and the full URL stays for `href` and `title`
      (over 40 code points; the hostname is never cut, and shown as the URL parser reads it (punycode); a label is
      never shortened; control, format and separator characters in a URL's shown text become U+FFFD);
    - a linear-time tokenizer: a 100 KB pathological input finishes in under 200 ms.
  - Tests: DST transitions, and v1.1.3's XSS corpus, extended, and a harness check in Chromium, Firefox and WebKit.
- [x] **v1.2.1 — Adapters, schema, ids, locks** ★
  - `core/adapters.js`, the only module touching browser storage (§3):
    - the `localStorage` and IndexedDB adapters, which take the browser objects as arguments, and fakes of those
      browser APIs in `tests/helpers/` (a Map-backed `Storage` with `storage` events; the IndexedDB subset with faults);
    - the read-only real adapters for preview mode;
    - a Web Lock helper, with a fallback when `navigator.locks` is absent;
    - the FNV-1a seal function (§4.1).
  - `core/schema.js`:
    - parsing that drops `__proto__`, `constructor` and `prototype`;
    - item normalization (§4.2), keeping unknown fields, and showing unknown values in known fields as the default
      without ever writing them back;
    - the `mp.settings` schema (types, enums, ranges), shared by load and import;
    - the "unreadable data" verdict (§4.4), for every read-modify-write key.
  - `core/ids.js` (file ids keep the `f_` + base-36 format, §4.1), `core/bus.js`.
  - `core/semver.js`: numeric version comparison (§2.7), with its unit cases.
  - The harness pages import `src/`, which the dev server already serves (v1.1.0, and as a dev-only path from v1.1.5).
    v1.2.1 edits no server file.
  - The source grep for storage APIs (§3), and the literal-1 grep (§4.1), since the open call lives in `adapters.js`.
    The v1.2.1 fixtures (§6); Haiku makes the permutations.
- [x] **v1.2.2 — IndexedDB, files, references, backups** ★
  - `core/db.js`:
    - `masterProcrastinator` version 1, store `files`, never upgraded, and opened only with the literal `1` (the grep test of v1.2.1);
    - get, put and delete by id; listing by prefix (`b_`) is for v2 only;
    - adds `addedAt` to the records it writes;
    - preview mode uses `mpPreview` (§4.10), with its layout row in `DB_LAYOUTS` and its writable adapter in
      `createAdapters({ mode: 'preview' })`;
    - every `f_` and `b_` put passes `fresh: true` (the clean-up delete of a timed-out put is for write-once records
      only; the `kv` store's puts are never fresh).
  - `core/blobs.js`: an object-URL cache with release (**B18**: no re-reading every file on each render). Display URLs
    follow v1.1.3's safe lists, icon rasterizing included; downloads are always `application/octet-stream` (the rasterizer's DOM steps are `ui/raster.js`, injected).
  - `core/refs.js`: references from `hw.tasks`, `mp.tiles`, the default icon and the backups' `fileIds`, the set of
    holders that is frozen from here (§4.8, §4.12). It recomputes `mp.protectedFiles` inside the lock from a fresh
    listing, never parses a backup blob, shrinks it only on a complete view, and writes it before any reference is
    removed (§4.8).
  - Deferred deletion (§4.8): queue, process, roll-off and backup deletion, all under the `mp.tasks` lock. It never
    deletes when any holder can't be read, and deletes only `f_` ids. A due entry deletes nothing while the queue
    holds another entry for the same id whose `notBefore` is still in the future, as classic does from v1.1.3 (D27).
  - **Deadlines inside the lock (§4.4):** every IndexedDB operation started under `mp.tasks` is aborted after about
    10 s; the step counts as failed and the lock is released.
  - `core/backups.js`: create, list, delete, and retention per kind (§4.9), including `prerelease` (the newest 3 plus
    30 days) and `shadow`. Every record carries its `fileIds` (§4.9), added to `mp.protectedFiles` before the record is
    written, in the same lock; a backup whose ids can't be added is not written and counts as failed. Restore comes in v1.2.5.
  - Tests:
    - unit tests with fakes: classic's queue entries, a backup holding a file that a task dropped, concurrent
      recomputes, roll-off, deleting a backup queues only its own files, a `b_…` id in the queue is dropped;
    - `fileIds`: computed at creation, from a conservative scan for a key that doesn't parse; a `preimport` holding an
      unparseable `hw.tasks` doesn't stop the deletion of other due entries;
    - an incomplete view never shrinks `mp.protectedFiles`: a listing that fails, a backup whose blob read throws, an
      IndexedDB open that times out, and a malformed `mp.tiles` or `mp.settings` each leave it unchanged or larger (a
      tile's icon in a malformed `mp.tiles` stays protected through the raw scan);
    - a failed `mp.protectedFiles` write rolls the action back, so no reference leaves `hw.tasks` unprotected;
    - harness e2e on real IndexedDB, with classic processing a v2 queue; a v2 load whose IndexedDB open times out, then
      a classic tick on real IndexedDB: a file only a backup holds survives;
    - harness e2e: a put that never completes inside the lock releases it within the deadline, and a second tab's
      edit then saves.
- [x] **v1.2.3 — Store** ★
  - `core/store.js`:
    - read-modify-write patches for every shared key (§4.4), under the `mp.tasks` lock;
    - no write before the load has finished; `hw.tasks` is read before IndexedDB is opened, and a failed open leaves
      the list readable (§4.4, B23). The open has a timeout of about 5 s that counts as a failure: after it, file-free
      edits save, files show as unavailable, and actions that need files say why they can't run;
    - a mutation that meets a seal mismatch is queued and applied after the asynchronous re-read (§4.4);
    - a mutation waiting for the lock shows the busy state after 1 s, and an error that says why after the deadline
      (§4.4);
    - inline files (§4.4, frozen): never removed before they are moved. The items that still hold them are read-only
      until moved, except a delete after its own confirmation, which Undo reverses. Whole-list actions skip them and
      report how many they skipped, and the notice names the cause and offers Export, "Manage backups" and the storage
      readout;
    - `storage` events replace state and keep drafts;
    - writes only on change;
    - write failures handled as in §4.11;
    - read-only when `hw.schema` is newer, or `hw.tasks` is unreadable; a malformed themes key, `mp.settings` or
      `mp.tiles` refuses only the mutations that would write it, and offers "Export raw data", then "Reset this group to
      defaults" after a `prerestore` backup (§4.4). Restore and Replace import stay available while `hw.tasks` is
      unreadable;
    - a malformed `mp.pendingDeletes` is replaced by an array of only the new entries, and `mp.protectedFiles` is
      recomputed; neither ever refuses an action (§4.4);
    - "Export raw data" writes only the raw strings of the keys that failed to parse, labelled by key, never any other
      key and never `mp.reminders*` (§4.4);
    - the seal, exactly as §4.4 orders it: written with every write; checked on load, on events and inside every
      read-modify-write; the 250 ms re-read; the `foreign` backup from the not-yet-replaced memory before adopting; the
      `hw.tasksSealBroken` marker; and the `shadow` backup (§4.9);
    - a pending-operations counter with `idle()`, covering saves, imports, restores and exports (used in v1.7.1).
  - Unit tests:
    - two store instances on one fake storage: delete vs stale tab, reorder vs edit, edit vs delete;
    - a quota failure;
    - an old-code write caught by the seal, with and without an open tab;
    - a stale write that arrives while the store holds edits not yet in `shadow`: Restore brings them back;
    - a classic load after a stale write leads to v2's notice (the marker): a `foreign` backup from `shadow`, the
      count of items changed since, and no one-click Restore, even with classic edits made after the marker;
    - a seal and list caught between their two writes on load are not reported;
    - a mutation issued between another instance's seal write and its list write is applied after the re-read, with
      no prompt and nothing lost;
    - an IndexedDB adapter whose open fails or never settles: the list loads and nothing is written until the user
      edits; after the timeout (fake clock) a title edit saves, and a file action is refused with its reason;
    - the legacy inline fixture with the open failing, and with it never settling: edits of the inline items are
      refused and they stay byte-identical, while another task's edit saves; a confirmed delete of an inline item
      removes it, and Undo brings it back byte-identical;
    - two tabs loading with a `hw.tasksSealBroken` marker set: one `foreign` backup and one notice;
    - corrupt data, and a malformed `mp.settings`, `mp.tiles` or themes key that a mutation never overwrites; Reset
      takes a `prerestore` backup first; Restore and Replace import work while `hw.tasks` is corrupt;
    - a malformed `mp.pendingDeletes` plus a task delete gives a valid queue and a completed delete;
    - with `mp.reminders.device` seeded and `hw.tasks` corrupt, the raw export contains neither the token nor the topic.
  - **Stale reads inside the lock.** v1.2.3 checks, in Chromium, Firefox and WebKit, that a `localStorage` read inside
    the `mp.tasks` lock sees the previous holder's writes. If a read can be stale there (v1.1.2 found that one right
    after a browser dialog is, §4.4), the store adds a check that doesn't depend on timing. It can, in all three
    (v1.2.3): the check is §4.4's "Fresh reads inside the lock", built into `withTasksLock`, so it also covers
    `refs.js`'s and `backups.js`'s reads.
- [x] **v1.2.4 — Migration and undo** ★
  - `core/migrate.js`, the first-load steps, in order:
    1. the automatic backups (§4.9): `pre2` first if none exists, which also counts as this build's `prerelease`;
       otherwise a `prerelease` if the build is new and the load isn't a rollback. Only a failed `pre2` aborts, with
       the read-only notice that lists any existing backups with Delete. A `prerelease` that fails with a quota error
       may run the pressure roll-off (§4.9); a failure that remains shows the "Couldn't save a safety backup" notice
       with its cause, and the load continues;
    2. set `hw.schema`.

    Nothing else is rewritten, since items are normalized on read. It is idempotent, and "already migrated" (§4.9)
    gates only these steps. Both run inside the `mp.tasks` Web Lock, re-checking each condition there (§4.9 "One tab
    at a time"). Preview mode runs the same steps on its copy.
  - **The inline-data move** (`core/inline.js`, §4.4) is separate and runs on **every** load where a loaded item still
    holds inline data, in the background once the load has finished and the list has rendered: atomically per item,
    with the compare-and-swap patch per entry. Its puts run outside the `mp.tasks` lock with a deadline of about 10 s
    each, and the first expiry ends the move for that load (the expired put is aborted and its pre-chosen id deleted,
    §4.4); each item's patch takes the lock. Items not yet moved show "Moving files…" and are read-only until their
    patch lands. Those it couldn't move stay read-only for the load, and the next load retries them. Preview mode runs
    it on its copy.
  - The pressure roll-off (§4.9) for `prerelease` and `daily` backups that fail with a quota error, never for a
    timeout or another error: one backup at a time with a retry after each, the kind rules, and at most once per build
    (`mp.lastRollOff`).
  - `core/undo.js`: undo as inverse patches through the store. It re-inserts at the recorded neighbour, restores only the
    fields the action changed (with a fresh `updatedAt`), and moves items back.
  - Unit tests on every fixture:
    - round trips (v1 → v2 → classic edit → v2);
    - future fixtures and `__proto__` payloads;
    - a fake "next version" boot takes a `prerelease` backup before any write;
    - the sequence 1.8.3 → 1.7.2 (rollback) → 1.8.4 → 1.8.5 still holds the backup taken before 1.8.3, and two builds of
      one version each take one;
    - restoring `pre2` doesn't re-run the migration;
    - with a quota-failing fake: a `prerelease` failure keeps the app writable and leaves `mp.lastBackupBuild` unchanged,
      while a `pre2` failure keeps it read-only;
    - the pressure roll-off deletes only `daily` (oldest first) and non-newest `prerelease` backups, one at a time, and
      stops at the first successful retry; a failed `daily` deletes only older dailies; 10 failing loads of one build
      run one roll-off; 20 failing `shadow` writes in a row delete nothing, so a `foreign` backup and the prereleases
      of the last 30 days survive; a `prerelease` put that never settles (fake clock) deletes no backup and doesn't
      write `mp.lastRollOff`, and if it commits after its deadline, its record is deleted again;
    - a `pre2` put whose `abort()` throws `InvalidStateError` and which then commits: the deadline handler doesn't
      throw, the delete is started before the lock callback settles, the first tab doesn't migrate (`hw.schema` is
      unchanged and it shows the no-backup notice), and a second tab whose check runs after the release finds no
      `b_pre2` and takes its own `pre2`;
    - the switch-over load writes exactly one backup (`pre2`; of the first-load kinds, the load's `shadow`, §4.9, is
      taken as on every load), and the next new build writes a `prerelease`; with a
      quota fake that fails `pre2`, the notice lists the existing backups with Delete;
    - a quota fake that fails one item's put: that item keeps its inline data, the others move, and no new record is
      left behind;
    - the first v2 load writes `pre2` and one item's put fails; a reload with storage freed moves that item, and it
      becomes writable (unit test and harness e2e, and the same case in preview mode on its copy);
    - two instances move the same item at once: the compare-and-swap lets one win, and the other deletes the records
      it wrote;
    - with `f_` puts that never settle and 10 inline items: the list renders and another item's edit saves at once;
      after the first deadline (fake clock) the move ends with no further put, and the inline items stay read-only
      and byte-identical (unit test and harness e2e);
    - a put that commits 2 s after its deadline (fake clock): after the load the item is still inline and
      byte-identical, and the set of `f_` records is unchanged;
    - harness e2e on real IndexedDB: three tabs loading together take one backup (`pre2` on the first v2 load, one
      `prerelease` on a later new build) and run the migration once;
    - unknown enum values in `mp.settings` and an unknown `kind` survive a load and an unrelated edit unchanged;
    - undo after an intervening change.
- [x] **v1.2.5 — Import, export, restore, storage** ★
  - `core/io.js`:
    - export v2 and import, exactly as in §4.13: preview, settings rules, Merge with conflict de-duplication, Replace,
      backups, Undo of every group, size guard, type normalization, file-reference rules, refusing other formats;
    - the dated file name `todo-list-YYYY-MM-DD.json`;
    - grouped, selective restore with the key-to-group table (§4.9);
    - a backup's Export as a standard export v2 with its files (§4.9);
    - inline data and write order (§4.4): import and restore move inline data per item and write in the fixed order:
      file puts, then `hw.tasks` (the commit), then the other groups. A failure before the commit (a put, or that
      write) fails the whole action, which changes nothing and deletes the records it wrote during that attempt. A
      failure after it reports a partial result, keeps Undo, and deletes at once the records it wrote that nothing it
      wrote references (§4.4). Export passes a legacy item's unmoved inline data through.
  - `core/themeschema.js`: the theme value validators (§4.7), shared by the theme engine and theme import.
  - `core/storage.js`: `navigator.storage.persist()` and `estimate()` (S1).
  - Tests:
    - unit tests on every fixture and every Merge case, including both sides missing `updatedAt`, local newer,
      themes and tiles on both sides, and merging the same file twice;
    - importing a file with `includeTitles: true` changes nothing; importing an `mp-backup` file holding
      `mp.reminders`, `mp.classic` and `hw.schema: '9'` is refused and changes nothing;
    - Undo after a Merge that wrote tasks, themes and tiles reverts all three;
    - restore with the theme group off keeps the current themes; restoring a `pre2` with inline data leaves no dataURL
      in `hw.tasks`; the restore confirmation counts the items changed since the backup;
    - an export with "Include attachments" off, imported by v2 and by classic 1.1, stores no `iconOmitted` or
      `omitted` field;
    - the fixture "a classic 1.1 export of v2 data" (§6): Merge follows `updatedAt` (local newer, imported newer,
      equal), and Replace keeps every field, unknown ones included;
    - an exported backup imports with its files;
    - during an import and during a restore, a quota fake that fails a put, and a `localStorage` fake that throws on
      the `hw.tasks` write after every put succeeded: the action fails, `hw.tasks` and the in-memory state are
      unchanged, the `preimport` or `prerestore` backup remains, and the set of `f_` records is the same as before;
    - a fake that throws on every `localStorage` write that grows a key once `hw.tasks` has succeeded: the list shown
      equals storage, the partial-result message appears, the tile records that nothing references are gone, a record
      shared with an imported task remains, and no exception escapes. With the fake still on, Undo restores the
      `preimport` tasks; its `mp.pendingDeletes` append fails, is logged and never escapes, and those records are left
      to the manual cleanup (§4.4: the queue never blocks an action);
    - the round trip classic export → v2 import → v2 export → classic import (e2e, with classic at the root).

### v1.3 — The new UI at parity, in preview, then the switch-over

The new app is built at `/next.html` in preview mode (§4.10) until it can do everything classic does (the parity
table at the switch-over). The root stays classic until the switch-over.
- Every version from v1.3.1 up to the switch-over (CP-2a fixes included) has the preview-isolation review dimension
  and uses the isolation fixture in its preview tests.
- **Data paths are tested in real mode.** Every e2e test that exercises stored data (two tabs, the seal, `storage`
  events, import, restore, backups, deferred deletion, classic side by side) runs on the dev-only `/real.html` with
  fixture data (§6). Preview tests cover the copy, Reset, the banner, the single-tab lock and isolation.

- [x] **v1.3.0 — Classic snapshot** (starts after CP-1 sign-off and any CP-1 fixes)
  - Copy classic (with the 1.1 fixes) to `v1/` with its own `vendor/`, `img/`, `ABOUT.md` and version notes. Paths
    become relative (they already are since v1.1.4, B17, so the copy has no rewrites, and the equality test covers every
    file of `v1/`), and it is served with the classic CSP.
  - The server answers `/v1` with a 301 to `/v1/`, tested.
  - A unit test, active until the switch-over (retired there, v1.3.9), checks that `v1/js/*.js` and `v1/css/*.css` equal the root classic
    files byte for byte, apart from the documented path rewrites. Any classic fix before the switch-over then has to update both.
  - `v1/` joins the allowlist, the Dockerfile and `.dockerignore` in one commit (v1.1.5).
  - `tests/helpers/urls.js` gains `V1_URL` and `CHARACTERIZATION_URLS` (§6): the characterization suite runs over
    both, so at the root and at `/v1/`. `tests/helpers/paths.js` gains `CLASSIC_DIRS` (`['.', 'v1']`), and the tests
    that read classic's files run over both.
- [x] **v1.3.1 — Preview and real-mode infrastructure** ★
  - `next.html`: the app's mount point, the preview banner, and a fallback block (shown until the app boots, and in
    `<noscript>`) that links to the real app. It declares preview mode (§3).
  - **Preview mode** (§4.10): its database, the single-tab lock, the read-only real adapters, the banner, and the
    isolation fixture that every later preview test uses.
  - **Real mode for tests:** the dev-only `/real.html` (§6), with a smoke test that it reads and writes fixture data
    through the store. `tests/helpers/urls.js` gains `PREVIEW_URL` and `REAL_URL` (§6).
  - `next.html`, `src/`, `styles/` and `version.json` join the production allowlist, the Dockerfile and `.dockerignore`
    in one commit (v1.1.5). Until now `src/` was served only with `--dev`.
  - **The v2 CSP** with Trusted Types (`mp-md mp-sw`) applies from the first commit, `/real.html` included:
    `cspKindFor` (`server/lib/headers.mjs`) names it, and any later entry that serves the new app, `newapp`, with a
    server test. Until then every HTML file but `next.html` gets the classic CSP (found in v1.1.1's review).
  - `src/version.js` (`{version, build}`), `version.json` and `tools/stamp.mjs`, with the agreement, `check:stamp` and
    fresh-checkout tests (§2.7).
  - Unit tests: the source greps (§3).
- [x] **v1.3.2 — Shell and UI components**
  - **Looks:** design tokens and base styles from F3 (Midnight and Soft Light here; every preset in v1.3.3), solid buttons, thin scrollbars.
  - **Header:** logo, the typing + glitch title with reserved width so nothing moves, "+ New" with an `N` hint, 🌗, settings (until v1.3.3's engine, 🌗 switches Midnight and Soft Light for the page and
    stores nothing; "＋ New" and settings say they come in a later version).
  - **Progress:** the thin accent bar and the labelled strip with **x / y** (tasks only; O12).
  - **Toolbar row (U7):** Active (n) and ⋯ for now. List | Calendar, Select and + Event appear with their features (v1.5.0, v1.4.3, v1.4.0).
    - An e2e test records the toolbar controls' boxes during the whole typing + glitch animation, at 1440 / 1024 / 390,
      and asserts they never move.
  - **Layout:** the F3 grid uses one width variable with `clamp()` (O25). The rail column stays `display: none` until
    v1.5.3, so the page is a single centred column until then.
  - The footer as the original, with shortcut hints.
  - **Force Dark, basic (§5):** `only light` / `dark` on `:root` and the meta tag, following the theme.
  - **Components**, which all take text, never HTML:
    - the dialog (focus trap, Esc, focus return, inert background; R2);
    - toasts with Undo (R1, S3);
    - menus with keyboard navigation;
    - the custom `<select>`, with no default arrow and a hover state (O22);
    - an in-app confirm.
- [x] **v1.3.3 — Settings shell and themes**
  - **The Settings dialog** with tabs:
    - General;
    - Appearance;
    - Notifications ("needs a reminder server", until v1.8.2);
    - Data (v1.3.8);
    - About: ABOUT.md through `marked`, the version, "What's new in <version>" (that version's notes, as in F3), and
      links to classic.

    No button closes it by accident, and Enter in a field never closes it (B11).
  - `theme/presets.js`:
    - the app's 10 real presets with solid buttons (U4);
    - the mockup's contrast nudges, listed in ABOUT;
    - black button text where white fails 4.5:1;
    - each preset's particle colors.
  - `theme/engine.js`: applies the presets and the user's custom themes from `hw.mp_custom_themes_v1`, validated (§4.7),
    writing only through the adapter. 🌗 switches between the last-used light and dark themes (B12).
  - Appearance shows the preset and custom theme tiles. Editing and theme import/export say "coming in 1.6; until then,
    use the classic version" with a link to `/v1/` (D16).
  - **First-load dialogs**, built here and active only in real mode (preview mode shows none), so they are tested long
    before the switch-over turns them on at the root:
    - the "Welcome to the new look" dialog for a returning user (`noFirstVisit` set, or a non-empty `hw.tasks`), once
      (`mp.welcomed`), with the classic links; a missing `lastLoadedVersion` causes no error (B4);
    - About, once, for a first-time visitor;
    - after either, `mp.lastSeenVersion` is set to the current version;
    - **the What's new dialog (§2.7):** on load, if the current version is above `mp.lastSeenVersion`, it shows the
      notes of every minor in (`mp.lastSeenVersion`, current], newest first, once, then raises `mp.lastSeenVersion`.
      Never for a first-time visitor (About instead), never on the same load as the Welcome dialog, and never after a
      rollback: a current version below `mp.lastSeenVersion` shows nothing and leaves the key unchanged.
  - E2E:
    - every preset;
    - a classic custom theme applies;
    - an unknown or invalid active theme shows Midnight and leaves the key unchanged;
    - picking a theme in preview leaves the real key unchanged;
    - on `/real.html`: with `mp.welcomed` set and `mp.lastSeenVersion` `'1.2.5'`, the 1.3 notes show once and a reload
      shows nothing; a `mp.lastSeenVersion` above the current version shows nothing and leaves the key unchanged; a
      first visit shows About only; a returning user's first load shows the Welcome dialog only; preview mode shows
      none of them.
- [x] **v1.3.4 — Particles**
  - `fx/particles.js` per §5 (U1, U10), seeded as in §4.5.
    - Without WebGL the controls are disabled with an explanation, and nothing throws or logs an error: the renderer
      is created only after a WebGL context could be made, as in classic's B5 fix.
    - Reduced motion shows a static field.
  - Appearance › Particles: on/off, the Amount drag bar with its value bubble, the Max field, and Reset to 5,000.
- [x] **v1.3.5 — Pointer-drag engine** (O14, S7)
  - `ui/pointer-drag.js`, one pointer-event drag engine for mouse and touch:
    - a click-versus-drag threshold and a drop line;
    - edge autoscroll;
    - Esc to cancel.

    Its API serves the list (v1.3.6) and the calendar (v1.5.2).
  - Unit tests for the geometry. E2E on a harness list with mouse and with CDP touch.
- [x] **v1.3.6 — Cards, list, sort and filter** ★
  - F1-style cards in F3:
    - title;
    - a safe Markdown description (`ui/md-dom.js`);
    - the due label, color and icon;
    - attachments, with display rules from `core/blobs.js`;
    - long URLs wrap (O13).
  - **User colors** go through one helper, `theme/usercolor.js` `applyUserColor(el, hex)`. Tiles (v1.4.4) and calendar
    chips (v1.5) use it too, and v1.6.1 changes only the helper.
  - Complete, delete and duplicate, with Undo toasts; a duplicate follows §4.3 (B13). The Completed accordion.
  - **The F3 card action bar,** shown on hover and keyboard focus and always visible on touch. It holds ⋯ here; Edit
    joins it in v1.3.7 with the dialog, and later versions add their buttons (v1.4.0, v1.4.2).
  - **The card ⋯ menu:** Duplicate, Set color… (swatches, through `applyUserColor`, with Undo) and Delete. Later
    versions add their items to it.
  - Drag reordering through `ui/pointer-drag.js`. A reorder is a move patch, with Undo.
  - **The toolbar ⋯ menu as in F3:** Search, Filter and Sort under "Where did these go?" (§5), and Settings. Later
    versions add their items: Export all tasks (v1.3.8), Show date created (v1.4.1), Select items (v1.4.3) and Send
    feedback (v1.9.0). An e2e test opens each item from the menu with the mouse and the keyboard.
  - **Items whose inline files haven't moved (§4.4):**
    - the card shows a small "Files not in storage yet" marker, or "Moving files…" while the move runs;
    - its checkbox, drag handle, Duplicate and Set color are disabled, with that reason as their description, and so
      is every control that changes an item added later (v1.4.0–v1.5.2);
    - Delete asks the §4.4 confirmation, with Undo.

    Real-mode e2e on the legacy inline fixture with a quota fake that always fails: the card's controls refuse with the
    reason; a confirmed Delete followed by Undo brings the item back unchanged, and without Undo it is still gone after
    a reload; another card completes.
  - E2E in real mode (`/real.html`) with two tabs, v2 + v2 and v2 + classic at the root: a delete against a stale tab,
    a reorder against a classic edit, a classic edit against a v2 delete, a v2 complete or duplicate against a classic
    edit, and another tab's write during a drag. (The new app has no edit dialog until v1.3.7, so its own edits are
    tested there.)
- [x] **v1.3.7 — Task dialog and attachments** ★
  - Fields: title, date, description (thin scrollbar, O4), color, icon (with remove), and attachments, staged until Save (B9).
  - Edit joins the card action bar (F3 order: Edit first). An item whose inline files haven't moved (§4.4) opens
    read-only, with the reason.
  - Saving (B10):
    - Save is guarded against double submit;
    - Enter never activates Cancel;
    - Ctrl+Enter saves.
  - Files follow v1.1.3's safe-type rules for previews and downloads. A draft whose task was deleted elsewhere offers
    "Save as new" or "Discard" (tested in real mode, with the delete made by a second v2 tab and by classic).
  - Real-mode two-tab e2e, v2 + v2: an edit against a delete, and a reorder against an edit.
  - Keyboard (O2): `N` opens a new task, with the same guards as v1.1.4; Esc closes.
  - E2E:
    - every guard (typing, modifiers, repeat, IME, an open dialog);
    - double submit;
    - imported HTML and SVG files.
- [x] **v1.3.8 — Data tab** ★ 🚩 CP-2a
  - **Export:**
    - Ctrl+S anywhere (U8), and "Export all tasks (Ctrl+S)" in the toolbar ⋯;
    - single-flight with progress: one click, one download (O3);
    - "Include attachments" (default on).
  - **Import:** the preview, then Merge or Replace (§4.13).
  - **Clear completed** (tasks only, §5), with a count and Undo.
  - **Backups:** list ("Before <version>" labels), restore (grouped, with the count of items changed since), export (as
    a standard export), delete (§4.9). The "Couldn't save a safety backup" notice and "Manage backups" (§4.9).
    Deleting backups works in read-only mode.
  - **The inline-files notice (§4.4):** it names the cause (storage full, or file storage unavailable) and offers
    Export, "Manage backups" and the storage readout. E2E on the legacy inline fixture with a quota fake that always
    fails.
  - **Storage:** space used and quota; persistent-storage status and request (S1); the Safari/iOS note (§4.9).
  - **Unreadable data (§4.4):** the read-only notice for `hw.tasks` with "Export raw data", Restore and Replace import;
    for a malformed themes key, `mp.settings` or `mp.tiles`, the refused action's error with "Export raw data" and
    "Reset this group to defaults" (after a `prerestore` backup). E2E on the corrupt fixtures.
  - **The old-tab question (`pendingForeign`, §4.4):** when a `foreign` backup can't be written, an in-app dialog (v1.3.2's,
    not dismissible, the focus on its title) offers "Put back the tasks shown here", keep, and Export (a `closes: false`
    action, so the question stays open); real-mode e2e with a failing backup.
  - **The preview copy after the switch-over (§4.10)**, built here and active only in real mode:
    - detection without creating the database;
    - the deletion date in `mpPreview`'s `kv`, and automatic deletion 30 days later;
    - a Data-tab row with Export and "Delete now";
    - the Welcome dialog's offer to delete it (v1.3.3).

    Tested on `/real.html` with a fixture preview database.
  - E2E in real mode for every action above, with real `preimport` and `prerestore` backups and deferred deletion.
  - Checkpoint CP-2a (§8).
- [x] **Switch-over** (Final ID v1.3.9) ★ 🚩 CP-2b · tag `v1.3`
  - **ID and names:** CP-2a's fixes take v1.3.9 onward, and the switch-over takes the next free ID. Its branch and
    progress file are named by role for good, `v1.3-switch-over` and `docs/progress/v1.3-switch-over.md`; Finalize
    writes the final ID into the progress file's header (§2.8).
  - **Preconditions:** CP-2a is signed off, and the CP-1 deploy has been live for at least 14 days (§4.4).
  - **The root changes:**
    - `index.html` becomes the new app in real mode;
    - classic leaves the root (it lives on in `v1/`), and the byte-equality test from v1.3.0 retires;
    - the server sends the new-app CSP for `/` and `/index.html`, keeps the classic CSP for `/v1/`, and redirects
      `/next.html` to `/` with a 308, each with a server test;
    - the dev-only `/real.html` retires: real-mode tests now run at the root (`REAL_URL` becomes `'/'`, §6);
    - classic tests move to `/v1/`: `CLASSIC_URL` becomes `'/v1/'`, `CHARACTERIZATION_URLS` becomes `[V1_URL]`,
      `CLASSIC_DIR` becomes `'v1'` and `CLASSIC_DIRS` becomes `['v1']` (§6), so the root characterization run retires
      and the classic coexistence and source-file tests keep running against `/v1/`;
    - `check-host` also probes `/v1/`'s script and stylesheet, taken from its HTML (v1.1.6), with a test against the
      dev server, and a `switch-over` check (the 308 and the `/v1/` page as delivered);
    - `tools/look.mjs` shoots `/v1/`;
    - the root `js/` and `css/` (classic's files, now copied in `v1/`) are deleted, and leave the allowlist, the
      Dockerfile and `.dockerignore` in the same commit (v1.1.5);
    - the preview-mode tests retire, except those for detecting and deleting the preview copy (§4.10).
  - **Classic switch:**
    - `src/boot/classic.js` is a plain script loaded first: if `mp.classic` is `'1'`, it goes to `/v1/` before anything
      else loads. A load whose URL has `?v2` is never redirected (D26);
    - the server answers a 404 or 5xx for any path under `/v1/` with a fixed HTML page under the classic CSP, with no
      script, that links to `/?v2` ("Open the new version"), so a broken `/v1/` can't strand a browser that chose
      classic. Server tests: `GET /v1/missing` returns 404 with that page and its link, and a read error under `/v1/`
      (a read error that outlives the server's retry) returns 503 and a root that never resolved returns 500, both with the
      same page;
    - About offers "Open classic version" and "Always open classic" (which sets `mp.classic`);
    - `/v1/` gets a compatibility patch (A12):
      - Settings shows "When I open todo.polimorph.dev in this browser:" with two radios, "Open the new version" (the
        default) and "Stay on 1.1". They save on change exactly as in v1.1.4 (removing or setting `mp.classic`) and
        never navigate.
      - A "Try the new version →" link, always visible in `/v1/`'s header and repeated next to the choice, clears
        `mp.classic` and opens `/`. Without the clear, the boot script would send the user straight back. Its `href` is
        `../?v2` (`/?v2` from `/v1/`; classic's URLs stay relative, B17) and its click handler clears the key before opening `/`, so without classic's scripts it still reaches
        the new app (leaving the choice as it is).
      - v1.1.4's A12 spec is replaced by this patch's spec, and the characterization suite's Settings pins at `/v1/`
        are updated to the patched wording in the same commit.
      - `v1/ABOUT.md`'s paragraph on the version choice is rewritten in the present tense, in the patch's words ("Open
        the new version" / "Stay on 1.1", the "Try the new version →" link). `v1/version-readmes/1.1.md` stays as it
        was (history).
    - E2E:
      - an `mp.classic` of `'1'` saved through classic 1.1's own setting before the switch-over (the `cp1` ref copy,
        §6) makes `/` open `/v1/`, and the visit leaves every `localStorage` key, every `masterProcrastinator` record
        and the `mpPreview` database as they were (no `hw.schema`, `b_pre2`, `mp.lastSeenVersion` or `mp.welcomed`);
      - with `mp.classic` absent, `/v1/` shows "Open the new version" selected and choosing either radio never
        navigates; "Stay on 1.1" then sends the next visit to `/` back to `/v1/`;
      - with `mp.classic` `'1'`, `/v1/` shows the header link without opening Settings; the link lands on `/`, which
        stays there after a reload, and the key is absent;
      - on the test's own server (the `swserver.js` fixture, §6; the case stays outside the `sw` project, so its pages
        stay uncontrolled), with `/__dev/fault`'s `v1-missing` on and `mp.classic` `'1'`: `/` lands on `/v1/`'s error
        page, its link opens the new app, and turning off About's "Always open classic" clears the key;
      - with classic's scripts blocked (`page.route`), `/v1/`'s header link still opens the new app.
  - **First real load** (§4.9, v1.2.4): `pre2` (which also counts as this build's `prerelease`), then the migration.
    If `pre2` can't be written, the app opens read-only with Export, the classic link and any existing backups with
    Delete; other backup failures follow §4.9 (a notice, and the app stays writable).
  - **Who sees what:** the first-load dialogs built and tested in real mode in v1.3.3 (Welcome for a returning user,
    with the preview-copy offer from v1.3.8; About for a first-time visitor; What's new) now run at the root.
  - The fallback block now links to `/v1/`.
  - **Parity (RT-1):** every classic capability has a new-app equivalent, each checked by e2e. Each row has already
    passed in real mode (`/real.html`) in its own version; here the same tests run at the root. The exception is the
    A12 row, which is built and first tested here (the Classic switch E2E above).

    | Classic 1.1 | New app at the switch-over |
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
    | Version choice (A12): Stay on 1.1 or move | About's "Always open classic"; at `/v1/`, the same choice in the present tense |
    | Keys: `N`, Enter | `N`, Enter in the title or date, Ctrl+Enter, Ctrl+S, Esc |

  - **Rollback (§2.9):** the steps back to 1.1 are recorded. An e2e test serves classic 1.1 from the signed-off CP-1
    commit (tag `v1.1`, `/__dev/ref/cp1/`) over new-app data and checks that it renders and edits correctly. The
    fixture runs once with `mp.classic` `'1'` and once without: the `cp1` copy never navigates, shows "Stay on 1.1" or
    the default, and leaves the key unchanged until the user chooses. The written steps say that `mp.classic` is left
    as it is and takes effect again when the switch-over is redeployed.
  - `version-readmes/1.3.md`. `ABOUT.md` moved from `src/ABOUT.md`.
  - E2E:
    - the first load from every fixture;
    - classic and the new app side by side (edit in one, see it in the other);
    - the always-classic redirect;
    - a failed module load shows the fallback;
    - v1.3.3's first-load dialog cases, now at the root (What's new once and never after a rollback, About only on a
      first visit, Welcome only on a returning user's first load);
    - the server answers 404 for the old root `/js/app.js` and `/css/styles.css`;
    - screenshots compared with F3.
  - Checkpoint CP-2b (§8).

### v1.4 — Items and list tools

All five versions touch stored data, so their briefs name the data safety and classic coexistence dimension. They form
a chain (§2.6), v1.4.0 → v1.4.4, so the versions built during CP-2b are stacked.

- [x] **v1.4.0 — Events** ★
  - **Events (O6):**
    - a Task | Event toggle in the dialog, and + Event in the toolbar;
    - events have a required date, optional start and end times (a time field that v1.4.1 reuses for tasks), and a location;
    - a date badge, the EVENT tag and the ◷ marker.
  - **Dismissing (A7, §5):** dismiss, the automatic move once an event is over, "Past & dismissed events (n)", and Restore.
    Events are left out of **x / y**, and bulk Complete (v1.4.3) will skip them. Undated events are shown as in §4.2.
    - ✕ Dismiss joins the action bar of active event cards, and ↺ Restore that of dismissed ones that aren't over (F3).
  - "Clear past & dismissed events", with a count and Undo; "Clear completed" stays tasks only (§5).
  - The type filter in ⋯ (All / Tasks / Events).
  - E2E with classic: an event edited, completed and date-cleared in classic.
- [x] **v1.4.1 — Task dates and reminder fields**
  - An optional due time for tasks (O7).
  - "overdue N days" and "completed Dec 2" (S4).
  - A small animation on completing (R4).
  - The "Show date created" setting (O16), in General and as a checkbox in the toolbar ⋯ (F3), both bound to the same
    `mp.settings` field.
  - **Reminder lead times per item (U3):** 1 day, 1 hour, or a custom number + unit; several, de-duplicated. Stored
    only for now; the field says "sending starts in 1.8".
- [x] **v1.4.2 — Insert line, move to top, swap**
  - "+ New task here" between cards: on hover or focus, and always visible on touch devices (O5).
  - **Move to top and Swap with… (O15)**, each with Undo, on active items:
    - the buttons **↑ Move to top** and **⇄ Swap with…** join the card action bar, as in F3 (hidden at 560 px and
      narrower, where the menu has them);
    - the card ⋯ menu gets Move to top, Move to bottom and Swap with…;
    - an item whose inline files haven't moved (§4.4) can't be moved, swapped or chosen as a swap target, and the
      controls say why.
- [x] **v1.4.3 — Multi-select and bulk actions** ★ (bulk Delete is the app's largest destructive action)
  - Select in the toolbar, and "Select items" in the toolbar ⋯ (F3); click and shift-click.
  - The bulk bar (§5): Complete, Move ▾, Delete, Set color, each with one Undo made of inverse patches through the
    store (v1.2.4), never a snapshot. Bulk Delete queues each freed file for deferred deletion (§4.8).
  - Bulk actions skip items whose inline files haven't moved (§4.4), bulk Delete included (each needs its own
    confirmation), and the toast counts them, e.g. "4 completed, 1 skipped: files not in storage yet".
  - Esc leaves select mode (O8, A8).
  - The toolbar Search setting (§5).
  - Real-mode e2e with two tabs:
    - bulk Delete, then Undo, while a `/v1/` tab edits one of the selected items: the item comes back with that edit;
    - the files of bulk-deleted items survive 24 hours (fake clock) and are freed after that, unless Undo brought
      their items back.
- [x] **v1.4.4 — Saved tiles and defaults** ★
  - Saved color and icon tiles (O10, O11, U5):
    - apply, "save current", and remove with × or the keyboard, with Undo;
    - color tiles are painted through `applyUserColor()` (v1.3.6);
    - icon tiles reference files by id and count as holders in `mp.protectedFiles`, which is recomputed in the same
      critical section as the change (§4.4, §4.8).
  - General: a default task color and a default icon (O9).
  - Acceptance test: a classic tab deletes the last task using a tiled icon; 25 hours later (fake clock) the file is still there.

### v1.5 — Calendar and rail

∥ v1.6. v1.5 owns `src/main.js`, the shell and toolbar, `src/ui/calendar/`, `src/ui/rail.js` and their styles. Its
versions form a chain (§2.6), v1.5.0 → v1.5.3.

- [x] **v1.5.0 — Month view**
  - List | Calendar appears in the toolbar and is remembered across reloads (O21, U2, U7).
    - It sits in the toolbar row directly after Active (n) and before Select, below the labelled progress strip, as in F3.
    - The no-movement test from v1.3.2 covers it.
  - The month grid (the week starts on Sunday; on Monday from v1.5.1), navigation and Today.
  - Colored chips, painted through `applyUserColor()` (v1.3.6) and ordered by time; completed and dismissed styling;
    notes for undated and overdue items.
  - On phones: dots with a 26 px hit area and a tap-a-day agenda.
- [x] **v1.5.1 — Week view**
  - The 7-day strip from round-1 proposal C, with navigation. Month | Week is remembered (U2).
- [x] **v1.5.2 — Drag to reschedule**
  - `ui/pointer-drag.js` on the calendar (A9, S7). The time is kept, and the move can be undone.
  - Keyboard alternative: "Move to date…" in the card menu.
  - A drag or "Move to date…" of an item whose inline files haven't moved (§4.4) is refused: the chip goes back to its
    day, and a toast gives the reason.
- [x] **v1.5.3 — F3 rail**
  - At 1200 px and wider (A11, U9):
    - Upcoming events (the next 7 days);
    - the mini week strip, whose days open Calendar › Week on that day.
  - Below 1200 px it folds into a collapsible block above the list.
  - The rail and the block are hidden in Calendar view.

### v1.6 — Theme editor and Force Dark

∥ v1.5. v1.6 owns `src/theme/` (including `usercolor.js`), `src/ui/settings/appearance.js` and `styles/tokens.css`.
v1.6.0 → v1.6.1 is a chain, and v1.6 merges after v1.5.3 (§2.6).

- [x] **v1.6.0 — Theme editor** ★ (O1, R5). The first new-app UI that saves, overwrites and deletes entries in the
  shared `hw.mp_custom_themes_v1` while `/v1/` tabs may be open, so it gets the Opus review and the data safety and
  classic coexistence dimension. The classic e2e cases below are acceptance criteria.
  - All 11 variables, the particle color, the opacity slider, the shadow-direction picker (the math from
    `shadowPicker.js`) and the shadow color. The shadow is saved in the theme's top-level `shadow` field (B12, §4.7).
  - Live preview; Save as custom (✦ tiles, deleted with Undo); Reset.
  - Theme import/export: reads v1 `mp-theme` files, validated (§4.7).
  - The "use classic" notes from v1.3.3 go.
  - E2E with classic:
    - a theme saved here with a shadow survives a classic re-save;
    - a stale `/v1/` tab saving another theme doesn't drop one created here;
    - deleting a theme here, and its Undo, while a `/v1/` tab saves another theme, keeps the other theme;
    - a malformed themes key is never overwritten by a save here (§4.4).
- [x] **v1.6.1 — Force Dark resistance** (U6)
  - The off-screen probe (`light-dark()` and `Canvas`), designed in v1.6.1's brief from Chromium's measured forced dark
    (the owner, 2026-12-24). It re-checks on focus, on `visibilitychange` and when `prefers-color-scheme` changes. The
    theme engine starts it and its listeners, so the boot code (v1.5's) isn't edited.
  - **If forcing is detected:**
    - the app falls back to the last dark theme and shows the Appearance note;
    - `applyUserColor()` paints user-chosen colors (cards, calendar chips, color tiles) pre-inverted, using the
      thresholds designed in v1.6.1's brief from Chromium's measured forced dark (the owner, 2026-12-24).
      v1.6.1 changes that helper, `src/theme/`, the note and the editor's hint (`src/ui/settings/`), the particles'
      first colors (`src/fx/control.js`), 🌗's toast (one line of `main.js`) and two tokens (`tokens.css`, used once
      each in `forms.css` and `calendar.css`; v1.5 is merged);
    - pre-inverted swatches.
  - The forcedark e2e project covers the flag under a light and a dark system preference and asserts the computed and
    the painted colors; the flag's own variants do nothing in this Chromium.

### v1.7 — Updates, offline, storage tools

v1.7.0 → v1.7.3 merge in order. All four are ★: v1.7.0 because it pauses the ★ maintenance code, v1.7.1 and v1.7.2
because a service-worker bug can strand tabs on a broken build, and v1.7.3 because it deletes files.

- [x] **v1.7.0 — Update check, manifest and images** ★ (O17–O20, R6, S6; data-safety dimension)
  - `version.json` (replacing `latest.json`, which is deleted) is checked every 20 minutes and on focus.
  - It prompts "A new version is available — Reload" whenever the deployed `build` differs from the running one, never by
    comparing versions. A rollback therefore reaches open tabs too (§2.9).
  - **An outdated tab stops background work.**
    - A tab is outdated only after a successful check returns a well-formed `version.json` whose `build` differs from
      its own (v1.7.1 adds a waiting worker, v1.7.2 `mp-retire`). A failed, offline or malformed check never marks it.
    - An outdated tab stops deferred-deletion processing, the pressure roll-off, cleanup, daily backups and the
      retention of every backup kind but the shadow's, and never shrinks `mp.protectedFiles`. The flag is sticky: a
      later check that answers its own build doesn't clear it, only a reload does. The user's own mutations, and the
      shadow backup and `mp.protectedFiles` additions they cause, stay allowed, since forward compatibility holds. So a build rolled back for a bug in its maintenance
      stops doing damage in tabs that haven't reloaded yet.
    - E2E: a tab that has seen a different build passes a 20-minute fake tick with no IndexedDB delete and no backup
      write. A failed, an offline and a malformed check each leave maintenance running, and a tab whose build matches
      still takes its daily backup and processes due deletions.
  - About shows the version, the build and the last check. Repeated failures give one quiet toast.
  - The privacy promise (§5) goes into ABOUT, README and the About tab.
  - `manifest.webmanifest` with icons made from the logo. Without a worker it changes nothing at run time.
  - **Smaller images (S6):** the 697 KB logo becomes 140 / 280 px versions, and the 206 KB favicon a small set.
  - The manifest and the icons join the allowlist, the Dockerfile and `.dockerignore` in one commit (v1.1.5).
- [x] **v1.7.1 — Service worker** ★ (S2)
  - **`sw.js`**, registered through the `mp-sw` Trusted Types policy with `updateViaCache: 'none'`:
    - **Atomic precache.** The whole app (HTML, modules, styles, vendor, images) is precached into a cache named after
      the version and build hash (`npm run stamp`). Install fetches every file with `?b=<build>` and
      `cache: 'reload'`, and fails if any one is not ok, so a broken release never installs.
    - **Precache integrity.** Each entry carries the sha256 of the file's raw bytes as served (§2.7). Install hashes
      each body (`crypto.subtle.digest`) and fails on any mismatch, so a deploy that lands during an install never
      leaves a cache that mixes two builds; the next update check retries. Every file is fetched and checked in memory
      before anything is stored, and **a failed install never empties a cache it did not make**.
    - **Cloudflare's beacon.** Only for `index.html`, and only after a mismatch, the beacon tag is taken out, and the
      result is accepted if its sha256 is the list's. What is stored is byte for byte the stamped file.
    - **Stored headers.** Of the policies only the enforced `Content-Security-Policy` is stored, never Report-Only, and
      an `index.html` without an enforced policy fails the install.
    - **What is served from where.**
      - `version.json`, `/sw.js`, `/api/` and `/v1/` always go to the network and are never cached, so the app's own
        probe of `/sw.js` (below) always sees the server's answer. This list is checked first.
      - Precached files are served only from the active cache. A navigation is matched without its query
        (`ignoreSearch` for `mode: 'navigate'`), and a navigation to `/` is answered with the precached `index.html`
        entry (no separate `/` entry is stored, so the precache URL set still equals `precacheFiles`). So `/?v2` is
        served from the active cache like `/`.
      - **Nothing is ever cached at run time.** Only install stores, only same-origin GET responses that are `ok` and of
        type `basic`, each `?b=<build>` response under its URL without the query.
    - **Registering.** A page registers only after its first well-formed `version.json` answer without `killSW`. From
      v1.7.2 that answer's `build` must also be the page's own: another build's `/sw.js` may be the tombstone, and
      registering then brings the retired registration back with the tombstone as its worker. The reload that is due
      anyway registers.
    - **Updates.**
      - A new worker waits until the Reload toast activates it (`skipWaiting`).
      - On `controllerchange` every tab reloads, told through a BroadcastChannel. The worker's message says `asked` only
        when a tab asked it to take over; without it (a first registration) an older tab only shows the prompt.
      - Before reloading, a tab waits for `store.idle()`. Only background saves are capped (at most 30 s); an import,
        restore or export in progress holds the reload until it finishes or fails, and the toast says so.
      - **The toast rule:** a toast with an action or an error toast holds the reload until it is gone, at most 30 s in
        all.
      - **The notice rule:** a tab nobody pressed in does not reload over an undismissed "An older tab replaced your
        tasks" notice; it shows the ordinary prompt. While only a dialog or a toast holds a reload, the text is "Update
        ready".
      - A tab with an open dialog shows "Update ready — reloads when you close this" instead, and reloads then (after `idle()`).
        A dialog already there at the press of Reload (Settings) doesn't count until it is used.
      - Old caches are removed on activate, except while a newer worker is installing or waiting (the next activation
        clears them).
      - Static imports only (§3), so a page never loads a module from another release.
  - **The live stamped files in dev mode** (§6), so branches test a consistent `sw.js`, `version.json` and
    `src/version.js` without stamping; `check:stamp`'s precache and compile checks, and `npm run test:sw-prod` (§2.7).
  - `sw.js` is a classic worker script (no `importScripts`; its precache list is inline). Its Build commits the fixed
    placeholder block (§2.7), and its Finalize writes the first real one.
  - **`precacheFiles`** (§2.7), a new export of the allowlist module: the shipped client files minus `sw.js`,
    `version.json` and `v1/`. The stamp, `check:stamp` and check-container use it. A unit case checks that none of the
    three is listed, and a server test that every entry is served as itself (200, not redirected).
  - The outdated-tab rule (v1.7.0) now also applies once a worker is waiting.
  - **A host without the app's update files.** If `version.json` is a 404 (`gone`) or its `build` differs, and a
    `cache: 'no-store'` fetch of `/sw.js` answers 404 (a host without the tombstone), the app unregisters its worker and
    deletes its caches. In the `gone` case it also looks at `/` and retires only if that is `ok`; otherwise the host is
    down or misrouted and the kept copy stays. The prompt may show before a retire has finished; Reload waits for it.
    That is safe: data lives in storage, never in caches.
  - **A withdrawn build.** If the newest worker is not of the server's build, the server's build is fetched, also when
    that build is the page's own (`same`), so a withdrawn build that waits is replaced.
  - `"killSW": true` in `version.json` is a second switch, for when the app itself still runs.
  - **"Always open classic" offline:** the redirect happens only when the browser is online. Offline, the new app loads
    with "Classic needs a connection — showing the new version".
  - **Tests:**
    - every Playwright project except `sw` sets `serviceWorkers: 'block'`, and a test asserts those pages stay uncontrolled;
    - the `sw` project injects faults through `/__dev/fault`;
    - **simulated deploys** go through `tests/helpers/deploy.js`. It copies the worktree's allowlisted files into a
      scratch folder under `test-results/`, applies the case's change, and stamps the copy through the stamp's exported
      function with the case's version (only the copy is written: §2.4's rule is about the worktree, and a rollback
      case may set a lower version). Then it restarts its test's own server (§6) on the same port with the copy as its
      root: `--dev` normally, or production mode for the case below.

    E2E in the `sw` project:
    - loading offline, and the controller being set after the first reload;
    - `/?v2` while controlled, online and offline, served from the same build as `/`;
    - **production mode:** `deploy.js` stamps a copy of the worktree, and the test's server runs it without `--dev`:
      register, install, controlled after a reload, and an offline reload serves the app (`test:sw-prod` repeats this
      in Finalize on the committed files);
    - while the page is controlled, a `version.json` changed on the server is seen by the app's probe;
    - the update flow with two tabs, one with a dialog open, and a save in progress on a slow fake IndexedDB;
    - a deploy that differs only in `sw.js`'s hand-written logic shows the Reload toast and activates the new worker
      under a new cache name;
    - a broken precache doesn't install, and neither does one where `/__dev/fault` serves a file from another build
      during the install (its sha256 differs); the old worker keeps serving;
    - a rollback deploy (older version, different build) reaches both open tabs through the update path;
    - a 404 for `/sw.js` makes the app unregister its worker;
    - "Always open classic" while offline.
  - The allowlist, the Dockerfile and `.dockerignore` gain `sw.js` (v1.1.5), with server tests that `/sw.js` is served
    as `text/javascript` with `no-cache`, and that `sw.js`, `version.json` and `src/version.js` are live in dev mode
    (byte for byte as committed for a stamped tree) and byte for byte as committed in production.
  - **Deploy checks:**
    - `check-host --public` also requests `/sw.js`, `/version.json` and `/` twice each, and fails if `cf-cache-status`
      is ever HIT, STALE or UPDATING or `Cache-Control` isn't `no-cache`;
    - `check-host` (both modes) re-hashes every precache entry as delivered against the list in the served `/sw.js`,
      which also catches any edge transform of a precached file, and compiles that `/sw.js` as a classic script
      (`new vm.Script`). It fails on the placeholder block or an empty list;
    - `tools/check-container.mjs` does the same inside the image, and also checks that the listed URL set equals the
      image's `precacheFiles` (§2.7);
    - a unit case per tool on a fixture whose `sw.js` holds the placeholder.

    CP-3a's first step runs them, so the Cache Rule and the precache hashes are checked before anyone installs the app.
- [x] **v1.7.2 — Retire and boot watchdog** ★ (D23)
  - **Retiring workers.** A rollback to a commit without `sw.js` serves v1.1.5's built-in tombstone, so installed
    workers update to it and unregister (§2.9). The deploy README says a rollback is just deploying the previous
    checkpoint's commit, and that a release that fails to boot is rolled back rather than fixed forward.
  - **The retire listener lives in `src/boot/classic.js`**, the plain script loaded first.
    - Only where `'serviceWorker' in navigator`: some browsers and modes don't expose the API, and there only the
      always-classic redirect of `classic.js` runs (no listener, no watchdog).
    - It is installed synchronously (`navigator.serviceWorker.onmessage`, which also enables the client message
      queue), so a message that arrives while the page is still loading is never dropped. It handles `mp-retire` at any
      time, including long after boot or when a frozen tab resumes.
    - **If the app has booted,** it answers `{type: 'mp-retire-handled'}` and hands over to the app's safe reload (a
      hook `main.js` registers): the update path, after `idle()` and after an open dialog closes. This path has no
      deadline, since the tombstone never navigates a page that answered.
    - **If the boot signal hasn't fired,** it answers only if it will really reload, that is while the watchdog's
      `sessionStorage` guard is free. Then it waits for the boot signal up to 8 s and reloads once under that guard,
      which also rescues a hidden page whose boot failed, once it resumes. With the guard spent it doesn't answer, so
      the tombstone's navigate stays the fallback for a visible page.
    - **A load that waits** (another tab's lock, say) has given the boot signal but has no prompt yet. If there is
      still none 30 s after `mp-retire`, the page reloads itself.
    - **The notice rule** (v1.7.1) holds here too: a tab with an undismissed "An older tab replaced your tasks" answers,
      shows "A new version is available" and waits for a press.
    - **From the reload on, the page takes no input:** the browser leaves it usable until the new document comes, and
      what was typed then would be lost.
  - **Registering:** only on an answer of the page's own `build` (v1.7.1, "Registering"), so a tab that no message
    reaches can't bring the retired registration back.
  - The outdated-tab rule (v1.7.0) now also applies once `mp-retire` has arrived.
  - **Boot watchdog** in `classic.js`. A waiting worker is normally activated only by the app's Reload toast, so a
    release that fails to boot would keep its tabs on the broken build. Without the service-worker API it does nothing,
    and it acts only in a page the worker controls (a hard-refreshed page came from the network: what waits is no newer).
    - It waits for the app's boot signal, which fires once `main.js` has evaluated and the shell is mounted, never
      later (not after IndexedDB, the backups or the migration), so a slow disk never trips it. After 8 s without it,
      or on a module error event, it calls `registration.update()`.
    - **`mp-boot-failed`:** `main.js` dispatches it when its start throws after the boot signal. The page counts as
      failed again.
    - If a worker is then waiting, it tells it to `skipWaiting` and reloads once, guarded by the `sessionStorage` flag
      so it can never loop. The flag is cleared when the boot signal fires.
    - **A spent guard stops the reload, not the takeover:** the waiting worker is still activated, so a refresh or the
      Reload link gets the newer build.
    - It does nothing when no newer worker exists.
  - The fallback block (v1.3.1) gets a plain "Reload" link to its own URL.
  - **Tests** (in the `sw` project, unless noted):
    - **a rollback to the CP-2b commit, for real:** the test restarts its own server (§6) from that commit (tag
      `v1.3`, the `cp2b` ref of §6, `git archive` with its own server code) on the same port, so the origin is the
      same. Each tab meant to be controlled is first asserted
      controlled (`navigator.serviceWorker.controller`). Asserted:
      - a tab with an open dialog and typed text keeps the text, and reloads only when the dialog closes;
      - a tab with a slow save in flight finishes the save before it reloads, and an import that runs longer than 30 s
        finishes before its tab reloads;
      - a tab frozen through CDP (`Page.setWebLifecycleState`) with a dialog open isn't navigated; once resumed it
        handles `mp-retire`, keeps its text and reloads after the dialog closes;
      - a visible tab whose app failed to boot reloads through its own `classic.js`, and a frozen one does the same
        once resumed (the tombstone's navigate stays the fallback for pages without the listener, tested in v1.1.5);
      - the tab with an open dialog passes a 20-minute fake tick after `mp-retire` with no IndexedDB delete and no
        backup write;
      - an uncontrolled tab (on its first load, never reloaded, so no worker controls it) is neither messaged nor
        navigated;
      - all of them end up uncontrolled on the old build with their data intact, and a `/v1/` tab is not reloaded.
    - **The tombstone activating while a page is still loading,** against the current dev server with `/__dev/fault`
      serving the built-in tombstone in place of `sw.js`. It checks that a message posted before `main.js` runs is
      queued by the listener `classic.js` installed, and answered:
      1. a controlled page is reloaded with a CDP breakpoint at the first statement of `main.js`, so it pauses after
         `classic.js` has run;
      2. the update to the tombstone is triggered from the old worker (`registration.update()` through Playwright's
         service-worker `evaluate`, or CDP `ServiceWorker.updateRegistration`);
      3. once CDP reports the tombstone `activating` (it is `activated` only 10 s later, after its `waitUntil`), and
         after a short fixed delay for its message, the page is resumed, about 3 s later;
      4. asserted: the page reloads exactly once, before the 10 s mark, and isn't navigated again through 15 s; it
         ends uncontrolled and booted, with its data intact.

      The queued message is normally handled after `main.js` has run, so through the booted path. The not-yet-booted
      path is covered by the failed-boot cases above and the spent-guard case below.
    - With the watchdog's guard already spent and the boot failing, the tombstone activates: the page doesn't answer,
      and the visible page is navigated after 10 s.
    - **The boot watchdog:** a deploy whose `main.js` throws is replaced by the next deploy after one automatic
      reload, without closing the tab, and a page that boots normally never reloads.
    - In the desktop project: with an init script that runs `delete Navigator.prototype.serviceWorker`, the page boots
      and the always-classic redirect still works, with a clean console.
- [x] **v1.7.3 — Storage tools** ★ (D4, B8) 🚩 CP-3a
  - **"Clean up unused files"** works in two phases:
    1. A scan records the candidates with a timestamp in `mp.cleanupCandidates` and shows their count and size.
       Candidates are files that no holder references; files written by v2 count only once they are older than 48 hours.
    2. At least 24 hours later, on the user's confirmation, it re-reads every holder under the `mp.tasks` lock. It
       queues only the candidates that are still unreferenced, in `mp.pendingDeletes`, and the deferred deletion
       removes them 24 hours after that (§4.8). Not a delete at the press: classic takes no lock, and an import running
       in a classic tab at that moment could name a file that was just deleted. There stays one deletion path.

    It never queues anything if any holder can't be read. It also refuses with no saved task list at all (`hw.tasks`
    absent or `''`: the list may have been lost, and then the files are what is left). An unreadable queue refuses
    nothing: it names no holder, and the press's own write replaces it (§4.4).
  - The Data tab also shows the files waiting for deferred deletion (the preview copy's row is there since v1.3.8).
  - E2E: a cleanup racing a slow classic import.
  - Rollback target: the CP-2b commit, whose rollback v1.7.2's `sw` project tested for real.
  - Checkpoint CP-3a (§8).

### v1.8 — Reminders

v1.8.0–v1.8.1 are built ∥ with v1.4–v1.7 and merge after v1.7.3 and CP-3a, in order; v1.8.0 → v1.8.3 is a chain
(§2.6). Because v1.1.5's hook mounts them, they own only new files:
- `server/lib/{keys,devices,schedules,scheduler,ntfy,statefile,addr,limiter}.mjs`;
- `server/routes/reminders.mjs`;
- `tests/server/reminders*`.

`mp-server.mjs`, `headers.mjs`, `allowlist.mjs`, the static serving code, the Dockerfile and `.dockerignore` stay with
the main line.

**Integration surface.**
- `routes/reminders.mjs` exports `mountReminders(env)`. It validates the whole reminder configuration and returns
  `{handler, close, state}`, where `state` is `'off'` (no `MP_KEYS`), `'on'` or `'misconfigured'`. As v1.1.5 fixes
  the contract: the server imports the module and awaits `mountReminders` at start, before listening, inside one 5 s
  deadline that starts before the import (later counts as `'misconfigured'`; an import that settles late is never
  mounted, and a mount, or a result of the wrong shape (no `handler` and `close` functions), that settles late is
  closed); it reads `state` on every request; and the reminder routes reach `handler` only
  while `state` is `'on'` (404 otherwise).
- `keys.mjs` exports `runNewKey(label, {env, stdout, stderr, args})`, which returns the exit code; `mp-server.mjs
  --new-key <label>` calls it (v1.1.5 fixes the call).
- `close()` stops the scheduler and writes any pending state synchronously.

**Reminders never take the site down.**
- An invalid reminder configuration (a malformed `MP_KEYS` entry, budgets that don't fit, an unwritable `DATA_DIR`)
  leaves every reminder route answering 404, as without `MP_KEYS`.
- The server logs one clear error line, and the static site keeps serving.
- `/api/health` reports `reminders: 'off' | 'on' | 'misconfigured'`, with no details, and check-host fails on
  `'misconfigured'`. Both already work from v1.1.5–v1.1.6 through the hook and its `state`, so v1.8 edits neither
  `mp-server.mjs` nor `check-host.mjs`.

**Getting main-line work into the stack (§2.6).** v1.8.0–v1.8.1 may be cut while `main` is at v1.3.8, but v1.8.2's
client builds on main-line work: v1.4.0's event start times, v1.4.1's per-item lead times and due time, and the
Notifications tab and task dialog as v1.4 left them. Before v1.8.2 is cut, v1.8.0 merges `main` (with v1.7.3 and any
CP-3a fixes) and v1.8.1 merges v1.8.0, each with a Log line, so v1.8.2's base contains them.

The server ports Folio's proven pieces from `../Folio/server/feedback.js` instead of reinventing them: `clientAddr()`
and `who()`, `Limiter`, `eq()`, `readBody()`, its timeouts and its `DATA_DIR` check. One difference is deliberate: MP's
`who()` trusts `CLIENT_IP_HEADER` only when the socket peer is in `TRUSTED_PROXY_CIDRS`, while Folio's trusts it from any peer.

- [x] **v1.8.0 — Reminder server: keys, devices, limits** ★
  - **Dormant until configured.** Without `MP_KEYS`, every `/api/reminders/*` route answers 404 and the scheduler
    doesn't start. An invalid configuration does the same and is reported as `'misconfigured'` (above). Tested.
  - **Access keys.**
    - `node server/mp-server.mjs --new-key <label>` prints a new random key (32 bytes, base64url) once, plus the line to
      add to `MP_KEYS`: `label:sha256`, optionally followed by `:<reserved daily budget>` (v1.8.1).
    - A malformed entry makes reminders `'misconfigured'`; the site keeps serving.
    - `TRUSTED_PROXY_CIDRS` set without `CLIENT_IP_HEADER`, or a network with a prefix of 0 (it would trust every peer),
      makes reminders `'misconfigured'` too.
  - **`POST /api/reminders/unlock {key, topic}`:**
    - compares the key's hash with each configured one in constant time;
    - on success it creates a device with a server-chosen `deviceId` and that topic, and returns a random 256-bit token;
    - the server stores only the token's hash, the key label, the deviceId, the topic and timestamps;
    - every failure gets the same answer;
    - an 11th device on one key gets 409: "this key already has 10 devices".
  - **Auth.** Every other call sends `Authorization: Bearer <token>`, never in a URL or a cookie, so CSRF doesn't apply.
    - Removing a label from `MP_KEYS` revokes its devices at the next start. So does putting a new key under an old label:
      a device belongs to its key, not only to the label (provisional, for CP-3b).
    - `GET /api/reminders/devices` lists the key's devices (id, created, last sync), and
      `DELETE /api/reminders/device/<id>` forgets one of them, including the caller. Forgetting removes the device's
      token hash, topic, schedule and titles, and schedules a state write.
  - **Topic:** `^[A-Za-z0-9_-]{16,64}$`, one per device, changed with `PUT /api/reminders/topic`.
  - **Limits:**
    - unlock is limited to 10 tries per 10 minutes per client address, plus a global hourly cap (Folio's `tries`
      limiter), answering 429 with `Retry-After`;
    - authenticated calls are limited to 60 per 10 minutes per device;
    - body caps of 4 KB for unlock and 256 KB for schedules.
  - **The client address** is the socket peer.
    - `CLIENT_IP_HEADER` (`cf-connecting-ip`) is used only when the peer is in `TRUSTED_PROXY_CIDRS`. What `.env.example`
      and the compose file set for both comes with v1.8.3: this version adds only new files.
    - A request that carries the header from an untrusted peer is counted. The server logs one warning line with only the
      count: "forwarding header ignored N times: check TRUSTED_PROXY_CIDRS".
  - **Data structures:** devices and schedules live in `Map`s (or `Object.create(null)`). Client JSON is parsed with the
    prototype-key rule, and only known fields are copied.
  - Logs: key labels and counts only.
  - Server tests:
    - dormancy and the key tool; a malformed `MP_KEYS` still serves `/` with 200, and `/api/health` says `'misconfigured'`;
    - token auth, revocation and the device list;
    - isolation between keys and between devices;
    - both limiters and 429s, and the 409;
    - spoofed forwarding headers from an untrusted peer, and the warning count;
    - the body caps (the 4 KB one; the 256 KB cap's test is v1.8.1's, with the schedule route).
- [x] **v1.8.1 — Reminder schedules and the ntfy scheduler** ★
  - **Schedules.**
    - `PUT /api/reminders/schedule {reminders: [{rid, fireAt, title?}]}` replaces the calling device's schedule.
    - `rid` matches `^[A-Za-z0-9_-]{1,40}$` and is unique. `fireAt` lies within 400 days. Titles are at most 120
      characters, with control characters removed; a longer one is cut, not refused. At most 1,000 per device.
    - Fire times are rounded up to the whole minute. A reminder whose time has passed is ignored, unless the server
      already holds it unsent.
    - A global cap of 50,000 reminders.
    - `GET /api/reminders/status` returns the device's topic, count, last sync, "expires on", sends today, drops today
      with the reason, and the last error.
  - **Sending.**
    - Through ntfy's JSON publish API: `POST NTFY_SERVER` (default `https://ntfy.sh`) with the body `{topic, title, message, click, tags}`.
    - User text goes only in the body. `NTFY_TOKEN` is supported.
    - `NTFY_SERVER` is the server's address only: one with a topic or a path makes reminders `'misconfigured'`.
    - A message is claimed and written to the state file before it is sent, so a restart never sends it twice.
    - The click URL is `PUBLIC_URL` from the config, never from the client.
    - One device's reminders due in the same minute become one message ("3 items are due"). Titles are included only if
      the device sent them; descriptions and locations never are.
  - **Budgets** (they reset at 00:00 UTC):
    - each device sends at most `DEVICE_DAILY_BUDGET` messages a day (default 20);
    - each key at most `KEY_DAILY_BUDGET` (default 50), unless its `MP_KEYS` entry reserves its own budget;
    - all keys together at most `NTFY_DAILY_BUDGET` (default 200);
    - reserved budgets are guaranteed: the keys without one share what is left of the global budget;
    - reminders are `'misconfigured'` if the reserved budgets add up to more than the global one, or if
      `DEVICE_DAILY_BUDGET` isn't lower than every key's budget, so one device can never use up its key;
    - at least 10 s between messages to one topic.

    Messages over budget are dropped, and status says "daily limit reached, n dropped".
  - **Late sends:** after downtime, reminders up to 6 h late go out marked "(late)", spaced out; older ones are dropped and counted.
  - **Failures:** an ntfy 4xx other than 429 is permanent: no retry, and it is recorded in status. A 429, a 5xx or a
    network error is retried with backoff, at most 5 tries.
  - **Expiry.**
    - A device expires at the later of two dates: 30 days after its last sync, and 1 day after its last `fireAt`.
    - Fired and removed reminders are deleted, titles included.
  - `POST /api/reminders/test`: 3 per 10 minutes per key. A test counts against the budgets.
  - **State:** `DATA_DIR/reminders.json`.
    - Writes are coalesced to at most one every 2 s, and the latest state wins. `close()` (on SIGTERM or SIGINT, v1.1.5)
      writes any pending state before the process exits, so a fire just before a redeploy is never sent twice.
    - Each write is atomic (a temp file, then rename), with mode 0600.
    - `DATA_DIR` writability is checked at start, as in Folio; if it fails, reminders are `'misconfigured'`. So does an
      unset `DATA_DIR`, or a damaged `reminders.json`, whose bytes are left as they are.
  - Server tests with a fake clock and a fake ntfy:
    - firing and merging;
    - every budget, including a key that uses up its budget without reducing another key's deliveries, and a device
      at its limit that leaves the rest of its key's budget to the key's other devices;
    - budgets that don't fit leave the site serving, with reminders `'misconfigured'`;
    - SIGTERM within 2 s of a fire: `reminders.json` records the fire, and a restart sends nothing twice;
    - late sends;
    - permanent and transient failures;
    - titles with emoji, RTL text and CR/LF, and the 120-character cap;
    - `rid` validation and duplicates;
    - the 256 KB body cap of the schedule route;
    - after `DELETE` of a device, `reminders.json` holds no trace of its topic or any of its titles once the coalesced
      write lands;
    - expiry, coalesced writes, and persistence across a restart.
- [x] **v1.8.2 — Reminders in the app** ★ (O24, U3; after v1.8.1; classic coexistence dimension, for the `/v1/` patch)
  - **Notifications tab:**
    - the access key and Unlock. The key field is then cleared, and only the token is stored, in `mp.reminders.device`;
    - the topic, with Generate (16 random bytes from `crypto.getRandomValues`, base64url). Nothing is pre-filled.
      Hand-typed topics need 16 or more characters, and the tab says that anyone who knows the topic can read the reminders;
    - Test;
    - default lead times, custom included;
    - the all-day reminder time;
    - "Include titles" (off). Turning it off syncs at once without titles;
    - Pause and Resume. Pause sets `mp.reminders.paused` (§4) and sends an empty schedule. While the flag is set,
      every sync (after changes, on load, daily, and anything in the retry queue) sends the empty schedule, and the
      tab shows "Paused" with Resume. Pausing first cancels the pending debounced sync, then sets the flag, then
      sends; if the send fails or the browser is offline, the flag stays set and the send is waiting. **A queue is
      only that flag:** nothing built is ever kept, and what goes out is decided when it goes, so no old full schedule
      exists to drop. A `storage` event that changes the flag cancels the pending debounced sync in every other tab,
      and **any open tab then sends**, so it finishes a Pause, Resume or Turn off whose own tab was closed or offline.
      Resume clears the flag and sends the full schedule at once. Syncs never overlap: each send waits for the one in
      flight, so the empty schedule is the last to land. Turning reminders off clears the flag; Unlock leaves it as it
      is, and the tab shows it. **An unlock starts with "Include titles" off**, whatever was chosen before;
    - turning reminders off writes `enabled: false` and calls `DELETE /api/reminders/device/<own id>`, then clears
      `mp.reminders.device`; the tab says this deletes the device's data from the server. Until the server has
      answered (offline, or a failure) the browser is **leaving**: the tab says so with Try again, any open tab sends
      the DELETE later, and there is no Unlock, or the old token would be lost;
    - this key's devices, each with "Forget".
  - **Sync:**
    - the device's full schedule after changes (debounced), on load, and daily. The daily sync is the heartbeat, and
      an outdated tab skips it (v1.7.0); syncs after the user's own changes still run;
    - an offline retry queue (a waiting flag, as above);
    - **while the old-tab question is open** (or the task list can't be trusted), no schedule is sent, and the server
      keeps the last one;
    - **known limit:** closing the tab within a few seconds of a change (up to half a minute after many changes in a
      row), or during a send, leaves the server on the old schedule until the next visit (never `keepalive`, which
      could land a full schedule after a Pause's empty one);
    - status text from `/status`, including when the device expires;
    - it sends whole minutes, leaves out what is over 399 days ahead (a day of margin under the server's 400) and all but
      the 1,000 soonest, and cuts titles itself;
    - one budget, 245,760 bytes of UTF-8 (240 KB; the server's cap is 262,144): over it, titles are left out from
      the latest reminders back until the body fits, and status says how many. No reminder is dropped for size
      (1,000 without titles always fit), and a 413 shows as an error;
    - a 409 "this server holds too many reminders" is shown; status numbers and reasons are turned into words, and a
      test's `{ sent: false }` is read;
    - **only the server's own 401** (a JSON body whose `error` is `unlock this device first`) counts: it shows "This
      device was forgotten. Enter your access key again." Any other 401 is an undocumented answer: it clears no
      device, ends no Turn off and confirms no Pause.
  - Turning on "Always open classic" while reminders are on asks: "Reminders update only while the new version is open.
    Pause them?", with Pause, "Keep them running" and Cancel.
    - Pause pauses exactly as the tab's Pause does. The toggle turns on only after the server acknowledges the empty
      schedule (or answers with its own 401: the device is already gone). If the send fails or the browser is offline,
      the reminders stay paused here (the empty schedule waits in the retry queue), and the toggle stays off with
      "Reminders are paused here, but the server hasn't confirmed it yet.", followed by "Turn this on again when
      you're online." (offline) or "Try again in a moment." (a failed send).
    - "Keep them running": the toggle turns on at once, and the last schedule keeps firing without updates (the
      `/v1/` line below says so) until the device expires (v1.8.1); the next visit to the new version then asks for
      the access key again.
    - Cancel or Esc: the toggle stays off, and nothing is sent.
    - The toggle turns on at once, without the dialog, while reminders are locked (no `mp.reminders.device`: this
      browser has nothing on the server to pause) or already paused with nothing waiting in the retry queue.

    E2E: Pause; Pause answered by 401 (the toggle turns on); "Keep them running"; Cancel; Esc; a failed and an offline
    pause (the flag stays set, and the empty schedule goes out once online); the locked and the already-paused states.
    After the dialog's Pause, a load of `/?v2`, and an offline load (in the `sw` project) followed by going online,
    each send only an empty schedule; a sync debounced before the Pause, or one already in flight, never lands after
    the empty one; a second open tab doesn't undo the pause; turning reminders off clears the flag; Resume restores
    the schedule.
  - **`/v1/` compatibility patch (A12):** whenever classic's Settings shows "Stay on 1.1", just chosen or stored, and
    `mp.reminders` parses with `enabled: true`, a line under the choice says: "Reminders are set up in the new version,
    and they don't update while you stay on 1.1. Unless they're paused, they keep firing on their last schedule. To
    pause, resume or turn them off, open the new version and go to Settings › Notifications." It ends with a link to
    `/?v2` ("Open the new version
    without changing this choice"), never the "Try the new version →" link, which would clear the choice. A malformed
    `mp.reminders` counts as off. Classic reads only this field (§4.12, D26): it never writes `mp.reminders`, never
    reads `mp.reminders.device` and makes no network call. E2E: with reminders enabled, choosing "Stay on 1.1" at
    `/v1/` shows the line, also after a reload, and its link opens the new app with `mp.classic` still `'1'`; with
    reminders off or `mp.reminders` malformed it doesn't; the raw-export test still finds no `mp.reminders*`.
  - The task dialog shows an unlock hint while reminders are locked.
  - **Secrets:** `mp.reminders.device` never appears in exports, backups or feedback, and `mp.reminders` is never
    exported or imported (unit tests). Neither appears in "Export raw data": an e2e test seeds the device token, corrupts
    `hw.tasks` and checks the raw export of the new app and of classic at `/v1/` (whose rule is frozen since v1.1.2).
  - The privacy promise (§5) is updated in ABOUT, README and the About tab. `/v1/ABOUT.md` gets one line pointing to
    it (a compatibility patch).
- [x] **v1.8.3 — Release 1.8** 🚩 CP-3b (security review dimension)
  - **Deploy README:**
    - keys (`--new-key`), and reserving a budget for the owner's own key;
    - the settings `MP_KEYS`, `NTFY_SERVER`, `NTFY_TOKEN`, the three budgets, `PUBLIC_URL`, `CLIENT_IP_HEADER` and `TRUSTED_PROXY_CIDRS`;
    - setting `NTFY_DAILY_BUDGET` to the ntfy tier's daily limit minus the alerts Folio sends from the same address (or using `NTFY_TOKEN`, a reserved topic or a paid tier), and keeping `DEVICE_DAILY_BUDGET` below every key's budget;
    - the data folder created at CP-1 (v1.1.6) now holds `reminders.json`; if it is missing, Folio's step
      (`sudo mkdir -p …/mp/data && sudo chown 1000:1000 …`) creates it;
    - what `reminders: 'misconfigured'` in `/api/health` means, and the log line that says why;
    - subscribing a phone in the ntfy app;
    - backing up `reminders.json` as sensitive data: it holds topics, titles and token hashes. Old backups keep the
      titles of devices deleted since, so keep only a few;
    - a redeploy must show the server's shutdown line in the container log, or the last state write was lost (the exec
      form `CMD` from v1.1.6 makes sure SIGTERM reaches node).

    `.env.example` is updated to match.
  - **Deploy README, also:** how to run the key tool in the container so that the key reaches only the terminal; keys
    come only from the key tool; `TRUSTED_PROXY_CIDRS` is the subnet of the compose network (`mp_default`); a leaked key
    is replaced or its label removed, then `up -d` (not `docker compose restart`, which keeps the old settings); a user
    who has lost all ten devices needs a new key, since forgetting one needs a token.
  - **Deploy README, the key tool's command:** after `docker compose -f deploy/docker-compose.mp.yml build mp`,
    `docker run --rm --pull never --network none --log-driver none mp:local node server/mp-server.mjs --new-key owner`.
  - **Deploy README, what leaked or was lost:** a key is replaced or removed as above. A leaked topic, `reminders.json`
    or a backup of it needs a new topic on every device in the file (a new access key alone changes nothing). A lost
    phone is forgotten from another device, and a topic it shared is changed. A leaked `NTFY_TOKEN` is revoked at the
    ntfy server and replaced, then `up -d`.
  - **Deploy README, what a rollback leaves:** before v1.8 reminders stop, `reminders.json` stays on the disk with its
    topics and titles, and nobody can delete their data from the app meanwhile. Deploying forward again resumes the old
    schedules until each device has opened the new version, unless the file was moved away first.
  - **Settings reach the container** (before CP-3b; without this reminders can't be turned on):
    `deploy/docker-compose.mp.yml` passes every reminder setting (`MP_KEYS`, `CLIENT_IP_HEADER`, `TRUSTED_PROXY_CIDRS`
    and v1.8.1's), with `deploy-compose.test.js` and `.env.example` in the same commit. It sets
    `CLIENT_IP_HEADER: ${CLIENT_IP_HEADER:-cf-connecting-ip}`, so forgotten networks show as the warning line and not as
    a silent shared limit. `.env.example` explains `TRUSTED_PROXY_CIDRS` in a comment.
  - **check-container** covers `reminders.json`, as CP-3b step 2 says. An absent file passes, with a detail of its own
    (the server writes it at the first unlock), so after an unlock the line must read "is valid".
  - **Deploy README, from v1.8.1:**
    - set `PUBLIC_URL`;
    - a reservation of 20 or less needs a lower `DEVICE_DAILY_BUDGET`, and reservations that add up to the whole global
      budget leave other keys nothing;
    - what to do about "reminders.json is not valid";
    - one server per data folder, on a local disk;
    - `NTFY_SERVER` is the server only, never a topic's address, and with `http:` `NTFY_TOKEN` goes out readable;
    - after removing `MP_KEYS` altogether, delete `reminders.json` (and `reminders.json.tmp`), which the server
      doesn't touch then;
    - restoring an old `reminders.json` brings back devices forgotten since and can repeat reminders of the last
      6 hours;
    - the new log lines.
  - The version notes for 1.4–1.8 are complete. Three edits: `1.8.md` names the **All-day reminder time** and gains a line
    on devices and one on classic's line; the root `ABOUT.md`'s Reminders sentence names the All-day reminder time the
    same way, and nothing else in it changes; `1.7.md`'s line on a new version that doesn't start says what the page
    does.
  - **B40** (§10): classic's About links can be read on a dark theme (`v1/css/readmeModal.css`, CSS only).
  - Checkpoint CP-3b (§8).

### v1.9 — Feedback (Folio unification last, per A2)

- [x] **v1.9.0 — Feedback dialog** (O23)
  - The dialog and the report from §5, ported in spirit from Folio's `feedback.js`. Its preview equals the payload.
  - **No sending yet:** the dialog offers only Copy and Download. It has no Send button and makes no network request
    until v1.9.1 adds the route and the button, so `main` works between the two versions.
  - **Entry points, as in F3:** "Send feedback" in the footer, in the About tab and in the toolbar ⋯.
  - The last 5 uncaught errors are kept (scrubbed), with "Report this" on error toasts.
  - The dialog's wording follows Folio's and describes only what it does now (copy or download what the preview
    shows). The sending and retention wording arrives with v1.9.1.
  - Tests: unit tests for the builder and scrubber, with Folio's `validate()` test vectors; e2e that each entry point
    and "Report this" open the dialog, and that using it makes no request.
- [x] **v1.9.1 — Unify with Folio's feedback service** ★ (A2)
  - **Gate:** the questions go out in the CP-3b message: is Folio's refactor done, where does its feedback service live
    now, and may agents branch the Folio repo? So the answer is in hand when v1.9.1 starts.
  - **If Folio is ready**, the MP server proxies `POST /api/feedback` to Folio's service over a named Docker network that both join.
    - **The path at Folio** is its own, `POST /api/feedback/mp`, so an older Folio answers 404 and nothing is misfiled;
      `app` comes from the route, never from a body.
    - **The network** is `mp-feedback`, internal. This app's compose file makes it; Folio joins it by uncommenting two
      places in its own, so neither site needs the other to start (until Folio has joined; then it needs the network).
    - **Pinned in Folio's code for this app's reports**, whatever its settings say: the alert names only the kind, they
      are kept 365 days, 30 once done, and they are counted by 3 seconds.
    - **What it sends:** it runs Folio's `validate()` (shared test vectors), and forwards only the re-serialized allowed
      fields, plus `app: "mp"` and the client address from `who()` in its own header.
    - **Authentication:** it authenticates to Folio with a shared secret, `FEEDBACK_PROXY_KEY`, sent as `X-MP-Proxy-Key`.
      Folio compares it with `eq()` and honours the address header only when the key matches, so container IPs don't matter.
    - **Limits:** it strips incoming forwarding headers, cookies and `Authorization`, caps the body at 64 KB, and has its
      own limiter and an 8 s timeout.
    - **On Folio's side:** the service accepts and stores `app`, and its review panel shows reports by app and filters them.
      For `app: "mp"` reports its ntfy alert names only the kind, whatever `NTFY_FIRST_LINE` says (its code default
      is yes), so a report's first line never reaches an ntfy topic.
    - Folio changes go on a branch in the Folio repo, with tests in both repos.
  - **If Folio is not ready**, the owner chooses: v2.0.0 waits, or it ships with MP's own minimal `POST /api/feedback`
    and the unification moves to 2.0.x. The fallback uses Folio's payload and validation, stores reports in `DATA_DIR`
    (documented in the deploy README as sensitive), and sends an optional ntfy alert to the owner. Its retention (365
    days, and 30 days once handled, ported from Folio's `retain()`) and its kind-only alert are hard-coded, with no
    environment override, so the promise is true by construction. Unit tests pin both.
  - **On Folio's side** (the proxy route), the per-app rule for `app: "mp"` also pins retention for `mp` reports at
    365 and 30 days (decided in v1.9.1's planning; the other choice, a startup log line to read, falls away).
  - **In the app:** the dialog gains Send (Copy and Download stay as fallbacks), and its wording and the privacy
    promise (§5) gain the Feedback line: only what the preview shows is sent, plus the network address; a report is
    kept for up to a year (30 days once handled); the owner's alert names only its kind.
  - The v2.0.0 security dimension checks the privacy promise and the dialog's wording against the code in both repos.
    Agents can't see the deployed configuration, so CP-4 has the owner confirm it (§8).

### v2.0.0 — Final review, test, release ★ 🚩 CP-4 · tag `v2.0`

- **Status (2026-12-29 01:21 UTC):** 🚩 CP-4 open: new candidate `v2.0.0-rc` at fd35fec (build 8502b1e1f018a5d3), with the owner's change (Send feedback as a Settings tab), tested in WSL and on Windows; waiting for the owner's redeploy and sign-off (roadmap §8, CP-4).
- Work happens on the branch `v2.0.0-rc`, stamped with `npm run stamp -- 2.0.0 --release` when it is cut (§2.7).
  - The confirmed findings of each review round are fixed on a few grouped branches, one per dimension (or per related
    set of findings): `v2.0.0-fix-r<N>-<dimension>`, each with its progress file `docs/progress/v2.0.0-fix-r<N>-<dimension>.md`.
    Its Finalize step merges the rc (not `main`), keeps the version at 2.0.0 and refreshes `build`. It runs `npm test`,
    `check:stamp` and `test:sw-prod` (the matrix is skipped there) and merges into the rc after review.
  - CP-4 fixes work the same way (§2.8), as `v2.0.0-fix-cp4-<slug>`.
  - **Closing.** After the last CP-4 fix merges, the rc gets a Finalize: `npm test`, `npm run check:stamp`,
    `npm run test:sw-prod` and `npm run test:matrix` (with no CP-4 fix, `check:stamp` and `npm run test:unit` only).
    If any CP-4 fix shipped, the owner deploys that rc commit and re-checks only the CP-4 items those fixes touched (the
    parent lists them, each with its fix branch); nothing agents tested is asked again. The
    sign-off goes into the checkpoint log in a docs-only commit, which doesn't restart Finalize (§2.4). Only then does
    the rc merge to `main` with `--no-ff`, and the tag `v2.0` goes on that merge commit.
- **The review workflow**, by dimension:
  - **requirements and traceability:** for every §10 row, a reviewer checks the rc's behaviour against the owner's own
    words and records, in `docs/progress/v2.0.0.traceability.md`, the passing e2e test that covers it. For rows that
    are feel, deploy or real-data items it records the checkpoint item that covered them instead, and rows that are out
    of scope or already done are exempt. A row with neither a test nor a checkpoint item is a major finding;
  - **F3 fidelity and feel:** screenshots of every view and dialog at 1440 / 1024 / 390 in every preset, compared with F3,
    plus the original-feel checklist (typing + glitch title, particles, translucent panels);
  - correctness;
  - data safety and migration (every fixture);
  - coexistence with classic;
  - security: XSS, CSP and Trusted Types, server auth, limits and budgets, the privacy promise against actual behaviour;
  - accessibility;
  - performance;
  - offline and updates;
  - themes and Force Dark;
  - mobile and touch;
  - keyboard.

  Each dimension gets one reviewer: Opus at high effort on the five high-stakes dimensions (requirements and
  traceability, data safety and migration, coexistence, security, and offline and updates), Sonnet on the rest; the
  found bugs of §10 go to a Sonnet one. The Opus rechecker of a fix is the re-verification of its major. Every blocker
  and major gets a 3-vote adversarial verification on Sonnet. At most 4 rounds; a major left after that, the parent
  takes to the owner. No blocker is left for the owner.
  - Performance targets: 500 items render in under 200 ms; particles run at 10,000.
- **The full e2e matrix** (`npm run test:matrix`: widths × themes × views × dialogs), plus a soak test of the scheduler
  under a fake clock. It runs on the rc once per review round, after that round's fix branches have merged, and again
  before CP-4. A round that fixed nothing runs nothing again; the last round's matrix and soak are the runs "before CP-4".
- **Docs:**
  - README: the 2.0 features, development, deploy, privacy;
  - ABOUT: the user guide;
  - CLAUDE.md: the architecture;
  - `version-readmes/2.0.md`, rewritten;
  - the status in decisions.md.
- The stamp says 2.0.0 from the moment the rc is cut; fixes only refresh `build`. Then CP-4, the closing steps above,
  and the tag `v2.0`.

## 8. Checkpoints

Each list is finalized at the time from the agents' untestable notes. These are the items expected now. The agents'
tests (fixtures, emulated touch, headless browsers, a fake ntfy) stand in for everything that isn't listed. The parent
names the commit to deploy, and the commit to roll back to, in each checkpoint message and records them in the
checkpoint log (§2.8). "While waiting" versions are built as stacks where they depend on each other (§2.6).

**Decisions to confirm.** These go to the owner with the roadmap hand-off, before v1.1.0: D2, D7, D14, D16, D17, D19,
D21, D22 and D25. v1.1.0 depends on none of them. Any still unanswered are asked again at CP-1.
**Answered on 2026-12-05:** all confirmed (D2 with the owner's addition A12), and the planner's additions D3, D4, D6
and D15 approved (`docs/decisions.md`).

**Confirmed: A12 as planned (D26).** The planner's reading of the owner's addition, which the owner confirmed on
2026-12-05, covers the `mp.classic` key, "Move me to the new version" as the default, classic never redirecting, the
present-tense `/v1/` patch, and the timing: the move happens at the switch-over (v1.3, CP-2b), when the new app takes
the root as version 1.3, not at the v2.0.0 tag. That is why the setting says "the new version" and never "2.0".

**Not answered: the B23/B24 hotfix.** The hand-off also offered a hotfix of B23 and B24 on the live site outside the
checkpoint schedule (an exception to D21). The owner didn't answer, so, as the hand-off said, both wait for classic
1.1 at CP-1 unless the owner asks.

**Requests in the same hand-off** (answered on 2026-12-05; the outcomes are in `docs/decisions.md` and the checkpoint
log):
- **The drain (§4.4 Prevention), needed at least 7 days before the CP-1 cutover.**
  - Make the current host send `Cache-Control: no-cache` on every response of `todo.polimorph.dev`. On the Oracle
    server (Apache) that is a `Header set Cache-Control "no-cache"` for the site; with a Cloudflare rule, it must set
    that header for this hostname and stop Cloudflare adding its 4-hour `max-age`.
  - Any Cloudflare rule for the drain is scoped to `todo.polimorph.dev`; the zone-wide settings also cover Folio and
    stay as they are.
  - Don't just switch Browser TTL to "Respect origin" while the old host sends no `Cache-Control`: files with old
    `Last-Modified` dates (some from 2025-09) would then become cacheable for weeks.
  - The parent checks the headers as delivered and records the date in the checkpoint log.
  - **As delivered (2026-12-05):** Apache sends `no-cache` on every response, and Cloudflare passes it on for HTML,
    Markdown and JSON, which it doesn't cache. On JS, CSS and images, which it does cache, Cloudflare still puts its
    4-hour `max-age` instead. That residue is accepted (§4.4): classic 1.1 requests its scripts and styles with a
    version query (v1.1.1), so no 1.1 page can pick up a cached 1.0 script or stylesheet; images carry no code, and
    1.1 changes none; and Cloudflare's cache is purged at the cutover (v1.1.6). The 7 days count from the first check
    that saw `no-cache` on every HTML, Markdown and JSON response.
- **Optional, after the downloads: pin the old site's scripts.** Applied and checked live on 2026-12-05 (checkpoint
  log). Until CP-1, and on the Oracle fallback afterwards,
  the live site runs whatever jsDelivr serves for the unversioned `marked`. The drain goes ahead at once and never
  waits for this.
  - **Both script tags need `integrity` and `crossorigin="anonymous"`.** Without `crossorigin` the browser can't check
    a cross-origin script's hash and blocks it, and classic 1.0 can't run without three.js (`js/globals.js` creates the
    scene at top level, outside any `try`): the whole site would go blank.
  - **The parent prepares it after the approved downloads**, as a follow-up message with the two exact tag lines to
    paste (`three@0.149.0/build/three.min.js` and `marked@15.0.12/marked.min.js`). Before sending, it checks that the
    bytes jsDelivr delivers for both URLs have the same sha384 as those files in the cached tarballs. Then it boots a
    patched copy: `git archive 8a5ced6` into a scratch folder, the two lines patched in, served with
    `py -m http.server` on a free port (no CSP, like the live host, and nothing from v1.1.0 needed), and loaded in
    headless Chromium through the Python Playwright already installed. It must boot fully, with no integrity or CORS
    error in the console. The message also gives the original two lines, to put back at once if the site looks wrong.
  - **After the owner applies it,** the parent loads `https://todo.polimorph.dev` in headless Chromium with a fresh,
    throwaway profile: no integrity or CORS error in the console, `THREE` and `marked` defined, the title animation
    running, and a task added in that profile renders. The result goes into the checkpoint log.
  - If the owner declines, the parent records the interim risk as accepted in the checkpoint log. Either way no test
    changes: the `live1.0` ref copy already rewrites both URLs to the same vendored versions (§6), and if the pin is
    applied the live document is `8a5ced6` plus those two lines.
- **Downloads** (§2.4, v1.1.0), each with its source and size: `@playwright/test@1.64.1` and its two dependencies; the
  v1.1.1 vendor tarballs (`three@0.149.0`, `marked@15.0.12`, `@fontsource/share-tech-mono@5.3.0`,
  `@fontsource/inter@5.3.0`) and the Google Fonts CSS they are compared with; the two jsDelivr files of the optional
  pin, fetched only to compare their hashes; and, separately, Playwright's Firefox and WebKit builds (approved and
  installed on 2026-12-05).
  - **Vendor sources for v1.1.1.** The parent also saves the `npm view <pkg>@<ver> dist` output of the four packages
    and the Google Fonts CSS (fetched with a current Chrome User-Agent, so it lists the woff2 subsets and their
    `unicode-range`) into `tests/fixtures/vendor-sources/` (dev-only, never served). They were committed on
    2026-12-05 with the hand-off answers (branch `docs/owner-answers`), so they don't depend on a session's
    scratchpad. The implementer takes the tarballs from the npm cache and unpacks them as v1.1.1 describes, and makes
    no network calls.
- **Housekeeping:** removing the stale round-1 worktree (§2.4). Done on 2026-12-05.

**CP-1 (after v1.1.6): homelab hosting and classic 1.1.** Only once the drain has been in effect for at least 7 days
(the checkpoint log has the date). While waiting, v1.2.x may be built.

**Before the CP-1 message, the parent does two things by hand, and records both in the checkpoint log.**
- **The fresh-clone drill**, with a clone that holds only what was committed, as the new machine's session will see it:
  1. `git -c core.autocrlf=true clone --no-local <the main checkout> <a scratch folder>/fc`, then in it `npm ci --offline`,
     `npm run doctor` (from v1.1.6), and `npm test` with `MP_WORKERS` set (one shell is enough for the drill).
  2. Read only `CLAUDE.md`, `docs/decisions.md`, `docs/progress/state.md` and `docs/agents/new-machine.md`, as a new session
     would, and list anything missing or wrong (a hidden dependency, an untracked helper, a doc that assumes a memory note).
  3. `git grep -n -i -E "C:[\\/]Users|App[D]ata"` in the clone: every hit is judged and named in the record (history lines are
     allowed; a path in a new file is not).
  4. Record the result and `git ls-files | wc -l` in `docs/progress/checkpoints.md`, then delete the clone.
- **The stale CRLF files of the main checkout.** Some working-tree files were checked out before `.gitattributes` existed
  (`git ls-files --eol | grep w/crlf`; 31 at 5f7d165). The index is clean, so a clone is unaffected, but the byte-level checks of
  CP-1 would compare CRLF files here. With `git status --porcelain` empty and no server running from the checkout, delete
  those files and run `git checkout -- <files>`, then confirm the same grep prints nothing. Do the same in each worktree
  when it is idle.

1. Export a backup from the live site.
2. Deploy on the homelab with `deploy/README.md`, creating the data folder as it says. On the homelab host, run the
   README's two pre-check commands: `check-host --origin` against `http://172.18.0.1:8385`, and check-container.
3. Before the cutover, check Cloudflare on a temporary hostname as the README describes (`check-host --public`
   against it), then delete that hostname.
4. Switch the `todo.polimorph.dev` route to the homelab (same hostname). Right away, as the README says: purge
   Cloudflare's cache, add the Cache Rule that sets Browser TTL to "Respect origin" for `todo.polimorph.dev` only
   (leave the zone-wide Browser Cache TTL alone: it also covers Folio), and remove the drain's Cloudflare rule if you
   used one. Then run `check-host --public` against `https://todo.polimorph.dev`. It fails if Cloudflare changed any
   HTML or added a `max-age`.
5. Reload or close every open tab of the site, on every device. Old tabs keep running the old code.
6. On your real profile, all your tasks, icons and attachments are there.
7. Export your real data once: one click gives one file.
8. In DevTools on the live site, with your real data loaded, the console shows no errors.
9. On your phone's own browser (a real engine and touch screen; the agents' emulated phone covers the rest): the page
   fits the screen with no sideways scroll, the title types and glitches in full, and a tap on New Task, 🌗 and
   Settings works, as does closing a dialog.
10. Use the site normally for a few days, then retire the Oracle host.
11. **Hand-off to the new machine** (the parent does it, the owner pushes; the same steps, with the setup that follows, are in
    `docs/agents/new-machine.md`, "Before the move"). It comes last, because the move is to happen right after CP-1 is signed
    off and the tag `v1.1` is set (the Oracle host's retirement, step 10, is a pending item for the new session, not a reason
    to wait).
    The move of 2026-12-11 came earlier, at v1.1.3's merge, by the owner's leave (`docs/decisions.md`, "Moving development
    to another machine"): this item is done, and CP-1's other steps run on the new machine.
    1. **A quiet point:** CP-1 is signed off and the annotated tag `v1.1` is on the signed-off merge commit; no workflow is
       running; every worktree is clean (`git -C <worktree> status --porcelain` prints nothing); each progress file's Status
       and last Log line are current; a paused run is closed with a Log line "paused for machine move, next: <step>";
       the `refs/wip/*` backups stay in the old checkout and are not pushed (never deleted), or are turned into a branch if
       still needed.
    2. **The final `docs/progress/state.md`**, written on a `docs/machine-move` branch and merged `--no-ff`: the branch tips,
       the old machine's last `npm test` counts and wall time at its worker count, the skipped tests by suite with the
       reason for each (POSIX-only, by project, and so on), and what is still pending (the Oracle host's retirement, CP-1
       follow-ups).
    3. **The owner's push commands**, sent in a separate hand-off message once 11.2's merge is on `main` (the parent never
       pushes; not in the CP-1 message, which goes out before the tag and the final `state.md` exist): `git push origin main`,
       `git push origin v1.0 v1.1` (a tag that is already there is a no-op), then `git push origin <branch>` for every branch
       that `git branch --no-merged main` lists (`v*`, `chore/*`, `docs/*`; a stack's root first; not `worktree-agent-*`).
       Check with `git branch -vv` (no "ahead") and `git ls-remote --heads --tags origin`, which must list `main`, `v1.0`,
       `v1.1` and each pushed branch at the same hash as `git rev-parse <ref>`. Pushing `main` does not deploy anything.
       `refs/wip/*` and other local-only refs are not pushed.
    4. **One writer:** no commits on the old machine after the push. The old checkout stays untouched as a fallback until
       the new machine's baseline `npm test` passes.

If Firefox and WebKit couldn't be installed: in Safari or Firefox, open Settings and the task dialog, close them with
Enter, Esc and the buttons, and open an image attachment. (Not needed: both were installed on 2026-12-05.)

**CP-2a (after v1.3.8): the new app in preview.** Test at https://todo.polimorph.dev/next.html; the root stays
classic. While waiting, the switch-over (on its role-named branch, §2.8) and v1.8.0–v1.8.1 may be built.
1. Deploy the named commit, then run `check-host --public`.
2. On your real profile, open `/next.html`. Your data (a copy) looks right: fields, order, icons, attachments, your
   theme (preset or custom) and your particle settings.
3. Feel check at your usual window sizes: does it still feel like Master Procrastinator?
4. Drag reordering on your phone or tablet (real touch).
5. Particle smoothness on your own machines.
6. If Firefox and WebKit couldn't be installed: the same short Safari/Firefox list as CP-1, on `/next.html`. (Not
   needed: both were installed on 2026-12-05.)
7. In Settings › Data at `/next.html`: export (Ctrl+S) and open the file; import it back with Merge (nothing changes)
   and with Replace, then Undo; restore a backup. These act on the preview's copy only; real data first meets them at
   CP-2b.

**CP-2b (after the switch-over): the switch-over.** Only once the CP-1 deploy has been live for 14 days. If CP-2a
needed no fixes and those 14 days have passed, CP-2b can follow CP-2a's sign-off in the same sitting. While waiting,
v1.4.x and v1.8.0–v1.8.1 may be built.
1. Export a backup, deploy, and run `check-host --public`.
2. On each device you use (each browser keeps its own storage), open the site once. Your data is there and looks as it
   did in the preview. (Real-mode storage was tested on fixtures only; this is its first run on real data.)

Then the tag `v1.3`.

**CP-3a (after v1.7.3): new features and offline.** While waiting, v1.8.0–v1.8.2 may be built. The message names
the rollback commit (the CP-2b commit), whose rollback v1.7.2 tested for real. To roll back: deploy `v1.3`, reading
the Rollback section of `main`'s `deploy/README.md` (the checkout replaces the file on disk). Then refresh once any
page that didn't start. Tell us if a browser stays on the new version.
1. Export a backup, deploy, and run `check-host --public` and check-container. They now also check that Cloudflare
   never caches `sw.js`, `version.json` or the page, and that every precached file matches its hash in `sw.js`. Any
   `FAIL precache` or `FAIL edge-cache` stops here: fix the setting it names before installing the app (a `warn` for
   Cloudflare's beacon is expected). Then open the site, wait about 30 seconds, reload, switch the network off and
   reload: the app opens.
2. Feel check at your usual window sizes:
   - the rail and its folded block;
   - the calendar's month and week views;
   - events;
   - how editing a theme feels, live preview included.
3. On your phone (real touch): "+ New task here", multi-select, and calendar drag.
   Also Force Dark on the phone (v1.6.1): with the phone's system theme set to light and Chrome's dark theme for web pages on, does
   Chrome darken a light theme? (Chrome's documentation says `color-scheme: only light`, which the app declares, opts a page out on
   Android; desktop Chromium's flag ignores it under a light preference, which is what v1.6.1's probe and fallback answer.)
4. Install the app on your computer and your phone. Open each installed app once while online, wait about 30 seconds
   and close it, then open it in airplane mode (an iPhone's installed app keeps its own copy, so it needs its own first
   visit). Look at the icon under the
   launcher's mask, the name under it and the window. On an iPhone, check that the installed app does start empty
   (v1.7.0's sentence says so); then import the exported file in it, export again, and find that file in Files. On a
   Mac, only the first check, if there is one.
5. On each browser you use (each has its own storage; an iPhone too, since our tests can't store files there), open
   Settings ⚙️ › Data › Stored files. If the Data tab still lists a Preview copy you want, export it first. Press
   **Find unused files** and tell us the count and the size, or what the row says if the button is off (old versions
   left files behind, so some are likely). After a day, **Delete unused files**; a day later they are gone. Then open
   a few tasks with icons and attachments, and look at your saved icons, the default icon and one backup's Restore
   preview (Cancel it). An export doesn't contain unused files, so your backup from step 1 doesn't hold them. Your
   sign-off doesn't wait for this step; tell us the result later.

**CP-3b (after v1.8.3): reminders.** While waiting, v1.9.0 may be built.
1. Export a backup from the live site. Keep a browser tab open on the CP-3a build. On the homelab: check out the
   commit, then follow `deploy/README.md`, "Reminders (v1.8)": build, make your key and add `:<reservation>` to its
   entry, read the subnet, **add** the lines to the `deploy/.env` you have (the data folder is there since CP-1). Stop
   the container, read `mp-server: stopped`, and start it.
2. Run `check-host --public`: `health` must say `ok, reminders on` (`off` passes too, but means that `MP_KEYS` didn't
   arrive). Run `check-container`; its `reminders` line may say `no reminders.json yet`. Run it again after step 4: now
   it must say `reminders.json is valid, mode 0600`. If it still says `no reminders.json yet`, the file isn't where the
   check looks: the README's section says what to look at.
3. Within 20 minutes, the open tab shows the update toast, and Reload brings up the new version. This is the first real
   update through Cloudflare.
4. Unlock reminders on your phone and your computer, and subscribe to your topic in the ntfy app. The test
   notification and a real reminder both arrive, at the right local time.
5. After step 4, `docker compose -f deploy/docker-compose.mp.yml logs mp` shows no "forwarding header ignored" line.
   (Only requests about reminders can cause it. No line means that no header was ignored; it doesn't prove that
   Cloudflare's header arrives, so keep any setting that removes visitor addresses off for this hostname.)
6. Answer the v1.9.1 gate questions: is Folio's refactor done, where does its feedback service live now, and may agents
   create a branch in the Folio repo?

**CP-4 (v2.0.0-rc): final.** The message names the candidate commit, its `build` and the rollback commit (f72f2e4), and,
before step 1, any major left open (never a blocker) and any Folio branch a round made (none at this candidate).
1. Export a backup from the live site, deploy the rc and run `check-host --public`: `ok, reminders on`. (The real update
   through Cloudflare was checked at CP-3b. Only if v1.9.x or v2.0.0 changed `net/updates.js`, `sw.js` outside its
   generated block, or `tools/stamp.mjs` does the message ask you to keep the CP-3b build open in a tab and watch for the
   update toast.) With step 2: Folio's data folder is left out of your backups, or the promise of a year doesn't hold.
2. **Feedback** (v1.9.1; its step 1 is the deploy above, which makes the network `mp-feedback`; feedback is still off
   and `check-host` says `ok, reminders on`).
   - **Folio:** `feat/mp-feedback` is merged into Folio's `main` (2026-12-27, after the owner's run of its four suites on
     Windows); push it. On the homelab
     run `update.sh`, uncomment the two `mp-feedback` places in its compose file, make the key and put it into Folio's
     `.env`, and run `update.sh` again (`--applied` if it stopped). Its log says `Master Procrastinator's reports on`.
     From now on that compose copy counts as edited: when its template changes, `update.sh` shows the change and waits
     for `--applied`.
   - **The same key** in this site's `deploy/.env`, recreate; `check-host` says `feedback on`.
   - **From a phone off Wi-Fi**, send a problem whose first line is `CANARY`, with an email. The panel shows it under
     Master Procrastinator; the alert says only `Master Procrastinator: a problem`. Mark it done, then delete it.
   - **What only the real Docker can show:** after that, this site's log has no `forwarding header ignored` and no
     `not delivered` line; reminders still arrive; Folio's README checks 10 and 15 (the visitor's address, the LAN
     machine) still pass with the second network.
   - **If something fails.** Folio doesn't start: comment its two `mp-feedback` places out again and run
     `docker compose up -d folio` in its folder (with `-f docker-compose.folio.yml` for its own file). Feedback
     misbehaves: remove `FEEDBACK_PROXY_KEY` from this site's `deploy/.env` and recreate; Send then says that the site
     doesn't take reports, and Copy and Download work. Neither touches a stored report.
3. To confirm or change (`docs/decisions.md`; each stays as built if you say nothing):
   - v1.9.0: (a) the form's words, and that it stays open after Copy and Download; (b) an unfinished report is kept only
     until the page closes or reloads; (c) "Report this" on every error message that pops up, none for errors shown
     inside a dialog or for uncaught ones.
   - v1.9.1: (1) the hints, the six "not sent" lines and the privacy promise; (2) the form closes after a sent report,
     stays after a failed one, and doesn't say beforehand whether the site takes reports; (3) this site's compose file
     makes the network and Folio joins by uncommenting lines. Point (4) is settled but for the push.
   - v2.0.0: the "Created …" line in Edit and View (in the dialog's foot); the words of the 2.0 notes, the guide (About)
     and the README; the minors deferred by the review (`docs/progress/v2.0.0.findings.md`), each a fix or a later
     version's.
4. Only you can see:
   - on a phone: Copy report into another app, the share sheet, a downloaded `.txt`; Send in real Safari; your real list
     (or 500 items) scrolling and opening smoothly;
   - on a computer with a real graphics card: the particle field at Amount 10,000;
   - if you use them: a screen reader on the feedback form (`Sending…`, the alert line); a browser extension that fills
     in forms; Copy report and Send in Firefox;
   - later, no need to wait: that a report is gone 30 days after Done.
5. Final sign-off on the feel, on the whole app, one last time. Then the closing steps of v2.0.0: the rc's last Finalize
   and, if any CP-4 fix shipped, a re-check of only the items those fixes touched; then the merge and the tag `v2.0`.
6. Still open with you, not part of the sign-off: retire the Oracle host; CP-3a's Stored files counts, if you still have
   them.

## 9. Decisions the planner made (the owner may overrule any)

On 2026-12-05 the owner confirmed D2, D7, D14, D16, D17, D19, D21, D22 and D25, and approved D3, D4, D6 and D15
(`docs/decisions.md`). D26 came afterwards, from the owner's addition to D2, and the owner confirmed it the same day.
D27 came during v1.1.3's planning; its Q1 and Q3 parts are the owner's answers (`docs/decisions.md`, "Answers during
the build").

| # | Decision | Why |
|---|---|---|
| D1 | Classic and the new app share storage under the contract in §4. | Both run on one origin, and "open the old version" has to work on the same data. |
| D2 | Classic gets the data-safety, security, crash and cheap fixes (v1.1.2–v1.1.4), including staged attachment removal (B9) and Cancel never saving (B10), then is frozen apart from compatibility patches. Removing an icon (part of B9) and B12 (🌗 memory, saved shadow) are fixed only in the new app. Classic 1.1 also gets the choice between staying on 1.1 and moving to the new app (A12, the owner's addition when confirming D2). | Classic is the fallback. Those two need UI that the rebuild brings. A12 is the owner's own addition (§8, D26). |
| D3 | Backups live in IndexedDB (§4.9): one before 2.0; one per newly deployed build (the newest 3 plus every one from the last 30 days, none on a rollback); three daily; plus import, restore and safety copies. They keep their files until deleted, and a restore is selective. Only the backups before 2.0, an import and a restore are hard gates; the others never lock the app when storage is full. | Public users: migration bugs, bad releases and mistakes must be recoverable, files included, without undoing later settings. |
| D4 | Old orphan files are never deleted automatically. A manual, two-phase "Clean up unused files" handles them. | Automatic deletion of user files is the riskiest operation in the app. |
| D5 | Date-only items remind at a configurable all-day time (default 09:00). | Otherwise "1 hour before" a date with no time means nothing. |
| D6 | "Autosave attachments" becomes "Include attachments in exports". Classic's dead checkbox is removed. | The old setting did nothing, while export size is a real choice. |
| D7 | Interpretation of "tag major commits only": tags only on the public releases that change the hosting or the app generation (`v1.1`, `v1.3`, `v2.0`), in the existing `vX.Y` format. | Fewer tags than releases; each one is a rollback anchor. |
| D8 | Search and sort live in ⋯, with the toolbar Search button off by default. | The owner never uses them, but they stay reachable. |
| D9 | Feedback reaches Folio's service through a same-origin proxy on the MP server, authenticated with a shared key, confirmed at the v1.9.1 gate (answered at CP-3b: Folio's refactor is done and agents may branch it). | Strict CSP, no CORS, one panel for both apps, and no trust in container IPs. |
| D10 | Fonts and libraries are vendored, pinned to what the live site loads today (three.js 0.149.0, marked 15.0.12, the fonts from Fontsource 5.3.0), in both script and module builds. | Offline/PWA, a CSP of `'self'`, and the same rendering as today. |
| D11 | ES modules, no bundler, static imports only. | No build step (an owner constraint), real modules for structure and tests, and no mixed releases in one page. |
| D12 | An event needs a date. An event whose date was cleared in classic shows as an undated event until it gets one. | A dateless event can't be placed on the calendar or dismissed meaningfully. |
| D13 | B19 to B24 are new bugs found while planning, B25 and B26 while building v1.1.0, B27 while planning v1.1.2, B28 in v1.1.1's look check, B29 in v1.1.2's fix loops, B30 in v1.1.2's Finalize, and B31 and B32 while planning v1.1.4, and B33 and B34 in v1.1.3's fix loops, and B35 and B36 in v1.1.3's Finalize. They are fixed in v1.1.2 to v1.1.4, although they weren't on the approved list. | The owner asked for new bugs to be brought up and planned. B19, B22, B23 and B24 can lose data, B21 can run foreign script, B25 breaks a button, B26 makes classic hard to use on a phone, B27 shows the wrong sort, B28 makes description links unreadable on dark themes, B29 can lose an edit while a classic 1.0 tab is still open, B30 keeps object URLs for cards that are gone, B31 leaves an unsaved theme preview on screen after Settings closes, B32 makes Enter on the Put back question click Save behind it, B33 can delete a file that a later Put back restores a reference to, B34 makes three actions throw on stored fields of the wrong type, B35 makes Export leave out every stored file when one can't be read, and B36 lets a decode that passed its deadline run while another of the same file starts. |
| D14 | Hosting moves first (CP-1), before any new-app code reaches users. | Headers, caching and the CSP must be under our control before ES modules and a service worker ship. |
| D15 | The new app is tested on the real origin in a sandbox (a copy of the data in its own database) before the switch-over (CP-2a). | Only the real origin has the owner's real profile, and the sandbox can't harm it. |
| D16 | The switch-over happens at parity. Until v1.6, themes are edited and imported in classic (`/v1/`), which shares them. | Users lose nothing at the switch, and the full editor stays one version. |
| D17 | Reminders only talk to the site's own server, so there is no server-URL field. Anyone who wants their own reminder server deploys their own copy of the site. | It keeps `connect-src 'self'`, needs no CORS, and can't be abused to send someone's key elsewhere. |
| D18 | The browser keeps a per-device token, never the access key. | Tokens can be revoked per device, and the key never sits in storage. |
| D19 | Every file deletion is deferred by 24 hours and re-checked by whichever tab processes it. | It covers undo windows, other tabs and open dialogs in both apps with one simple rule. |
| D20 | Trusted Types on new-app pages, with exactly two policies. | The browser itself then enforces "never raw HTML". |
| D21 | The owner deploys only the commit the parent names for a checkpoint. | Every public change is one the owner has tested. |
| D22 | A checkpoint pauses merges, not work: later versions may be built and reviewed on their branches, and they merge after sign-off. | The owner's testing time doesn't stall the agents, and `main` stays equal to what the owner is testing. If the owner prefers, checkpoints become full stops. |
| D23 | The update check compares build hashes, not version numbers, and a rollback is deploying the previous checkpoint's commit. Every server from v1.1.5 answers `/sw.js` with a built-in tombstone when the site has no worker. The tombstone never claims pages: it messages only the pages the old worker controlled, lets a running app reload through its own safe path (no deadline), and after 10 s navigates only pages that didn't answer and are visible. Accepted risk: if WebKit loses a page's reply (untested when WebKit can't be installed), that page is treated as one that didn't answer. | A rollback must reach open tabs and installed apps the same way an update does, even to a release from before the first service worker, without losing a draft or cutting off an import. |
| D24 | Reminder sending budgets: per device, per key, and global, with reserved budgets for chosen keys. | One misbehaving key or device can't use up the server's ntfy allowance or the owner's own reminders. |
| D25 | Six checkpoints rather than "a couple": CP-1 (hosting moves), CP-2a (the preview on your real data), CP-2b (the public switch-over), CP-3a (the first service worker), CP-3b (the first reminder server), CP-4 (final). To have fewer: CP-2b can already follow CP-2a in one sitting when no fixes are needed, and CP-3a and CP-3b can become one deploy, at more risk per deploy. | Each is the first time something risky meets real users, real data or real hosting, and only the owner can test it there. |
| D26 | A12 reuses the frozen `mp.classic` key. Both apps write it, only on an explicit choice, and absent means "move to the new app". Only the new app's boot script acts on it, from the switch-over on and never for a `?v2` load; classic never redirects. The choice is per browser and never travels in exports, imports or restores. From v1.8.2, classic at `/v1/` also reads `mp.reminders.enabled` (that field only: it never writes `mp.reminders` and never reads `mp.reminders.device`), so that field's name and boolean meaning are frozen too. (The planner's reading of the owner's addition to D2, which the owner confirmed on 2026-12-05.) | One choice per browser, shown by both apps. A redirect inside classic could loop or strand users when the root or `/v1/` changes (rollbacks, the Oracle fallback). This is the §9 decision that §4.12 requires for the new writer of `mp.classic` and the new reader of `mp.reminders.enabled`. |
| D27 | v1.1.3 settles these frozen behaviours. A due entry of `mp.pendingDeletes` deletes nothing while the queue holds another entry for the same id whose `notBefore` is still in the future, so a file is deleted no sooner than 24 h after its last release. This holds for both apps, classic from v1.1.3 and v2 from v1.2.2, and so does this: a processor deletes nothing while `hw.tasksSealBroken` is within 24 h of now, and v2 clears the marker only after that. Records written for a save, an import or a restore that then didn't commit are among §4.8's immediate deletes. Classic's Clear completed removes only completed items whose `kind` is absent or `'task'`. Classic's replacing import asks its own question before it removes items that hold unmoved inline data. Classic 1.1 writes v2's omitted markers only while file storage is down, and only after the user agrees. (Q1, the markers, and Q3, the import's question, are the owner's, in `docs/decisions.md`; the rest are the planner's.) | An append always adds an entry, and either app may append, so only the processor's rule is right for any number of entries. After a classic 1.0 tab's write, a 1.1 tab's Put back may still restore a list that references a file the 1.0 list dropped. Nothing ever referenced the records of a save, an import or a restore that didn't commit. A kind added later stays safe. Classic has no backup to bring inline data back. |
| D28 | Classic and the new app read `hw.particlesCount` and `hw.particlesMax` as decimal integer strings from 0 to 1,000,000, and cap both at 1,000,000 (classic from v1.1.4, B14; the new app's seeding, §4.5). | The owner's B14 gives Max no upper bound, but tens of millions of particles make the typed arrays throw or hang the page at every load. This is the §9 decision that §4.12 requires for the change to the `hw.particlesMax` format. |
| D29 | Classic 1.1's Keep writes `hw.tasksSealBroken` (the current time) before it reseals an older tab's list, as a load does, and a classic tab whose marker write fails holds its own file processor for 24 h (from v1.1.4, B33). | The processors' 24 h hold (§4.8, D27) must also follow a live answer: after a Keep in one tab, another tab's Put back may restore a list that references a file the old tab's list dropped. The marker keeps its format and its meaning for v2 (an older tab changed the tasks), so §4.12's row changes only in who writes it. v1.1.4's analysis of B29 rejected this change as a fix for B29, which it doesn't close; made for the hold, it also stops a gap's check from taking another tab's Keep for a 1.1 write. |
| D30 | v2's answer "keep", reachable only when the `foreign` backup of a confirmed mismatch couldn't be written, writes `hw.tasksSealBroken` (the current time) before it reseals the old tab's list, as classic's Keep does (D29); a store whose marker write fails holds its own file processor for 24 h (v1.2.3). | Nothing else holds the files the old tab's list dropped: without the marker every processor resumes on the matching seal while a classic tab may still put back a list that references them (B33's gap). The marker's format and meaning are unchanged, so §4.12's row changes only in who writes it, and classic needs no patch. |
| D31 | v2's first-load backups (v1.2.4): a profile with no key a backup would hold takes no `pre2`, `prerelease` or `daily` and gets `hw.schema` `'2'` at once, even when its IndexedDB can't open; no `daily` is taken on a day that already has a `pre2`, `prerelease` or `daily` backup; deleting a backup is refused while a newer `hw.schema` is stored. | An empty "Before 2.0" backup protects nothing and stays until the user deletes it; a `daily` beside that day's `pre2` or `prerelease` copies the same keys and spends quota; a build older than the stored schema may not know every holder of a file, so its recompute of `mp.protectedFiles` after a delete could unprotect files the newer build uses. D3's kinds and their hard gates are otherwise unchanged. v1.3.3: the seen keys (`mp.welcomed`, `mp.lastSeenVersion`) don't make a profile non-empty. The About dialog writes `mp.lastSeenVersion` on a first-time visitor's profile; counted, a profile whose only keys are the seen keys would take a `daily` on its next load and a `prerelease` on every new build, backups of nothing, and where the seen keys exist before v2's first load it would take a `pre2`. Both keys are per-browser bookkeeping that §4.9 never restores, so they carry nothing a backup must keep. |

## 10. Traceability

Every owner item, and the version that delivers it. "Switch-over" means that version, v1.3.9 (done: CP-2a needed no fixes, §2.8).

**Original list (O)**

| ID | Item | Version |
|---|---|---|
| O1 | Complete color theme system | v1.1.4 (classic editor fix), v1.3.3, v1.6.0, v1.6.1 |
| O2 | `n` key double-trigger / typing "n" | v1.1.4, v1.3.7 |
| O3 | Export needs two clicks | v1.1.4, v1.3.8, CP-1 |
| O4 | Description box scrollbar | v1.1.4, v1.3.7 |
| O5 | "New task here" between tasks | v1.4.2 |
| O6 | Tasks vs events | v1.4.0 |
| O7 | Optional due time | v1.4.1 |
| O8 | Multi-select move/delete/complete | v1.4.3 |
| O9 | Custom default icon/color | v1.4.4 |
| O10 | Saved icon tiles | v1.4.4 |
| O11 | Saved color tiles | v1.4.4 |
| O12 | x / y on the progress bar | v1.3.2 |
| O13 | Long descriptions widen the page | v1.1.4, v1.3.6 |
| O14 | Autoscroll while dragging | v1.3.5, v1.3.6, v1.5.2 (the calendar drag: done) |
| O15 | Move to top / swap with | v1.4.2 (action-bar buttons and the card menu; the bar and menu from v1.3.6) |
| O16 | Date created, with a display setting | v1.4.1 (General and the toolbar ⋯), v2.0.0 (the Created line in Edit) |
| O17–O20 | App version, update check, reload prompt, What's new | v1.2.1 (semver), v1.3.1 (version files), v1.3.3 (About's "What's new in <version>", and the What's new dialog with its e2e in real mode), switch-over (v1.3.9, at the root: done), v1.7.0 (the check of `version.json` and the Reload prompt: done), v1.7.1 (a waiting worker marks the tab and Reload takes it, in every open tab: done) |
| O21 | Calendar view | v1.5.0 (List \| Calendar and the month view: done), v1.5.1 (the week view: done), v1.5.2 (drag to reschedule: done), v1.5.3 (the rail's week strip, whose days open Week: done) |
| O22 | Select arrow styling | v1.3.2 |
| O23 | Feedback like Folio | v1.9.0 (dialog, entry points), v1.9.1 (Send) |
| O24 | ntfy reminders | v1.4.1 (data), v1.8.0–v1.8.2 |
| O25 | Width calculation refactor | v1.3.2 |
| O26 | Search/sort moved somewhere inconspicuous | v1.3.6, v1.4.0 (type filter), v1.4.3 (toolbar setting) |
| O27 | Keep the original feel | Every UI version (DoD 5), CP-2a, CP-3a, CP-4, v2.0.0 (feel dimension) |

**README TODO (R)**

| ID | Item | Version |
|---|---|---|
| R1 | In-app notifications (custom push notification system) | v1.3.2 (toasts), v1.7.0 (the update prompt: done) |
| R2 | Custom dialogs instead of `alert`/`confirm`/`prompt` | v1.3.2 |
| R3 | Auto-shorten links | v1.2.0 |
| R4 | Animation when checking off a task | v1.4.1 |
| R5 | Save/load/edit custom themes | v1.3.3 (apply), v1.6.0 (edit, import, export) |
| R6 | Tell the user when the version check fails | v1.7.0 (done) |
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
| A6 | Other users: safe migrations, open the old version | §4, §2.9, v1.3.0, switch-over (v1.3.9: done; `/v1/` and "Back to classic" in `deploy/README.md`) |
| A7 | Dismissable events in their own section | v1.4.0 |
| A8 | Multi-select without "add" | v1.4.3 |
| A9 | Calendar drag to reschedule | v1.5.2 (the drag and the card menu's Move to date…: done) |
| A10 | Playwright dev tests | v1.1.0 |
| A11 | Design: B, then F3 | v1.3.x, v1.5.3 (the rail: done) |
| A12 | Classic 1.1 gets the choice to stay on 1.1 or move to the new app (2026-12-05, with D2; D26) | v1.1.4, v1.1.6 (notes), switch-over (v1.3.9: the `/v1/` patch, the boot script, About's switch: done), v1.8.2 |

**UI notes (U)**

| ID | Item | Version |
|---|---|---|
| U1 | Original particles; no negatives; editable max (10,000); default 5,000 | v1.1.4 (classic), v1.3.4 |
| U2 | Month and week views, remembered | v1.5.0 (month view, the chosen view remembered: done), v1.5.1 (week view, Month or Week remembered: done) |
| U3 | Custom reminder lead time | v1.4.1, v1.8.2 |
| U4 | Solid buttons in presets | v1.3.2 (the shell's buttons), v1.3.3 |
| U5 | Remove saved colors and icons | v1.4.4 |
| U6 | Force Dark resistance like Folio | v1.3.2 (basic), v1.6.1 (the probe, the fallback and the corrected colors: done) |
| U7 | List \| Calendar under the progress strip, between Active and Select | v1.3.2 (row, no-movement test), v1.5.0 (placement: done) |
| U8 | Ctrl+S exports everything | v1.3.8 (Ctrl+S, toolbar ⋯) |
| U9 | F3 Rail chosen | v1.3.2 (grid), v1.5.3 (rail: done) |
| U10 | Particle Amount is a drag bar; Max sets its bound | v1.3.4 |

**Approved suggestions (S)**

| ID | Item | Version |
|---|---|---|
| S1 | Persistent storage + usage readout | v1.2.5, v1.3.8 |
| S2 | Vendored libraries, offline PWA | v1.1.1, v1.7.0 (manifest: done), v1.7.1 (the service worker: done), v1.7.2 (retire, watchdog: done) |
| S3 | Undo toasts | v1.2.4 (undo), v1.3.2 (toasts) |
| S4 | `completedAt`, "overdue N days" | v1.1.2 (classic stamps), v1.2.1, v1.4.1 |
| S5 | Dated exports, merge import | v1.2.5, v1.3.8 |
| S6 | Smaller images | v1.7.0 (done) |
| S7 | Pointer drag with autoscroll | v1.3.5, v1.3.6, v1.5.2 (the calendar drag: done) |

**Bugs (B)**

| ID | Bug | Version |
|---|---|---|
| B1 | Theme editor dead (nested form) | v1.1.4, v1.6.0 |
| B2 | `[text](url)` links garbled | v1.1.3, v1.2.0 |
| B3 | Long URL widens the page | v1.1.4, v1.3.6 |
| B4 | Version-check crash for pre-2026 data | v1.1.4, v1.3.3, switch-over (v1.3.9: S9 runs B4's fixtures through the first real load: done) |
| B5 | No-WebGL / CDN-offline crashes | v1.1.1, v1.3.4 |
| B6 | Raw HTML in descriptions | v1.1.3, v1.2.0 |
| B7 | Unused autosave setting | v1.1.4 (classic checkbox removed), v1.3.8 (Include attachments in exports, D6) |
| B8 | Orphaned blobs | v1.1.3, v1.2.2, v1.7.3 (the manual cleanup of old leftovers: done) |
| B9 | Attachment removal applies on Cancel; no icon removal | v1.1.4 (classic attachments), v1.3.7 (D2) |
| B10 | Double save; Enter saves with Cancel focused | v1.1.2, v1.1.4, v1.3.7 |
| B11 | Settings Enter / reset / About close the dialog | v1.1.4, v1.3.3 |
| B12 | 🌗 discards the theme (in classic too from 1.1, once B25 makes 🌗 work); shadow not saved | v1.3.3, v1.6.0 (D2) |
| B13 | Duplicate copies `createdAt` | v1.1.2, v1.3.6 |
| B14 | Particle count unbounded | v1.1.4, v1.3.4 |
| B15 | = O2 | |
| B16 | = O3 | |
| B17 | Absolute fetch paths | v1.1.4 |
| B18 | Every render re-reads every blob | v1.2.2 |
| B19 | **New:** a stale tab overwrites changes made in another tab (classic saves its in-memory list on render, focus and unload, and deletes files based on it) | v1.1.2, v1.1.3 (files), v1.2.3 |
| B20 | **New:** a failed save (storage full) is silently ignored | v1.1.2, v1.2.3 |
| B21 | **New:** an imported HTML or SVG file, opened from its pill or icon, runs script on the site | v1.1.3, v1.2.2, v1.3.7 |
| B22 | **New:** in classic, dragging a task while the title filter is on deletes every task the filter hides, and a drop in a sorted view overwrites the manual order | v1.1.0 (`test.fail`), v1.1.2, v1.3.6 (§5) |
| B23 | **New:** in classic, if IndexedDB fails or is slow to open, the task list stays empty in memory, and the next render, tab switch, unload or 20-minute tick saves the empty list over the stored tasks | v1.1.0 (`test.fail`), v1.1.2, v1.2.3 |
| B24 | **New:** in classic, a legacy inline icon or attachment whose move into IndexedDB fails (e.g. storage full) is dropped, and the load saves the loss; every save also strips inline data that wasn't moved, and the export skips attachments that were never moved | v1.1.0 (`test.fail`), v1.1.2 (the icon half), v1.1.3, v1.2.3, v1.2.4, v1.2.5; UI: v1.3.6, v1.3.7, v1.3.8, v1.4.2, v1.4.3, v1.5.2 (a move of an item with unmoved inline data is refused: done) |
| B25 | **New (v1.1.0):** in classic, every click on 🌗 throws a ReferenceError (`activeThemeId` is not declared), so the toggle does nothing | v1.1.0 (`test.fail`), v1.1.4 |
| B26 | **New (v1.1.0):** on a phone, classic is wider than the screen: the header's title block keeps its full width (logo and title about 720 px) with the actions to its right, so the page is about 880 px wide; the header buttons start off-screen and the header intercepts real taps on them, and the list panels are about 391 px wide (their filter field and sort menu don't shrink) | v1.1.0 (`test.fail`), v1.1.4 |
| B27 | **New (v1.1.2):** after a reload classic applies the saved sort, but the sort menu shows "Manual" (`loadLocal` never sets it); with B22's rule a stored sort would disable dragging for no visible reason | v1.1.2 |
| B28 | **New (v1.1.1):** in classic, links in a task's description ignore the theme's `--link` colour: no rule colours them, so they show the browser's default blue (visited: purple), nearly unreadable on the dark presets | v1.1.4 |
| B29 | **New (v1.1.2):** in classic 1.1, the Put back question's check that another 1.1 tab has answered (§4.4) depends on when the tab looks at storage. A tab that looks only after a third tab's load and another 1.1 tab's answer and edit (a busy or frozen tab, a bfcache restore, or storage events that Chromium and WebKit hand over in a batch after a browser dialog) takes that edit for the old tab's resealed list and asks again, and Put back then overwrites the edit. A question asked again also forgets the strings it knew as the old tab's: a 1.0 tab that writes X, then Y, then X again around a load closes the question without asking, and this tab's own new task is lost. Also (found while planning v1.1.4): a load that reseals the old tab's list before the question exists (in the 250 ms re-read, or before the tab reads at all, when its events come late in a batch after a browser dialog) makes the tab adopt that list silently | v1.1.4 |
| B30 | **New (v1.1.2):** in classic, a file read that resolves after the list was drawn again still makes an object URL for the card that is gone, and keeps it until the next draw; every load draws the list twice before its files are read, so it keeps at least twice the URLs it shows | v1.1.3 |
| B31 | **New (v1.1.4):** in classic, once the theme editor works (B1), a colour changed in it is written inline on `<html>` and stays when Settings closes without Save; a reload drops it, so the page shows a theme that isn't saved | v1.1.4 |
| B32 | **New (v1.1.4):** in classic 1.1, with the Put back question open over an unchanged item dialog, Enter on the question's buttons clicks the item dialog's Save behind it instead of answering | v1.1.4 |
| B33 | **New (v1.1.3):** in classic 1.1, the file processors' 24 h hold after a broken seal (§4.8) misses a live answer: Keep reseals an older tab's list without writing `hw.tasksSealBroken`, so another tab's processor may delete a file that list dropped, and a later Put back in a third tab restores a reference to it; a load whose marker write fails (storage full) leaves the same gap | v1.1.4 |
| B34 | **New (v1.1.3):** in classic, stored fields of the wrong type still break three actions: Duplicate of a task whose title is an object that can't become a string throws, a Firefox drag of a card whose id is an object throws, and an attachment whose id is an object makes Export ask whether to export without files and then write every stored file as a marker | v1.1.4 |
| B35 | **New (v1.1.3):** in classic 1.1, one stored file whose bytes can't be read makes Export say that file storage isn't available and, on OK, leave every stored file out of the export (Cancel exports nothing) | v1.1.4 |
| B36 | **New (v1.1.3):** in classic 1.1, a decode or raster that passes its 10 s deadline goes on, and a later draw starts another decode of the same file while it runs (two at once, when memory is shortest) | v1.1.4 |
| B37 | **New (v1.2.0's planning):** in classic 1.1, a link that shows its URL shows the URL's format and C1 control characters as typed (bidi controls, zero-width characters, U+0085), so `https://x.com/` + U+202E + `fdp.exe` reads as `…/exe.pdf` while it leads elsewhere | v1.2.0 (the new app); classic: not planned (the owner, 2026-12-14) |
| B38 | **New (v1.4.3's planning):** the Undo of a delete (single Delete, Clear completed, Clear past) puts an item back at the end of the list when the item next to it has no id or is `null` | v1.4.3 |
| B39 | **New (v1.6.0's planning):** the new app's Data import stores a theme that has no `vars` as it is, and classic 1.1 then throws at every load, so the custom theme tiles and the theme editor of `/v1/` are gone | v1.6.0 (the owner is told) |
| B40 | **New (v1.8.3's planning):** classic 1.1's About shows its links in the browser's default blue on the dark presets (1.75:1 in Midnight), the reminders link of v1.8.2 among them | v1.8.3 |

## 11. Out of scope

- Pomodoro timer (R7) and polls (R8).
- Syncing data across devices was never requested. Each browser keeps its own data, and export/import moves it.
- Changing the hostname. It would need its own plan, with an export prompt on the old origin before any move (§1.6).
