# Decisions (v2.0.0 overhaul)

The owner's answers from the December 2026 kickoff. Agents: read this before planning or building anything for 2.0.

## Status

- **2026-12-04: the owner approved variant F3 (Focus + Rail)** in `proposals/ui-proposals-r2.html`, with one change
  (below). The roadmap is `docs/roadmap.md`. Once it passes Opus review, implementation follows it, version by version.
- **2026-12-05: the roadmap passed Opus review** (in round 9, confirmed in rounds 10 and 11; revision 12 is final) and
  merged to `main` (1dfe18a). Implementation started with v1.1.0. The owner's answers to the hand-off are below.

## Approved design (round 2)

- **Design reference:** `proposals/ui-proposals-r2.html`, variant **F3 · Rail**. Its cards are the F1 cards. At 1200px and wider,
  a right rail shows upcoming events (next 7 days) and a mini week strip; below 1200px the rail folds into a collapsible block above the list.
- **Change from the mockup:** the particle **Amount is a drag bar** (range slider, same custom style and value bubble as the
  opacity slider), from 0 to Max. **Max is an editable number field** (default 10,000) that sets the slider's upper bound.
  Default amount 5,000. Lowering Max below the current amount clamps the amount.

## Instructions for after the UI is approved (now active)

1. Write a detailed roadmap document (`docs/roadmap.md`) that plans every change below.
2. Organize it by version, `v<major>.<minor>.<sub>`. Each step is a branch that is reviewed and tested before it merges to `main`.
3. The last step, **v2.0.0**, is all of these changes plus a comprehensive and exhaustive final review and test.
4. Plan a few **checkpoints**. At each one, stop and give the owner a testing checklist of only the things the agents could not test themselves. Never ask the owner to test something already tested.
5. Put the Folio feedback unification near the **end** of the roadmap, because Folio is being refactored.

## Answers

| Topic | Decision |
|---|---|
| Hosting | Today: one static site on a free Oracle instance. 2.0 moves it to the homelab, like Folio, so it runs beside the feedback server. |
| Feedback | Unify with Folio's feedback service and review page (an `app` field tells reports apart). Do this late in the roadmap (Folio refactor in progress). |
| ntfy reminders | Gated behind an access key. The homelab backend stores reminders and fires them to ntfy.sh. Anyone else who wants reminders runs their own server. |
| Version | The overhaul ends at **v2.0.0**. The old `version-readmes/2.0.md` draft may be discarded if outdated. |
| README | Split: `README.md` is for GitHub and development; `ABOUT.md` is shown in the app (About dialog, first visit). |
| Other users | Assume there are other users (the site is public). Migrations must be safe. Provide a setting to open the old version (v1 kept at `/v1/`). |
| Events | Events can be dismissed before they happen. Dismissed and past events go to their own section, separate from Completed tasks. |
| Multi-select | Complete, move, delete, set color (the "add" in the original list was a typo). |
| Calendar | Month and week views, the choice remembered across reloads. Dragging an item to another day reschedules it. |
| Tests | Dev-only Playwright tests are approved (`package.json`, never served). |
| Suggestions | All approved: persistent storage + usage readout, vendored three.js/marked + offline PWA, undo toasts, `completedAt` + "overdue N days", dated export names + merge import, smaller images, pointer-based drag with autoscroll. |
| Bugs | Fix every bug in the kickoff review. Particle count: no negatives; the upper bound is its own editable field (default 10,000); default count 5,000. |

## Hand-off answers (2026-12-05)

| Item | Answer |
|---|---|
| Planner additions: backups (D3), the preview on real data (D15), "Clean up unused files" (D4), "Include attachments in exports" (D6) | Approved, all four. |
| D2: classic gets the safety, security, crash and cheap fixes in 1.1, then is frozen | Agreed, with an addition, in the owner's words: "1.1 also gets the updated setting to stay on v1.1 or move to v2." Planned as **A12** (the parent's reading, which the owner confirmed on 2026-12-05 with "Yep"; roadmap §8 and D26): classic 1.1's Settings offers "Move me to the new version" (the default) or "Stay on 1.1", per browser, saved in the `mp.classic` flag that the new app's "Always open classic" also uses. The move happens at the switch-over (v1.3, CP-2b), when the new app takes the root as version 1.3, not at the v2.0.0 tag. A "stay" chosen in 1.1 keeps that browser on classic after the switch-over, and at `/v1/` the choice works both ways ("Open the new version" / "Stay on 1.1"). |
| D7, D14, D16, D17, D19, D21, D22, D25 | Agreed. |
| The drain (`Cache-Control: no-cache` on every response) | The owner answered "headers should be set". The parent's first check (14:07 UTC) found none. The owner then reloaded Apache, and at 19:53 UTC every HTML, Markdown and JSON response had `no-cache`. Cloudflare still puts its 4-hour `max-age` on JS, CSS and images; the parent accepted that (roadmap §8), because 1.1's versioned script and style URLs and the cache purge at the cutover cover them (images carry no code, and 1.1 changes none). The 7 days before CP-1 count from 2026-12-05 19:53 UTC (`docs/progress/checkpoints.md`). |
| The optional SRI pin of classic's two CDN scripts | Yes. The parent prepared and boot-tested the two tag lines, and the owner applied them on 2026-12-05. The parent's live check in Chromium, Firefox and WebKit passed (`docs/progress/checkpoints.md`). |
| Playwright's Firefox and WebKit builds | Approved, and installed on 2026-12-05. |
| Removing the stale round-1 worktree | Approved, and removed on 2026-12-05. The owner also deleted the leftover round-2 folder `.claude/worktrees/r2-review`. |
| A hotfix of B23 and B24 on the live site before CP-1 | Not answered. They stay planned for classic 1.1 (v1.1.2, v1.1.3) at CP-1. |

## Answers during the build

| Item | Answer |
|---|---|
| Q1 (v1.1.3): Export while file storage is down | Approved, 2026-12-07: "Add both suggestions to the plan, please". Classic 1.1's Export asks, then writes v2's omitted markers for every stored file it references, and an import of such a file over a list that references files asks first (roadmap §4.13, §7 v1.1.3, D27). |
| Q2 (v1.1.3): bare links with trailing punctuation | Approved, 2026-12-07, in the same answer as Q1: "Add both suggestions to the plan, please". A bare URL ends before trailing punctuation, which stays as text after the link (roadmap §7 v1.1.3, and v2 the same from v1.2.0). |
| Q3 (v1.1.3): the question before an import replaces tasks whose files never moved into storage | Kept, 2026-12-08: "Keep it" (roadmap §4.4, D27). |
| D28 (v1.1.4): the particle count's cap of 1,000,000, a planner's decision the owner was told of | Not overruled, 2026-12-09: "no vetoes from me. you may continue!" (roadmap §9 D28, §4.5, §4.12, §7 v1.1.4). The same answer kept B31 and B32 planned for v1.1.4. |
| D30 (v1.2.3): v2's "keep", reachable only when a `foreign` backup couldn't be written, writes `hw.tasksSealBroken` before it reseals, as classic's Keep does | Accepted, 2026-12-15: "accept D30" (roadmap §9 D30, §4.4, §4.12, §7 v1.2.3). |
| D31 (v1.2.4): v2's first-load backups: no `pre2` for a profile with no key a backup would hold, no `daily` beside that day's first-load backup, no backup deletion while a newer `hw.schema` is stored | Accepted, 2026-12-15: "I accept D31 as written" (roadmap §9 D31, §4.9, §4.5, §7 v1.2.4). |
| v1.2.5's four fills (imported file types by their bytes; Replace and restore keep unmoved inline tasks; theme colours hex or comma-separated rgb/hsl; an import or restore holds other new-app tabs' saves) | Accepted, 2026-12-16: "yes" (roadmap §4.4, §4.7, §4.13, §7 v1.2.5). |

## UI direction (round 1 → round 2)

Proposal B (Focus) won round 1, with these changes:

- Keep the original three.js particle field.
- Calendar has month and week (the week strip from round-1 proposal C), remembered across reloads, with drag-to-reschedule.
- Reminder lead times include a custom value.
- Solid-color buttons in the preset themes (no gradients).
- Saved custom colors and icons can be removed.
- Themes resist Chrome's Force Dark, the way Folio does (`color-scheme` follows the theme, plus a probe that detects forced dark and falls back to a dark theme).
- The List | Calendar switch moves out of the header (the typing title made it jump), under the progress strip, between "Active (n)" and "Select".
- Ctrl+S exports all tasks.

## Standing instructions

The owner's instructions that hold until the owner changes them, in the owner's own words where quoted. Agents: follow
them in every session, including a new one on a new machine. A line labelled **parent's convention** is the parent's own
rule, set to carry out these instructions; the owner may overrule it.

### Models and effort (2026-12-04 kickoff)

- "reserve Opus models for high-stakes review and planning, capped at high effort. You, the parent, should do most of the planning."
- "reserve Sonnet models for brunt implementation, documentation, etc."
- "reserve Haiku models for menial, simple tasks."

The roles in roadmap §2.2 follow from these; `docs/agents/README.md` has the working shapes.

### Git (2026-12-04 kickoff)

- "leverage git to orchestrate agent work. create branches in this repo, and only merge a fully reviewed and tested branch to main. Tag major commits only."
- "commit only, don't push." The owner pushes.

### Interrupted runs (2026-12-04 kickoff)

- "Usage limits like to hit in the middle of agent workflows; instruct agents to frequently take note of their progress
  so that if they get killed, a new round can continue with as little wasted time as possible." Hence the progress files,
  `docs/progress/state.md` and the resume procedure (roadmap §2.5).

### Feel (2026-12-04 kickoff)

- "when refactoring the UI, try to preserve the original *feel*. it's nostalgic."

### Bugs and improvements (2026-12-04 kickoff)

- "If you find any additional bugs while reviewing, please bring them to my attention and plan to fix them."
- "If you see any improvements and/or new features (without going overboard), please also bring those to my attention. I'll approve/deny."
- **Parent's convention:** tell the owner in one line about each bug or improvement found, when it is found (B25 to B30 are the
  precedent), and write it into the roadmap (§10 for a bug) and the next owner message. Never leave one only in a progress file.

### Pausing (2026-12-07 to 2026-12-10)

- 2026-12-07: "Please pause everything in a graceful manner"
- 2026-12-08: "please non-destructively pause again."
- 2026-12-09: "please pause gracefully again"
- 2026-12-10: "please non-destructively pause again", then "please pause non-destructively" and "need to pull the
  plug in 30s": the run was stopped at once, and its Log line followed at the resume.
- **Parent's convention (the practice):** nothing is left running; uncommitted work is backed up as a `refs/wip/*` commit and a
  patch; a Log line records the pause and the next step; never `git stash`, never a destructive reset. A stopped
  workflow is resumed from its cache (the same script and arguments), and the parent's planning files outside the
  branches are backed up as a `refs/wip/*` commit with machine paths replaced by placeholders.

### Parallel versions (2026-12-09)

- "feel free to start work on another version in parallell, if possible"
- **Parent's convention:** a version whose files overlap one still open is planned beside it (brief, maps, checks),
  and its branch is cut and built only after the version it follows has merged (roadmap §2.6). v1.1.4 was planned
  this way during v1.1.3's review and fix loops.

### Moving development to another machine (2026-12-08)

- "I plan on moving development to a more powerful machine, in a new session, after the first checkpoint. So- please leave the number of workers configurable, and write down that a new chat should test available resources and size workers accordingly. Other implications include ensuring development can continue smoothly from a freshly cloned repo after checkpoint 1."
- "It's a windows machine with wsl installed. It also has an RTX 3060Ti GPU, which you may leverage if practical. I can create the new chat's environment either in a plain windows folder or in WSL." The parent recommended WSL 2 with the repo inside
  the distro, and the owner answered: "WSL2 it is!"
- 2026-12-09: the owner said the new machine's WSL was ready for the new session, and the parent asked whether to move
  before CP-1. The owner chose: "Keep going here until CP-1". Development stays on this machine until CP-1 is signed
  off; the move then follows `docs/agents/new-machine.md`.
- 2026-12-11, in v1.1.3's Finalize, after the parent's note that full runs at 8 workers exhaust this machine's memory:
  "if it's better, we can move to the beefier computer whenever you want; there are 64gb of ram there, plus it's wsl".
  The parent moves at once after v1.1.3's merge, before CP-1: v1.1.4's branch is cut with its brief commit, no workflow
  is running, and the move's `state.md` is written on `docs/machine-move`. CP-1 is signed off on the new machine.

The plan that follows from it is `docs/agents/new-machine.md` (setup, worker sizing, the hand-off steps) and roadmap §8, CP-1.

### Roadmap status (2026-12-20)

- "please keep the roadmap up to date, so I can keep track of progress"
- **Parent's convention:** the open version's line in roadmap §7 carries a status line, `Status (YYYY-MM-DD HH:MM UTC):`, with
  its stage (planning, building, reviewing, fixing, finalizing) and the part running. The parent updates it on `main` at each stage
  change, in a commit that touches only that line (the one exception to "the merge is the only commit on `main`"). Finalize's tick
  replaces it, and the parent drops it at the merge.

### Conventions the parent set

- **Log times are UTC** in every progress file (`<yyyy-mm-dd hh:mm>`), so a log reads the same on any machine.
- **Agents never push, rebase, amend, reset, stash or switch branches**, and never start a server in the background from a
  shell (`docs/agents/rules.md`).
- **No tracked `.claude/settings.json`**: it is persistent configuration, so it is the owner's call. The default is no
  file. A per-machine value such as `MP_WORKERS` goes in the git-ignored `.claude/settings.local.json`.

## Open owner items

Questions to the owner and what applies until they answer. Read this before asking the owner anything: a row marked
"asked" is not asked again in a question box. The parent updates it when the owner answers or is told something, in a
Finalize commit or on a `chore/*` or `docs/*` branch (like `docs/progress/state.md`).

| Item | Default that applies | Asked | Told |
|---|---|---|---|
| Theme-value validation (roadmap §4.7): classic checks theme values on import, once B1 makes theme import reachable | Not built until the owner approves it (Standing instructions: improvements are approved first). v1.1.4 leaves theme import as v1.1.2 left it: read-modify-write, the values unchecked; the CSP keeps a hostile value from loading anything, and v2 checks every value on load (§4.7). Do not ask again in a question box. | Yes, by the parent after v1.1.1 (`docs/progress/v1.1.1.md`). No answer. | Yes (the question was the telling) |
| The B23/B24 hotfix on the live site before CP-1 | Not answered: both stay in classic 1.1 at CP-1 (the row "A hotfix of B23 and B24" in "Hand-off answers", above). | Yes, in the 2026-12-05 hand-off. No answer. | Yes |
| Folio's location for v1.9.1 (where its feedback service lives after its refactor, and whether agents may branch in the Folio repo) | Ask at CP-3b (roadmap §8). Nothing to do before. | Not yet | n/a |
| The e2e worker count | **Answered 2026-12-08:** configurable, sized per machine (`MP_WORKERS`, from v1.1.5; roadmap §6 Load). | Answered | Yes |
| B30, the Blob check and the dead pill link, found in v1.1.2's Finalize | Planned in v1.1.3 (roadmap §10 and the brief, on v1.1.3's branch until it merges). | n/a | Yes, 2026-12-08 |
| D30 (v1.2.3's planning): v2's "keep", reachable only when a `foreign` backup couldn't be written, writes `hw.tasksSealBroken` before it reseals, as classic's Keep does (D29) | **Accepted 2026-12-15:** "accept D30". Built as written in v1.2.3 (roadmap §9 D30, §4.4, §4.12). | Answered | Yes, 2026-12-15 |
| D31 (v1.2.4's planning): v2's first-load backups: no `pre2` for a profile with no key a backup would hold (it gets `hw.schema` `'2'` at once); no `daily` on a day that already has a `pre2`, `prerelease` or `daily`; deleting a backup refused while a newer `hw.schema` is stored | **Accepted 2026-12-15:** "I accept D31 as written". Built as written in v1.2.4 (roadmap §9 D31, §4.9, §4.5). Extended in v1.2.4's fix loop by the parent, told 2026-12-16: an empty profile also takes no `prerelease` and no `daily` (nothing to back up; the build keys are still written). | Answered | Yes, 2026-12-15 and 2026-12-16 |
| v1.2.5's planning, four fills told, not asked: (1) an imported file keeps its type only for PNG, JPEG, GIF, WebP, AVIF, PDF or plain text, any other (an SVG icon too) is stored as a download and shows the placeholder in both apps; (2) the new app's Replace import and restore keep the tasks whose files never moved into storage instead of asking classic's question; (3) a new-app theme colour is hex (3, 4, 6, 8 digits) or comma-separated rgb()/rgba()/hsl()/hsla(), so a named colour shows the default in the new app from v1.3.3; (4) a new-app import or restore holds other new-app tabs' saves until it ends | **Accepted 2026-12-16:** "yes" to all four. Built as written in v1.2.5 (roadmap §4.4, §4.7, §4.13). | Answered | Yes, 2026-12-16 |
| The fix-loop cap (`docs/agents/README.md`, roadmap §2.4 step 4: at most 2 loops) for v1.2.5: one more data-safety finding (FX5-19, the fallback alignment of an import's markers, whose weights could still let dangling pairs outweigh a present local file) remained after both loops | **Allowed by the owner 2026-12-16 as one exception:** a third, single fix (FX5-19) for v1.2.5 only, rechecked by Opus; **the cap stays 2 for every other version.** Built in v1.2.5 (`docs/progress/v1.2.5.md`, Decided). | Answered | Yes, 2026-12-16 |
| v1.3.0's planning, three fills told, not asked: (1) the characterization run (`tasks-*`, `files-*`, `look-*` and four specs of how classic loads, 22 files) runs at `/` and at `/v1/`, about 816 more e2e tests per `npm test`; the other classic specs stay at `/` because `v1/` is byte-equal; (2) `/v1/vendor/` is served `no-cache` with its ETag, not `immutable` (the frozen cache rule stays root-only); (3) `v1/` holds a byte copy of every classic file, the old `version-readmes/2.0.md` draft included (discarding the draft removes both copies) | Built as told in v1.3.0 (`docs/progress/v1.3.0.md`, Decided). | Told, not asked | Yes, 2026-12-16 |
| v1.3.1's planning, three fills told, not asked: (1) the preview's "Reset from real data" asks once inside the banner, then replaces the whole preview (its tasks, its settings and its own safety backups) with a fresh copy of the real data and reloads; (2) the preview needs Web Locks and IndexedDB: without them it says so and links to the real app, and a second preview tab says the preview is already open elsewhere; (3) the new app's version starts at 1.3.1 with no What's new file, and `version-readmes/1.3.md` comes with v1.3.3, the first version where a user can see a new-app change | Built as told in v1.3.1 (`docs/progress/v1.3.1.md`, Decided). | Told, not asked | Yes, 2026-12-17 |
| v1.3.2's planning, three fills told, not asked: (1) until v1.3.3's theme engine, the new app's 🌗 switches Midnight and Soft Light for the page only and stores nothing, and "+ New", settings and ⋯ → Settings say they come in a later version; (2) Chromium's forced dark still darkens Soft Light (a page that declares `only light`), so the basic Force Dark step protects only the dark theme until v1.6.1's fallback; (3) the old-tab question (`pendingForeign`), an in-app dialog offering Put back, keep and Export, is wired in v1.3.8 with the other notices, using v1.3.2's non-dismissible dialog | Built as told in v1.3.2 (`docs/progress/v1.3.2.md`, Decided); the look is the owner's to check at CP-2a. | Told, not asked | Yes, 2026-12-17 |
| v1.3.3's planning, fills told, not asked: (1) `src/ABOUT.md` holds the new app's About until the switch-over moves it to the root; (2) What's new is per minor; (3) the first-load rules and formats: `mp.welcomed` is `'1'`, `mp.lastSeenVersion` is the version; v2 writes neither `noFirstVisit` nor `lastLoadedVersion`; (4) first-load dialogs only on a writable store in real mode; (5) `isEmptyProfile` ignores the seen keys; (6) a theme pick writes through the store, refused with a toast when read-only; (7) B12's recording rule for the last light and dark themes; (8) theme tiles without tint, the pressed tile a `--focus` ring with a check mark, the selected tab 20%, fixed-height panels; (9) `--danger` `#fca5a5` in Solar Warm and High Contrast; (10) a custom theme's mode by luma; (11) the screenshot matrix's design; (12) the Welcome body is text, not Markdown; (13) a light-theme user sees a short Midnight frame before the module applies the theme, accepted for now and looked at again at CP-2a | Built as told in v1.3.3 (`docs/progress/v1.3.3.md`, Decided); the look and the Midnight frame are the owner's to check at CP-2a. | Told, not asked | Yes, 2026-12-18 |
| v1.3.4's planning, fills told, not asked: (1) theme colours from the first frame; (2) seeded from classic's keys when shown, the first change writes all three fields and classic no longer moves the new app's field; (3) without WebGL the settings show the stored values disabled with one sentence; (4) the bubble always shown, Reset the smaller of 5,000 and Max as a small button, Max above 1,000,000 becomes 1,000,000. Decided: the renderer gets the context made on the page's canvas, no scratch-canvas probe; three classic quirks fixed (NaN at distance 0, original positions per generation, the texture loaded once); Amount regenerates live while dragging and is stored on release; eight app specs run without WebGL; the canvas is static markup at z-index -1; 1.3 notes and `src/ABOUT.md` gain a Background particles section. Roadmap edits: §4.1, §4.5, §4.12, §5 | Built as told in v1.3.4 (`docs/progress/v1.3.4.md`, Decided); the field's look and smoothness are the owner's to check at CP-2a. | Told, not asked | Yes, 2026-12-18 |
| v1.3.5's planning, fills told, not asked: (1) a drag starts only from the ⋮⋮ handle, also on touch; (2) a drag starts after 10 px on touch and 6 px with the mouse; (3) autoscroll at 1080 px/s, F3's 18 px a frame at 60 Hz; (4) the drop line is drawn in the gap between cards. Decided: touch tests run in the mobile project with CDP and `page.clock`, not a touch project; the drag ghost's shadow is `--popover-shadow`; one click is swallowed after a drag; one pointer engine, enforced by a grep; the harness runs under the classic CSP; the matrix gains scenes (9 scenes, 270 PNGs). Roadmap edits: §3 (source greps), §6 (special e2e touch row, one-worker sentence) | Built as told in v1.3.5 (`docs/progress/v1.3.5.md`, Decided); how a drag feels on a real phone is the owner's to check at CP-2a. | Told, not asked | Yes, 2026-12-19 |
| v1.3.6's planning, fills told, not asked: (1) a duplicate is never completed and gets " (copy)", as in classic (§4.3 reworded); (2) Delete asks nothing and offers Undo instead, only a task whose files never moved into storage asks first; (3) an attachment downloads when clicked, whatever its kind (classic opened images, PDFs and text in a tab); (4) search matches the title and the description (classic: the title only), both due-date sorts put undated tasks last (classic put them first in "Due date ↑"), the title sort is natural ("Task 2" before "Task 10"); (5) "Active (n)" and "Completed (n)" count every task of the section, not only the search's matches; (6) the Completed list can't be reordered by drag (classic could), dragging works in Active with Manual order and no search; (7) Close on the search bar also returns the list to Manual order (F3), and a stored non-manual sort opens the bar at load (B27); (8) events show as ordinary task cards until 1.4, as in classic; (9) "Set color…" offers F3's six colors with no "no color" choice, and Undo puts the previous color back; (10) a duplicate doesn't copy a leftover legacy icon (`iconDataURL` beside a stored icon; classic's duplicate keeps it); (11) a task whose id another task shares, and an id-less task with an exactly identical twin, can't be deleted in the new app (the menu item is disabled with its reason; the classic version deletes it), because Delete asks nothing and the store's Undo can't put such a task back; the other actions on a repeated-id card act on the first task with that id, as in classic, and it can't be dragged; an inline task with no id can't be deleted in the new app either (the classic version can); (12) a storage-full error points to the classic version's Export until the new app's Export arrives (v1.3.8). Roadmap edits: §4.3 (duplicate), §4.5 (Sort line), §5 (search bullet) | Built as told in v1.3.6 (`docs/progress/v1.3.6.md`, Decided); how it feels is the owner's to check at CP-2a. | Told, not asked | Yes, 2026-12-19 |
| v1.3.7's planning, fills told, not asked: (1) a new task goes to the top of the list, as in classic; (2) Enter in the title or date saves, as in classic, and Ctrl+Enter (⌘+Enter) saves from anywhere in the dialog; (3) Esc, ✕ and Cancel close without asking, discarding the changes, as in classic; (4) a chosen file keeps the type the browser gives it, as in classic, and an SVG icon shows, rasterized; (5) in the dialog too an attachment downloads whatever its kind and nothing opens in a tab, and there is no "drop files here" area, only Add files…; (6) removing an icon or an attachment asks nothing: it is marked, can be taken back, and happens only on Save, and it works while file storage is down (classic refused); (7) saving shows "Saved" or "Added" with Undo (classic had no Undo); (8) Edit on a task that can't be changed (files not in storage, a read-only or blocked page, a task sharing an earlier task's id) opens the dialog read-only with the reason (classic showed an alert and no dialog); (9) an untouched color writes nothing, so a new task without a chosen color follows the theme (classic stored `#6d28d9`), and the dialog can't remove a color; (10) `N` is ignored while the focus is in any input, a card's checkbox included, during a drag and with a menu open; (11) a task deleted in another tab can be saved as new with all its fields (unknown ones too), at the top, or discarded; (12) an empty title says "Give the task a title." (classic did nothing); (13, added by fix loop 1) Edit on a task with no id and an exactly identical twin opens the read-only dialog with the reason, as Delete is blocked for it (v1.3.6 point 11), because the store finds such a task by its JSON and would change the first twin (classic changed the first one); (14, added by fix loop 1) a task with no color shows "Theme color" beside its color control until the user picks one, and any pick, even the purple the input shows, is written (the color input always shows a color, classic stored `#6d28d9` for every new task). Roadmap edits: §4.4 (Save as new), §4.8 (exceptions), the switch-over's Keys row | Built as told in v1.3.7 (`docs/progress/v1.3.7.md`, Decided); how it feels is the owner's to check at CP-2a. | Told, not asked | Yes, 2026-12-19 |
| v1.3.8's planning, fills told, not asked: (1) Clear completed asks nothing: the Data tab shows the count first and the toast offers Undo (classic asked); a completed task whose id another task shares (or an id-less exact twin) is left in place and the row says so, because Undo could not bring it back (classic cleared those); (2) Ctrl+S (⌘+S on a Mac) exports from anywhere, a text field or an open dialog included; Ctrl+Shift+S and AltGr+S are left to the browser; (3) an export that leaves something out (files whose bytes can't be read, saved themes, settings or tiles that can't be read) says so in a dialog after the download (classic named the files in an alert); (4) import shows its preview after the file is chosen, and Merge or Replace is chosen there (F3 picked the mode before the file); (5) the Undo of a Replace import and of a restore says that changes made since are discarded, and the "Before an import" and "Before a restore" backups are the way back; (6) notices sit under the toolbar, above the list, and saved themes, settings or tiles that can't be read show a notice from the load on, with Export raw data and Reset this group to defaults; (7) every backup kind is listed with its label ("Before the new version", "Before <version>", "Daily", "Before an import", "Before a restore", "Replaced by an older tab", "Latest automatic copy"), item counts load as the tab opens, and deleting the first backup warns that it is never made again; (8) the preview copy's 30 days start on the first load of the real new app that finds it (a date further away is brought back to 30 days), the Welcome dialog offers "Export it" and "Delete it now" as buttons in its text, deleting (there or in the Data tab) always asks first and warns that tasks added only in the preview are lost unless exported, the automatic deletion is silent, and a preview open in another tab postpones it; (9) persistent storage can be requested from the preview too (it changes no data and covers the whole site); (10) the Safari 7-day line always shows (no browser detection) and is in the new app's About; (11) the old-tab question offers Put back, Keep the other tab's list and Export, and Put back is not offered when the older tab wrote before this page opened; (12) "Include attachments in exports" sits in Data beside Export (F3 had Autosave in General); (13) a storage-full error points to Export (Ctrl+S) instead of the classic version; (14) an import file over 384 MiB is refused before it is read ("This file is too large to import"); (15) a retried import or restore after "your tasks changed meanwhile" saves a new safety backup each time, and the dialog says only the newest 3 are kept. Roadmap edits: §4.10 (After the switch-over), §8 CP-2a (step 7) | Built as told in v1.3.8 (`docs/progress/v1.3.8.md`, Decided); how it feels is the owner's to check at CP-2a. | Told, not asked | Yes, 2026-12-20 |
| v1.3.8's build, three points for CP-2a: (1) when a second tab answers the old-tab question with Keep, the first tab's question stays open until it is answered there too (F3b pins it; a second tab's Put back closes it); (2) on a phone an error toast can cover a dialog's Save button while it shows; (3) the first-load notice's backup rows read "Before an update", not "Before <version>" (N5 pins it) | **Answered 2026-12-20:** all three accepted as built. | Answered | Yes, 2026-12-20 |
| The switch-over's planning, fills told, not asked: (1) "Always open classic" is a switch in Settings > About under "Classic version"; it takes effect from the next visit (no jump at the click) and works even when the app is read-only; (2) a visit to `/?v2` always opens the new version, and the address keeps `?v2`, so a reload stays there; (3) in the classic version at `/v1/`, "Try the new version" is always in the header and again under the choice, which reads "When I open todo.polimorph.dev in this browser:" with "Open the new version" (the default) and "Stay on 1.1"; the link sets it back to "Open the new version"; (4) a missing or broken page under `/v1/` shows a short page, "The classic version isn't available right now", with "Open the new version"; (5) old bookmarks of `/next.html` lead to `/`, keeping their query; (6) `check-host --public` gains a 12th check, `switch-over` (the 308 and the `/v1/` page as delivered); (7) the preview's own code stays in the site, unused (no page opens it), until a later clean-up; (8) the loading fallback now says "If nothing happens, open the classic version". Roadmap edits: §7 Switch-over (503 and 500 for `/v1/`'s read errors, the link's `../?v2`, the `switch-over` check, `look.mjs` shoots `/v1/`) | To be built in v1.3.9 (`docs/progress/v1.3-switch-over.md`, Decided); the owner sees them at CP-2b. | Told, not asked | Yes, 2026-12-21 |
| v1.4.0's planning, fills told, not asked: (1) An event is over at its end time, else its start time, else the midnight that ends its date; an end time earlier than the start time means the next day; an undated event is never over, (2) once over, a dismissed event can no longer be restored, and un-completing an over event in the classic version leaves it in Past, (3) the type filter is remembered like the sort (a stored Events or Tasks opens the search bar at load, Close returns it to All types), (4) the text and type filters apply to all three sections, a section that can't hold the chosen type is hidden while the filter is on, counts count all items, and the sort orders Active only, (5) the Task | Event switch sits right under the title, switching keeps the other kind's fields hidden, and a completed task switched to an event becomes a dismissed event, (6) ＋ Event opens with today's date and no times; an event needs a date and an end time needs a start time, (7) an event card shows its date badge, not an icon, and the dialog has no Icon field for events, (8) "Clear past & dismissed events" is a second row of Settings › Data's Completed tasks section, asks nothing, offers Undo, and leaves events that share an id or whose files aren't in storage yet, (9) duplicating a past event makes an active copy with the same date, which goes straight to Past, (10) the search box's placeholder reads "Search tasks and events…" while its spoken name stays "Search tasks"; ⋯ › Filter… opens the type filter, (11) an event's date shows its year when it isn't this year, and events show no overdue or due-in text, (12) no keyboard shortcut for a new event; N stays New task, (13) the messages about one item say "item" instead of "task", and the list's spoken name is "Tasks and events". Roadmap edits: §5 (the Events bullet: an overnight end time; the search bullet: the text filter's scope) | To be built in v1.4.0 (`docs/progress/v1.4.0.md`, Open questions / decisions); the owner sees them at CP-3a. | Told, not asked | Yes, 2026-12-21 |
| CP-2b's deploy date: roadmap §4.4 and §8 wait until CP-1's deploy has been live 14 days (2026-12-27), so old classic 1.0 tabs are gone before the new app meets real data | **Decided by the owner, 2026-12-21:** deploy now ("I'm going to jump ahead these last six days, since I don't think anyone else is using this"); deployed and signed off the same day. The 14-day rule stays for later deploys that change storage. | Answered | Yes, 2026-12-21 |
| A tracked `.claude/settings.json` (allow and deny rules for subagents) | No file. Only if the owner asks. | Not yet | n/a |
| v1.1.3's review findings (20, and the queue area's 3) | All in v1.1.3's fix list, fixed in its fix loops (`docs/progress/v1.1.3.findings.md`). | n/a | Yes, 2026-12-09 |
| B31, B32 and D28 (the particle cap of 1,000,000), from v1.1.4's planning | Not overruled, 2026-12-09: "no vetoes from me. you may continue!" Planned in v1.1.4. | n/a | Yes, 2026-12-09 |
| B33 and B34, found in v1.1.3's fix loops (the 24 h hold misses Keep; three actions throw on fields of the wrong type) | Planned in v1.1.4, items 19 and 20 of its brief, with D29 (roadmap §10 with v1.1.4's first commit). | n/a | Yes: the problems 2026-12-10, the plan 2026-12-11 |
| B35, found in v1.1.3's Finalize (one stored file that can't be read makes Export leave every file out) | Planned in v1.1.4, item 21 of its brief (roadmap §4.13, §7 and §10 with its first commit). | n/a | Yes, 2026-12-11 |
| B36, found by the parent's audit of B21's blob work in v1.1.3's Finalize (a decode that passes its deadline goes on, and a later draw starts another of the same file) | Planned in v1.1.4, item 22 of its brief (roadmap §7 and §10 with its first commit). | n/a | Yes, 2026-12-11 |
| Three optional improvements from the same audit: one object URL per stored file across draws, kept while a card shows it (no fetch and decode of every shown image again on each change); no separate decode check before an image is shown, its own `<img>` error showing the placeholder instead (B21's rule changes; a lower memory peak with large photos); an export built from parts (a lower memory peak) | **Answered 2026-12-11: all three approved** ("Approve all 3"). Built in v1.1.4 as items 24 to 26 of its brief, with their tests (`docs/progress/v1.1.4.md`; roadmap §7 v1.1.4 names them): the one object URL per stored file (item 24), the image shown without a separate decode check (item 25: B21's "decodes first" rule changed, as the brief said), and the export built from parts (item 26). None moved to a later version. | Answered | Yes, 2026-12-11 |
| Two smaller notes from the same audit: `fileInfoCache` only grows within a page (one entry per file id drawn, dropped only after a failed read or a deadline; a reload clears it); `dataURLToBlob`'s percent-decoding path pushes bytes into a plain array one character at a time (heavy only for a large data URL that isn't base64) | Not planned. Built only if the owner asks (Standing instructions: improvements are approved first). | n/a (told, not asked: the audit rates them minor) | Yes, 2026-12-11 (the parent's reply to the approval) |
| v1.1.6's three deploy questions: (1) the address and port cloudflared reaches on the homelab; (2) where the data folder lives on the homelab; (3) whether the parent may build and start the image on the WSL dev machine as a smoke test (needs Docker access and the `node:24.22.3-trixie-slim` pull, about 80 MB). The style question was answered the same day: the deploy files follow the owner's getmusic Dockerfile and compose file | **Answered 2026-12-12:** (1) the default, `172.18.0.1:8385`, a literal in the compose file with a comment. (2) `/mnt/sata512/mp/data` on the homelab host, mounted at `/data` in the container (`MP_DATA_DIR` in `deploy/.env`). (3) The default: no, nothing is built or run in Docker on the dev machine. **2026-12-13:** the owner's answer to (1) was replaced by the Docker network `tunnel`: no published port, cloudflared reaches `http://mp:8080` (compose `networks`). **Later the same day** the tunnel network was replaced by a loopback port, `127.0.0.1:8385:8080`, because cloudflared runs on the host network (`network_mode: host`) and cannot resolve container names (a 502); the service URL is `http://127.0.0.1:8385`. | Answered | Yes, 2026-12-12 |
| CP-1, 2026-12-13: Cloudflare Web Analytics injects its beacon script into the site's HTML, and excluding one hostname is a paid feature | **Decided by the owner:** keep Web Analytics on for the zone and live with the console error ("we'll just have to live with the error in console ... stop testing it"). Classic's CSP blocks the script, so nothing loads and nothing is sent. `check-host --public` accepts exactly that tag, with a warning. | Answered | Yes, 2026-12-13 |
| v1.2.0's question 1: headings, quotes and lists in the new app's descriptions (classic makes `#`, `##`, `###`, `> ` and `- `/`* ` lines into headings, a quote and list items; the roadmap's Markdown for v2 had bold, italic, code, links and line breaks only) | **Answered 2026-12-14:** "Default, but please add inline code blocks (``) and lists (-). Keep in mind that unless you plan on converting the what's new and welcome dialogs to accept html, the same markdown parser will be reused there." Applied in v1.2.0's brief (items 7 and 10) and roadmap §7: the roadmap's kinds (code spans among them) plus list items for lines that start with `- ` only; `* `, `#` and `>` lines stay text. The project's own Markdown (ABOUT, What's new) goes through `marked` in the `mp-md` policy (roadmap §3), so `core/markdown.js` parses user text only. | Answered | Yes, 2026-12-14 |
| B37, found while planning v1.2.0 (classic shows a link's URL with its bidi, zero-width and C1 control characters as typed, so a right-to-left override can make `…/fdp.exe` read as `…/exe.pdf`): does classic get the one-line fix? | **Answered 2026-12-14:** "No, new app only (default)". The new app fixes it from v1.2.0 (its brief's item 9); roadmap §10 records B37 with "classic: not planned". | Answered | Yes, 2026-12-14 |
