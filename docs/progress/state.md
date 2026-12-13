# State of the work

The one file a new session reads first to learn where the work stands. It is **rewritten in place, never a log**: the
history is in the progress files (`docs/progress/vX.Y.Z.md`), `checkpoints.md` and `git log`.

**Memory rule.** An agent memory note, if a session has one, is only a cache. Where it disagrees with this file, **the
repo wins**. A memory folder copied from another machine never overrides what is written here.

**Who edits it.** Only a Finalize commit (merges are serial, so no conflict) or a `chore/*` or `docs/*` branch. Never a
brief or build commit of a branch that runs in parallel with another. An owner event between merges is committed at once
(roadmap §2.8: a Log line on its branch, or the checkpoint log on a `docs/owner-events-<yyyy-mm-dd>` branch), and reaches
this file at the next Finalize.

**As of 2026-12-13, about 03:30 UTC** (v1.1.4's Finalize, on the new machine: Windows 11 with WSL 2, Ubuntu,
28 logical CPUs, about 62 GB RAM).

## Now

- The overhaul runs through roadmap §7 in order. v1.1.0 to v1.1.4 are merged. v1.1.5 is built and reviewed, has
  merged `main` once on this machine (before v1.1.4) and waits for its Finalize. v1.1.6 (★, CP-1) is stacked on
  v1.1.5: its brief is committed, its parts 1 to 3 (deploy files, the check tools and `npm run doctor`, portability)
  are built and passed one full `npm test`; its part 4 (the release) waits until the stack has v1.1.4.
- Development moved to this machine on 2026-12-12 (`docs/agents/new-machine.md`); its setup and two clean baselines on
  `main` are done (Machine profiles). The old machine commits nothing more.
- The owner answered v1.1.6's deploy questions on 2026-12-12 (`docs/decisions.md`, Open owner items): the deploy files
  follow the owner's getmusic Dockerfile and compose file, the data folder is the homelab's `/mnt/sata512/mp/data`,
  the tunnel address stays `172.18.0.1:8385`, and no Docker runs on the dev machine.
- **Next step for a parent:** v1.1.5's Finalize (merge `main` again, which now has v1.1.4; apply its Docs for
  Finalize; `npm test`; Summary; tick §7; merge). Then v1.1.6 merges the new v1.1.5, builds part 4 (item 17's classic
  1.0 test needs v1.1.4's code, and item 18 checks look.mjs's `--viewports`, which v1.1.4 added), reviews (★: Opus
  reviewers, the fresh-clone dimension), finalizes, and the CP-1 message goes to the owner with a Windows-side
  `npm test`.

## Open branches

Tips are the commits at the time of writing; trust `git log`, and check each tip against this table (roadmap §2.5).

| Branch | Base | Tip | Status | Next step | Docs for Finalize pending in its progress file |
|---|---|---|---|---|---|
| `v1.1.5-prod-server` (★, production static server) | `main` (cut at 8f9df95; `main` merged in at e94f1bd) | cbcb563 | waiting to merge; `npm test` on its merge of `main` passed at 14 workers (unit 701, server 380, e2e 1933 passed, 12 skipped) | its Finalize: merge `main` (v1.1.4) in, apply its "Docs for Finalize" to `CLAUDE.md` and `tests/helpers/README.md`, P4's roadmap edits for §7 v1.8.0, `npm test`, Summary, tick §7, merge | the whole "Docs for Finalize" section of `docs/progress/v1.1.5.md`; its targets may have been reworded by v1.1.3's and v1.1.4's merges: apply them in meaning |
| `v1.1.6-deploy-release` (★, CP-1: deploy, tools, portability, the release) | `v1.1.5-prod-server` at cbcb563 | 2a7c247 | parts 1 to 3 built (`wf_6192c988-8ba`) and passed `MP_WORKERS=6 npm test` (unit 929, server 421, e2e 1938 passed, 12 skipped); the owner's deploy answers applied (5d7ce74) | merge v1.1.5 after its Finalize; part 4 (items 13 to 18); the review (Opus lenses, the fresh-clone drill); Finalize; CP-1 | its own "Docs for Finalize" section |

Worktrees live under `.claude/worktrees/<dir>` (the branch name with `/` replaced by `-`); recreate one on a new machine as
`docs/agents/new-machine.md`, section 5, says.
Merged branches are kept; they are not listed here.

## Merged so far

| Version | Merge commit on `main` | Notes |
|---|---|---|
| v1.1.0 test harness | 50103a0 | dev server, Playwright, helpers, console guard, characterization suite |
| v1.1.1 vendored libraries and CSP | 8f9df95 | `vendor/`, classic's CSP on in every test, Firefox and WebKit `@smoke` |
| v1.1.2 classic multi-tab and data safety | 5f7d165 | `js/store.js`, the seal, the settle, the Put back question; B29 deferred to v1.1.4 |
| v1.1.3 classic files and untrusted content | the merge after 58f6d4c | late file deletion (`mp.pendingDeletes`, the processor's 24 h hold), the inline move and its notice entry, import references, `js/untrusted.js`; B33 and B34 planned in v1.1.4 |
| v1.1.4 classic crash, render and input fixes | the merge after c0f2062 | B29's Put back rule (events classified, the third case, Keep's marker), the phone layout (B26), the settings fixes (B1, B11, A12's version choice, B14's Max), export from parts (I3), one object URL per file (I1); `tools/look.mjs --viewports` with 320 px |

## Merge order (roadmap §7)

1. v1.1.5 (merges `main` first; its Finalize applies the Docs for Finalize).
2. v1.1.6 = CP-1, with the tag `v1.1` on the signed-off merge commit; its entry also carries the doctor tool, the
   portability items and the fresh-clone review dimension (roadmap §7).

v1.2.x stacks may be built meanwhile (§2.6), and merge only after CP-1 sign-off.

## Time gates

- **The drain** (`checkpoints.md`): CP-1's cutover comes **no earlier than 2026-12-12 19:53 UTC**.
- **The Oracle host** is retired only after CP-1 has been in use for a few days (roadmap §8, CP-1 step 10). It stays
  pending until then; remind the owner.
- CP-2b needs the CP-1 deploy to have been live for 14 days (roadmap §8).

## Machine profiles

Counts and wall times of the last full `npm test`. A new machine adds its row after its first clean baseline run (roadmap
§6 Load, `docs/agents/new-machine.md`). Skip counts differ by OS: the POSIX-only tests are skipped on Windows.

| Machine | CPUs | RAM | Workers | Commit | Unit | Server | E2E | Wall time |
|---|---|---|---|---|---|---|---|---|
| Original (Windows 11), Git Bash | 16 logical | 31.5 GB | 8 (the default, half the cores) | v1.1.3 540e361 | 493 | 70 | 1903 passed, 12 skipped | 15.9 min |
| Original (Windows 11), PowerShell | 16 logical, 12 by the process's affinity | 31.5 GB | 6 (half of 12) | v1.1.3 540e361 | 493 | 70 | 1903 passed, 12 skipped | 11.9 min |
| Original, v1.1.5's branch alone | 16 logical | 31.5 GB | 8 | v1.1.5 e06228a | 389 | 376 passed, 4 skipped (2 POSIX signals, 2 file symlinks) | not run for this row | not recorded |
| New machine (WSL 2, Ubuntu), bash | 28 logical (i7-14700K) | about 62 GB | 8 (`taskset -c 0-15`), the two baselines | `main` 5e83056 | 493 | 70 | 1903 passed, 12 skipped | 10.7 and 10.5 min |
| New machine, v1.1.5 with `main` merged | 28 logical | about 62 GB | 14 (`MP_WORKERS`) | v1.1.5 e94f1bd | 701 | 380 (none skipped on Linux) | 1933 passed, 12 skipped | 8.9 min |
| New machine, v1.1.4's Finalize | 28 logical | about 62 GB | 14 (`taskset -c 0-27`) | v1.1.4 c0f2062 | 597 | 70 | 2524 passed, 102 skipped | 11.8 min |

Skips by OS. Server: on Windows 4 skip (2 POSIX signals, 2 file symlinks; from v1.1.5), on Linux none of them. E2E: the 12
skips are the same on every OS, because the tests skip themselves by project, with their reason
(`grep -rn "test.skip(" tests/e2e`: the two `bugs-b05` tests outside the `nowebgl` project, 6; `bugs-b21`'s PDF viewer
test outside `forcedark`, 3; `bugs-b26` outside `mobile`, 2; one `rest-drag` case in `mobile`, 1); a WebKit check that
cannot store a Blob is an `untestable` annotation, not a skip. So a new machine's e2e total (passed plus skipped) must
equal the row above for the same commit. v1.1.4 adds tests that skip by project (its own layout, settings and decode
specs), so from v1.1.4 the count is 102. The final `state.md` (roadmap §8, CP-1 item 11.2) lists the skipped tests by suite, with the reason
for each, so the new machine's baseline can be compared against it.

At the default 8 workers, one full run took this machine's free RAM from 10.6 GB to under 1 GB (v1.1.2's Finalize). With
v1.1.3's 1915 e2e tests it runs out at the peaks: in v1.1.3's PowerShell run 3, sampled every 5 s, free RAM fell from 19.5 GB
to 97 MB and free commit to 645 MB, with up to 209 browser processes, and each of the three PowerShell runs at 8 workers had
one load-related failure (Known load flakes, below). At 6 workers (run 4, its process limited to 12 CPUs, so the config took
half of 12) free RAM never fell below 14.8 GB, with at most 43 browser processes, and the run was the fastest of all. So
this machine's number is 6. That is why workers are sized per machine (`docs/agents/new-machine.md`, roadmap §6 Load) and
never copied from this row. **Two full runs
at once are too many for this machine:** when two rechecks of v1.1.3's fix run each ran `npm test` (8 workers each),
Playwright workers exited with Windows error 0xC0000142 and pages crashed ("Target crashed", 152 failures). Run full
suites there one at a time; CLAUDE.md's "at most 2 e2e suites at once" assumes fewer workers each.

**The new machine (WSL 2):** 14 workers is its number (min(floor(28 / 2), floor((free GB - 2) / 2.5)) = 14; two clean
runs at 14 on 2026-12-12 and 2026-12-13, free RAM never under 48 GB, at most 182 browser processes, no load-class
failure). Two suites at once fit when their workers add up to 14 (v1.1.4's build at 8 with v1.1.6's at 6). The look
tool's noise floor here is 0: `main` against itself differs in no pixel of any scene (2026-12-12).

## Known load flakes and their verdicts

Failures that appeared in full runs and never reproduced alone. A new one is first re-run alone; if it never reproduces, it is
logged here as load-related and no test is loosened (`docs/agents/rules.md`).

- **v1.1.1 (Deferred):** three one-off failures in nine full runs, each a different test: `tasks-persistence` [desktop]
  got a `text/plain` stylesheet (the cause was assigned to v1.1.5's server: any file-system error looked like a 404),
  `bugs-b21` [mobile] timed out opening a popup (its helper retries since 120ccef), `tasks-unknown-fields` [mobile] saw an empty
  list after an import (alone 90 of 90).
- **v1.1.2 Finalize, Git Bash run 1 on e98a396:** two failures out of 1447: a Playwright trace-file open error at context close
  (`tasks-persistence` [desktop]) and `ERR_BLOB_OUT_OF_MEMORY` (`tasks-unknown-fields` [mobile]). Diagnosis (workflow
  `wf_1fa6adfe-e27`, an Opus analyst and an Opus skeptic): **infrastructure**, I/O and memory pressure at 8 workers. Alone:
  30 of 30, 150 of 150, and both files 333 of 333 in desktop, tablet and mobile. Run 2 on the same commit passed. If
  `ERR_BLOB_OUT_OF_MEMORY` recurs, run the two specs on `main` under load before deciding.
- **`NotReadableError` on stored blobs, more often since v1.1.3's B21** (one entry, not one-offs). A stored file that a
  test (`readFiles`, three attempts) and the app could no longer read, in Chromium under full-run load, each time passing
  alone: in v1.1.3's build after B21, `sync-save-as-new:62` [desktop], `tasks-submit-once:56` [tablet] and
  `tasks-unknown-fields:145` [mobile] (all four files of the page at once); in its Finalize, PowerShell run 1 on 540e361,
  `tasks-submit-once:38` [desktop] (alone 270 of 270 for the spec). None in the build's three full runs before B21. The
  kind is older: once in v1.1.0's fix loop 2 (`infra/seed.spec.js`, no classic code) and once in v1.1.2's fix loop 1
  (with `ERR_BLOB_OUT_OF_MEMORY`), both while two suites ran at once. Diagnosis `wf_d644ea41-e44` (an Opus analyst and
  an Opus skeptic): load-related, Chromium's blob reading under memory pressure (a broken blob in the registry, or a
  page that can no longer read any blob; the evidence can't tell them apart), and no classic path produces it. The
  parent's audit `wf_38e87b86-d46`: v1.1.3's blob work adds no load that matters (nothing grows, a draw reads no more
  bytes than `main`'s), but its 32-byte head read, the first byte read while drawing, can show a failing blob store in
  more tests. When it recurs: from v1.1.4, `readFiles`' message says whether a fresh blob reads in the page and whether
  the record reads in a new page; sample free memory during the full runs (as in v1.1.2's and v1.1.3's Finalize), and
  note the failure's time.
- **v1.1.3 (build, review, fix loops and Finalize), each passed alone:**
  - the build: `tasks-persistence:245` [desktop] (logged then as the click timeout it ended) and `sync-save-as-new:62`
    [mobile], both "Unexpected end of JSON input";
  - the review's sweep: two Firefox `bugs-b21` teardown errors (`browserContext.close` after the test bodies passed;
    alone, and in three more runs of the file);
  - fixer A's run of the classic folder in desktop: `queue-processor:454` "a queue append that fails" ("Unexpected end
    of JSON input"), `store-two-tabs` "an accepted confirm removes the attachment at once", `untrusted-svg-error`; and two
    tablet console-guard failures from `ERR_NETWORK_CHANGED` (a network change on the machine; 18 of 18 alone);
  - loop 1's recheck: `sync-notices:117` [desktop] (`download.path: canceled`), `rest-settings-writes:94` [tablet] (a
    60 s click timeout), `tasks-persistence:104` [mobile] ("Unexpected end of JSON input"), each 3 of 3 alone;
  - loop 2's: `untrusted-odd-fields:90` [desktop], no card 10 s after an import (alone 3 of 3, and 100 of 100 repeated).
    It passed in every run of v1.1.3's Finalize; if it fails again, look for a race in the import first;
  - Finalize, on 540e361 at 8 workers: PowerShell run 2, `tasks-persistence:50` [tablet], "Unexpected end of JSON
    input" while the page loaded; run 3, `tasks-submit-once:47` [tablet], a page load that never finished in 60 s, at a
    memory peak (each alone 90 of 90). PowerShell run 1's failure is the `NotReadableError` entry above. Run 4 at 6
    workers passed.
- **"Unexpected end of JSON input" has never been a test's own error.** Playwright's worker gets it as an uncaught
  error whose stack holds no frame of the test's code, fails whichever test is running, at any step ("Close context"
  included), and stops; the test's own steps may run on and pass. Three times in v1.1.2's runs and five in v1.1.3's,
  each time a different test, each passing alone. Where it comes from inside Playwright isn't known.
- **v1.1.4 (build and fix loop 1), on the new machine at 8 workers:** WebKit `store-putback-events` C4 and C9, each a
  60 s `page.goto` timeout while two worktrees ran suites, each 3 of 3 alone. Finalize's run at 14 workers, alone, was
  clean.
- The load-class failure strings to grep a log for: `ERR_BLOB_OUT_OF_MEMORY`, `NotReadableError`, `UNKNOWN: unknown error`,
  `Close context`, `Target crashed`, `0xC0000142`, `ERR_NETWORK_CHANGED`, `download.path: canceled`, `Unexpected end of
  JSON input`, and 60 s timeouts.

## Open owner items

The owner's pending questions, with the default that applies, are in the table "Open owner items" at the end of
[docs/decisions.md](../decisions.md). Read it before asking the owner anything, and do not re-ask what is marked there.
The owner's standing instructions are in the same file, "Standing instructions".
