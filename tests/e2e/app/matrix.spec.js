// The screenshot matrix (v1.3.3, roadmap section 6; the brief's item 27; v1.3.4 adds the seventh scene, v1.3.5 the eighth and ninth, v1.3.6 replaces the
// ninth with four list scenes, v1.3.7 adds three dialog scenes, v1.3.8 four data scenes, v1.4.0 three event scenes, v1.4.1 two date scenes, v1.4.2 two move scenes, v1.4.3 three select scenes, v1.4.4 one tile scene, v1.5.0 two calendar scenes, v1.5.1 one more, v1.5.2 adds `move-date` and `cal-drag` and drops the harness page's `drag-cells`, v1.5.3 adds `rail` and `rail-week`, v1.6.0 adds `theme-editor` and `theme-effects`, v1.7.3 one data scene, `data-files`, v1.8.2 four reminder scenes, v1.9.0 `feedback` and `feedback-toast`, v1.9.1 `feedback-failed`, v2.0.0 `empty`, `update-prompt`, `read-only`, `old-tab` and `confirm`): every preset in fifty-two scenes, in the three Chromium projects, so the parent's look
// review in Finalize sees all ten presets at 1440, 1024 and 390 px (DoD 5). Ten tests per preset per project (300 runs, fifty-two PNGs per preset per project: 1560), tagged @matrix: `npm test` skips it,
// `npm run test:matrix` runs only it (tests/helpers/passes.js, tests/run-matrix.mjs).
//
// Each scene starts from a fresh seed with the preset as the active theme, goes to `/`, waits for the ready boot, the fonts, the end of every
// finite animation (reduced motion is emulated, so the title is typed in full and nothing loops) and the list's pictures, and writes
// `<outputDir>/matrix/<preset>-<scene>-<project>.png`. The test asserts only that each scene reached its state (the dialog or tab is shown, the preset
// is the page's theme) and the guard's cleanliness: the PNGs are what it is for. **The clock is fixed** (`page.clock.setFixedTime('2026-12-19T10:00')`, set
// before each scene's `goto`), so a due label such as "Today • due today" reads the same in every run, and
// every scene but the calendar's (`rail-week` among them) shows cards, whose pictures (`imagesSettled`) are in before
// the shot.
//
// The first test (`... in the shell and Settings scenes`) has twelve scenes: `shell` (seen keys, a fixture list: the cards), `settings-appearance`,
// `settings-particles` (v1.3.4: Appearance scrolled to Background particles), `theme-editor` and `theme-effects` (v1.6.0, below), `settings-about` (the notes and ABOUT loaded), `settings-feedback` (v2.0.0: the Feedback tab as it opens), `welcome` (a returning
// profile with no seen keys), `whatsnew` (`mp.welcomed` and `mp.lastSeenVersion` at `.9` of the noted minor before the stamp's: the stamp's own notes alone; v1.5.0 derives it) and `about` (an empty profile that holds only the active key); v2.0.0's `empty` and
// `update-prompt` are below.
//
// **The theme editor** (v1.6.0). `theme-editor` seeds its own themes key (`MATRIX_THEME`, a custom theme with fixed values and a shadow; the preset under test stays active), focuses that theme's tile by the
// keyboard, so its × shows at every width, and asserts the ×, the three color groups in view and both theme keys unchanged. `theme-effects` (the plain seed) is Appearance scrolled to Effects, with the sample card
// and the buttons, the themes key still absent. The editor is longer than the panel, so these two take a window 1500 px high and let the panel grow (`seedThemeScene`, `letPanelGrow`): they are not what a user sees
// on one screen. What changes by design in v1.6.0 and is for Finalize's look review: `settings-appearance` (the theme editor under the tiles, in place of the note) and `settings-particles` (the editor above it).
// The second (`... in the list scenes`) has six (the sixth, `feedback-toast`, is v1.9.0's, below): v1.3.6's `card-menu` (shared-files, a card's ⋯ open with its six swatches), v1.5.2's `move-date` (the same card, ⋯ › Move to date…, the date
// emptied and Move pressed: the error under the field), `search` (`v2-classic-edited`, the bar open with a query and "Due date, soonest first"), `completed` (the accordion open) and
// `drag-cards` (`v1-classic-shared-files` with `hw.sort` absent: a mouse drag of the second card held over the gap after the third, shot mid-drag, then Escape and the mouse up). v1.3.5's
// `drag-cells` on the harness page left in v1.5.2, for the calendar's `cal-drag` (the harness page stays for the engine's own specs).
// The third (`... in the dialog scenes`, v1.3.7; v1.4.4 adds `task-tiles`; v1.9.0 `feedback` and v1.9.1 `feedback-failed`, below, before `task-view`) has six, at `/`: `task-new` (＋ New, empty, Save pressed: the title's error under its field, the danger border and the "Theme color" caption), `task-edit` (`v1-classic-shared-files`, "Shares icon
// and attachment" with one removal staged: the struck row and its `removed on Save`), `task-tiles` (v1.4.4: ＋ New on `v1-classic-shared-files` with saved colors and icons and both defaults: the default color's tile and the default
// icon's tile pressed, **Use theme color** shown, the third icon's record missing, so its tile shows the placeholder, and the first icon tile focused by the keyboard, so its × shows) and, last because its failing puts are an init
// script of the page, `task-view` (`v1-classic-legacy-inline` under `fakes(page, { putFail: 'files' })`: Edit on the inline card opens the read-only `View task` with its reason).
//
// **The saved tiles** (v1.4.4) are seeded with `seedTiles` after each scene's own list: four colors (one of them a swatch) and pictures made here (`tilePng`), so no fixture changes. `task-new` has the tiles and a
// default **icon** only (its reach asserts the "Theme color" note, which a default color hides), `task-edit` the tiles with the item's own icon and color among them, `event-new` the color tiles (an event has no Icon
// field), `settings-general` the tiles, a default color and a default icon (merged into its `DATES_SETTINGS`), and `bulk-color` the colors, so its menu lists the six swatches and the three saved colors that are not one.
// What changes by design in v1.4.4 and is for Finalize's look review: every task and event dialog (the Color field takes a full row, with **+ Save current**; the Icon field has its own), `settings-general` (Default task color,
// Default icon, the note under them and the new shortcuts line) and `bulk-color` (the saved colors under the swatches).
//
// The fourth (`... in the data scenes`, v1.3.8; `data-files` v1.7.3; `read-only` and `old-tab` v2.0.0, below) has seven, at `/`, each seeded with fixed numbers and dates (a migrated profile, so the first load takes no backup
// of its own but the `shadow` copy, dated by the fixed clock): `data-top` (the same seed as `data-tab`, the panel as it opens: Storage with its meter, the persistent-storage
// row and the Safari line, Export with its switch, Import), `data-tab` (Settings › Data scrolled so that the Backups heading is at the panel's top: three backups seeded with `seedBackup`, a preview copy row from
// `seedPreviewDb` with its deletion date, the storage readout of `fakeStorage` with 12,345,678 of 1,000,000,000 bytes, not persistent, and the switch), `data-import` (the import
// dialog of `v2-export-v2.json` over the eight tasks of `v2-classic-edited`) and `data-notices` (the list of `v1-classic-legacy-inline` under `putFail: 'files'` with three notices at
// once: the inline one, the group notice of a malformed `mp.tiles` seeded raw, and the marker notice of a seeded `hw.tasksSealBroken` beside a `shadow` record). A notice that one
// deterministic seed can not reach beside those three is left out: the first-load, read-only, write-failed, `backup-failed` and old-tab notices (data-notices.spec.js and
// data-foreign.spec.js have them). v1.7.3's `data-files` is `data-tab`'s seed with files added that nothing uses, two of them in `mp.pendingDeletes`, and a recorded look two hours
// old, the panel scrolled to its end: both Stored files rows, the disabled Delete unused files with its date, and the preview copy row. `data-tab` and `data-files` wait for the two
// rows before they scroll, since they appear after the panel is built. What changes by design in v1.7.3 and is for Finalize's look review: `data-tab` (the Backups heading at the top
// of the panel, the Stored files section under the backups).
//
// The fifth (`... in the event scenes`, v1.4.0; `rail` v1.5.3, below) has four, three at `/` on `v2-events` (dated around the matrix's own clock, 2026-12-19 10:00): `event-cards` (the list with the Past & dismissed events section opened: the event
// cards, their badge, tag and ◷ or ⊘, the over, dismissed and undated ones), `event-new` (＋ Event, the title `Team sync`, the date cleared, Save pressed: the date's error under the date) and `event-filter` (a stored
// `mp.settings: { filterType: 'events' }`, so the search bar opens at load with the type select showing Events and nothing written, then the ⋯ menu opened with its `Filter… by type` item). The `completed` and
// `data-import` scenes seed `filterType: 'all'`, so a type another fixture stores can never change them.
//
// The sixth (`... in the dates scenes`, v1.4.1) has two, at `/` on `v2-task-dates` with `mp.settings: { showCreated: true }`, the matrix's clock: `task-dates` (the list with Completed opened and
// scrolled to the middle of the screen: the last Active cards with their `🔔 n` bells and the `created` lines above, the Completed cards with `completed Dec 2`, `completed (date unknown)` and last year's
// `completed Nov 30, 2025` under it) and `settings-general` (Settings › General: the "Show date created on cards" switch, on). Every other fixture that holds a completed task, a dated item with `reminders`
// or a timed task, every scene that seeds `mp.settings` with `showCreated: true` (`v2-classic-edited`, `v2-future` and `v2-future-values` store it) and the task dialog (its Due time row and Remind me
// field) change by design in v1.4.1: the Finalize look review starts from `event-cards`, `completed`, `task-new`, `task-edit`, `task-view`, `event-new` and `event-filter` (the list below says
// where each is seeded).
//
// The seventh (`... in the move scenes`, v1.4.2) has two, at `/` on a list built here (no fixture: `moveList()`), the matrix's clock: `swap-menu` (the picker of the Active event `Team standup`, opened by the bar's
// ⇄ at 1440 and 1024 px and, where ⇄ is `display: none` (the mobile project, 390 px), by ⋯ › Swap with…; the hints `#n` and `#n · event` shown, the legacy-inline item kept inline by
// `fakes(page, { putFail: 'files' })` as `task-view` does, its entry disabled with its reason, and the scene waits for that card's inline marker before it opens the picker) and `insert-line` (the line under
// the first card, focused by the keyboard: its pill shown, the focus ring on it). What changes by design in v1.4.2 and is for Finalize's look review: every list scene (the `lines` bottom room under each card; on
// mobile the always-shown lines), `card-menu` (three more items and a separator) and any scene with a blocked bar button (now dimmed).
//
// The eighth (`... in the select scenes`, v1.4.3; `confirm` v2.0.0, below) has four, at `/` on the move scenes' list (`moveList()`: five Active cards, the legacy-inline item among them, and a completed task), the matrix's clock: `select-mode` (☑ Select on, two
// tasks and the event `Team standup` selected, the bar with its count and note, no handles, checkboxes or card bars), `bulk-color` (the same selection, the bar's Set color ▾ menu open over it) and `bulk-skip` (under
// `fakes(page, { putFail: 'files' })` the inline item stays inline; it and two tasks are selected and Set color Blue is chosen: the toast `Color set for 2 items, 1 skipped: files not in storage yet` above the bar, the
// selection kept). The toast's 6 s timer runs in real time under `setFixedTime`, so the scene hovers the toast (`mouseenter` pauses the timer) and asserts it is still shown right after the shot (any later toast scene does
// the same: `holdsToast`). What changes by design in v1.4.3 and is for Finalize's look review: every scene that shows the toolbar (☑ Select joins it), `search` (it stores `toolbarSearch: true` in its own `mp.settings`, which replaces the
// fixture's, so 🔍 Search shows in the toolbar; no other scene seeds it on: `data-import` seeds `mp.settings` itself without it), `settings-general` (the second switch) and `event-filter` (the ⋯ menu has six items).
//
// The ninth (`... in the calendar scenes`, v1.5.0; `cal-week` v1.5.1; `cal-drag` v1.5.2; `rail-week` v1.5.3, below) has five, four at `/` on a list built here (`calendarList()`) with `mp.settings: { view: 'calendar' }`, the matrix's clock: `cal-month` (December 2026 as it opens,
// Nov 30 to Jan 3 since weeks start on Monday:
// event, finished and overdue chips, white, black, uncolored and other user colors, a full day of seven on Dec 21, the overdue and the undated note; at 390 px the dots and today's agenda) and `cal-day` (the mobile
// project, 390 px: Dec 21 picked by its day button, its dots, a white, a black and an uncolored one among them, and its agenda; 1440 and 1024 px: August 2026, Jul 27 to Sep 6, a month of six weeks, ‹ pressed four times, with an
// overdue chip focused by the keyboard, so the focus ring shows where the overdue outline was) and `cal-week` (v1.5.1; `calendarMode: 'week'`: this week, Dec 14 to 20, today's ring on Saturday; timed, all-day and
// finished rows, a completed task on Wed 16 and a timed event on Sun 20, a long title on Mon 14 (it reaches the grip at 390 px), three `free` days, both notes; one column at 960 px and narrower) and `cal-drag` (v1.5.2: the month, the
// `Concert` chip of Thu 24 held over Thu 17, and at 390 px over today, the picked day: the ghost and the marked day, then Escape). The first three are shots of the whole page (`fullPage`), so the notes under the grid or
// the week are in them; `cal-drag` is a shot of the screen, so nothing scrolls during it. What changes by design in v1.5.0 and is for Finalize's look review: every scene that shows the toolbar (List | Calendar stands after Active (n), and at 390 px the tools take a row of their own).
// In v1.5.1: every calendar scene (Month | Week in the head, weeks from Monday). In v1.5.2: every calendar scene (the hint under the notes; the ⋮⋮ grips at 390 px).
//
// **The rail** (v1.5.3) has two scenes, the last of the event scenes and the last of the calendar's, both at `/` on a list built here (`railList()`: events from
// Dec 19 to 26, among them a white, a black and an uncolored one, and tasks in the week of Dec 14 to 20): `rail` (the rail at 1440 px; below 1200 px the block above
// the list, opened; a shot of the whole page) and `rail-week` (the stored view `list`, the strip's Dec 20 pressed: the week with that day outlined beside today's; a
// shot of the screen, so on a phone it is what the press scrolls to). What changes by design in v1.5.3 and is for Finalize's look review: **every List shot** (from
// 1200 px the list stands left of the middle, with the rail beside it; below, the closed block is above the list, so the cards are lower) and every calendar shot
// at 1440 px (the calendar is as wide as the list and the rail). On a phone `drag-cards` scrolls its last card out of the engine's edge zone before the drag.
//
// The tenth (`... in the reminder scenes`, v1.8.2) has four, at `/`, each with `mockReminders` (reminders-support.js) on the context's route, its clock the matrix's, so
// nothing leaves the machine: `notify-locked` (Settings › Notifications on a browser that never unlocked: what is sent, the topic and the access key), `notify-on` (unlocked,
// the panel at its top: the status with the server's lines), `notify-paused` (paused, a key with two devices, the panel scrolled to its end: Include titles, the devices and
// Turn reminders off) and `notify-ask` (About's "Always open classic" pressed while reminders run: the question). Each waits for the load's send, the drawn status and the
// device rows before it scrolls. What changes by design in v1.8.2 and is for Finalize's look review: every task and event dialog (Remind me's hint), `about`, `settings-about`
// (the Privacy section and the Reminders section) and `whatsnew`.
//
// **Send feedback** (v1.9.0; `feedback-failed` v1.9.1) has three scenes: `feedback`, in the dialog scenes before `task-view` (the form from the footer, v2.0.0: in Settings' Feedback tab: a problem with steps and an email, the details ticked and the preview open, two errors
// dispatched as events with fixed stacks on the page's own address, so the log hears them, no page error is raised and their time is the fixed clock's; the form is
// taller than a screen, so the window is the theme scenes' 1500 px, the panel grows as theirs does and the preview is scrolled to its end), and `feedback-toast`, last of the list scenes (a failed
// check-off's error message with **Report this** over the list, held by a hover as `bulk-skip` is: `holdsToast`). What changes by design in v1.9.0 and is for Finalize's look review: every shot that shows the
// footer (Send feedback stands first in its hints), `settings-about` and `about` (the Send feedback button and ABOUT's paragraph), `whatsnew`, `event-filter` (the ⋯ menu has seven items) and every shot with an
// error message (`bulk-skip` is a plain message; an error one has Report this).
// The third (v1.9.1) is `feedback-failed`, after `feedback`: a problem sent and not delivered (the context's route answers 201 without an id, so the console
// stays clean): the reason's line and, v2.0.0, the three buttons at the form's end, no details, in the project's own window. What changes by design in v1.9.1 and is for Finalize's look
// review: `feedback` (**Send**, the primary button now, and the new hints), `about`, `settings-about` and `whatsnew` (the privacy promise and the words on Send).
// What changes by design in v2.0.0 and is for Finalize's look review: `feedback` and `feedback-failed` (the form in Settings, with no Close), `settings-about`
// (no Send feedback button), `about` and `settings-about` (ABOUT names the tab) and every shot of Settings (a sixth tab, Feedback).
//
// **The last five views** (v2.0.0), so that every view and dialog of the app has a scene. In the shell and Settings scenes, after `about`: `empty` (a sealed list
// with no item: the empty section's line) and `update-prompt` (the context answers `version.json` with another build, so the load's own check shows **A new
// version is available** over the list; the route ends with the scene). In the data scenes, before `data-notices`, whose failing puts are an init script:
// `read-only` (a stored `hw.tasks` that does not parse: the notice with its three buttons and the list's line, the key unchanged) and `old-tab`
// (`dialog.mp-foreign`, the question that can't be dismissed: after the load, every backup put fails and a second page of the context rewrites a title without the
// seal, as classic 1.0 does, so it runs at all three widths). In the select scenes, before `bulk-skip` for the same reason: `confirm` (the bulk Delete question
// over `select-mode`'s selection; nothing is deleted). The app's other questions are text and buttons in the same dialog, and `confirm` stands for them.
//
// The particle field (v1.3.4) is in every PNG, and the PNGs are stable: `Math.random` is a fixed-seed generator (mulberry32, seed 1; nothing else in
// `src/` calls it: `ids.js` uses `crypto`, and three.js's own uses only make uuids) that `createField` picks up since it reads it at call time, and every
// scene waits for the field's texture and one frame before the shot (under reduced motion, which is emulated, the field is a static frame, and the
// frame before the texture's `onLoad` would draw blank points with additive blending). The field's layout is the same in every PNG, so the look
// review compares presets and runs.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { seed, readLocal } from '../../helpers/seed.js';
import { REPO_ROOT } from '../../helpers/paths.js';
import { PRESET_THEME_IDS } from '../../../src/core/themeschema.js';
import { NOTES_MINORS, compareMinors, minorOf } from '../../../src/core/whatsnew.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { DATA_WORDS, backupWhen } from '../../../src/ui/data-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import { FEEDBACK_WORDS } from '../../../src/ui/dialog-feedback.js';
import { THEME_WORDS } from '../../../src/ui/settings/theme-model.js';
import { UPDATE_WORDS } from '../../../src/ui/update-prompt.js';
import { EDGE } from '../../../src/ui/pointer-drag.js';
import { fakes, legacy, PNG_DATA, setFake } from '../classic/inline-support.js';
import { plainOriginPage } from '../classic/store-support.js';
import { DEVICE, mockReminders, remindersState, seedReminders } from './reminders-support.js';
import { REMINDER_WORDS } from '../../../src/ui/reminders-model.js';
import { ALWAYS_CLASSIC_TEXT, CLASSIC_REMINDER_WORDS } from '../../../src/ui/settings/about.js';
import {
  bar, bulk, bulkDeleteDialog, bulkToast, colorTile, completedSummary, createdLines, createdSwitch, dragCard, fakeStorage, imagesSettled, insertButtonOf, openCardMenu, openData, openEdit, openSettingsDialog, particlesState, pastSummary, seedApp, seedBackup, seedKeys, seedList, seedPreviewDb,
  cellOf, chipOf, dayOf, dragChip, savedColors, savedIcons, seedTiles, selectCard, selectMode, stampOf, swapEntry, swapOf, taskDialog, themeState, tilesOf, useThemeColorButton, waitBooted,
  storedList, storeIdle,
  defaultColorGroup, defaultIconGroup, iconCross, iconTile, noneTile, rail, scrollToTop,
} from './support.js';

guard();

const ACTIVE = 'hw.mp_active_theme_v1';
const FEEDBACK_ROUTE = (url) => url.pathname === '/api/feedback';
const VERSION_ROUTE = (url) => url.pathname === '/version.json';
/** A well-formed `version.json` of a build that is not this one. */
const OTHER_BUILD = JSON.stringify({ version: '9.9.9', build: '0123456789abcdef' });
const THEMES = 'hw.mp_custom_themes_v1';
const NOW = new Date(2026, 11, 19, 10, 0, 0); // the fixed clock of every scene that runs the app

const dialogNamed = (page, name) => page.getByRole('dialog', { name, exact: true });

/** A 32 × 32 RGB PNG in base64, `paint(x, y)` giving each pixel: the saved icons' pictures, told apart in the look review. */
function tilePng(paint) {
  const size = 32;
  const rows = Buffer.alloc(size * (1 + size * 3)); // every row starts with its filter byte, 0 (none)
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) rows.set(paint(x, y), y * (1 + size * 3) + 1 + x * 3);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2], 8); // 8 bits a channel, RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

/** The saved tiles of the scenes (v1.4.4): four colors, the last a swatch (the menus list it once), and three icons with their records; `f_mxgone` has none. */
const TILE_COLORS = ['#0ea5e9', '#84cc16', '#6d28d9', '#60a5fa'];
const TILE_ICONS = ['f_mxring', 'f_mxbars', 'f_mxsplit'];
const RING = [[255, 255, 255], [220, 38, 38]];
const TILE_FILES = [
  { id: 'f_mxring', name: 'ring.png', type: 'image/png', base64: tilePng((x, y) => { const d = Math.hypot(x - 15.5, y - 15.5); return RING[d > 7 && d < 13 ? 1 : 0]; }) },
  { id: 'f_mxbars', name: 'bars.png', type: 'image/png', base64: tilePng((x) => (Math.floor(x / 8) % 2 === 0 ? [13, 148, 136] : [250, 204, 21])) },
  { id: 'f_mxsplit', name: 'split.png', type: 'image/png', base64: tilePng((x, y) => (x > y ? [30, 58, 138] : [251, 146, 60])) },
];
const seedSavedTiles = (page, extra = {}) => seedTiles(page, { colors: TILE_COLORS, icons: TILE_ICONS, files: TILE_FILES, ...extra });

/** The saved icon at place `n` shows its stored picture (a tile starts with the placeholder until its file is read). */
const tileDrawn = (scope, n, name) => expect(iconTile(scope, n, name).locator('img'), `the picture of ${name}`).toHaveAttribute('src', /^blob:/);

/** Every font loaded and every finite animation finished (an infinite one is stopped by reduced motion; one that is not is left alone). */
async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finite = document.getAnimations().filter((a) => a.effect !== null && a.effect.getComputedTiming().iterations !== Infinity);
    await Promise.allSettled(finite.map((a) => a.finished));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function openSettingsTab(page, tab) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = dialogNamed(page, 'Settings');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: tab, exact: true }).click();
  return dialog;
}

/** `.9` of the last minor with notes before the stamp's own: a profile that saw it gets the notes of the stamp's minor alone (v1.5.0, so a new minor's stamp keeps the scene). */
function seenBeforeThisMinor() {
  const current = minorOf(stampOf().version);
  return `${NOTES_MINORS.filter((m) => compareMinors(m, current) < 0).at(-1)}.9`;
}

/** The custom theme of `theme-editor` (v1.6.0): fixed values and a shadow, in classic's shape. The preset under test stays the active one. */
const MATRIX_THEME = {
  id: 'custom_matrix', name: 'Harbor', description: 'Custom theme', isPreset: false,
  vars: {
    '--bg': '#0a1a2a', '--text': '#e0f0ff', '--surface': '#12283d', '--surface-2': '#1a3a57', '--link': '#7cc4ff', '--muted': '#8fa8bf',
    '--primary': '#1e88e5', '--primary-500': '#42a5f5', '--accent': '#26c6da', '--ring': '#1e88e5', '--border': '#2c4a66',
  },
  particles: { h: 190, s: 0.8, l: 0.6, opacity: 0.4 },
  shadow: '2px 4px 14px #00000044',
};
const MATRIX_THEMES = JSON.stringify([MATRIX_THEME]);

/**
 * The theme editor is longer than the Settings panel (`min(520px, 70dvh)`), and a page shot can't show more of a dialog than it shows. So the two theme scenes take
 * a window `THEME_HEIGHT` high (the width is the project's, set before the page loads) and `letPanelGrow` gives the panel the dialog's `92dvh`; `finish` puts
 * the project's window back.
 */
const THEME_HEIGHT = 1500;
let projectSize = null;
async function seedThemeScene(page, local) {
  projectSize = page.viewportSize();
  await page.setViewportSize({ width: projectSize.width, height: THEME_HEIGHT });
  await seedApp(page, 'v1-classic-shared-files', { local });
}
const letPanelGrow = (dialog) => dialog.locator('.settings-wrap').evaluate((el) => { el.style.height = '100dvh'; });
const projectWindow = (page) => page.setViewportSize(projectSize);

/** The scenes: `seedIt(page, id)` seeds a fresh profile with `id` active, `reach(page, id)` brings the page to the scene and asserts it got there. */
const SCENES = [
  {
    name: 'shell',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      await expect(page.locator('#app')).toHaveAttribute('data-count', /^[1-9][0-9]*$/);
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    },
  },
  {
    name: 'settings-appearance',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page, id) => {
      const dialog = await openSettingsTab(page, 'Appearance');
      await expect(dialog.getByRole('tabpanel', { name: 'Appearance', exact: true })).toBeVisible();
      await expect(dialog.locator(`.theme-tile[data-theme-id="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
      await expect(dialog.locator('.theme-tile')).toHaveCount(PRESET_THEME_IDS.length);
    },
  },
  {
    name: 'settings-particles',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      const dialog = await openSettingsTab(page, 'Appearance');
      const section = dialog.locator('.particle-settings');
      await section.scrollIntoViewIfNeeded();
      await expect(section).toBeVisible();
      await expect(dialog.getByRole('switch', { name: 'Particles', exact: true })).toBeVisible();
    },
  },
  {
    // v1.6.0: the custom tile with its × (focused by the keyboard, so it shows at every width) and the color groups under it
    name: 'theme-editor',
    seedIt: (page, id) => seedThemeScene(page, { [ACTIVE]: id, [THEMES]: MATRIX_THEMES }),
    finish: projectWindow,
    reach: async (page, id) => {
      const dialog = await openSettingsTab(page, 'Appearance');
      await letPanelGrow(dialog);
      const tile = dialog.locator(`.theme-tile[data-theme-id="${MATRIX_THEME.id}"]`);
      await expect(tile).toHaveAttribute('aria-pressed', 'false');
      await expect(dialog.locator(`.theme-tile[data-theme-id="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
      await page.mouse.move(2, 2); // no tile is hovered
      await page.keyboard.press('Shift'); // the last input is the keyboard, so the focus ring (:focus-visible) shows
      await tile.focus();
      await expect(tile).toBeFocused();
      expect(await tile.evaluate((el) => el.matches(':focus-visible')), 'the tile was focused by the keyboard').toBe(true);
      // the tile at the top of the panel, with room for the × that sticks out of its corner
      await tile.evaluate((el) => {
        el.scrollIntoView({ block: 'start' });
        el.closest('.spanel').scrollBy(0, -16);
      });
      const cross = dialog.getByRole('button', { name: THEME_WORDS.remove(MATRIX_THEME.name), exact: true });
      await expect(cross).toBeVisible();
      await expect(cross).toBeInViewport({ ratio: 1 });
      for (const group of ['Surfaces', 'Text', 'Brand']) {
        await expect(dialog.getByRole('group', { name: group, exact: true }), `the ${group} group is in view`).toBeInViewport({ ratio: 1 });
      }
      expect(await readLocal(page, [THEMES, ACTIVE]), 'nothing was written').toEqual({ [THEMES]: MATRIX_THEMES, [ACTIVE]: id });
    },
  },
  {
    // v1.6.0: Effects, the sample card and the editor's buttons
    name: 'theme-effects',
    seedIt: (page, id) => seedThemeScene(page, { [ACTIVE]: id }),
    finish: projectWindow,
    reach: async (page, id) => {
      const dialog = await openSettingsTab(page, 'Appearance');
      await letPanelGrow(dialog);
      const effects = dialog.getByRole('group', { name: THEME_WORDS.effects, exact: true });
      await effects.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      for (const [what, shown] of [
        ['Effects', effects], ['the sample card', dialog.locator('.theme-editor .pv')],
        ['Save', dialog.getByRole('button', { name: THEME_WORDS.save, exact: true })],
        ['Export', dialog.getByRole('button', { name: THEME_WORDS.exportTheme, exact: true })],
      ]) await expect(shown, `${what} is in the shot`).toBeInViewport({ ratio: 1 });
      await page.mouse.move(2, 2);
      expect(await readLocal(page, [THEMES, ACTIVE]), 'nothing was written').toEqual({ [ACTIVE]: id });
    },
  },
  {
    name: 'settings-about',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      const dialog = await openSettingsTab(page, 'About');
      const panel = dialog.getByRole('tabpanel', { name: 'About', exact: true });
      await expect(panel.locator('.about-head')).toBeVisible();
      await expect(panel.locator('details.whatsnew')).toBeVisible(); // the notes are loaded
      await expect(panel.locator('.classic')).toBeVisible(); // there before the texts (v1.7.0)
      await expect(panel.locator('.md-doc')).toHaveCount(2); // the notes and ABOUT are both in
    },
  },
  {
    // v2.0.0: the Feedback tab as it opens, in the project's own window
    name: 'settings-feedback',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      const dialog = await openSettingsTab(page, 'Feedback');
      const panel = dialog.getByRole('tabpanel', { name: 'Feedback', exact: true });
      await expect(panel.getByRole('group', { name: 'Kind', exact: true })).toBeInViewport({ ratio: 1 });
      await expect(panel.getByRole('textbox', { name: 'What happened?', exact: true })).toBeInViewport({ ratio: 1 });
      await expect(panel.locator('.fb-actions').getByRole('button')).toHaveText(['Download', 'Copy report', 'Send']);
    },
  },
  {
    name: 'welcome',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { seen: false, local: { [ACTIVE]: id } }),
    reach: async (page) => {
      await expect(dialogNamed(page, 'Welcome to the new look')).toBeVisible();
    },
  },
  {
    name: 'whatsnew',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { seen: false, local: { [ACTIVE]: id, 'mp.welcomed': '1', 'mp.lastSeenVersion': seenBeforeThisMinor() } }), // one notes document: the stamp's minor
    reach: async (page) => {
      const dialog = dialogNamed(page, "What's new");
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.md-doc')).toHaveCount(1);
    },
  },
  {
    name: 'about',
    seedIt: (page, id) => seed(page, { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      const dialog = dialogNamed(page, 'About Master Procrastinator');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.md-doc')).toHaveCount(1);
    },
  },
  {
    // v2.0.0: no item at all
    name: 'empty',
    seedIt: (page, id) => seedList(page, [], { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      await expect(page.locator('#app')).toHaveAttribute('data-count', '0');
      await expect(page.locator('#list .card')).toHaveCount(0);
      await expect(page.locator('#list').getByText(WORDS.emptyActive, { exact: true })).toBeVisible();
      await expect(page.locator('#notices [data-notice]')).toHaveCount(0);
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    },
  },
  {
    // v2.0.0: the new-version prompt over the list, shown by the load's own check
    name: 'update-prompt',
    seedIt: async (page, id) => {
      await seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } });
      await page.route(VERSION_ROUTE, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: OTHER_BUILD }));
    },
    finish: (page) => page.unroute(VERSION_ROUTE),
    reach: async (page) => {
      const prompt = page.locator('#update-prompt');
      await expect(prompt.locator('.update-text')).toHaveText(UPDATE_WORDS.available);
      for (const name of [UPDATE_WORDS.reload, UPDATE_WORDS.later]) {
        await expect(prompt.getByRole('button', { name, exact: true }), `${name} is in the shot`).toBeInViewport({ ratio: 1 });
      }
      await expect(page.locator('#list .active-cards .card').first()).toBeVisible();
    },
  },
];

/**
 * The list scenes (v1.3.6), at `/` like the first seven: `seedIt`, `reach` and the optional `finish` (ends a held drag: Escape, then the mouse up).
 */
const LIST_SCENES = [
  {
    name: 'card-menu',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      const menu = await openCardMenu(page, 'Shares icon and attachment');
      await expect(menu.getByRole('menuitemradio')).toHaveCount(6);
      await expect(menu.getByRole('menuitem', { name: 'Delete', exact: true })).toBeVisible();
    },
  },
  {
    name: 'move-date',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      const title = 'Shares icon and attachment';
      const menu = await openCardMenu(page, title);
      await menu.getByRole('menuitem', { name: WORDS.menuMoveDate, exact: true }).click();
      const dialog = dialogNamed(page, WORDS.moveDateTitle(title));
      const field = dialog.getByLabel(WORDS.moveDateField, { exact: true });
      await expect(field).toBeFocused();
      await field.fill('');
      await dialog.getByRole('button', { name: WORDS.moveDateConfirm, exact: true }).click();
      await expect(dialog.getByRole('alert')).toHaveText(WORDS.moveDateNeeded);
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toBeFocused();
      await page.mouse.move(2, 2); // the click left the pointer on Move
    },
  },
  {
    name: 'search',
    seedIt: (page, id) => seedApp(page, 'v2-classic-edited', { local: { [ACTIVE]: id, 'mp.settings': JSON.stringify({ sort: 'dueAsc', toolbarSearch: true }) } }),
    reach: async (page) => {
      await expect(page.locator('#search-button')).toBeVisible(); // the toolbar's 🔍 Search (v1.4.3, item 8): the one scene that shows it
      await expect(page.locator('#search-bar')).toBeVisible(); // a stored sort opens the bar
      await expect(page.getByRole('combobox', { name: 'Sort', exact: true })).toHaveValue('dueAsc');
      await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('classic');
      expect(await page.locator('#list .active-cards .card').count()).toBeGreaterThan(0);
    },
  },
  {
    name: 'completed',
    seedIt: (page, id) => seedApp(page, 'v2-classic-edited', { local: { [ACTIVE]: id, 'mp.settings': JSON.stringify({ filterType: 'all' }) } }),
    reach: async (page) => {
      await expect(page.locator('#search-bar')).toBeHidden(); // a stored `all` is no choice: the bar stays closed
      await completedSummary(page).click();
      await expect(page.locator('#list details.b-acc:has(.completed-cards)')).toHaveAttribute('open', '');
      expect(await page.locator('#list .completed-cards .card').count()).toBeGreaterThan(0);
    },
  },
  {
    name: 'drag-cards',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }), // hw.sort is absent: manual order
    reach: async (page) => {
      expect(await page.locator('#list .active-cards .card .drag-handle').count(), 'at least three Active cards have a handle').toBeGreaterThanOrEqual(3);
      await page.evaluate(() => window.scrollTo(0, 0));
      // v1.5.3: on a phone the closed block above the list pushes the cards down. The drag ends just above the last card's bottom: in the engine's 64 px edge
      // zone the page would scroll under the held card, so that card is scrolled clear of the zone first
      await page.locator('#list .active-cards .card').last().evaluate((el, edge) => {
        const over = el.getBoundingClientRect().bottom - (window.innerHeight - edge);
        if (over > 0) window.scrollBy(0, Math.ceil(over));
      }, EDGE);
      const at = await page.evaluate(() => window.scrollY);
      await dragCard(page, 'Shares icon and attachment (copy)', null, { hold: true });
      await expect(page.locator('.drop-line')).toBeVisible();
      await expect(page.locator('.drag-ghost')).toHaveCount(1);
      expect(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(window.scrollY))))), 'the page did not scroll under the held card').toBe(at);
    },
    finish: async (page) => {
      await page.keyboard.press('Escape');
      await page.mouse.up();
    },
  },
  {
    // v1.9.0: an error message with Report this over the list (a check-off whose write fails), held by a hover: its 6 s run in real time
    name: 'feedback-toast',
    holdsToast: true,
    seedIt: async (page, id) => {
      await seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } });
      await fakes(page, { lsFail: ['hw.tasks'] });
    },
    reach: async (page) => {
      await page.locator('#list .active-cards .card').first().getByRole('checkbox').click();
      await expect(bulkToast(page).locator('.toast-text')).toHaveText(WORDS.full);
      await bulkToast(page).hover();
      await expect(bulkToast(page).getByRole('button', { name: 'Report this', exact: true })).toBeVisible();
    },
  },
];

/**
 * Two uncaught errors as events (no page error is raised), with stacks of the page's own address: the log notes them at the fixed clock's time. Returns nothing.
 */
const dispatchErrors = (page) => page.evaluate(() => {
  for (const [message, path] of [['item.nope is not a function', 'src/ui/list.js:12:34'], ["Cannot read properties of undefined (reading 'due')", 'src/ui/calendar/month.js:210:7']]) {
    const error = new TypeError(message);
    error.stack = `TypeError: ${message}\n    at draw (${location.origin}/${path})\n    at render (${location.origin}/src/main.js:40:3)`;
    window.dispatchEvent(new ErrorEvent('error', { error, message: `Uncaught TypeError: ${message}`, filename: `${location.origin}/${path.split(':')[0]}` }));
  }
});

/** The dialog's own pictures are in: every `<img>` of the open task dialog is `complete` and none has changed for five frames in a row. */
function dialogPicturesSettled(page) {
  return page.waitForFunction(() => {
    const imgs = [...document.querySelectorAll('dialog[open] img')];
    if (!imgs.every((i) => i.complete)) return false;
    const now = imgs.map((i) => i.getAttribute('src')).join('\n');
    if (window.__dlgSig !== now) {
      window.__dlgSig = now;
      window.__dlgStable = 0;
      return false;
    }
    window.__dlgStable = (window.__dlgStable ?? 0) + 1;
    return window.__dlgStable >= 5;
  }, null, { polling: 'raf', timeout: 30_000 });
}

/**
 * The dialog scenes (v1.3.7), at `/`: the task dialog open in its three modes. `reach` ends with the dialog shown and its pictures in; the list under
 * the dialog is settled by `appScene` as in every scene.
 */
const DIALOG_SCENES = [
  {
    name: 'task-new',
    seedIt: async (page, id) => {
      await seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } });
      await seedSavedTiles(page, { defaultIconId: 'f_mxbars' }); // no default color: the "Theme color" note stays
    },
    reach: async (page) => {
      await page.getByRole('button', { name: 'New task', exact: true }).click();
      const dialog = taskDialog(page);
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAccessibleName('New task');
      await expect(dialog.getByRole('textbox', { name: 'Title', exact: true })).toBeFocused();
      // Save with no title: the error sits under the field, which is marked (the look of fix1's U7-1), and the untouched color says it is the theme's
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(dialog.locator('.task-error:visible')).toBeVisible();
      await expect(dialog.getByRole('textbox', { name: 'Title', exact: true })).toHaveAttribute('aria-invalid', 'true');
      await expect(dialog.locator('.task-color-note')).toBeVisible();
      await expect(tilesOf(savedColors(dialog))).toHaveCount(4);
      await expect(savedColors(dialog).locator('[aria-pressed="true"]')).toHaveCount(0);
      await expect(dialog.locator('.task-icon-caption')).toHaveText(TILE_WORDS.defaultIconCaption);
      await expect(iconTile(dialog, 2, 'bars.png')).toHaveAttribute('aria-pressed', 'true');
      await tileDrawn(dialog, 1, 'ring.png');
      await tileDrawn(dialog, 2, 'bars.png');
      await tileDrawn(dialog, 3, 'split.png');
      await page.mouse.move(2, 2); // no tile is hovered
      await dialogPicturesSettled(page);
    },
  },
  {
    name: 'task-edit',
    seedIt: async (page, id) => {
      await seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } });
      await seedSavedTiles(page, { icons: ['f_sharedico', ...TILE_ICONS] }); // the item's own icon is a tile: it is the pressed one
    },
    reach: async (page) => {
      const dialog = await openEdit(page, 'Shares icon and attachment');
      await expect(dialog).toHaveAccessibleName('Edit task');
      await dialog.getByRole('button', { name: 'Remove solo.txt', exact: true }).click();
      await expect(dialog.locator('.task-files li.removing')).toHaveCount(1);
      await expect(dialog.locator('.task-files a.attachment-pill')).toHaveCount(2);
      await expect(colorTile(dialog, '#6d28d9')).toHaveAttribute('aria-pressed', 'true');
      await expect(tilesOf(savedIcons(dialog))).toHaveCount(4);
      await expect(iconTile(dialog, 1, 'dot.png')).toHaveAttribute('aria-pressed', 'true');
      await tileDrawn(dialog, 1, 'dot.png');
      await tileDrawn(dialog, 4, 'split.png');
      await page.mouse.move(2, 2); // no tile is hovered
      await dialogPicturesSettled(page);
    },
  },
  {
    name: 'task-tiles',
    seedIt: async (page, id) => {
      await seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } });
      await seedSavedTiles(page, { icons: ['f_mxring', 'f_mxbars', 'f_mxgone', 'f_mxsplit'], defaultColor: '#84cc16', defaultIconId: 'f_mxbars' });
    },
    reach: async (page) => {
      await page.getByRole('button', { name: 'New task', exact: true }).click();
      const dialog = taskDialog(page);
      await expect(dialog).toBeVisible();
      await page.mouse.move(2, 2); // no tile is hovered: only the focused one shows its × (on a touch screen every tile does)
      await expect(useThemeColorButton(dialog)).toBeVisible();
      await expect(colorTile(dialog, '#84cc16')).toHaveAttribute('aria-pressed', 'true');
      await expect(iconTile(dialog, 2, 'bars.png')).toHaveAttribute('aria-pressed', 'true');
      const missing = savedIcons(dialog).getByRole('button', { name: TILE_WORDS.iconTileGone(3), exact: true });
      await expect(missing).toBeVisible();
      await tileDrawn(dialog, 1, 'ring.png');
      await tileDrawn(dialog, 2, 'bars.png');
      await tileDrawn(dialog, 4, 'split.png');
      await dialogPicturesSettled(page);
      // both rows in the shot: the Color field at the top of the dialog's view
      await savedColors(dialog).evaluate((el) => el.closest('.field').scrollIntoView({ block: 'start' }));
      const focused = iconTile(dialog, 1, 'ring.png');
      await page.keyboard.press('Shift'); // the last input is the keyboard, so the focus ring (:focus-visible) shows
      await focused.focus();
      await expect(focused).toBeFocused();
      expect(await focused.evaluate((el) => el.matches(':focus-visible')), 'the tile was focused by the keyboard').toBe(true);
      await expect(iconCross(dialog, 1, 'ring.png')).toBeVisible();
      for (const [what, shown] of [['the pressed color', colorTile(dialog, '#84cc16')], ['Use theme color', useThemeColorButton(dialog)], ['the focused tile', focused], ['the missing icon', missing]]) {
        await expect(shown, `${what} is in the shot`).toBeInViewport({ ratio: 1 });
      }
    },
  },
  {
    // v1.9.0: the Send feedback form, filled in, with the technical details and the preview. The form is taller than a screen, so it takes the theme scenes'
    // tall window (the whole form in one shot), and the preview is scrolled to its end, where the details and the errors are
    name: 'feedback',
    seedIt: (page, id) => seedThemeScene(page, { [ACTIVE]: id }),
    finish: projectWindow,
    reach: async (page) => {
      await dispatchErrors(page);
      await page.locator('#feedback-button').click();
      const dialog = dialogNamed(page, 'Settings');
      await letPanelGrow(dialog);
      await dialog.getByRole('textbox', { name: 'What happened?', exact: true }).fill('The list jumps when I open a card.');
      await dialog.getByRole('textbox', { name: 'Steps to make it happen (optional)', exact: true }).fill('1. Open the list\n2. Press Edit on the second card');
      await dialog.getByRole('textbox', { name: 'Your email (optional, only to reply)', exact: true }).fill('me@example.test');
      await dialog.getByRole('checkbox', { name: 'Include technical details', exact: true }).check();
      const preview = dialog.getByRole('region', { name: 'The report', exact: true });
      await expect(preview).toContainText('Recent uncaught errors:\n1. 10:00:00 TypeError: item.nope is not a function');
      await expect(preview).toContainText('\n2. 10:00:00 TypeError: Cannot read properties of undefined');
      await preview.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      for (const [what, shown] of [['the kind', dialog.getByRole('group', { name: 'Kind', exact: true })], ['the preview', preview],
        ['Copy report', dialog.getByRole('button', { name: 'Copy report', exact: true })], ['Send', dialog.getByRole('button', { name: 'Send', exact: true })]]) {
        await expect(shown, `${what} is in the shot`).toBeInViewport({ ratio: 1 });
      }
      await page.mouse.move(2, 2); // no tile or button is hovered
    },
  },
  {
    // v1.9.1: a report that wasn't delivered: the reason's line and the buttons under it, no details. The route's answer is a 201 without an id (as for a report
    // that is dropped), so the browser logs no failed load
    name: 'feedback-failed',
    seedIt: async (page, id) => {
      await seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } });
      await page.route(FEEDBACK_ROUTE, (route) => route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }));
    },
    finish: (page) => page.unroute(FEEDBACK_ROUTE),
    reach: async (page) => {
      await page.locator('#feedback-button').click();
      const dialog = dialogNamed(page, 'Settings');
      await dialog.getByRole('textbox', { name: 'What happened?', exact: true }).fill('The list jumps when I open a card.');
      await dialog.getByRole('button', { name: 'Send', exact: true }).click();
      const line = dialog.getByRole('alert');
      await expect(line).toHaveText(FEEDBACK_WORDS.notSent.undelivered);
      await expect(dialog.getByRole('button', { name: 'Send', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
      await expect(line).toBeInViewport({ ratio: 1 });
      for (const name of ['Download', 'Copy report', 'Send']) {
        await expect(dialog.locator('.fb-actions').getByRole('button', { name, exact: true }), `${name} is in the shot`).toBeInViewport({ ratio: 1 });
      }
      await page.mouse.move(2, 2); // no button is hovered
    },
  },
  // last: its failing file puts are an init script of the page, so they would reach a later scene's seed
  {
    name: 'task-view',
    seedIt: async (page, id) => {
      await seedApp(page, 'v1-classic-legacy-inline', { local: { [ACTIVE]: id } });
      await fakes(page, { putFail: 'files' });
    },
    reach: async (page) => {
      const dialog = await openEdit(page, 'Inline icon and two attachments');
      await expect(dialog).toHaveAccessibleName('View task');
      await expect(dialog.locator('p.task-reason')).toBeVisible();
      await dialogPicturesSettled(page);
    },
  },
];

/** A migrated profile: the schema is 2 and this build is the last one that took a backup, so the first load takes none but the `shadow` copy. */
const migrated = () => ({ 'hw.schema': '2', 'mp.lastBackupBuild': stampOf().build, 'mp.lastBackupVersion': stampOf().version });
const DAY = 86400000;
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute, 0).getTime();

/**
 * The data scenes (v1.3.8), at `/`: Settings › Data, the import dialog and the notices. Every number and date is fixed (the header says how): backups are seeded
 * records with fixed dates, the storage readout is `fakeStorage`'s, the preview copy's deletion date is fixed, and the clock is the matrix's.
 */
const seedDataTab = async (page, id) => {
  const { list } = await seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id, ...migrated() } });
  await seedBackup(page, [
    { kind: 'pre2', createdAt: at(1, 9, 30), app: '1.3.0', tasks: list.slice(0, 1) },
    { kind: 'prerelease', createdAt: at(15, 14, 5), app: '1.3.6', tasks: list.slice(0, 2) },
    { kind: 'daily', createdAt: at(19, 8, 0), app: '1.3.6', tasks: list },
  ]);
  await seedPreviewDb(page, { kv: { 'hw.tasks': '[]', 'preview.copiedAt': String(NOW.getTime() - 3 * DAY), 'preview.deleteAfter': String(NOW.getTime() + 12 * DAY) } });
  await fakeStorage(page, { usage: 12_345_678, quota: 1_000_000_000, persisted: false });
};

/** The two rows of Settings › Data's Stored files, which are shown once `cleanupInfo()` has answered. */
const filesRows = (dialog) => [dialog.locator('[data-row="waiting"]'), dialog.locator('[data-row="unused"]')];

/** `data-files`' files (v1.7.3): three that nothing uses, which the recorded look names, and two that wait for deletion. None has an `addedAt` (classic's). */
const UNUSED_FILES = [['f_mxunused1', 812_000], ['f_mxunused2', 420_000], ['f_mxunused3', 33_000]];
const WAITING_FILES = [['f_mxwaiting1', 250_000], ['f_mxwaiting2', 4_000]];
const HOUR = 3_600_000;
const LOOKED_AT = NOW.getTime() - 2 * HOUR;

/** A `hw.tasks` cut off in the middle: the `read-only` scene's. */
const UNREADABLE = '[{"id":"t_trunc001","title":"cut off"';

const DATA_SCENES = [
  {
    // the panel's top, as it opens: Storage (the readout, the meter, the persistent-storage row, the Safari line), Export with its switch, Import (FX8-8)
    name: 'data-top',
    seedIt: seedDataTab,
    reach: async (page) => {
      const dialog = await openData(page, 'storage');
      await expect(dialog.locator('.meter')).toBeVisible();
      await expect(dialog).toContainText('Used on this device: 11.8 MB of 953.7 MB');
      await expect(dialog).toContainText('Persistent storage: not granted');
      await expect(dialog.getByRole('button', { name: 'Request', exact: true })).toBeVisible();
      await expect(dialog.getByRole('switch', { name: 'Include attachments in exports', exact: true })).toBeChecked();
      await expect(dialog.getByRole('button', { name: 'Import a file…', exact: true })).toBeVisible();
      expect(await dialog.locator('.spanel:has(.data-panel)').evaluate((el) => el.scrollTop), 'the shot starts at the panel\'s top').toBe(0);
    },
  },
  {
    name: 'data-tab',
    seedIt: seedDataTab,
    reach: async (page) => {
      const dialog = await openData(page, 'copy');
      await expect(dialog.locator('.backup-row')).toHaveCount(4); // the three seeded and the automatic copy
      await expect(dialog.locator('.copy-text')).toBeVisible();
      await expect(dialog.getByRole('switch', { name: 'Include attachments in exports', exact: true })).toBeChecked();
      await expect(dialog.locator('.meter')).toBeVisible();
      await expect(dialog).toContainText('Used on this device: 11.8 MB of 953.7 MB');
      await expect(dialog).toContainText('Persistent storage: not granted');
      // the backups' counts are in, and the panel is scrolled so that Backups and the copy row are in the shot
      await expect(dialog.locator('.backup-count')).toHaveText(['3 tasks', '3 tasks', '2 tasks', '1 task']); // newest first: the automatic copy, daily, prerelease, pre2
      for (const row of filesRows(dialog)) await expect(row).toBeVisible();
      await dialog.locator('#data-backups').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await expect(dialog.locator('.backup-row').first()).toBeInViewport({ ratio: 1 });
    },
  },
  {
    name: 'data-files',
    seedIt: async (page, id) => {
      await seedDataTab(page, id);
      await seed(page, {
        local: {
          'mp.pendingDeletes': WAITING_FILES.map(([file], i) => ({ id: file, notBefore: NOW.getTime() + (5 + 15 * i) * HOUR })),
          'mp.cleanupCandidates': { scannedAt: LOOKED_AT, bytes: UNUSED_FILES.reduce((sum, [, size]) => sum + size, 0), ids: UNUSED_FILES.map(([file]) => file) },
        },
        files: [...UNUSED_FILES, ...WAITING_FILES].map(([file, size]) => ({ id: file, name: `${file}.txt`, type: 'text/plain', text: 'x'.repeat(size) })),
        clear: false,
      });
    },
    reach: async (page) => {
      const dialog = await openData(page, 'files');
      const [waiting, unused] = filesRows(dialog);
      await expect(waiting).toHaveText(`Files waiting to be deleted: 2 (248 KB). The last of them goes after ${backupWhen(NOW.getTime() + 20 * HOUR)}, unless something uses them again.`);
      await expect(unused).toHaveText(`Unused files: 3 (1.2 MB), found ${backupWhen(LOOKED_AT)}. You can delete them after ${backupWhen(LOOKED_AT + 24 * HOUR)}.`);
      const remove = dialog.getByRole('button', { name: DATA_WORDS.deleteUnused, exact: true });
      await expect(remove).toHaveAttribute('aria-disabled', 'true');
      await expect(dialog.locator('.copy-text')).toBeVisible();
      await expect(dialog.locator('.backup-count')).toHaveText(['3 tasks', '3 tasks', '2 tasks', '1 task']);
      await dialog.locator('.spanel:has(.data-panel)').evaluate((el) => { el.scrollTop = el.scrollHeight; });
      for (const [what, shown] of [['the waiting row', waiting], ['the unused row', unused], ['Delete unused files', remove], ['the copy row', dialog.locator('.copy-text')]]) {
        await expect(shown, `${what} is in the shot`).toBeInViewport({ ratio: 1 });
      }
    },
  },
  {
    name: 'data-import',
    seedIt: (page, id) => seedApp(page, 'v2-classic-edited', { local: { [ACTIVE]: id, ...migrated(), 'mp.settings': JSON.stringify({ filterType: 'all' }) } }),
    reach: async (page) => {
      const dialog = await openData(page, 'import');
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), dialog.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
      await chooser.setFiles({ name: 'v2-export-v2.json', mimeType: 'application/json', buffer: fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'v2-export-v2.json')) });
      const imp = page.locator('dialog.mp-import');
      await expect(imp).toBeVisible();
      await expect(imp.getByRole('heading', { name: 'Import v2-export-v2.json', exact: true })).toBeVisible();
      await expect(imp.getByRole('button', { name: 'Merge', exact: true })).toBeVisible();
    },
  },
  {
    // v2.0.0: a stored list that does not parse
    name: 'read-only',
    seedIt: (page, id) => seedKeys(page, { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 }, [ACTIVE]: id, 'hw.tasks': UNREADABLE }),
    reach: async (page) => {
      const notice = page.locator('#notices [data-notice="read-only"]');
      await expect(notice.locator('.notice-text')).toHaveText("Your saved tasks can't be read, so nothing was changed. The list is read-only.");
      await expect(notice.getByRole('button')).toHaveText(['Export raw data', 'Restore a backup', 'Import and replace']);
      await expect(page.locator('#list').getByText(WORDS.unreadableList, { exact: true })).toBeVisible();
      await expect(page.locator('#list .card')).toHaveCount(0);
      expect((await readLocal(page, ['hw.tasks']))['hw.tasks'], 'nothing was written').toBe(UNREADABLE);
    },
  },
  {
    // v2.0.0: the old-tab question (data-foreign.spec.js' recipe, with a second page of the context in place of classic 1.0)
    name: 'old-tab',
    seedIt: async (page, id) => {
      await seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id, ...migrated() } });
      await fakes(page, {});
    },
    reach: async (page) => {
      await storeIdle(page); // the load's own safety copy is in: every one from here on fails
      await setFake(page, { putFail: 'backups' });
      const old = await plainOriginPage(page.context());
      await old.evaluate(() => { // the list, not its seal
        const list = JSON.parse(localStorage.getItem('hw.tasks'));
        list[0].title = 'Edited in an older tab';
        localStorage.setItem('hw.tasks', JSON.stringify(list));
      });
      await old.close();
      const ask = page.locator('dialog.mp-foreign');
      const heard = await ask.waitFor({ timeout: 3000 }).then(() => true, () => false);
      if (!heard) await page.evaluate(async () => (await (await import('/src/main.js')).boot).store.resync()); // no `storage` event: the page-shown check
      await expect(ask).toBeVisible();
      await expect(ask.getByRole('heading', { name: DATA_WORDS.foreignTitle, exact: true })).toBeFocused();
      await expect(ask).toContainText('no safety copy could be saved (storage is full)');
      await expect(ask.getByRole('button')).toHaveText([DATA_WORDS.foreignPutBack, DATA_WORDS.foreignKeep, DATA_WORDS.foreignExport]);
      await page.mouse.move(2, 2);
    },
  },
  {
    name: 'data-notices',
    seedIt: async (page, id) => {
      const { list } = await seedApp(page, 'v1-classic-legacy-inline', {
        local: { [ACTIVE]: id, ...migrated(), 'mp.tiles': '{"colors": ["#fff"', 'hw.tasksSealBroken': String(at(18, 16, 45)) },
      });
      await seedBackup(page, [{ kind: 'shadow', createdAt: at(18, 9, 10), app: '1.3.6', tasks: list.slice(0, 1) }]);
      await fakes(page, { putFail: 'files' });
    },
    reach: async (page) => {
      await expect(page.locator('#notices [data-notice]')).toHaveCount(3);
      await expect(page.locator('#notices [data-notice="inline"]')).toBeVisible();
      await expect(page.locator('#notices [data-notice="group:mp.tiles"]')).toBeVisible();
      await expect(page.locator('#notices [data-notice="marker"]')).toBeVisible();
    },
  },
];

/**
 * The event scenes (v1.4.0), at `/` on `v2-events`, the matrix's clock (Sat 2026-12-19 10:00): the cards with Past opened, the new-event dialog with its date error, and the
 * stored type filter with the ⋯ menu. At that moment Active holds eleven items, Completed two and Past four (events-list.spec.js has the table).
 */
const EVENT_FILTER = JSON.stringify({ filterType: 'events' });
const EVENT_SCENES = [
  {
    name: 'event-cards',
    seedIt: (page, id) => seedApp(page, 'v2-events', { local: { [ACTIVE]: id, 'mp.settings': JSON.stringify({ filterType: 'all' }) } }),
    reach: async (page) => {
      await expect(page.locator('#search-bar')).toBeHidden();
      await expect(page.locator('#list .active-cards .card.event').first()).toBeVisible();
      await pastSummary(page).click();
      await expect(page.locator('#list details.b-acc:has(.past-cards)')).toHaveAttribute('open', '');
      await expect(pastSummary(page)).toHaveText('Past & dismissed events (4)');
      await expect(page.locator('#list .past-cards .card')).toHaveCount(4);
      await expect(page.locator('#list .past-cards .card .evtag')).toHaveText(['Past event', 'Dismissed', 'Dismissed', 'Past event']);
      // the shot shows the end of the list: the closed Completed accordion, the Past & dismissed events header and the four past cards under the fixed header
      await completedSummary(page).evaluate((el) => {
        el.scrollIntoView({ block: 'start' });
        window.scrollBy(0, -110);
      });
      await page.mouse.move(2, 2); // the click on the summary left the pointer over a card, whose action bar would show in the shot
    },
  },
  {
    name: 'event-new',
    seedIt: async (page, id) => {
      await seedApp(page, 'v2-events', { local: { [ACTIVE]: id } });
      await seedSavedTiles(page);
    },
    reach: async (page) => {
      await page.getByRole('button', { name: 'New event', exact: true }).click();
      const dialog = taskDialog(page);
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAccessibleName('New event');
      await expect(dialog.getByRole('button', { name: 'Event', pressed: true })).toHaveCount(1);
      await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill('Team sync');
      const date = dialog.getByLabel('Date', { exact: true });
      await date.fill('');
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      // the error sits under the date, which is marked; the dialog stays open and nothing is written
      await expect(dialog.locator('.task-error:visible')).toHaveText('Events need a date.');
      await expect(date).toHaveAttribute('aria-invalid', 'true');
      await expect(tilesOf(savedColors(dialog))).toHaveCount(4);
      await expect(savedIcons(dialog), 'an event has no Icon field').toHaveCount(0);
      await page.mouse.move(2, 2); // no tile is hovered
      await dialogPicturesSettled(page);
    },
  },
  {
    name: 'event-filter',
    seedIt: (page, id) => seedApp(page, 'v2-events', { local: { [ACTIVE]: id, 'mp.settings': EVENT_FILTER } }),
    reach: async (page) => {
      // the stored type opens the bar at load, and the load wrote nothing: `mp.settings` is the seeded text
      await expect(page.locator('#search-bar')).toBeVisible();
      await expect(page.getByRole('combobox', { name: 'Filter by type', exact: true })).toHaveValue('events');
      expect((await readLocal(page, ['mp.settings']))['mp.settings']).toBe(EVENT_FILTER);
      await expect(page.locator('#list details.b-acc:has(.completed-cards)')).toBeHidden(); // Events hides Completed
      await page.getByRole('button', { name: 'More options', exact: true }).click();
      const menu = page.getByRole('menu');
      await expect(menu).toBeVisible();
      await expect(menu.getByRole('menuitem')).toHaveCount(7); // v1.4.3: Select items joins the five; v1.9.0: Send feedback
      await expect(menu.getByRole('menuitem', { name: /^Filter…/ })).toHaveText('Filter…by type');
    },
  },
  {
    // v1.5.3: the rail at 1440, the opened block above the list at 1024 and 390 px, on `railList()`
    name: 'rail',
    fullPage: true,
    seedIt: (page, id) => seedRail(page, id),
    reach: async (page) => {
      const body = await rail(page); // below 1200 px this opens the block
      const wide = page.viewportSize().width >= 1200;
      await expect(page.locator(wide ? 'aside.rail .rail-body' : 'details.rail-fold[open] .rail-body')).toHaveCount(1);
      await expect(page.locator(wide ? 'details.rail-fold' : 'aside.rail')).toBeHidden();
      // today and the seven days after it, in due order
      await expect(body.locator('button.up > b')).toHaveText(RAIL_EVENTS);
      for (const [title, color] of [['Black tie gala', '#000000'], ['Snow day', '#ffffff'], ['Team sync', '']]) {
        const row = body.locator('button.up').filter({ has: page.locator(`b:text-is("${title}")`) });
        await expect(row).toBeVisible();
        expect(await row.evaluate((el) => el.style.getPropertyValue('--c')), `the color of ${title}`).toBe(color);
      }
      await expect(body.locator('button.mwd')).toHaveCount(7);
      await expect(body.locator('button.mwd.today')).toHaveAttribute('data-date', '2026-12-19');
      await expect(body.locator('button.mwd.today .dot')).toHaveCount(4); // of today's five
      expect(await body.locator('button.mwd .dot.done').count(), 'a finished dot').toBeGreaterThan(0);
      await expect(body.locator('button.mwd').last()).toBeVisible();
      if (wide) expect(await page.locator('aside.rail').evaluate((el) => el.scrollHeight <= el.clientHeight), 'the whole rail is in the shot').toBe(true);
      await scrollToTop(page);
      await page.mouse.move(2, 2); // the press on the summary left the pointer on it
    },
  },
];

/**
 * The dates scenes (v1.4.1), at `/` on `v2-task-dates` (dated around the matrix's own clock, 2026-12-19 10:00) with `showCreated: true` stored, so the cards carry their `created` lines
 * and Settings › General shows the switch on. `filterType: 'all'` keeps a type another fixture stores out of the shot (the fixture stores none; the same belt as `completed`'s).
 */
const DATES_SETTINGS = JSON.stringify({ showCreated: true, filterType: 'all' });
const DATES_SCENES = [
  {
    name: 'task-dates',
    seedIt: (page, id) => seedApp(page, 'v2-task-dates', { local: { [ACTIVE]: id, 'mp.settings': DATES_SETTINGS } }),
    reach: async (page) => {
      await expect(page.locator('#list .active-cards .card')).toHaveCount(16);
      await expect(createdLines(page).first()).toHaveText(/^created /);
      await expect(page.locator('#list .active-cards .card .rembell')).toHaveCount(5); // Problem set 7, Gift wrapping, Flight check-in, Holiday dinner prep and Concert (the undated Someday errand has none)
      await completedSummary(page).click();
      await expect(page.locator('#list details.b-acc:has(.completed-cards)')).toHaveAttribute('open', '');
      await expect(page.locator('#list .completed-cards .card .metaline .completed')).toHaveText(['completed Dec 2', 'completed (date unknown)', 'completed Nov 30, 2025', 'completed Dec 17']);
      // the shot: the Completed header in the middle of the screen, the last Active cards (bells, created lines) above it and the completed lines under it
      await completedSummary(page).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.mouse.move(2, 2); // the click on the summary left the pointer over a card, whose action bar would show in the shot
    },
  },
  {
    name: 'settings-general',
    seedIt: async (page, id) => {
      await seedApp(page, 'v2-task-dates', { local: { [ACTIVE]: id, 'mp.settings': DATES_SETTINGS } });
      await seedSavedTiles(page, { defaultColor: '#84cc16', defaultIconId: 'f_mxbars' }); // merged into DATES_SETTINGS
    },
    reach: async (page) => {
      const dialog = await openSettingsDialog(page);
      await expect(dialog.getByRole('tab', { name: 'General', exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(createdSwitch(dialog)).toBeChecked();
      await expect(createdSwitch(dialog)).toBeVisible();
      await expect(colorTile(defaultColorGroup(dialog), '#84cc16')).toHaveAttribute('aria-pressed', 'true');
      await expect(useThemeColorButton(dialog)).toBeVisible();
      await expect(noneTile(defaultIconGroup(dialog))).toHaveAttribute('aria-pressed', 'false');
      await expect(iconTile(dialog, 2, 'bars.png')).toHaveAttribute('aria-pressed', 'true');
      await tileDrawn(dialog, 1, 'ring.png');
      await tileDrawn(dialog, 2, 'bars.png');
      await tileDrawn(dialog, 3, 'split.png');
      // the two defaults and the shortcuts line under them are in the shot (a phone scrolls the switches up for it)
      const shortcuts = dialog.locator('.hint-line').filter({ hasText: 'Shortcuts:' });
      await shortcuts.scrollIntoViewIfNeeded();
      await expect(shortcuts).toBeInViewport({ ratio: 1 });
      await page.mouse.move(2, 2); // no tile is hovered
      await dialogPicturesSettled(page);
    },
  },
];

/**
 * The move scenes (v1.4.2), at `/` on a list built here (the matrix's clock, Sat 2026-12-19 10:00): four tasks, the event `Team standup` (live: today 14:00 to 15:00), one legacy-inline item and a completed task.
 * The inline item stays inline under `putFail: 'files'` (the first load's file puts fail), as in `task-view`.
 */
const INLINE_TITLE = 'Inline icon and attachment';
const plain = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const moveList = () => [
  plain('t_report', 'Write the lab report', { due: '2026-12-21' }),
  plain('t_standup', 'Team standup', { kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '15:00', location: 'Room 204' }),
  plain('t_shop', 'Buy groceries', { due: '2026-12-20' }),
  legacy('t_inline', INLINE_TITLE, { icon: { dataURL: PNG_DATA, name: 'icon.png', type: 'image/png' }, atts: [{ name: 'notes.txt', text: 'inline notes' }] }),
  plain('t_trip', 'Plan the trip'),
  plain('t_done', 'Finished essay', { completed: true, completedAt: 1766000000000 }),
];
const MOVE_SETTINGS = JSON.stringify({ filterType: 'all' });
const MOVE_SCENES = [
  {
    name: 'swap-menu',
    seedIt: async (page, id) => {
      await seedList(page, moveList(), { local: { [ACTIVE]: id, 'mp.settings': MOVE_SETTINGS } });
      await fakes(page, { putFail: 'files' });
    },
    reach: async (page) => {
      await expect(page.locator('#list .active-cards .card')).toHaveCount(5);
      // the inline item's files did not move (the puts fail): its card says so, and the picker below lists it disabled
      await expect(page.locator('#list .active-cards .card').filter({ has: page.getByRole('heading', { name: INLINE_TITLE, exact: true }) }).locator('.inline-mark')).toBeVisible();
      const { picker } = await swapOf(page, 'Team standup'); // the bar's ⇄ where it is shown, ⋯ › Swap with… in the mobile project
      await expect(picker).toBeVisible();
      await expect(picker.getByRole('menuitem')).toHaveCount(4);
      await expect(swapEntry(picker, 'Write the lab report')).toHaveText(/#1$/);
      await expect(swapEntry(picker, 'Buy groceries')).toHaveText(/#3$/);
      await expect(swapEntry(picker, INLINE_TITLE)).toHaveAttribute('aria-disabled', 'true');
    },
  },
  {
    name: 'insert-line',
    seedIt: (page, id) => seedList(page, moveList(), { local: { [ACTIVE]: id, 'mp.settings': MOVE_SETTINGS } }),
    reach: async (page) => {
      await expect(page.locator('#list .active-cards .card')).toHaveCount(5);
      await page.mouse.move(2, 2); // no card is hovered: only the focused line shows its pill (on a touch screen every line does)
      const pill = insertButtonOf(page, 'Write the lab report');
      await page.keyboard.press('Shift'); // the last input is the keyboard, so the focus ring (:focus-visible) shows
      await pill.focus();
      await expect(pill).toBeFocused();
      expect(await pill.evaluate((el) => el.matches(':focus-visible')), 'the line was focused by the keyboard').toBe(true);
      await expect(pill).toBeVisible();
    },
  },
];

/**
 * The select scenes (v1.4.3), at `/` on the move scenes' list (`moveList()`: five Active cards, the legacy-inline item among them, and a completed task), the matrix's clock. `select-mode`: ☑ Select on, two tasks
 * (`Write the lab report`, `Buy groceries`) and the event `Team standup` selected, the bar with its count and note. `bulk-color`: the same selection with the bar's Set color ▾ menu open over it. `bulk-skip`: under
 * `fakes(page, { putFail: 'files' })` the legacy-inline item stays inline (the scene waits for its marker); it and the two tasks are selected and Set color Blue is chosen: the toast `Color set for 2 items, 1 skipped:
 * files not in storage yet` above the bar, the selection kept. The toast's 6 s timer runs in real time (`setFixedTime` leaves it running), so the scene hovers the toast (`mouseenter` pauses it) before the shot and
 * `holdsToast` makes the scene assert, right after the shot, that the toast is still there.
 */
const SELECT_PICK = ['Write the lab report', 'Buy groceries', 'Team standup'];
async function pickSelected(page, titles) {
  await selectMode(page, true);
  for (const title of titles) await selectCard(page, title);
  await expect(bar(page).count).toHaveText(WORDS.selectedCount(titles.length));
}
const SELECT_SCENES = [
  {
    name: 'select-mode',
    seedIt: (page, id) => seedList(page, moveList(), { local: { [ACTIVE]: id, 'mp.settings': MOVE_SETTINGS } }),
    reach: async (page) => {
      await expect(page.locator('#list .active-cards .card')).toHaveCount(5);
      await pickSelected(page, SELECT_PICK);
      await expect(bar(page).note).toBeVisible();
      await expect(page.locator('#list li.card.selected')).toHaveCount(3);
      for (const selector of ['.drag-handle', '.chk', '.acts']) { // no handle, completion checkbox or card bar is shown (they stay in the DOM, hidden)
        await expect.poll(() => page.locator(`#list .card ${selector}`).evaluateAll((els) => els.filter((el) => el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })).length), { message: `${selector} shown` }).toBe(0);
      }
      await page.mouse.move(2, 2); // the last click left the pointer over a card
    },
  },
  {
    name: 'bulk-color',
    seedIt: async (page, id) => {
      await seedList(page, moveList(), { local: { [ACTIVE]: id, 'mp.settings': MOVE_SETTINGS } });
      await seedTiles(page, { colors: TILE_COLORS });
    },
    reach: async (page) => {
      await expect(page.locator('#list .active-cards .card')).toHaveCount(5);
      await pickSelected(page, SELECT_PICK);
      await bar(page).color.click();
      const menu = page.getByRole('menu').filter({ has: page.getByRole('menuitemradio', { name: 'Blue', exact: true }) });
      await expect(menu).toBeVisible();
      await expect(menu.getByRole('menuitemradio')).toHaveCount(9); // the six swatches, then the three saved colors that are not one
      await expect(menu.getByRole('menuitemradio', { name: TILE_WORDS.menuColor('#0ea5e9'), exact: true })).toBeVisible();
      await expect(menu.getByRole('menuitemradio').last()).toBeInViewport({ ratio: 1 });
    },
  },
  {
    // v2.0.0: the bulk Delete question, over the selection of `select-mode`
    name: 'confirm',
    seedIt: (page, id) => seedList(page, moveList(), { local: { [ACTIVE]: id, 'mp.settings': MOVE_SETTINGS } }),
    reach: async (page) => {
      await expect(page.locator('#list .active-cards .card')).toHaveCount(5);
      await pickSelected(page, SELECT_PICK);
      await bar(page).remove.click();
      const ask = bulkDeleteDialog(page, SELECT_PICK.length);
      await expect(ask).toBeVisible();
      await expect(ask).toContainText(WORDS.bulkDeleteText(0));
      await expect(ask.getByRole('button', { name: WORDS.bulkDeleteCancel, exact: true })).toBeFocused();
      await expect(ask.getByRole('button', { name: WORDS.bulkDeleteConfirm, exact: true })).toBeVisible();
      await page.mouse.move(2, 2);
      expect(await storedList(page), 'nothing was deleted').toHaveLength(moveList().length);
    },
  },
  {
    name: 'bulk-skip',
    holdsToast: true,
    seedIt: async (page, id) => {
      await seedList(page, moveList(), { local: { [ACTIVE]: id, 'mp.settings': MOVE_SETTINGS } });
      await fakes(page, { putFail: 'files' });
    },
    reach: async (page) => {
      await expect(page.locator('#list .active-cards .card')).toHaveCount(5);
      // the inline item's files did not move (the puts fail): wait for its marker before the selection
      await expect(page.locator('#list .active-cards .card').filter({ has: page.getByRole('heading', { name: INLINE_TITLE, exact: true }) }).locator('.inline-mark')).toBeVisible();
      await pickSelected(page, ['Write the lab report', 'Buy groceries', INLINE_TITLE]);
      await bulk(page, 'color', 'Blue');
      await expect(bulkToast(page)).toHaveText('Color set for 2 items, 1 skipped: files not in storage yet' + 'Undo');
      await bulkToast(page).hover(); // the pointer inside the toast pauses its timer (`mouseenter`): it is still shown at the shot
      await expect(bar(page).count).toHaveText(WORDS.selectedCount(3)); // the selection is kept
    },
  },
];

/**
 * The calendar scenes (v1.5.0; the week v1.5.1), at `/` on a list built here with the stored view `calendar`, the matrix's clock (Sat 2026-12-19 10:00). December 2026 (Nov 30 to Jan 3, five weeks) has every chip state: events
 * (timed, all day, over, dismissed), completed and overdue tasks, a timed task overdue today, a full day of seven items on Dec 21 (white, black and uncolored among them), a day of each neighbouring month and two
 * undated items. August 2026 (Jul 27 to Sep 6, six weeks) has a few of its own; its open tasks are overdue, so they are in December's overdue note too. The week of Dec 14 to 20 (`cal-week`) shows every row state: overdue (Dec 14
 * and 19), completed (Dec 16), events that are live, all day or still to come (Dec 19 and 20), and three free days. The long title on Dec 14 runs up to the row's grip at 390 px (v1.5.2).
 */
const due = (id, title, date, extra = {}) => plain(id, title, { due: date, ...extra });
const event = (id, title, date, extra = {}) => due(id, title, date, { kind: 'event', ...extra });
const done = { completed: true, completedAt: 1766000000000 };
const calendarList = () => [
  due('t_books', 'Return library books', '2026-11-30', done),
  due('t_ticket', 'Pay the parking ticket', '2026-12-04', { color: '#f59e0b' }),
  event('t_group', 'Study group', '2026-12-09', { dueTime: '17:00', endTime: '18:30', color: '#16a34a' }),
  event('t_fair', 'Career fair', '2026-12-11', { color: '#db2777', ...done }),
  due('t_notebook', 'Hand in the lab notebook', '2026-12-14', { color: '#ffffff' }),
  due('t_essay', 'Rewrite the introduction of the comparative literature essay before the seminar', '2026-12-14'),
  due('t_water', 'Water the plants', '2026-12-16', { color: '#14b8a6', ...done }),
  due('t_form', 'Submit the form', '2026-12-19', { dueTime: '09:00', color: '#0ea5e9' }),
  event('t_sync', 'Team sync', '2026-12-19', { dueTime: '14:00', endTime: '16:00' }),
  event('t_library', 'Library day', '2026-12-19', { color: '#84cc16' }),
  event('t_hike', 'Morning hike', '2026-12-20', { dueTime: '08:00', endTime: '11:30', color: '#16a34a' }),
  due('t_registrar', 'Call the registrar about the spring schedule', '2026-12-21', { color: '' }),
  due('t_poster', 'Print the poster', '2026-12-21', { color: '#ffffff' }),
  due('t_ink', 'Black ink', '2026-12-21', { color: '#000000' }),
  due('t_stamps', 'Buy stamps', '2026-12-21', { color: '#84cc16', ...done }),
  event('t_bookfair', 'Book fair', '2026-12-21', { color: '#db2777' }),
  event('t_standup', 'Standup', '2026-12-21', { dueTime: '09:00', endTime: '09:15', color: '#0ea5e9' }),
  due('t_report', 'Write the lab report', '2026-12-21', { dueTime: '13:30' }),
  event('t_concert', 'Concert', '2026-12-24', { dueTime: '20:00', color: '#f97316' }),
  event('t_brunch', 'New Year brunch', '2027-01-01', { dueTime: '11:00', color: '#14b8a6' }),
  plain('t_juggle', 'Learn to juggle', { color: '#14b8a6' }),
  event('t_dinner', 'Dinner with Sam', '', { color: '#f97316' }),
  due('t_lease', 'Renew the lease', '2026-07-28', done),
  due('t_router', 'Return the router', '2026-08-03', { color: '#0ea5e9' }),
  event('t_orient', 'Orientation', '2026-08-12', { dueTime: '10:00', endTime: '12:00', color: '#16a34a' }),
  due('t_keys', 'Pick up the keys', '2026-08-12', { color: '#ffffff' }),
  due('t_desk', 'Build the desk', '2026-08-12', done),
  event('t_movein', 'Move-in day', '2026-08-20', { color: '#f97316' }),
  due('t_syllabus', 'Read the syllabus', '2026-09-02', { color: '#000000' }),
];
const seedCalendar = (page, id, settings = {}) => seedList(page, calendarList(), { local: { [ACTIVE]: id, 'mp.settings': JSON.stringify({ view: 'calendar', ...settings }) } });

/**
 * The rail's two scenes (v1.5.3): `rail` (the last of the event scenes) and `rail-week` (the last of the calendar's), the matrix's clock. Events from today to
 * Dec 26, the seventh day after it, in white, black, uncolored and other colors, with places and a long title; the week of Dec 14 to 20 holds tasks, five items on
 * today (four dots show) and finished ones (hollow dots).
 */
const railList = () => [
  due('t_abstract', 'Send the abstract', '2026-12-14', { color: '#f59e0b' }),
  due('t_water', 'Water the plants', '2026-12-15', { color: '#14b8a6', ...done }),
  due('t_poster', 'Print the poster', '2026-12-16', { color: '#ffffff' }),
  due('t_ink', 'Black ink', '2026-12-16', { color: '#000000' }),
  due('t_form', 'Submit the form', '2026-12-19', { color: '#ffffff', dueTime: '09:00' }),
  due('t_pens', 'Buy pens', '2026-12-19', { color: '#000000' }),
  due('t_desk', 'Tidy the desk', '2026-12-19', { color: '#84cc16', ...done }),
  due('t_ticket', 'Pay the parking ticket', '2026-12-19', { color: '#f59e0b' }),
  due('t_gifts', 'Wrap the gifts', '2026-12-20', { color: '#0ea5e9' }),
  event('t_sync', 'Team sync', '2026-12-19', { dueTime: '14:00', endTime: '16:00', color: '' }),
  event('t_hike', 'Morning hike', '2026-12-20', { dueTime: '08:00', endTime: '11:30', color: '#16a34a' }),
  event('t_gala', 'Black tie gala', '2026-12-21', { dueTime: '19:00', color: '#000000', location: 'City hall' }),
  event('t_snow', 'Snow day', '2026-12-22', { color: '#ffffff' }),
  event('t_seminar', 'Comparative literature seminar: the long discussion of the reading list', '2026-12-23', { dueTime: '10:00', endTime: '11:30', color: '#db2777', location: 'Room 204, Hall of Languages' }),
  event('t_sale', 'Winter sale', '2026-12-26', { color: '#f97316' }),
];
const RAIL_EVENTS = ['Team sync', 'Morning hike', 'Black tie gala', 'Snow day', 'Comparative literature seminar: the long discussion of the reading list', 'Winter sale'];
const seedRail = (page, id, settings = {}) => seedList(page, railList(), { local: { [ACTIVE]: id, 'mp.settings': JSON.stringify({ filterType: 'all', ...settings }) } });

const calendarChips = (page, selector) => page.locator(`#calendar td button.chip${selector}`);
const calendarTitle = (page) => page.locator('#calendar .cal-title');
const BUSY_DAY = '2026-12-21';

const CALENDAR_SCENES = [
  {
    name: 'cal-month',
    fullPage: true,
    seedIt: seedCalendar,
    reach: async (page) => {
      await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
      await expect(calendarTitle(page)).toHaveText('December 2026');
      for (const state of ['.ev', '.done', '.od']) expect(await calendarChips(page, state).count(), `a ${state} chip`).toBeGreaterThan(0);
      await expect(cellOf(page, BUSY_DAY).locator('button.chip')).toHaveCount(7);
      await expect(page.locator('#calendar .cal-note.overdue button.chip').first()).toBeVisible();
      await expect(page.locator('#calendar .cal-note.undated button.chip')).toHaveCount(2);
      // a phone lists today under the month
      await expect(page.locator('#calendar .day-agenda button.wev')).toHaveCount(page.viewportSize().width <= 640 ? 3 : 0);
    },
  },
  {
    name: 'cal-day',
    fullPage: true,
    seedIt: seedCalendar,
    reach: async (page) => {
      await expect(calendarTitle(page)).toHaveText('December 2026');
      if (page.viewportSize().width <= 640) {
        const day = cellOf(page, BUSY_DAY).locator('button.day');
        await day.click();
        await expect(day).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#calendar .day-agenda button.wev')).toHaveCount(7);
        for (const title of ['Print the poster', 'Black ink', 'Call the registrar about the spring schedule']) {
          await expect(chipOf(cellOf(page, BUSY_DAY), title), `the dot of ${title}`).toBeVisible();
        }
        await page.mouse.move(2, 2);
        return;
      }
      const back = page.locator('#calendar').getByRole('button', { name: CALENDAR_WORDS.prev, exact: true });
      for (let i = 0; i < 4; i += 1) await back.click();
      await expect(calendarTitle(page)).toHaveText('August 2026');
      await expect(page.locator('#calendar .cal-grid tbody tr')).toHaveCount(6);
      await page.mouse.move(2, 2); // the presses left the pointer on ‹
      const chip = chipOf(cellOf(page, '2026-08-03'), 'Return the router');
      await expect(chip).toHaveClass(/\bod\b/);
      await page.keyboard.press('Shift'); // the last input is the keyboard, so the focus ring (:focus-visible) shows
      await chip.focus();
      await expect(chip).toBeFocused();
      expect(await chip.evaluate((el) => el.matches(':focus-visible')), 'the chip was focused by the keyboard').toBe(true);
    },
  },
  {
    name: 'cal-week',
    fullPage: true,
    seedIt: (page, id) => seedCalendar(page, id, { calendarMode: 'week' }),
    reach: async (page) => {
      await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
      await expect(calendarTitle(page)).toHaveText('Dec 14 – Dec 20');
      const days = page.locator('#calendar li.wday');
      await expect(days).toHaveCount(7);
      await expect(days.first()).toHaveAttribute('data-date', '2026-12-14');
      await expect(dayOf(page, '2026-12-19')).toHaveClass('wday today');
      await expect(dayOf(page, '2026-12-19').locator('button.wev')).toHaveCount(3);
      for (const state of ['.ev', '.done', '.od']) expect(await page.locator(`#calendar li.wday button.wev${state}`).count(), `a ${state} row`).toBeGreaterThan(0);
      await expect(dayOf(page, '2026-12-15').locator('p.wnone')).toHaveText(CALENDAR_WORDS.free);
      await expect(chipOf(dayOf(page, '2026-12-16'), 'Water the plants')).toHaveClass(/\bdone\b/);
      await expect(chipOf(dayOf(page, '2026-12-20'), 'Morning hike')).toBeVisible();
      await expect(page.locator('#calendar .cal-note.overdue button.chip').first()).toBeVisible();
      await expect(page.locator('#calendar .cal-note.undated button.chip')).toHaveCount(2);
      // the rows' grips show only where the days stand under each other
      await expect(dayOf(page, '2026-12-14').locator('.cal-grip').first()).toBeVisible({ visible: page.viewportSize().width <= 960 });
    },
  },
  {
    name: 'cal-drag',
    seedIt: seedCalendar,
    reach: async (page) => {
      await expect(calendarTitle(page)).toHaveText('December 2026');
      // an empty day on the wider two; on a phone today, which is the picked day, where the drag's dashes must show
      const over = cellOf(page, page.viewportSize().width <= 640 ? '2026-12-19' : '2026-12-17');
      await dragChip(page, chipOf(cellOf(page, '2026-12-24'), 'Concert'), over, { hold: true });
      await expect(page.locator('.drag-ghost')).toHaveCount(1);
      await expect(over).toHaveAttribute('data-drop-target', '');
      await expect(page.locator('#calendar [data-drop-target]')).toHaveCount(1);
    },
    finish: async (page) => {
      await page.keyboard.press('Escape');
      await page.mouse.up();
    },
  },
  {
    // v1.5.3: a day of the strip pressed (tomorrow, the last stacked day on a phone), from the list: the week with that day outlined, beside today's mark. A shot
    // of the screen: what the press leaves in view.
    name: 'rail-week',
    seedIt: (page, id) => seedRail(page, id, { view: 'list' }),
    reach: async (page) => {
      await expect(page.locator('#app')).toHaveAttribute('data-view', 'list');
      const body = await rail(page);
      await body.locator('button.mwd[data-date="2026-12-20"]').click();
      await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
      await expect(calendarTitle(page)).toHaveText('Dec 14 – Dec 20');
      const day = dayOf(page, '2026-12-20');
      await expect(day).toHaveClass('wday hl');
      await expect(page.locator('#calendar li.wday.hl')).toHaveCount(1);
      await expect(day.locator('h4')).toBeFocused();
      await expect(day).toBeInViewport({ ratio: 1 });
      await expect(page.locator(page.viewportSize().width >= 1200 ? 'aside.rail' : 'details.rail-fold')).toBeHidden();
      await page.mouse.move(2, 2); // the press left the pointer where the button was
    },
  },
];

/**
 * The reminder scenes (v1.8.2), at `/`: Settings › Notifications locked, on (its top) and paused (two devices, its end), and About's question. Two items with lead
 * times (three reminders) after the matrix's clock; `server` is the scene's own mock.
 */
const remindList = () => [
  plain('t_remind_report', 'Write the lab report', { due: '2026-12-21', dueTime: '10:00', reminders: [60, 1440] }),
  plain('t_remind_standup', 'Team standup', { kind: 'event', due: '2026-12-22', dueTime: '14:00', reminders: [15] }),
];
let server = null;
const seedRemind = async (page, id, mode, devices = []) => {
  server = await mockReminders(page.context(), { now: NOW.getTime() });
  for (const [token, device] of devices) server.devices.set(token, device);
  await seedReminders(page, { mode, list: remindList(), settings: { defaults: [1440], allDayTime: '08:30' }, device: DEVICE, local: { [ACTIVE]: id } });
};
/** The load's send has landed and nothing is under way. */
const loadSent = async (page) => {
  await expect.poll(() => server.count('schedule')).toBe(1);
  await expect.poll(async () => (await remindersState(page)).running).toBe(false);
};
const notifications = async (page) => (await openSettingsTab(page, 'Notifications')).getByRole('tabpanel', { name: 'Notifications', exact: true });
const OTHER_DEVICE = ['o'.repeat(43), { id: '1111111111111111', created: NOW.getTime() - 40 * DAY, lastSync: NOW.getTime() - 2 * DAY }];

const REMINDER_SCENES = [
  {
    name: 'notify-locked',
    seedIt: (page, id) => seedRemind(page, id, 'locked'),
    reach: async (page) => {
      const panel = await notifications(page);
      await expect(panel.getByRole('button', { name: REMINDER_WORDS.unlock, exact: true })).toBeVisible();
      await expect(panel.getByRole('textbox', { name: REMINDER_WORDS.topicLabel, exact: true })).toHaveValue('');
      expect(server.calls).toEqual([]);
    },
  },
  {
    name: 'notify-on',
    seedIt: (page, id) => seedRemind(page, id, 'on'),
    reach: async (page) => {
      await loadSent(page);
      const panel = await notifications(page);
      await expect(panel.getByText(REMINDER_WORDS.on, { exact: true })).toBeVisible();
      await expect(panel.getByText(/^3 reminders on the server, last sent to it Dec 19, 2026, 10:00\sAM\.$/)).toBeVisible();
      await expect(panel.locator('.notify-device-row')).toHaveCount(1);
      await expect(panel.getByText(REMINDER_WORDS.on, { exact: true })).toBeInViewport({ ratio: 1 });
      expect(server.problems).toEqual([]);
    },
  },
  {
    name: 'notify-paused',
    seedIt: (page, id) => seedRemind(page, id, 'paused', [OTHER_DEVICE]),
    reach: async (page) => {
      await loadSent(page);
      const panel = await notifications(page);
      await expect(panel.getByText(REMINDER_WORDS.paused, { exact: true })).toBeVisible();
      await expect(panel.getByText(/^0 reminders on the server/)).toBeVisible();
      const rows = panel.locator('.notify-device-row');
      await expect(rows).toHaveCount(2);
      await panel.evaluate((el) => {
        for (let box = el; box !== null; box = box.parentElement) if (box.scrollHeight > box.clientHeight && ['auto', 'scroll'].includes(getComputedStyle(box).overflowY)) {
          box.scrollTop = box.scrollHeight;
          return;
        }
      });
      const off = panel.getByRole('button', { name: REMINDER_WORDS.turnOff, exact: true });
      await expect(off).toBeInViewport({ ratio: 1 });
      await expect(rows.last()).toBeInViewport({ ratio: 1 });
      await expect(panel.getByRole('switch', { name: REMINDER_WORDS.titlesLabel, exact: true })).toBeInViewport();
      await page.mouse.move(2, 2);
      expect(server.problems).toEqual([]);
    },
  },
  {
    name: 'notify-ask',
    seedIt: (page, id) => seedRemind(page, id, 'on'),
    reach: async (page) => {
      await loadSent(page);
      const dialog = await openSettingsTab(page, 'About');
      await expect(dialog.getByRole('tabpanel', { name: 'About', exact: true }).locator('.md-doc')).toHaveCount(2);
      await dialog.getByRole('switch', { name: ALWAYS_CLASSIC_TEXT, exact: true }).click();
      const question = dialogNamed(page, CLASSIC_REMINDER_WORDS.title);
      await expect(question).toBeVisible();
      await expect(question.getByRole('button', { name: CLASSIC_REMINDER_WORDS.cancel, exact: true })).toBeFocused();
      await expect(question.getByRole('button', { name: CLASSIC_REMINDER_WORDS.keep, exact: true })).toBeVisible();
      await page.mouse.move(2, 2);
      expect(server.problems).toEqual([]);
    },
  },
];

/** The field's first frame: its texture is loaded and a frame was drawn (a static one under reduced motion). */
async function fieldDrawn(page) {
  await expect.poll(async () => {
    const s = await particlesState(page);
    return s !== null && s.textured === true && s.frames >= 1;
  }, { message: 'the particle field drew a textured frame' }).toBe(true);
}

/** The page's reduced motion and the seeded generator of `Math.random` (mulberry32, seed 1): what every scene needs for a stable PNG. */
async function prepare(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    let a = 1; // mulberry32, seed 1
    Math.random = () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  });
}

const shotPath = (testInfo, id, scene) => path.join(testInfo.project.outputDir, 'matrix', `${id}-${scene.name}-${testInfo.project.name}.png`);

/** One scene of the app: a fresh seed, the fixed clock, the ready boot, the scene's state, the field's first frame, every picture in, the shot. */
async function appScene(page, testInfo, id, scene) {
  await scene.seedIt(page, id);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page), `${scene.name}: the page is ready`).toBe('ready');
  expect((await themeState(page)).id, `${scene.name}: the preset is the page's theme`).toBe(id);
  await scene.reach(page, id);
  await fieldDrawn(page);
  await imagesSettled(page);
  await settle(page);
  await page.screenshot({ path: shotPath(testInfo, id, scene), fullPage: scene.fullPage === true });
  if (scene.holdsToast) await expect(bulkToast(page), `${scene.name}: the toast is still shown right after the shot`).toBeVisible();
  if (scene.finish) await scene.finish(page);
}

for (const id of PRESET_THEME_IDS) {
  test(`the ${id} preset in the shell and Settings scenes @matrix`, async ({ page }, testInfo) => {
    // twelve scenes of one load each, by design: this is the matrix's budget, not a slow assertion
    test.setTimeout(270_000);
    await prepare(page);
    for (const scene of SCENES) await appScene(page, testInfo, id, scene);
  });

  test(`the ${id} preset in the list scenes @matrix`, async ({ page }, testInfo) => {
    // five scenes of one load each
    test.setTimeout(130_000);
    await prepare(page);
    for (const scene of LIST_SCENES) await appScene(page, testInfo, id, scene);
  });

  test(`the ${id} preset in the dialog scenes @matrix`, async ({ page }, testInfo) => {
    // six scenes of one load each (the New and Edit dialogs, the read-only one over the inline fixture under a failing file put, the tile rows, and the
    // feedback form filled in and not delivered)
    test.setTimeout(140_000);
    await prepare(page);
    for (const scene of DIALOG_SCENES) await appScene(page, testInfo, id, scene);
  });

  test(`the ${id} preset in the event scenes @matrix`, async ({ page }, testInfo) => {
    // four scenes of one load each (the cards with Past opened, the new-event dialog with its date error, the stored type filter with the ⋯ menu, the rail)
    test.setTimeout(150_000);
    await prepare(page);
    for (const scene of EVENT_SCENES) await appScene(page, testInfo, id, scene);
  });

  test(`the ${id} preset in the dates scenes @matrix`, async ({ page }, testInfo) => {
    // two scenes of one load each (the list with Completed opened, scrolled to its header; Settings › General with the created switch)
    test.setTimeout(110_000);
    await prepare(page);
    for (const scene of DATES_SCENES) await appScene(page, testInfo, id, scene);
  });

  test(`the ${id} preset in the move scenes @matrix`, async ({ page }, testInfo) => {
    // two scenes of one load each (the swap picker of an event, beside a card that stays inline; the insert line focused by the keyboard)
    test.setTimeout(110_000);
    await prepare(page);
    for (const scene of MOVE_SCENES) await appScene(page, testInfo, id, scene);
  });

  test(`the ${id} preset in the select scenes @matrix`, async ({ page }, testInfo) => {
    // four scenes of one load each (select mode with its bar; the Set color menu open over the bar; the bulk Delete question; the skip toast above the bar,
    // held by a hover)
    test.setTimeout(145_000);
    await prepare(page);
    for (const scene of SELECT_SCENES) await appScene(page, testInfo, id, scene);
  });

  test(`the ${id} preset in the data scenes @matrix`, async ({ page }, testInfo) => {
    // seven scenes of one load each (Settings › Data at its top, at its backups, at its end with the Stored files rows, the import dialog, the unreadable list,
    // the old-tab question, and the list with three notices)
    test.setTimeout(245_000);
    await prepare(page);
    for (const scene of DATA_SCENES) await appScene(page, testInfo, id, scene);
  });

  test(`the ${id} preset in the reminder scenes @matrix`, async ({ page }, testInfo) => {
    // four scenes of one load each (Notifications locked, on and paused, and About's question), each with its own mock server
    test.setTimeout(140_000);
    await prepare(page);
    for (const scene of REMINDER_SCENES) await appScene(page, testInfo, id, scene);
  });

  test(`the ${id} preset in the calendar scenes @matrix`, async ({ page }, testInfo) => {
    // five scenes of one load each (December as it opens; the picked busy day on a phone, August with a focused chip on the wider two; the week; a held drag;
    // the week a day of the rail opened)
    test.setTimeout(220_000);
    await prepare(page);
    for (const scene of CALENDAR_SCENES) await appScene(page, testInfo, id, scene);
  });
}
