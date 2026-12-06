# Master Procrastinator

A task manager that runs entirely in the browser. Tasks are kept in `localStorage`, and attachments and icons in IndexedDB, so nothing leaves the user's device.

**Live:** <https://todo.polimorph.dev>

It's plain HTML, CSS and JavaScript, with no framework and no build step. The background is a three.js particle field that reacts to the mouse and to clicks.

## Features (v1)

- Tasks with a title, description (light Markdown), due date, accent color, icon and file attachments
- Drag-and-drop ordering, and dragging between the Active and Completed lists
- A progress bar showing how much is done
- Preset color themes, with a light/dark toggle
- Export and import of everything, attachments included, as a single JSON file
- No accounts, no server, no tracking

The in-app About page (shown on a first visit and from Settings) is [`ABOUT.md`](ABOUT.md).

## Running it locally

Clone the repository and serve its root with any static server. Opening `index.html` straight from disk won't work, because the About and version notes are fetched over HTTP.

```sh
py -m http.server 8080      # or: python3 -m http.server 8080
```

Then open <http://localhost:8080>. In VS Code, the Live Server extension works too.

## Project layout

| Path | What it is |
|---|---|
| `index.html` | All markup: header, lists, dialogs, task card template |
| `js/` | `globals` → `utils` → `slider` → `particles` → `themeSystem` → `shadowPicker` → `triggers` → `app`, loaded in that order as plain scripts |
| `css/` | One stylesheet per concern |
| `vendor/` | The bundled libraries and fonts, with a manifest of their sources and checksums |
| `version-readmes/` | "What's new" notes shown once after an update |
| `proposals/` | Design mockups for 2.0 (not part of the app) |
| `docs/` | Planning: decisions, and the roadmap once the UI is approved |

[`CLAUDE.md`](CLAUDE.md) has the detailed notes: the data model, storage keys, conventions and known pitfalls.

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

Out of the box the app sends nothing anywhere. Version 1.1 bundles its libraries (three.js and `marked`) and its fonts in [`vendor/`](vendor/), so it makes no request to any other site. The live site gets 1.1 when it is deployed there; until then it still serves 1.0, which loads those libraries from jsDelivr and the fonts from Google Fonts. Reminders and feedback in 2.0 are opt-in, and the app says what they send before anything goes out.

## Bugs and ideas

Open an [issue](https://github.com/PolymorphicAgent/MasterProcrastinator/issues) tagged `bug` or `feature-request`.
