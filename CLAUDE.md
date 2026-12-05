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
node server/mp-server.mjs --dev --port 8080     # or: npm run serve (--dev, port 8080 by default)
```

Then open <http://localhost:8080>. A server is required, not `file://`: `showReadme()` fetches `ABOUT.md`
and the version notes with absolute paths. `.claude/launch.json` defines this as the `site` preview.

- `mp-server` is Node with no dependencies. It serves **the folder that contains its own `server/` directory** (or
  `--root <dir>`) and prints its absolute root and port at start, so **to check a worktree, run that worktree's own
  `server/mp-server.mjs`**, never the main checkout's. `--port 0` picks a free port.
- `--dev` binds only to loopback (it refuses a non-loopback `HOST`), answers only requests whose `Host` header is
  `localhost`, `127.0.0.1` or `[::1]` with its own port, and turns on the dev-only features: the `X-MP-Root` header,
  `tests/harness/` and `/__dev/ref/<name>/` (`live1.0`, `cp1`, `cp2b`: a `git archive` copy of an older commit).
  Without `--dev` none of them exists. Nothing deploys this server before CP-1.
- Port 8080 is the owner's. Agents and tests use `--port 0` or `MP_PORT`, and never bind 8080, 8090 or 8191.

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
| `server/mp-server.mjs`, `server/lib/` | The dev-grade static server (safe paths, the `Host` check, dev-only features) and its libraries: `create-server.mjs`, `paths.mjs` (path resolution), `headers.mjs` (the header set; its CSP part is off until v1.1.1), `gitref.mjs` (`/__dev/ref/`), `addr.mjs`, `mime.mjs`. |
| `tests/` | `unit/` and `server/` (`node --test`), `e2e/classic/` and `e2e/infra/` (Playwright), `helpers/` (guard, seed, urls, paths, mpserver; see its README), `fixtures/` (`v1-*.json`), `global-setup.js`, `run-e2e.mjs`. |
| `package.json`, `playwright.config.js` | Dev tooling only (not served): the scripts below, and the one devDependency, `@playwright/test` 1.64.1. `package-lock.json` is committed. |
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
- The design reference for the new UI is **F3 · Rail** in `proposals/ui-proposals-r2.html` (roadmap §1). Presets use **solid buttons**, not gradients (U4, from v1.3.3); the purple→mint gradient stays in the classic look.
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
- Branches follow roadmap §2.1: one per sub-version, named `v<maj>.<min>.<sub>-<slug>` (e.g. `v1.1.0-test-harness`), in its own worktree
  under `.claude/worktrees/`. The progress file with the brief is its first commit; the parent's `--no-ff` merge is the only
  commit made directly on `main`. Each commit message ends with the agent's `Co-Authored-By` trailer.
- **Tags** (annotated, like `v1.0`) mark only the public releases that change the hosting or the app generation:
  `v1.1` (homelab), `v1.3` (the new app) and `v2.0`. A tag is set only after the owner signs off the checkpoint, on the
  signed-off merge commit. Other checkpoints go in `docs/progress/checkpoints.md`. Commit, never push. The owner pushes.
- Long agent runs: keep a progress note (e.g. `PROGRESS.md` on the branch, or the agent memory) updated and commit often, so an interrupted run can resume.

## Testing

Everything runs from the repository root with Node 24 and the pinned dev dependency (`node_modules` from `npm ci --offline`;
never `npm install` something new, never `npx playwright install`: Chromium 1248 is already installed). On Windows npm runs
scripts in `cmd.exe`, so the globs in `package.json` are quoted. `npm test` must pass from both Git Bash and PowerShell.

| Command | What it runs |
|---|---|
| `npm test` | unit, then server, then e2e |
| `npm run test:unit` | `node --test "tests/unit/**/*.test.js"`: the guard, the server libs, the specs grep. No browser, no server. |
| `npm run test:server` | `node --test "tests/server/**/*.test.js"`: real `mp-server` processes on free ports (traversal, query rule, `Host` check, dev-only features, global setup). |
| `npm run test:e2e` | Playwright, all projects, then the `@timing` pass on one worker (empty so far). Extra arguments go through. |
| `npx playwright test <files> --project=desktop --output=<dir>` | One spec in one project, without the timing pass. |
| `npm run stamp`, `npm run check:stamp` | Print "not yet (v1.3.1)" and exit 0 until the stamp tool exists. |

- **Projects.** `desktop` 1440, `tablet` 1024 and `mobile` 390x844 (touch) run every spec. `forcedark` (Chromium Force Dark) and
  `nowebgl` (`--disable-3d-apis`) run only the tests tagged `@forcedark` or `@nowebgl`. Tags are additive.
  Firefox and WebKit projects start in v1.1.1.
- **The characterization suite** (`tests/e2e/classic/`) pins what classic does today: `tasks-*` (list, order, persistence,
  unknown fields), `files-*` (icons, attachments, export and import, historical shapes, hostile input), `look-*` (themes,
  particles, About, the toggle). Behaviour that is a bug in roadmap §10 is a `test.fail()` whose title starts with its
  B-id (`bugs-*.spec.js`), so its fix turns it green (Playwright then demands removing `.fail()`). Anything odd that is
  not a numbered bug is pinned as it is, with a comment. A spec never changes app code.
- **The console guard** (`tests/helpers/guard.js`): call `guard()` at the top of a spec. A test fails on any console error,
  page error, or request to a host other than `cdn.jsdelivr.net`, `fonts.googleapis.com` and `fonts.gstatic.com` (allowed
  until v1.1.1). Only headless Chromium's GPU warning is allowed everywhere. Anything else is allowed **in the spec that needs it**,
  with its reason (the B-id): `guard({ allow: [{ match: /text/, reason: 'B5: ...' }] })`. An allowance silences only its match.
  Never edit `guard.js` to allow something; v1.1.5 owns that file.
- **Fixtures** (`tests/fixtures/v1-*.json`; `.gitignore` has `!tests/fixtures/**`) are data, never code, and can be hostile:
  classic data (legacy shapes, inline data, 300 tasks, shared files, corrupt `hw.tasks`), hostile input (HTML/SVG files,
  `__proto__`, themes), one export file per historical shape, and a near-quota `hw.tasks` (5.1 MB). Seed them with
  `seed(page, { local, files })` from `tests/helpers/seed.js`, then `page.goto(CLASSIC_URL)`.
- **Ports.** Each run uses `MP_PORT` or a free port the config picks, with `reuseExistingServer: false`, and a global setup
  checks that the server answers with this worktree's `X-MP-Root`. Specs use relative URLs. Several runs at once need their
  own `--output=<dir>`. Playwright uses at most half the cores: don't pass `--workers`. The parent runs at most 2 e2e suites
  at once across worktrees.
- **Entry URLs and paths.** `page.goto(CLASSIC_URL)` from `tests/helpers/urls.js` (add a query or hash with `withQuery` /
  `withHash`), never `page.goto('/')`; only `/__dev/` and `/tests/harness/` URLs may be written out. To read classic's files
  from disk use `classicPath()` from `tests/helpers/paths.js`, never `readFileSync('index.html')`.
  `tests/unit/specs-grep.test.js` fails on either, and the switch-over (v1.3) changes both files instead of every spec.
- **The mobile project.** Classic's page is about 880 px wide on the 390 px screen, and its title block covers the header
  buttons, so Playwright's pointer clicks are refused there. The specs click through a helper that dispatches the click event on
  mobile (`tap` or `press` in each spec group's support file). A real touch tap is untested here.
- The look and feel, real phones and real user data are checked by the owner at the checkpoints. When a change touches the UI,
  also check it by hand in a browser (add, edit, drag, export and import, themes, a reload, the console), with WebGL on and off.
- The test helpers' own guide, with examples: `tests/helpers/README.md`.
