# State of the work

The one file a new session reads first to learn where the work stands. It is **rewritten in place, never a log**: the
history is in the progress files (`docs/progress/vX.Y.Z.md`), `checkpoints.md` and `git log`.

**Memory rule.** An agent memory note, if a session has one, is only a cache. Where it disagrees with this file, **the
repo wins**. A memory folder copied from another machine never overrides what is written here.

**Who edits it.** Only a Finalize commit (merges are serial, so no conflict) or a `chore/*` or `docs/*` branch. Never a
brief or build commit of a branch that runs in parallel with another. An owner event between merges is committed at once
(roadmap §2.8: a Log line on its branch, or the checkpoint log on a `docs/owner-events-<yyyy-mm-dd>` branch), and reaches
this file at the next Finalize.

**As of 2026-12-09, about 03:10 UTC**, on the original machine (Windows 11, 16 logical CPUs, 31.5 GB RAM).

## Now

- The overhaul runs through roadmap §7 in order. v1.1.0, v1.1.1 and v1.1.2 are merged; v1.1.3 is being built; v1.1.5 is
  built and reviewed and waits for its turn; v1.1.4 has no brief yet (it starts after v1.1.3 merges).
- `chore/handover` is merged (the merge after 5f7d165): the repo carries everything a fresh clone needs, because the
  owner moves development to a new machine in a new session right after CP-1 (`docs/agents/new-machine.md`).
- **Next step for a parent:** follow the merge order below; the open branch table says what each branch waits for.

## Open branches

Tips are the commits at the time of writing; trust `git log`, and check each tip against this table (roadmap §2.5).

| Branch | Base | Tip | Status | Next step | Docs for Finalize pending in its progress file |
|---|---|---|---|---|---|
| `v1.1.3-files-untrusted` (★, classic files and untrusted content) | `main` (5f7d165) | 9ddc403 (brief 928b4ea) | building (a Sonnet build workflow in parts: files, imports, untrusted, integrate) | its review, then fix loops, then Finalize | its CLAUDE.md and helpers README edits (the integrate step lists them); the PDF evidence copy under `docs/progress/v1.1.3/pdfcheck/` (see `docs/progress/README.md`, Evidence). **Reconcile its machine-move text with `docs/agents/new-machine.md`** (its CLAUDE.md Ports bullet from "That number was chosen ..." to "... an agent run never does."; `tests/helpers/README.md`'s "Load" paragraph and the section "A fresh clone, and a machine change"): after merging `main`, replace it with one pointer, "Worker sizing on another machine and a fresh clone's one-time setup: `docs/agents/new-machine.md`", and cut the helpers README section to "See `docs/agents/new-machine.md` (setup, downloads asked once and run by the parent, worker sizing) and `docs/progress/state.md`. The owner pushes; agents never do." Leave the Ports sentence and the Load line otherwise as they are on `main`, so that v1.1.5's "Docs for Finalize" still apply |
| `v1.1.5-prod-server` (★, production static server) | `main` (cut at 8f9df95) | 3d4fa30 | waiting to merge (the addendum f98e040..3d4fa30 added `MP_WORKERS`, the `run-e2e.mjs` argument check and printout, and `engines` plus `.nvmrc`; reviewed) | first the parent's fix of the addendum recheck's nit (`checkE2eArgs` also refuses a `-g` or `-c` value that contains a `j`, such as `-gjson`: scan a short-flag bundle only up to its first flag that takes a value), with a unit test; then its Finalize after v1.1.4 merges: merge `main` in, apply its "Docs for Finalize" to `CLAUDE.md` and `tests/helpers/README.md`, P4's roadmap edits for §7 v1.8.0, `npm test`, Summary, tick §7, merge | the whole "Docs for Finalize" section of `docs/progress/v1.1.5.md`, now including the `MP_WORKERS` lines; its replacement targets may have been reworded by v1.1.3's merge: apply them in meaning |

Worktrees live under `.claude/worktrees/<dir>` (the branch name with `/` replaced by `-`); recreate one on a new machine as
`docs/agents/new-machine.md`, section 5, says.
Merged branches are kept; they are not listed here.

## Merged so far

| Version | Merge commit on `main` | Notes |
|---|---|---|
| v1.1.0 test harness | 50103a0 | dev server, Playwright, helpers, console guard, characterization suite |
| v1.1.1 vendored libraries and CSP | 8f9df95 | `vendor/`, classic's CSP on in every test, Firefox and WebKit `@smoke` |
| v1.1.2 classic multi-tab and data safety | 5f7d165 | `js/store.js`, the seal, the settle, the Put back question; B29 deferred to v1.1.4 |

## Merge order (roadmap §7)

1. v1.1.3 (`chore/handover`, which touches no app code, merged before it).
2. v1.1.4 (brief to be written; carries B25 to B29 and the theme-validation item in `docs/decisions.md`, Open owner items).
3. v1.1.5 (merges `main` first; its Finalize applies the Docs for Finalize).
4. v1.1.6 = CP-1, with the tag `v1.1` on the signed-off merge commit; its entry also carries the doctor tool, the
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
| Original (Windows 11) | 16 logical | 31.5 GB | 8 (the default, half the cores) | `main` 5f7d165 | 339 | 70 | 1447 passed, 9 skipped | Git Bash 12.3 min, PowerShell 9.2 min |
| Original, v1.1.5's branch alone | 16 logical | 31.5 GB | 8 | v1.1.5 e06228a | 389 | 376 passed, 4 skipped (2 POSIX signals, 2 file symlinks) | not run for this row | not recorded |
| New machine (WSL 2) | | | | | | | | |

Skips by OS. Server: on Windows 4 skip (2 POSIX signals, 2 file symlinks; from v1.1.5), on Linux none of them. E2E: the 9
skips are the same on every OS, because the tests skip themselves by project, with their reason
(`grep -rn "test.skip(" tests/e2e`: the two `bugs-b05` tests outside the `nowebgl` project, 6; `bugs-b26` outside `mobile`,
2; one `rest-drag` case in `mobile`, 1); a WebKit check that cannot store a Blob is an `untestable` annotation, not a skip.
So a new machine's e2e total (passed plus skipped) must equal the row above. The final `state.md` (roadmap §8, CP-1 item
11.2) lists the skipped tests by suite, with the reason for each, so the new machine's baseline can be compared against it.

At the default 8 workers, one full run took this machine's free RAM from 10.6 GB to under 1 GB (v1.1.2's Finalize). That is why
workers are sized per machine (`docs/agents/new-machine.md`, roadmap §6 Load) and never copied from this row.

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
- The load-class failure strings to grep a log for: `ERR_BLOB_OUT_OF_MEMORY`, `NotReadableError`, `UNKNOWN: unknown error`,
  `Close context`, and 60 s timeouts.

## Open owner items

The owner's pending questions, with the default that applies, are in the table "Open owner items" at the end of
[docs/decisions.md](../decisions.md). Read it before asking the owner anything, and do not re-ask what is marked there.
The owner's standing instructions are in the same file, "Standing instructions".
