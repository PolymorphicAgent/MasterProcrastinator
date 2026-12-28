# Master Procrastinator
A task manager that runs entirely in your browser. Your tasks and attachments are stored on this device, and nothing of yours is sent anywhere unless you turn on reminders or send feedback.

## The new version
This is the new version of Master Procrastinator, rebuilt around the same task list. The classic version stays at [/v1/](v1/). Both versions use the same tasks on this device: a change in one shows in the other.

To keep opening the classic version in this browser, turn on **Always open classic** in **Settings ⚙️ › About**; in the classic version, **Try the new version →** brings you back.

## Before you start
1. **Your data lives in this browser.** If you clear your browser data, or switch browsers or devices, your tasks and attachments are gone. Save a backup file with **Export all tasks** (**Ctrl+S**, or ⌘S): in **Settings ⚙️ › Data** or the ⋯ menu.
2. **Keep attachments small.** Attached files are copied into your browser's storage, and large ones can slow things down or fill up the space. For big files, put a link (Google Drive, OneDrive, …) in the task's description instead.

## Privacy
Your tasks stay in this browser. The app checks this site for updates: when you open it, when you come back to it, and every 20 minutes. A check asks for one small file and sends nothing of yours. Your browser keeps a copy of the app's own files, so it opens without a connection, and downloads a new copy when there is a new version. Two features send something of yours, each only when you choose it:

- **Reminders,** while they are on: due times, titles only if you choose, and your ntfy topic. They are stored on the reminder server and delivered through ntfy.sh, where anyone who knows the topic can read them. Turning reminders off deletes this device's data from the reminder server.
- **Feedback,** when you press Send: exactly what its preview shows, and how many seconds the form was open, which is checked and not kept. A report is kept on the owner's server for up to a year (30 days once handled), and the owner's alert names only its kind.

Both see your network address, used only in memory to limit abuse and never stored. The site is served through Cloudflare, which carries this traffic. The server keeps no access logs.

## Your tasks
- Complete, delete, duplicate and set the color of a task from its card (the checkbox or the ⋯ button); each shows a toast with Undo, and Ctrl+Z (⌘Z) undoes it too. Drag a card by its ⋮⋮ handle to reorder, or use **↑ Move to top**, **⇄ Swap with…** and the ⋯ menu; **＋ New task here** under a card adds a task right after it (all in Manual order, with Undo). **Move to date…**, in the ⋯ menu of an active card, gives it another date (with Undo), under any search or sort.
- **☑ Select** in the toolbar (or **Select items** in the ⋯ menu) selects several cards at once, with Shift+click for a range, so you can complete, move, color or delete them together, each with Undo; **Settings ⚙️ › General** can also put a 🔍 Search button in the toolbar.
- Save the colors and icons you use often with **+ Save current** in the task dialog, and set a default color and icon for new tasks in **Settings ⚙️ › General**.
- Search and sort are in the ⋯ menu of the toolbar; the sort is shared with the classic version until you change it here. Click an attachment to download it.
- A task whose files never moved into storage can only be deleted, after a question, until they have moved (one that also has no id can only be deleted in the classic version).
- A task that shares its id with another, or has no id and exactly matches another, can't be deleted here; delete it in the classic version.
- Add a task with **＋ New** or the **N** key, and change one with **Edit** on its card, which also says when the item was made (**Created Nov 28**, with the year if it isn't this year's). Enter in the title or Ctrl+Enter (⌘Enter) saves, and Esc closes. Icon and attachment changes wait for Save, and Saved and Added show a toast with Undo. A task with no color follows your theme: the dialog says "Theme color" until you pick one.
- A task another tab deleted while you were editing it can be saved as a new task, or discarded. A task that can't be changed here (one whose files are not in storage yet, one that shares its id with an earlier task, or one with no id that exactly matches another) opens read-only, with the reason.
- Files download, and a picture shows only for real images.
- A task can have a due time and **Remind me** lead times (1 day, 1 hour or your own): a task with a time is overdue from that minute, and in **Due date, soonest first** it comes before the date-only tasks of its day (in **latest first**, after them). Lead times are stored with the item; see **Reminders** below for sending them. The cards can show when a task was completed and, with **Show date created** (the ⋯ menu or **Settings ⚙️ › General**), when it was created. The classic version ignores times and lead times but keeps them.

## Events
- Add an event with **＋ Event** in the toolbar, or with the **Task | Event** switch in the dialog. An event has a date (required), an optional start and end time and a location; an end time earlier than the start is the next day. An event card shows its date as a badge and an **Event** tag, and has no checkbox.
- **✕ Dismiss** takes an event off your list before it happens, with Undo; **↺ Restore** brings it back until it is over. An event is over at its end time (with no end time, at its start; with neither, at the end of its date). Dismissed and over events move to **Past & dismissed events**, below Completed, and **Clear past & dismissed events** in **Settings ⚙️ › Data** removes them, with Undo.
- The type filter (All types, Tasks, Events) is in the search bar and in the ⋯ menu's **Filter…**. Search also matches an event's location. Events are never counted in "x / y done".

## Calendar
- **List | Calendar**, after "Active" in the toolbar, shows every dated task and event on its day. **Month | Week** picks a month with colored chips, or a week with a row for each item; both start their weeks on Monday. A chip or a row opens its item. ‹ **Today** › move by a month or a week. Below are the items with no date and, in the current month or week, the overdue tasks.
- Drag an item to another day to change its date: its time stays, and the message has Undo. On a narrow page a finger drags a row by its **⋮⋮**; **Move to date…** on a card and the item's own dialog change the date without a drag.
- The calendar shows every item, whatever the search, type filter or sort say. On a phone the month's chips are dots, and tapping a day lists it under the month; on a narrow page the week's days stand under each other. The page remembers List or Calendar, and Month or Week.
- Beside the list (from 1200 pixels wide), or in **Upcoming events & this week** above it, are the events of today and the next 7 days, and this week, Monday to Sunday. An event opens from there, and a day opens its week in the calendar.
- A day pressed there is outlined in the week. The search, type filter and sort don't change what is listed.

## Reminders
- Reminders arrive through the ntfy app and need an access key from whoever runs this site. In **Settings ⚙️ › Notifications**, enter an **ntfy topic** (or press **Generate**) and the **Access key**, then press **Unlock**. Subscribe to the same topic in the ntfy app. Anyone who knows the topic can read your reminders.
- The lead times of each task and event (**Remind me**) are sent to the server. The tab also has default lead times for new items, the **All-day reminder time**, used for items without a time, and **Include titles**, which is off after every unlock. **Send test notification** checks the topic, and **Save topic** changes it.
- **Pause** stops the reminders until you press **Resume**. Turning on **Always open classic** asks whether to pause them first.
- **Turn reminders off** deletes this device's data from the server. To turn them on again you need your access key. Each browser is its own device with its own tasks, so two devices with the same tasks and topic give each reminder twice.
- Reminders update only while this version is open. If you close the tab within a few seconds of a change (up to half a minute after many changes in a row), or while it is being sent, the server keeps the old schedule until your next visit.
- Turn reminders off before you clear this browser's data: the server can't know you did, and goes on until it forgets this device, 30 days after the app last reached it or a day after your last reminder, whichever is later. **Forget** on another device with the same key stops it at once.
- If you turn them off while you're offline, open this version once more when you're connected: the data is deleted then.

## Your data
- **Settings ⚙️ › Data** exports and imports your tasks (an import shows a preview first, then Merge or Replace, with Undo), clears completed tasks, and lists the backups the app keeps, which you can restore, export or delete. Notices under the toolbar say when something needs you.
- Its **Stored files** section shows the files that wait to be deleted. **Find unused files** finds what older versions left behind; a day later **Delete unused files** asks, and those still unused go 24 hours after that, for good.
- It also shows how much space this site uses and can ask your browser to keep it. Safari may delete this site's data after 7 days without a visit unless the app is installed to the Home Screen. On an iPhone or iPad, install it or export regularly. An app installed from Safari starts empty: export your tasks first, then import them in it.

## Updates
- When a new version is ready, **A new version is available** appears at the bottom of the page. **✕** (Later) hides the message for 4 hours.
- **Reload** brings the new version to every open tab of the site. Each tab first finishes its own saves, imports, restores and exports, and lets an Undo or error message go. A tab with an open dialog says **Update ready — reloads when you close this**, and reloads when you close it.
- Refreshing the page no longer brings the new version: press Reload, or close every tab of the site and open it again.
- If the new version can't be downloaded whole, the old one stays, and **Reload** says so.
- After one visit, the app opens without a connection. An installed app too: open it once while connected. The classic version needs a connection.
- **Settings ⚙️ › About** shows the version, the build and the last check for updates, and has **Reload** when a new version is ready.

## Themes
- Pick a theme in **Settings ⚙️ › Appearance**: the ten presets, and your own custom themes, made here or in the classic version.
- **🌗** switches between the last light theme and the last dark theme you used.
- If your browser forces dark colors on the page (Chrome's **Auto Dark Mode**, for example), light themes can't show: the page wears your last dark theme until that stops, **🌗** changes nothing meanwhile, and **Settings ⚙️ › Appearance** says so.
- The **Theme editor** under the themes changes the colors, the particle color and opacity, and the shadow of the theme you picked, and shows every change on the whole page. Only **Save as custom theme** keeps it: **Reset**, or closing Settings, takes it back.
- **×** on a custom theme (or the **Delete** key) removes it, with Undo. **Export theme** saves a theme as a file, and **Import theme…** adds one.
- A theme saved here works in the classic version too. Its shadow shows only in the new version.

## Background particles
- The particle field behind the page is the classic one. Turn it on or off and set how many particles it draws in **Settings ⚙️ › Appearance**.
- It stands still when your system asks for reduced motion. Without WebGL there is no particle field, and Settings says so.

## Preset theme adjustments
Some preset colors were adjusted a little so text reaches a contrast of 4.5:1 (WCAG AA):
- **Midnight** `--muted`: `#8892a6` → `#9aa4b8`
- **Soft Light** `--muted`: `#6b7280` → `#565d6b`; `--link`: `#2563eb` → `#2460e4`; `--accent`: `#10b981` → `#047857`
- **Solar Warm** `--muted`: `#94a3b8` → `#b1bccb`
- **Forest Night** `--muted`: `#6b8f71` → `#96af9a`
- **Rose Garden** `--muted`: `#a78b97` → `#b097a1`
- **Cyberpunk** `--muted`: `#888899` → `#9999a7`
- **Coffee House** `--muted`: `#a89080` → `#b29c8e`
- **Arctic Frost** `--muted`: `#64748b` → `#525f72`; `--link`: `#0284c7` → `#0273ad`; `--accent`: `#06b6d4` → `#04768a`
- Buttons use black text where white text is below 4.5:1: Solar Warm (rest + hover); Ocean Depths (rest + hover); Forest Night (rest + hover); Rose Garden (hover); Cyberpunk (rest + hover); Arctic Frost (hover); High Contrast (rest + hover).
- The color of delete and other destructive actions is lighter in Solar Warm and High Contrast: `#f87171` → `#fca5a5`.

## Found a bug or have an idea?
**Send feedback**, at the bottom of the page, at the end of the **⋯** menu and in **Settings ⚙️ › Feedback**, makes a report of a problem or an idea that you write, with your email and technical details only if you add them. **Send** passes it to the site's owner, exactly as **Show the report** shows it (see **Privacy**). **Copy report** and **Download** give it to you to pass on yourself, and they work when it can't be sent. The app doesn't add your tasks, but a word from one can turn up in an error message, so read the report before you send it or pass it on. An error message that pops up without a button of its own has **Report this**, which starts a report with it.

[Open an issue on GitHub](https://github.com/PolymorphicAgent/MasterProcrastinator/issues) and tag it `bug` or `feature-request`.
