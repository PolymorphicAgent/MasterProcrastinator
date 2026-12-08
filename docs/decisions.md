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
