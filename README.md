# Master Procrastinator

A task manager that runs entirely in the browser. Tasks are kept in `localStorage`, and attachments and icons in IndexedDB, so nothing of yours leaves your device unless you turn on reminders or send feedback.

**Live:** <https://todo.polimorph.dev>

It's plain HTML, CSS and JavaScript, with no framework and no build step. The background is a three.js particle field that reacts to the mouse and to clicks.

## Features (v1)

- Tasks with a title, description (light Markdown), due date, accent color, icon and file attachments
- Drag-and-drop ordering, and dragging between the Active and Completed lists
- A progress bar showing how much is done
- Preset color themes, with a light/dark toggle
- Export and import of everything, attachments included, as a single JSON file
- Opens without a connection after one visit
- No accounts, no server, no tracking

The in-app About page (shown on a first visit and from Settings) is [`ABOUT.md`](ABOUT.md).

## Development

Needs Node 24 (`.nvmrc`; `package.json`'s `engines` says `>=24`). The app itself has no build step and no runtime dependencies. The one dev dependency, Playwright, is only for the tests.

```sh
npm ci
npm run serve
```

Then open <http://localhost:8080>. A server is needed because the About and version notes are fetched over HTTP, so opening `index.html` straight from disk won't work. `npm run serve` starts `server/mp-server.mjs` in dev mode (loopback only).

The app's service worker (`sw.js`) keeps a copy of the app, so after an edit a refresh shows the old code. Refresh, then press **Reload** when the new version is offered, or tick the browser's own "Bypass for network" (developer tools, the service workers panel) while you work. The dev server sends `sw.js`, `version.json` and `src/version.js` as a stamp of the files on disk would write them (it writes nothing), so every edit counts as a new version.

To use another port:

```sh
PORT=8081 npm run serve              # bash, zsh
$env:PORT=8081; npm run serve        # PowerShell
```

Tests, from the repository root:

```sh
npm run test:unit                    # no browser or server
npm run test:server                  # real server processes on free ports
MP_WORKERS=4 npm test                # unit, server and e2e; PowerShell: $env:MP_WORKERS=4; npm test
```

`MP_WORKERS` is the number of Playwright workers; never pass `--workers`. `npm run doctor` checks the machine (Node, git, the Playwright browsers, free RAM and the path length) and suggests a worker count. [`docs/agents/new-machine.md`](docs/agents/new-machine.md) is the setup for a fresh clone, step by step, and [`deploy/README.md`](deploy/README.md) is how the production image is built and checked.

Three commands are for Finalize only. `npm run stamp -- <X.Y.Z>` writes the version files of the new app (`src/version.js`, `version.json` and the list of files in `sw.js`) when one of them is not what the files give, `npm run check:stamp` checks that they match the files, and `npm run test:sw-prod` then installs the service worker from a production server in Chromium and opens the app offline. Never run `stamp` by hand on a working branch.

## Project layout

| Path | What it is |
|---|---|
| `index.html` | The new app's page (the site's root since the switch-over): the shell, in real mode, and the small boot script `src/boot/classic.js` that sends a browser that chose the classic version to `/v1/` |
| `ABOUT.md` | The new app's About text |
| `manifest.webmanifest` | The web app manifest: the name, the colors and the icons the site installs with |
| `img/` | The new app's images: the logo, the icons, the favicon |
| `vendor/` | The bundled libraries and fonts, with a manifest of their sources and checksums |
| `version-readmes/` | "What's new" notes shown once after an update |
| `v1/` | The classic app (1.1), served at `/v1/` with its own `index.html`, `js/` (`globals` → `store` → `untrusted` → `utils` → `slider` → `particles` → `themeSystem` → `shadowPicker` → `triggers` → `app`, loaded in that order as plain scripts; `store.js` is the storage layer, the one writer of the task list; `untrusted.js` renders descriptions and tells files apart by their bytes), `css/`, libraries, images and notes. It is the only copy of classic |
| `src/` | The new app's modules: `core/` (storage, data, files, backups, import and export), `net/` (the update check and the page's side of the service worker), `ui/`, `main.js`, `version.js` |
| `styles/` | The new app's stylesheets |
| `version.json` | The new app's version and build, written by `tools/stamp.mjs` |
| `sw.js` | The new app's service worker: it keeps one whole, checked build of the app's files, so the app opens without a connection. `tools/stamp.mjs` writes its list of files |
| `server/` | `mp-server.mjs`, the dependency-free static server for development and production, and its libraries |
| `tests/` | Unit, server and Playwright tests, their helpers and fixtures |
| `tools/` | Dev tools: `doctor`, `check-host`, `check-container`, `stamp` (the new app's version files) and `look` (the look check of a UI change) |
| `deploy/` | The Dockerfile, the compose file and the deploy guide for the production image |
| `proposals/` | Design mockups for 2.0 (not part of the app) |
| `docs/` | Planning: decisions, and the roadmap once the UI is approved |

[`CLAUDE.md`](CLAUDE.md) is the short guide; [`docs/codebase.md`](docs/codebase.md) has the detailed notes: the data model, storage keys, conventions and known pitfalls.

## Road to 2.0

Version 2.0.0 is a full overhaul that keeps the original look and feel. The plan so far, from [`docs/decisions.md`](docs/decisions.md):

- **New layout**: a single focused column, with a calendar (month and week views, drag to reschedule)
- **Tasks and events**: events have times, can be dismissed, and get their own section
- **Due times**, created and completed dates, and "overdue N days"
- **Multi-select** to complete, move, delete or recolor several tasks at once
- **Hover tools**: a "new task here" line between cards, move to top, swap
- **A finished theme system**: a working theme editor, solid-color presets, resistance to forced dark mode, reusable color and icon tiles
- **Reminders through ntfy**, sent by a self-hosted server and gated behind an access key
- **In-app feedback**, shared with the owner's other project, Folio
- **Versioning**: an update check, a reload prompt, "What's new" notes, and a setting to open the classic v1
- **Reliability**: persistent storage, offline support (installable), undo in place of confirm pop-ups, merge-on-import, and many bug fixes
- **Automated browser tests** (Playwright, dev-only)

## Privacy

Your tasks stay in this browser. The app checks this site for updates: when you open it, when you come back to it, and every 20 minutes. A check asks for one small file and sends nothing of yours. Your browser keeps a copy of the app's own files, so it opens without a connection, and downloads a new copy when there is a new version. Two features send something of yours, each only when you choose it:

- **Reminders,** while they are on: due times, titles only if you choose, and your ntfy topic. They are stored on the reminder server and delivered through ntfy.sh, where anyone who knows the topic can read them. Turning reminders off deletes this device's data from the reminder server.
- **Feedback,** when you press Send: exactly what its preview shows, and how many seconds the form was open, which is checked and not kept. A report is kept on the owner's server for up to a year (30 days once handled), and the owner's alert names only its kind.

Both see your network address, used only in memory to limit abuse and never stored. The site is served through Cloudflare, which carries this traffic. The server keeps no access logs.

The app bundles its libraries (three.js and `marked`) and its fonts in [`vendor/`](vendor/), so it makes no request to any other site. The site's host, Cloudflare, adds its Web Analytics script to the pages; the app's Content Security Policy blocks it, so it never loads and nothing is sent. Feedback is sent only when you press Send, and its preview shows what goes out.

## Bugs and ideas

Open an [issue](https://github.com/PolymorphicAgent/MasterProcrastinator/issues) tagged `bug` or `feature-request`.
