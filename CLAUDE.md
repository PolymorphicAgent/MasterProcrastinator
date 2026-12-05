# CLAUDE.md

Guidance for Claude (and other agents) working in this repository.

## What this is

**Master Procrastinator**: a fully client-side task manager, live at <https://todo.polimorph.dev>.
Vanilla HTML/CSS/JS with **no build step and no package manager**. Tasks live in `localStorage`,
and file blobs (icons, attachments) live in IndexedDB. The owner built it in three weeks as a
college freshman and uses it every day, so **real user data is at stake**: never change storage
keys or data shapes without a migration.

## Running it

```powershell
py -m http.server 8080
```

Then open <http://localhost:8080>. A server is required, not `file://`: `showReadme()` fetches `ABOUT.md`
and the version notes with absolute paths. `.claude/launch.json` defines this as the `site` preview.

## Layout

| Path | Role |
|---|---|
| `index.html` | All markup: header, two list panels, the settings / item / readme `<dialog>`s, and the `#itemTemplate` card template. Loads three.js 0.149 and `marked` from jsDelivr. |
| `js/globals.js` | `VERSION`, the `els` DOM cache, the global `state` object, IndexedDB constants, the three.js scene/camera/renderer (try/catch for WebGL failure). |
| `js/utils.js` | Persistence (`saveLocal`, `loadLocal` + migration of inlined dataURLs into IndexedDB), `onPageLoad` (first-visit README, version-notes check, 20-minute `periodicTasks`), date formatting, `simpleMarkdown`, the IndexedDB helpers, and drag-and-drop. |
| `js/app.js` | `render()` / `renderItem()`, CRUD (`openEditor`, the submit handler, `deleteTask`, `duplicateTask`, `toggleComplete`), export, keyboard shortcuts, the theme toggle button, `initApp`. |
| `js/triggers.js` | Button/checkbox wiring, import, save on `beforeunload` / `visibilitychange`. |
| `js/themeSystem.js` | Preset + custom themes (CSS variables written inline on `<html>`), tiles, editor, theme import/export. |
| `js/particles.js` | The three.js particle background (mouse repulsion, click ripples, hue cycling). |
| `js/slider.js`, `js/shadowPicker.js` | Widgets in the settings theme editor. |
| `css/*.css` | One file per concern. `styles.css` holds the base variables and a legacy `[data-theme="light"]` block. |
| `ABOUT.md` | The in-app About page (first visit, Settings → About). `README.md` is for GitHub only. |
| `docs/decisions.md` | The owner's decisions for 2.0. Read before planning. |
| `docs/roadmap.md` | The plan to v2.0.0, one branch per sub-version. Agents follow its §2 (process) exactly; §4 is the storage contract between classic and the new app. |
| `docs/roadmap-review.md` | The Opus review rounds of the roadmap and how every finding was resolved. |
| `docs/progress/` | One progress file per sub-version (format in its README) and the checkpoint log `checkpoints.md`. Resume interrupted work from here (roadmap §2.5). |
| `version-readmes/<major>.<minor>.md` | "What's new" notes shown once after an upgrade. |
| `latest.json` | Intended as the remote "latest version" marker (not wired up yet). |
| `proposals/` | Design mockups (not part of the app). |

Script order matters: they are plain globals loaded in sequence from `index.html`
(`globals → utils → slider → particles → themeSystem → shadowPicker → triggers → app`).

## Data model

`localStorage` keys (all prefixed `hw.`, from the app's "homework" origins):

- `hw.tasks`: JSON array of `{ id, title, due ('YYYY-MM-DD' or ''), description, color, iconId|null, attachments: [{id,name,type}], completed, createdAt }`
- `hw.sort`, `hw.autosaveAttachments` ('1'/'0'), `hw.particles` ('1'/'0'), `hw.particlesCount`
- `hw.mp_custom_themes_v1`, `hw.mp_active_theme_v1`
- `noFirstVisit`, `lastLoadedVersion` (un-prefixed). Users from before 2026-01-14 have `noFirstVisit` but **no** `lastLoadedVersion`.

IndexedDB `masterProcrastinator` v1, store `files`: `{ id: 'f_…', blob, name, type }`.
Tasks reference blobs by id, and several tasks may share one (duplicates do).
Delete a blob only when no task still references it.

Export format: `{ version: 1, exportedAt, tasks }` with blobs inlined as dataURLs (`iconDataURL`, `attachments[].dataURL`).
**Keep import backward compatible with every export ever made.**

From 1.1 on, classic and the new app share this storage under roadmap §4 (read-modify-write for every shared key, the
`hw.tasksSeal`, deferred file deletion through `mp.pendingDeletes` and `mp.protectedFiles`, and legacy inline files
that are never dropped). Read §4 before changing any code that writes storage.

## Conventions

- No frameworks, bundlers or npm runtime dependencies in the shipped site. Dev-only tooling (e.g. Playwright tests) is fine if kept out of the served files.
- Keep the original **feel**: the typing + glitch title in Share Tech Mono, the particle background, translucent rounded panels, purple→mint gradient buttons. Refactors should look like the same app, grown up.
- Theme colors come from CSS variables (`--bg`, `--surface`, `--surface-2`, `--text`, `--muted`, `--primary`, `--primary-500`, `--accent`, `--ring`, `--border`, `--link`, `--card-shadow`). Never hard-code colors in new UI.
- Task text is user content: render it escaped or sanitized. Never feed raw strings to `innerHTML`.
- Bump `VERSION` in `js/globals.js` and add `version-readmes/<major>.<minor>.md` for each user-visible release.
- The app makes no network requests except the CDN scripts and fonts. Any feature that sends data (feedback, ntfy) must be opt-in and say so in the UI and the README.

## Known pitfalls

- `<form id="theme-editor">` is nested inside the settings `<form>`, so the HTML parser drops it and `getElementById('theme-editor')` is `null`. The theme editor's listeners never attach.
- `particles.js` calls `renderer.setSize` at top level, so the whole file throws when WebGL is unavailable (`renderer === null`).
- `state.autosaveAttachments` is saved and shown in settings but never read.
- Buttons inside `<form method="dialog">` without `type="button"` close the dialog.

## Git workflow

- Work on a branch (`feature/…`, `fix/…`, `chore/…`, `design/…`). Merge to `main` only after review and testing.
- Tag only major releases (`vX.Y`). Commit, never push. The owner pushes.
- Long agent runs: keep a progress note (e.g. `PROGRESS.md` on the branch, or the agent memory) updated and commit often, so an interrupted run can resume.

## Testing

There is no automated suite yet. Verify changes in a real browser through the local server:
add, edit, duplicate, delete, complete, drag between lists, attachments, export → import round trip,
theme switching, a reload (persistence), and the console (no errors). Test with WebGL disabled too.
