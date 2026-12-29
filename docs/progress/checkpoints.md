# Checkpoint log

Format: roadmap §2.8. The parent commits each owner event at once (roadmap §2.8): a Log line in the progress file of the
open branch it concerns and, for a checkpoint event, this log in the same commit. It reaches `main` with that branch's
merge, and [state.md](state.md) at the next Finalize. If no branch is open, or a workflow is writing that branch's
worktree, the event goes into this log alone, on a `docs/owner-events-<yyyy-mm-dd>` branch (roadmap §2.8). An agent memory
note, if a session has one, is only a cache: where it disagrees with the repo, the repo wins.

| CP | Commit deployed | Deployed on | Signed off on | Fix versions | Notes |
|---|---|---|---|---|---|
| CP-1 | `main` at 93d7f28 (site files as v1.1.6's merge 6bc70c5; the deploy fixes of 2026-12-13 on top), on the homelab with `deploy/README.md`; tag `v1.1` on the sign-off merge | 2026-12-13 | 2026-12-13 | `fix/v1.1.6-windows-repo-path`, `fix/cp1-deploy` (-2, -3), `fix/cp1-beacon` (-2) | Rollback: the Oracle host (classic 1.0), §2.9. Owner checks: tasks kept across the cutover, one console error (the Web Analytics beacon the CSP blocks, accepted), phone fine. `check-host --public` on todo.polimorph.dev: only the beacon's line break failed `bytes`, fixed in check-host (e7d75a3). Oracle retirement pending. |
| CP-2a | `main` at eb736a3 (v1.3.8's merge 5b4b785 and the Windows fixes; stamp 1.3.8, build 2ae9b146deecd452), on the homelab with `deploy/README.md`; no tag (`v1.3` comes at CP-2b) | 2026-12-21 | 2026-12-21 | `fix/win-src-case`, `fix/win-webkit`, `fix/win-webkit-stamp` (before the message) | Rollback: CP-1's 93d7f28, §2.9. The owner: "this looks really good, I'd call this checkpoint clear!" On the homelab: the image built, the container healthy; `check-host --origin http://127.0.0.1:8385`: 11 checks, 0 failed; `check-container`: 6 checks, 0 failed, 1 note (PID 1 is the check in a `docker compose run`; the README's exec command shows `node server/mp-server.mjs`). `check-host --public https://todo.polimorph.dev` (pasted after the sign-off): 11 checks, 0 failed, 1 warning (`bytes`: Cloudflare Web Analytics' beacon in `/`, `/index.html`, `/next.html` and `/v1/index.html`, accepted 2026-12-13); `cache-as-delivered`, the `/next.html` probe's first real run: 8 paths with the server's Cache-Control, `cf-cache-status: DYNAMIC`. |
| CP-2b | `main` at b3c67ee (site files as the switch-over's merge 870db17; stamp 1.3.9, build 97bfa05cfd375592), on the homelab with `deploy/README.md`; tag `v1.3` on the sign-off merge | 2026-12-21 | 2026-12-21 | none | Rollback: CP-2a's eb736a3, §2.9 and `deploy/README.md`, "Back to classic". Deployed 6 days before the 14-day point (2026-12-27) by the owner's choice: no one else uses the site (`docs/decisions.md`). The owner: "I checked things in my browser, and they are looking good. Everything's deployed, so I'm signing off". On the homelab: the image built, the container started. `check-host --public https://todo.polimorph.dev`: 12 checks, 0 failed, 2 warnings: `bytes` (Cloudflare Web Analytics' beacon in `/`, `/index.html` and `/v1/index.html`, accepted 2026-12-13) and `switch-over`, its first real run (`/next.html` a 308 to `/` with the query kept, `no-cache`, no CSP; a missing file under `/v1/` a 404 with the server's `/v1/` page, `no-cache` and the classic CSP, once the beacon is taken out of that page: the same accepted warning); `cache-as-delivered`: 8 paths, `cf-cache-status: DYNAMIC`. |
| CP-3a | `main` at 5cb5ae8 (site files as the Windows fixes' merge 2c0db52; stamp 1.7.3, build b7d67495b8c76dbd), on the homelab with `deploy/README.md`; no tag | 2026-12-25 | 2026-12-25 | `fix/v1.7.3-windows-live-test`, `fix/v1.7.3-windows` (before the message) | Rollback: the tag `v1.3` (08806ed), §2.9 and `deploy/README.md`'s Rollback; then refresh once any page that didn't start. The owner: "I ran through that checklist, and I found no issues! Signing off on this checkpoint." The told points of v1.4.0 to v1.7.3 and v1.7.3's two provisional points (the press queues files for 24 h; the rows show count, size and date, no names) stand as built. Deferred: the intermittent `ui-task-dialog.test.js` file failure and `check-container`'s `EPERM` clean-up on Windows; U24-1 (Tab after a look goes to the close button). |
| CP-3b | `main` at f72f2e4 (site files as v1.8.3's merge 5fb0883; stamp 1.8.3, build 2e02d6440bc9be5e), on the homelab with `deploy/README.md`, "Reminders (v1.8)"; no tag | 2026-12-27 | 2026-12-27 | `fix/v1.8.3-windows-stop` (before the message) | Rollback: CP-3a's 5cb5ae8, §2.9 and `deploy/README.md`'s Rollback (`reminders.json` stays on the disk). The owner: "checkpoint passed!" No choice was changed, so the eleven choices of the message keep their defaults (`docs/decisions.md`). The v1.9.1 gate answered in the same message: Folio's refactor is done, its feedback service runs locally at port 8384, and agents may branch the Folio repository (cloned beside this one). |
| CP-4 | `v2.0.0-rc` at fd35fec (the CP-4 fix's merge; stamp 2.0.0, build 8502b1e1f018a5d3), on the homelab with `deploy/README.md`, "Redeploying" and "Feedback (v1.9.1)"; tag `v2.0` on the sign-off merge | 2026-12-28 | 2026-12-28 | `v2.0.0-fix-cp4-feedback-tab` (Send feedback as a Settings tab, the owner's request) | Feedback on and a `CANARY` report through from phone and PC; the owner: "Check off rest of CP-4 … the feel is good"; the points to confirm stay as built; the nine minors stay deferred (recommendations as offered); the Oracle host and CP-3a's Stored files counts stay open |

## Before CP-4 (signed off 2026-12-28, row above)

### The CP-4 candidate (roadmap §8)

- **The candidate:** `v2.0.0-rc` at 889b135 (stamp 2.0.0, build 9bea34cec53bd837). The rollback is f72f2e4 (CP-3b's deploy).
  The review: three rounds (`docs/progress/v2.0.0.findings.md`): round 1's fourteen reviewers found one major (R1-7-1, an
  invalid or half-typed date saved as empty), fixed with eleven minors; round 2 found a regression of a round-1 fix (R2-13-1),
  fixed; round 3 found no blocker or major. No blocker or major is open; eight minors are deferred to this checkpoint. No
  Folio branch. `docs/progress/v2.0.0.traceability.md`: every row of §10 met or exempt.
- **Runs on rc2 (d3b3f4c, the same shipped files):** `npm test` in WSL (unit 7484, server 912, e2e 5102 passed and two
  load failures that pass alone, timing 89), `check:stamp`, `test:sw-prod`, the matrix (1530 PNGs, every changed scene
  looked at), the soak's 400 days, 500 items drawn in a median of about 85 ms. Since rc2 only tests changed: MS11 and
  MS12 wait for their own scroll, and FB1 reads Windows' CRLF clipboard as LF.
- **Windows (criterion 8):** Git for Windows and Node 24 for Windows, PowerShell, `MP_WORKERS=10`. On 5a3e2b4, FB1 failed
  in every project (the CRLF clipboard; fixed in the test, so the candidate moved to 889b135). On 889b135: unit 7468
  passed and 4 skipped, server 886 and 10 skipped; e2e 5099 passed and 5 failed (40.1 min) and, on a second run, 5096
  and 8 failed (41.1 min). Every failure was a timeout under load and passed 3 of 3 alone on Windows (N9, shell 11,
  queue-processor's boundary, D12, T1, C5, MI3); the set changes from run to run. Timing pass alone: 89 passed, 4
  skipped (15.4 min). One server run stopped on `ENOBUFS` (about 34,000 sockets of the earlier runs in TIME_WAIT); it
  passed after they drained.
- **2026-12-28, at CP-4:** the owner deployed and turned feedback on (`check-host`: `ok, reminders on, feedback on`; the
  first failed sends were Folio's key missing from its `.env`, the owner's setup). The owner asked for one change: Send
  feedback leaves the bottom of Settings › About for a Settings tab of its own, Feedback (before About), with the form
  inside it, not a button (the owner's choice of the two offered). It is a CP-4 fix, `v2.0.0-fix-cp4-feedback-tab`;
  the candidate moves to its merge, with its own Windows run.
- **The new CP-4 candidate:** `v2.0.0-rc` at fd35fec (the fix's merge; stamp 2.0.0, build 8502b1e1f018a5d3). The fix:
  a fixer and two rechecks (Sonnet, Opus) over three loops; the parent fitted the six tabs in two rows at 360 px and up.
  WSL: unit 7498, server 912, e2e 5106 passed with 10 load failures that pass 3 of 3 alone (RM7 among them: the
  Notifications tab's first request lands after the test goes offline), the timing pass alone 89, `test:sw-prod` ok,
  the matrix 1560 PNGs (52 scenes; the Feedback scenes looked at). Windows, `MP_WORKERS=8`: unit 7482 and 4 skipped,
  server 886 and 10 skipped, e2e 5105 passed and 11 load failures, each 3 of 3 alone; the timing pass alone 88 passed
  and perf's 500 items over 200 ms, also on 889b135 run in turn with it (fastest 127.7 to 222.4 ms against fd35fec's
  143.4 to 181.4) while the PC was in use: the machine's load, not the change.
- **2026-12-28, the sign-off:** the owner redeployed fd35fec; `CANARY` reports went through from the phone and the PC,
  and the owner: "Check off rest of CP-4. CANARY message goes through from both phone and pc, and the feel is good."
  Every point to confirm stays as built; the nine deferred minors stay deferred as recommended (the three suggestions
  not taken). Still open, outside the sign-off: retiring the Oracle host, CP-3a's Stored files counts.

- 2026-12-27: the owner ran Folio's four suites on the Windows machine on `feat/mp-feedback` at cb485ef: unit 1355
  passed, server 106, deploy 117, browser 2455 (Chromium, PDF.js mode 3), 0 failed in each; the owner: "passed with no
  changes, so you may move on". The parent merged the branch into Folio's `main` (`--no-ff`, no Folio release or page
  build, as the branch changes nothing of `src/`), and Folio's server and deploy suites passed again on the merge. This
  settles v1.9.1's provisional point (d) except the push, which is the owner's. The parent's record of it on `main`
  (d72afc8, `state.md` and roadmap §8's CP-4 step) was committed straight to `main`, which §2.8 doesn't allow; this entry
  is the record §2.8 asks for.

## Before CP-3b (signed off 2026-12-27, row above)

### The CP-3b candidate (roadmap §8)

- **2026-12-26:** v1.8.3 (Release 1.8) is done in its Finalize (branch `v1.8.3-release`; stamp 1.8.3, build
  **2e02d6440bc9be5e**), and its merge is the **CP-3b candidate**. Finalize's checks: unit 7295, server 848, e2e 4994
  passed and 453 skipped with 1 load failure that passes alone, the timing pass 88 passed and 2 skipped, `tests/e2e/sw/` 59
  passed and 2 skipped, `check:stamp` and `test:sw-prod` ok, the look check (only classic's About differs);
  no matrix (`docs/progress/v1.8.3.md`). Before the message: one `npm test` on the Windows side of the merged commit
  (§2.4 step 5). From the message on, only CP-3b's fixes merge to `main` (D22).
- **2026-12-26/27, the Windows-side `npm test`** of the CP-3b candidate, in the Windows clone, Node 24.21.0 for Windows,
  PowerShell, `MP_WORKERS=10`. No download: `package-lock.json` is unchanged since CP-3a's run.
  - The first run, on v1.8.3's merge 5fb0883, hung in the server tests: `reminders-process` and `deploy-reminders` (both new
    since CP-3a) waited for ever in `srv.stop()`, because on Windows a child ended by a signal keeps `exitCode` null. Fixed on
    `fix/v1.8.3-windows-stop` (merge f72f2e4; test helper only, with `tests/server/mpserver-helper.test.js`).
  - The second run, on f72f2e4: unit 7279 passed and 4 skipped, server 823 passed and 10 skipped, e2e 4987 passed, 453 skipped
    and 8 failed (40.3 min): N9 (desktop, tablet, mobile), store-putback, PD2, MS8, stale-read and FD4, which all passed alone
    (54 of 54 with `--repeat-each=3` in the three projects, FD4 3 of 3): load. The timing pass alone: 88 passed, 2 skipped.
  - **The CP-3b candidate is `main` at f72f2e4** (site files as v1.8.3's merge; stamp 1.8.3, build 2e02d6440bc9be5e).
- **Rollback: the CP-3a commit, 5cb5ae8** (stamp 1.7.3, build b7d67495b8c76dbd; no tag). Reminders stop;
  `reminders.json` stays on the disk (`deploy/README.md`, "Rollback").

## Before CP-3a (signed off 2026-12-25, row above)

### The CP-3a candidate (roadmap §8)

- **2026-12-25:** v1.7.3 (Storage tools) is done in its Finalize (branch `v1.7.3-storage`; stamp 1.7.3), and its merge is the
  **CP-3a candidate** (build `67697c6ac5dbd632`; after the Windows fixes, `main` at 2c0db52, build `b7d67495b8c76dbd`). Finalize's checks: unit 6959, server 540, e2e 4922 passed and 380 skipped
  with 3 load failures that pass alone, the timing pass 87 passed and 2 skipped, the matrix 1170 PNGs, `test:sw-prod` ok
  (`docs/progress/v1.7.3.md`). Before the message: one `npm test` on the Windows side of the merged commit (§2.4 step 5).
- **2026-12-25, the Windows-side `npm test`** of the CP-3a candidate, in the Windows clone (`docs/agents/new-machine.md` section 8),
  Node 24.21.0 for Windows, PowerShell, `MP_WORKERS=10`. No download: `package-lock.json` is unchanged since CP-2b's run.
  - The first run, on v1.7.3's merge 5b08c1c, failed one server test: `live.test.js` "gives null without the tool" used
    `file:///mp-no-such-folder/stamp.mjs`, a URL with no drive letter, which `fileURLToPath` refuses on Windows. Fixed on
    `fix/v1.7.3-windows-live-test` (merge 6685f4a; test only).
  - The second run, on 6685f4a: unit 6948 passed and 4 skipped, server 524 passed and 2 skipped, e2e 4919 passed, 380 skipped
    and 6 failed (36.9 min). Four passed alone (load); two failed on Windows alone every time: S3 in WebKit (the General default
    color input fires `change` with a value that is not a hex color on Enter or Space, and `setDefaultColor` threw) and CD6 in
    mobile (its precondition's room to scroll was 192 px against 200, Windows font metrics). Fixed on `fix/v1.7.3-windows`
    (merge 2c0db52): the input ignores a value that is not a color (new `ui-settings` case), CD6 seeds 50 undated rows;
    re-stamped 1.7.3, build **b7d67495b8c76dbd**, `check:stamp` and `test:sw-prod` ok.
  - The third run, on 2c0db52: unit 6808 passed, 2 failed (`check-container`'s precache clean-up, an `EPERM` on a temporary
    folder, and `ui-task-dialog.test.js` as a whole file with no failing case); both passed alone 3 of 3. That stopped the
    chain, so `test:server` and `test:e2e` ran on their own: server 524 passed and 2 skipped; e2e 4916 passed, 380 skipped and
    9 failed (55.1 min; N9 in three projects, UP6, DF3 with `ERR_NO_BUFFER_SPACE`, a classic fixture, S3 in Firefox and WebKit
    by timeout, UP1 in Firefox), all 9 passing alone 3 of 3: load. The timing pass, run alone: 87 passed and 2 skipped (20.2 min).
  - Deferred, intermittent: `ui-task-dialog.test.js` failing as a file in a full unit run (seen once on Windows and once,
    uncaptured, in WSL), and `check-container`'s `EPERM` clean-up on Windows.
- **Rollback: the tag `v1.3`** (08806ed, CP-2b's commit), read with the Rollback section of `main`'s `deploy/README.md`;
  then refresh once any page that didn't start.
- **Step 5 (Stored files), the owner's late result:** at the sign-off the owner reported no issues with the whole checklist; no per-browser counts were given. The sign-off does not wait for them. Record here, for each
  browser, the count and the size found (or the row's sentence when the button is off), and whether icons, attachments, saved
  icons, the default icon and a backup's Restore preview were fine after the files were deleted.

## Before CP-2b (signed off 2026-12-21, row above)

### The CP-2b candidate (roadmap §8)

- **2026-12-21:** v1.3.9, the switch-over, is done in its Finalize (branch `v1.3-switch-over`; Final ID v1.3.9, stamp
  1.3.9), and its merge is the **CP-2b candidate**. Its checks so far: unit 4781, server 501, e2e 4324 listed (4100 passed, 223 skipped, one
  WebKit load failure that passes alone, 3 of 3), the timing pass 30 passed and 2 skipped, the matrix 570 PNGs (`docs/progress/v1.3-switch-over.md`).
  Merged to `main` as **870db17** (the CP-2b candidate; `check:stamp` ok 1.3.9 97bfa05cfd375592).
- **2026-12-21, the Windows-side `npm test`** of 870db17 in the Windows clone (`docs/agents/new-machine.md` section 8), Node 24.21.0
  for Windows, PowerShell, `MP_WORKERS=10`; no download. Unit 4771 passed and 4 skipped, server 485 passed and 2 skipped (the
  POSIX-only cases), e2e 4324 listed: 4076 passed, 223 skipped and 25 failed (55.5 min). The 25 (23 in tablet, mostly classic store,
  sync and file specs, timeouts of 30 s to 2 min) all passed when re-run at 4 workers: load. The timing pass, run alone: 30 passed
  and 2 skipped. Nothing to fix.
- **Rollback commit: `eb736a3`** (CP-2a's deploy: classic 1.1 at the root, the preview at `/next.html`, stamp 1.3.8), deployed as it is
  (`deploy/README.md`, "Back to classic"; roadmap §2.9).
- **Earliest deploy: 2026-12-27**, 14 days after CP-1's deploy of 2026-12-13 (roadmap §4.4). Steps (§8): the owner exports a backup, the named
  commit is deployed, `check-host --public` runs (12 checks; `switch-over` ok, `bytes` the accepted beacon warning, now also on `/`), then the
  owner opens the site once on each device and browser. **Then the tag `v1.3`** (annotated) on the signed-off merge commit.
- **For the owner's look** (`docs/progress/v1.3-switch-over.md`, "Untestable here"): About's "Always open classic" (in no matrix PNG), `/v1/`'s
  header link and the A12 patch (the header is 13 px taller from 981 px up), real Safari's first load, the first real load on each device.

## Before CP-2a

### The parent's checks before the CP-2a message (roadmap §8)

- **2026-12-21, the Windows-side `npm test`** of the CP-2a candidate, in the Windows clone (`docs/agents/new-machine.md`
  section 8), Node 24.21.0 for Windows, PowerShell. No download: the clone's dependencies and browsers were current.
  - The first run, on v1.3.8's merge 5b4b785 (`MP_WORKERS=12`), failed one server test: `allowlist.test.js`'s case
    variants still expected `/SRC/m.js` to be 404 in production, from before v1.3.1 made `src/` public; a case-folding
    OS serves it. Fixed on `fix/win-src-case` (merge 7978a12).
  - The second run, on 7978a12 (`MP_WORKERS=12`, 44.1 min), had 16 e2e failures; 12 passed when re-run at 4 workers
    (load). Four failed in WebKit on Windows alone too: three dialogs gave the focus back to `<body>` (WebKit on Windows,
    like Safari, does not focus a clicked button, and reports the dialog itself as active after a click inside it), and
    `stale-read`'s guarded 300 rounds took about 79 s against its 60 s (about 130 ms a round, against 9 ms on Linux).
    Fixed on `fix/win-webkit` (merge 9e952d5): `dialogs.js` gives the focus back to the control that was clicked (new
    test D9b), and `stale-read`'s timeouts are tripled on Windows.
  - The third run, on 9e952d5 (`MP_WORKERS=10`): unit 4773 passed and 4 skipped, server 444 passed and 3 skipped (the
    POSIX-only cases), e2e 4975 passed, 137 skipped and 6 failed (30.1 min). The 6 (`data-notices` N9 in desktop and
    mobile, three `queue-processor` cases, one `store-between-writes` case) passed when re-run at 4 workers: load. The
    timing pass, run alone: 33 passed and 2 skipped.
  - `fix/win-webkit` changed a shipped file after v1.3.8's stamp, so `check:stamp` failed on `main`. `fix/win-webkit-stamp`
    re-stamps 1.3.8 (build 2ae9b146deecd452; the version stays, as v2.0.0's fix branches do, §7), with `check:stamp` ok and
    the unit suite 4783 passed. Its merge is the CP-2a candidate: its shipped files are 9e952d5's, plus the two stamp files.

## Before CP-1

### The hand-off answers (roadmap §8)

- **2026-12-05:** the owner answered the hand-off (`docs/decisions.md`, "Hand-off answers"). The four planner additions
  were approved. D2 was agreed with an addition: "1.1 also gets the updated setting to stay on v1.1 or move to v2."
  D7, D14, D16, D17, D19, D21, D22 and D25 were agreed, and the drain, the SRI pin, the Firefox and WebKit builds and
  the worktree removal were approved.
- **2026-12-05:** the owner confirmed the parent's reading of that addition, A12 as planned (D26), with "Yep". The
  B23/B24 hotfix question got no answer, so both fixes wait for classic 1.1 at CP-1 (roadmap §8).

### The drain (roadmap §4.4, §8)

- **2026-12-05 14:07 UTC:** the owner answered "headers should be set". The parent's check found none: `/` and
  `/index.html` sent no `Cache-Control`, and the files under `js/`, `css/` and `img/` sent Cloudflare's
  `max-age=14400`. Cloudflare doesn't cache HTML, so the origin itself wasn't sending the header yet. The owner was
  told to check Apache (`mod_headers`, an ignored `.htaccess`, a reload) or the Cloudflare rule.
- **2026-12-05 19:53 UTC:** the owner had reloaded Apache. `/`, `/index.html`, `/README.md` and `/latest.json` send
  `Cache-Control: no-cache` (Cloudflare status DYNAMIC). JS, CSS and images still get Cloudflare's `max-age=14400`,
  also on a cache-busted miss, so Cloudflare replaces the origin's header on the file types it caches. The parent
  accepted that (roadmap §8): classic 1.1 requests its scripts and styles with a version query, images carry no code
  and 1.1 changes none, and Cloudflare's cache is purged at the cutover. **The 7 days count from this check, so CP-1's cutover comes no earlier than
  2026-12-12 19:53 UTC.**

### The parent's checks before the CP-1 message (roadmap §8)

- **2026-12-13 12:40 UTC, the fresh-clone drill** on `main` at 6bc70c5 (v1.1.6's merge):
  `git -c core.autocrlf=true clone --no-local` of the main checkout, 378 tracked files, no CRLF file in the work tree;
  `npm ci --offline` (0 vulnerabilities); `npm run doctor`: 22 checks, 0 failed, 0 warnings; `MP_WORKERS=14 npm test`
  exited 0: unit 1059, server 421, e2e 2628 passed and 102 skipped (11.3 min), timing pass 6 passed and 2 skipped.
  `git grep -n -i -E "C:[\\/]Users|App[D]ata"` found one hit, `docs/progress/v1.1.0.md:168` (Playwright's browser folder
  under the Windows local app-data folder), a history line, allowed. The four docs a new session reads (CLAUDE.md, decisions.md, state.md, new-machine.md) were
  read by v1.1.6's fresh-clone reviewer on the branch and by the parent in Finalize; nothing missing. The clone was deleted.
- **2026-12-13 12:45 UTC, the Windows-side `npm test`** of the CP-1 candidate, in a Windows clone made from the Windows
  side (case-insensitive folders), Node 24.21.0 for Windows, PowerShell, `MP_WORKERS=8` (doctor's suggestion; 33 GiB free
  with WSL running). The first run, on 37d64e2, failed one unit test (`deploy-readme.test.js`: `--repo /repo` resolves to
  `C:\repo` on Windows), fixed on `fix/v1.1.6-windows-repo-path`. The run on 8c1457c exited 0: unit 1051 passed and 2
  skipped, server 409 passed and 2 skipped (the POSIX-only cases), e2e 2628 passed and 102 skipped (16.3 min), timing pass
  6 passed and 2 skipped. **The CP-1 candidate is 8c1457c.**
- **2026-12-13, the stale CRLF files:** none. `git ls-files --eol | grep w/crlf` prints nothing in the main checkout and
  in every worktree (this machine's checkout was cloned after `.gitattributes`).

### The machine move (roadmap §8, CP-1 step 11)

- **2026-12-08:** the owner plans to move development to a more powerful machine, in a new session, after CP-1, and
  chose WSL 2 on it ("WSL2 it is!"; `docs/decisions.md`, Standing instructions; the plan is `docs/agents/new-machine.md`).
- **2026-12-09:** a Windows restart on the old machine stopped the v1.1.3 build (`docs/progress/v1.1.3.md`, Log). The owner
  said the WSL machine was ready and, asked whether to move now or keep going here until CP-1, answered "Keep going here
  until CP-1". The move stays right after CP-1's sign-off and the tag `v1.1` (roadmap §8, CP-1 step 11).

### The SRI pin (roadmap §8)

- **2026-12-05:** approved by the owner, prepared and checked by the parent, sent to the owner, and applied by the
  owner the same day. Lines 7–8 of the live `index.html`:

  ```html
    <script src="https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js" integrity="sha384-RRHfJ6w1mTlKUBMYT/hvnRiOzEB/vyRV3DrQOseb6oYfvaZSfdd0byS4bHps0k2R" crossorigin="anonymous"></script>
    <script src="https://cdn.jsdelivr.net/npm/marked@15.0.12/marked.min.js" integrity="sha384-948ahk4ZmxYVYOc+rxN1H2gM1EJ2Duhp7uHtZ4WSLkV4Vtx5MUqnV+l7u9B+jFv+" crossorigin="anonymous"></script>
  ```

  The originals, to put back if the site ever looks wrong:

  ```html
    <script src="https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js"></script>
    <script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>
  ```

  - **Before sending:** jsDelivr's bytes have the same sha384 as the files in the npm tarballs, whose sha512 matches
    the registry's `dist.integrity`, and the unversioned marked URL the site loaded serves the same 15.0.12 bytes. A
    patched copy of `8a5ced6` booted fully in headless Chromium, Firefox and WebKit, the same as the unpatched copy,
    and a copy with a wrong hash was blocked in all three.
  - **Live check after it was applied (about 19:56 UTC):** the live `index.html` is `8a5ced6` plus exactly those two
    lines (and Cloudflare Fonts' rewrite of line 23). In headless Chromium, Firefox and WebKit with fresh profiles: no
    integrity or CORS error, `THREE` (r149) and `marked` defined, the title animation running (typing, blink and
    glitch), About rendered, and a task added in that profile renders.
