# Decisions (v2.0.0 overhaul)

The owner's answers from the December 2026 kickoff. Agents: read this before planning or building anything for 2.0.

## Status

- **Waiting on the owner's review of the round-2 UI proposals** (`proposals/ui-proposals-r2.html`).
  Do not integrate any UI into the app, and do not start the roadmap, until the owner approves a design.

## Instructions to run after the UI is approved (not before)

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
