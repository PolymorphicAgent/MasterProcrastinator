# A new machine, or a fresh clone

For the owner and for a new session that starts with nothing but this repository: no agent memory, no scratchpad, no
workflow scripts, no npm cache, no Playwright browsers, no worktrees. Everything such a session needs is in the repo; this
page says how to get it running. It is written for **Windows 11 with WSL 2** (the owner's new machine, an RTX 3060 Ti
included), with a short native-Windows variant at the end.

## 0. The first message (the owner pastes this into the new session)

Start the session on **Opus, effort high**, in the WSL environment (section 2). Choose the permission mode yourself: a
workflow whose subagents hit a permission prompt stalls silently. Then paste:

> You are the parent session (Opus, effort high) for the Master Procrastinator overhaul. This is a new machine: Windows 11
> with WSL 2, and the repository is a fresh clone inside the distro. Read CLAUDE.md, docs/decisions.md (Standing
> instructions and Open owner items), docs/progress/state.md, and docs/roadmap.md sections 2 and 8, then follow
> docs/agents/new-machine.md. Before the first workflow, read docs/agents/README.md and docs/agents/rules.md: every agent
> prompt carries the rules block. Ask me once, with the source and size, before any download. Never push. If a memory note
> disagrees with the repository, the repository wins.

## 1. Before the move (on the old machine)

Matches the last item of CP-1 in roadmap §8; the parent does it, the owner pushes.

1. **A quiet point:** CP-1 is signed off and the annotated tag `v1.1` is on the signed-off merge commit; no workflow is
   running; every worktree is clean (`git -C <worktree> status --porcelain` prints nothing); each progress file's Status
   and last Log line are current; a paused run is closed with a Log line "paused for machine move, next: <step>"; the
   `refs/wip/*` backups stay in the old checkout and are not pushed (never deleted), or are turned into a branch if still needed.
   The move of 2026-12-11 came earlier, at v1.1.3's merge, by the owner's leave (`docs/decisions.md`, "Moving development
   to another machine"): its quiet point had no CP-1 sign-off and no tag `v1.1`, and CP-1 is signed off on the new machine.
2. **The final `state.md`** is written on a `docs/machine-move` branch and merged `--no-ff`: the branch tips, the old
   machine's last `npm test` counts and wall time at its worker count, the skipped tests by suite with the reason for each,
   and what is still pending (the Oracle host's retirement, any CP-1 follow-up).
3. **The owner pushes** (the parent never does), in a separate hand-off message that the parent sends once step 2's merge is
   on `main`: `git push origin main`, `git push origin v1.0 v1.1` (a tag that is already there is a no-op; before CP-1
   only `v1.0` exists), then `git push origin <branch>` for every branch that `git branch --no-merged main` lists (`v*`,
   `chore/*`, `docs/*`; a stack's root first; not `worktree-agent-*`). Check with `git branch -vv` (no "ahead") and
   `git ls-remote --heads --tags origin`, which must list `main`, `v1.0`, `v1.1` (once it exists) and each pushed branch
   at the same hash as `git rev-parse <ref>`. Pushing `main` does not deploy anything. The `refs/wip/*` refs are not
   pushed.
4. **One writer:** no commits on the old machine after the push. The old checkout stays untouched as a fallback until the
   new machine's baseline `npm test` passes (section 3, step 6).

## 2. The owner's one-time setup in WSL

Steps 1 to 5 and 7 before the first chat; step 6 after the new chat's `npm ci` (section 3, step 3); step 8 once the chat has
sized the workers. The new session cannot do them: some need `sudo` (agents never enter a password).

1. **WSL 2.** `wsl -l -v` lists your distro with VERSION 2. Ubuntu is assumed below; use your distro's equivalents.
2. **Git and Node 24 inside the distro** (not the Windows ones): git from the distro's packages, Node 24 through NodeSource
   (a system-wide `/usr/bin/node`, visible to `sudo` and to non-interactive shells; preferred). With nvm instead, its lines sit in `~/.bashrc` after Ubuntu's "not running
   interactively" guard, so a session's tool shell may find no `node` or the distro's old one: also run `nvm alias default 24`
   and, if the session still does not see it, make the lines load from `~/.profile`. `node -v` prints `v24.x`.
   `.nvmrc` says `24`, so `nvm install` and `nvm use` read it.
3. **Clone inside the distro, never under `/mnt/c`** (that is a network file system: slow, and file watching breaks), at a
   short path such as `~/src/master-procrastinator`. It must be a **full clone**: no `--depth`, no `--single-branch`,
   because `/__dev/ref/` copies of older commits (`live1.0`, and `cp1` after CP-1) need the history and the tags.
   `git fetch --tags` afterwards if in doubt; `git rev-parse --is-shallow-repository` prints `false`.
4. **The git identity:** `git config user.name` and `git config user.email` (your choice; the commits carry them). Line
   endings need nothing: `.gitattributes` forces LF.
5. **Recommended, the VM's size:** `%UserProfile%\.wslconfig` with `[wsl2]`, `memory=` about three quarters of the machine's
   RAM and `processors=` the logical CPU count (the default is all of them), then `wsl --shutdown` and reopen the distro.
   Without it WSL 2 gets half of the host's memory, and a full run needs about 2.5 GB per worker (section 4).
6. **The browsers' system libraries**, after the chat's `npm ci` (the chat asks you, section 3, step 3): in the repo, run
   `sudo env "PATH=$PATH" ./node_modules/.bin/playwright install-deps chromium firefox webkit` (the `env` keeps nvm's Node
   visible to `sudo`). If `./node_modules/.bin/playwright` does not exist, stop: `npx` would download another Playwright
   and run it as root. This also downloads system packages from your distro's mirrors (a few hundred MB). Run it in a WSL
   terminal of your own (Windows Terminal, your distro), since the session's built-in terminal may be missing.
7. **Claude's desktop app, Code tab:** start a new session, open the environment selector under the prompt box, pick your
   distro under the "WSL" heading, then choose the folder with its Linux path (`/home/<you>/src/master-procrastinator`).
   Docs: <https://code.claude.com/docs/en/desktop-wsl>. In a WSL session there are no plugins; connectors and the built-in
   terminal may be missing; and the file pane is view-only. The dev server the session starts is reachable from Windows
   browsers at `http://localhost:<port>` (WSL 2 forwards localhost).
8. **The session's model and permission mode are yours:** Opus at effort high (section 0). The worker count comes last,
   once the chat has measured the machine (end of section 4). There is no tracked `.claude/settings.json`; adding one is your
   call (`docs/decisions.md`, Open owner items).

## 3. The new chat's first steps

1. Read what section 0 says, then `git status`, `git log --oneline -5`, and `node -v` (must be 24). If `node -v` is not 24 in
   the session's own shell, stop and ask the owner to install Node 24 with NodeSource, or to make nvm's lines load from
   `~/.profile`. Never install Node yourself.
2. Tell the owner the downloads in one message and **ask once**, with source and size:
   - `npm ci` online: a few MB from the npm registry, about 19 MB on disk (`@playwright/test` 1.64.1 and its dependencies).
     Afterwards `git status` must show `package-lock.json` unchanged. Later worktrees run `npm ci --offline` from the npm
     cache this fills.
   - `npx playwright install chromium firefox webkit` for the pinned 1.64.1: chromium (the headless
     shell that most projects use, and the full build that the `forcedark` project needs), ffmpeg, firefox and webkit from
     Playwright's download host, about 1.25 GB on disk (measured on Windows), less to download.
   - `git fetch --tags` from origin (GitHub, a few KB), only if a tip or tag `state.md` names is missing.

   Subagents never download anything; the parent runs these commands itself after the owner says yes.
3. Run them. Then ask the owner to run section 2's step 6, and wait for the answer before any test.
4. **The environment check.** `npm run doctor`: read-only, no network. It prints the OS and shell, Node (against
   `engines` in `package.json`), git state (shallow or not, the pinned `live1.0` commit and the tags), the
   `@playwright/test` version (against the pin) and whether each browser executable exists, CPUs, RAM, disk and the path
   length, and the suggested `MP_WORKERS` (section 4), with a fix command under each failure. It exits 1 if a check
   failed. To look at one thing by hand: `node -v`; `git rev-parse --is-shallow-repository` (must print `false`) and
   `git cat-file -t 8a5ced6cd1fb22e17640323fd145ccae3582c13b` (must print `commit`); `git tag -l` (`v1.0`, and `v1.1` after
   CP-1); `./node_modules/.bin/playwright --version`.
5. **Size the workers** (section 4).
6. **The baseline.** `npm test` on `main`, with `MP_WORKERS` set (section 4), before any new work. Compare the counts with `docs/progress/state.md`'s machine profiles (the old machine's last rows; the
   move of 2026-12-11 came before CP-1): each suite's total (passed plus skipped plus failed) must match. Expected
   here: every test that the old machine's last rows list as skipped for being POSIX-only
   passes here, so those suites have that many more passes and that many fewer skips (4 in the server suite when this was
   written: 2 POSIX signals, 2 file symlinks; `state.md` lists the current ones). Every other count is the same. A WebKit check whose `untestable` annotation disappears is a reduced check becoming full (section 7).
   A failure that exists only here is **never skipped to get green**: it gets a `chore/first-run-wsl` branch, a fix reviewed
   like any change, and the owner is told in one line. Record the new machine's profile (CPUs, RAM, workers, counts, wall
   time) in `state.md`'s empty row on a `chore/*` branch.
7. Resume the work (roadmap §2.5: `state.md`, then `git branch -r --no-merged origin/main`, then each branch tip against
   `state.md`'s table) only after the baseline passes, or after the owner, told about the `chore/first-run-wsl` branch,
   says to go on.

## 4. Resource check and worker sizing

The owner's instruction (2026-12-08): "I plan on moving development to a more powerful machine, in a new session, after
the first checkpoint. So- please leave the number of workers configurable, and write down that a new chat should test
available resources and size workers accordingly."

**Workers are sized per machine.** A new chat on a new machine first tests the available resources (`npm run doctor`:
logical CPUs, free and total RAM, free disk), sets `MP_WORKERS`, runs one full `npm test`, and records the profile and the
counts in `docs/progress/state.md`.

- **Measure inside WSL**, because the VM's limits are what the tests get, not the host's: `nproc`, `free -m`, and `df -h .`
  on the repo's file system.
- **Starting point:** `max(1, min(floor(cpus / 2), floor((free GB - 2) / 2.5)))`: this is the number `npm run doctor`
  prints as the formula, and it suggests `min(formula, 8)` as `MP_WORKERS`. The 2.5 GB is v1.1.3's suite (1915 e2e tests)
  on Windows: at 8 workers a full run took free RAM from 19.5 GB to under 0.1 GB at its peaks, about 2.4 GB per worker.
  "Free RAM" means available memory, in GiB: the `available` column of `free -m` divided by 1024 (not the `free` column,
  which leaves out the page cache); doctor reads it from `os.freemem()`, which is the same figure on Linux.
- **Above 8 is unproven.** Raise it only after two clean full runs with at least 2 GB free at the lowest point and no
  load-class failure (`ERR_BLOB_OUT_OF_MEMORY`, a trace-file `UNKNOWN` error, 60 s timeouts; `docs/agents/rules.md`).
  To see the lowest free memory, run the suite under `npm run doctor -- --watch -- npm test`: it samples the free RAM every
  5 seconds, and when the command ends it prints the minimum, the wall time and how many load-class strings the output held
  (and "min free < 2 GB: fewer workers" below 2 GB). Its exit status is the command's.
- **Never copy another machine's number.** This repository was developed on 16 logical CPUs and 31.5 GB at 8 workers. In
  v1.1.2 that was about 1.2 GB per worker (free RAM from 10.6 GB to under 1 GB); in v1.1.3 about 2.4 GB, with the commit
  charge near its limit, and each of the three PowerShell full runs of its Finalize had one load failure at such a peak.
  At 6 workers (its process limited to 12 CPUs), v1.1.3's PowerShell run 4 passed with free RAM never below
  14.8 GB and at most 43 browser processes, in 11.9 min against 13.3 to 15.9 min at 8.
- **Never pass `--workers`.** The count comes from `MP_WORKERS` only (a positive integer: anything else stops the run before
  a test starts); the `@timing` pass stays at one worker whatever it says. Without `MP_WORKERS` the config takes half of the
  logical CPUs.
- **Concurrent suites share the budget:** the parent runs at most 2 full e2e suites at once across worktrees, and the sum
  of their `MP_WORKERS` stays within the number sized above. One worktree never runs two at once. Raising the cap of 2 on
  this bigger machine is the parent's reviewed change, recorded in `state.md`, not a default.

Set it for one command in bash: `MP_WORKERS=4 npm test`; in PowerShell: `$env:MP_WORKERS=4; npm test`. Record the chosen value only in
`state.md`, never in a tracked config.

**Giving the number to the session.** A value set in the parent's shell does not reach a subagent's commands. The parent
tells the owner the number. The owner creates the git-ignored `.claude/settings.local.json` with
`{"env":{"MP_WORKERS":"N"}}` (or tells the parent to), then restarts the session so the value applies; the parent never
writes a settings file without the owner's yes. Until then the parent writes `MP_WORKERS=N` into every command and every
subagent prompt (`{MP_WORKERS}` in `docs/agents/rules.md`).

## 5. Recreating the worktrees

A fresh clone has `main` and no worktrees. For each open branch `state.md` lists (it must also appear in
`git branch -r --no-merged origin/main`):

```bash
# <dir> is the branch name with / replaced by -; git makes the local branch from origin/<branch>
git worktree add .claude/worktrees/<dir> <branch>
(cd .claude/worktrees/<dir> && npm ci --offline)
```

A fresh clone already has every pushed branch and tag; fetch only if `state.md`'s tips are ahead of `origin/*` and the owner
approved it.

Check each tip with `git log --oneline -3 <branch>` against `state.md`. `npm ci --offline` fails with `ENOTCACHED` if the
first online `npm ci` was never done on this machine: that is the signal to do section 3, step 2. The browsers are shared by
every worktree. A worktree's server is its own `server/mp-server.mjs` (docs/codebase.md, Running it).

## 6. Ports

Put one line in the download message: "Is anything of yours on port 8080 here?" Agents never need the answer, because they
bind only free ports (`--port 0` or `MP_PORT`). `.claude/launch.json` keeps the `site` preview on 8080 (a unit test pins
it); if 8080 is busy, use `PORT=8081 npm run serve` (PowerShell: `$env:PORT=8081; npm run serve`). The rule "never bind 8080, 8090 or 8191" is the old
machine's: on any machine, agents and tests never bind a fixed port. Loopback binds raise no firewall prompt; a prompt means
something binds `0.0.0.0` and must be reported.

## 7. Platform notes

- **POSIX-only tests run here for the first time.** `shutdown.test.js` sends a real SIGTERM and SIGINT to a child server,
  the file-symlink cases of the server tests run, and the case-sensitive path branch is exercised. These were skipped on
  Windows (2 signals, 2 file symlinks), so a Linux run reports fewer skips. Their first failure is a real finding, not noise.
- **WebKit's Blob-in-IndexedDB probe** (`canStoreBlob` in `tests/e2e/classic/smoke-engines.spec.js`) fails on Windows,
  where Playwright's WebKit cannot store a Blob. It may pass on Linux, so the reduced WebKit checks can become full ones. Good news, but check it
  and update the "Untestable here" lists that name it.
- **Junctions versus symlinks:** the server tests make a directory junction on Windows and a symlink on POSIX.
- **File modes** (0600): checked by `tools/check-container.mjs` (its probe file in the data folder, inside the container) and
  by v1.8 (the key files), on POSIX only, and meaningful in the WSL file system, not under `/mnt/c`.
- **Fonts:** Segoe UI is absent off Windows. Width-sensitive checks (`bugs-b03`, `bugs-b26`) may differ; a difference is the
  first-run branch's to explain, not to hide.
- **The look check** (`tools/look.mjs`) was calibrated on Windows (its noise floor of 64 pixels). Before the first Finalize
  here, run `node tools/look.mjs --base . --head .` from the main checkout once: it must report 0 differences. The noise
  floor is not zero on a same-tree run: it prints "0 differences (N more within the noise floor of 64 pixels)", and on the
  WSL machine N was 1 or 2, the largest entry 49 pixels (the Settings scene at 1440 px, the dialog's lower shadow edge). A
  "withinNoise" entry is expected, not a fault, as long as it stays at or under `--noise`. Record the largest count in
  `state.md`, as a measured number, never as 0. If it reports a difference, do not raise `--noise` or edit the tool on the
  spot: open the `-diff.png` images, say what differs, and fix the tool on a `chore/*` branch, reviewed like any change,
  before a Finalize relies on it.
- **Shells:** in WSL the login shell (bash) is the shell `npm test` must pass in. On the Windows side of the same machine it
  must also pass (below).
- **A Linux container check** (`tools/check-container.mjs`) runs inside the container on the homelab host (`deploy/README.md`),
  not here: nothing in this repository's tests builds or runs an image.

## 8. The Windows side of the same machine

Development runs in WSL, but the owner uses Windows and the Windows code paths (junctions, case folding, `cmd.exe` quoting of
the npm scripts) must keep passing. **Each checkpoint candidate gets one `npm test` run on the Windows side, before the
checkpoint message**, on the candidate commit while no WSL suite runs (the two share the machine's budget), so a failure can
still stop a deploy.

- **Who does what.** The owner installs Git for Windows and Node 24 for Windows once (installers need administrator rights).
  The parent asks once, with source and size, for that clone's `npm ci` (a few MB, about 19 MB on disk) and
  `npx playwright install chromium firefox webkit` (about 1.25 GB on disk), and runs them from WSL:
  `powershell.exe -NoProfile -Command 'Set-Location C:\src\master-procrastinator; npm.cmd ci'`, then the same with
  `npx.cmd playwright install chromium firefox webkit`. The clone is outside WSL, at a short path outside OneDrive and
  Dropbox (for example `C:\src\master-procrastinator`).
- **Making the clone, the first time (no network, no push):** create it from the Windows side, so that its folders are
  ordinary case-insensitive Windows folders. A folder that WSL creates under `/mnt/c` is case-sensitive by default (the
  drvfs option `case=dir`), and the folders made inside it inherit that, so a clone made by WSL's git would not test case
  folding. From WSL: `git.exe init 'C:\src\master-procrastinator'`, then
  `git.exe -C 'C:\src\master-procrastinator' config core.longpaths true`, then check with
  `fsutil.exe file queryCaseSensitiveInfo 'C:\src\master-procrastinator'`, which must say that it is disabled. Use single
  quotes everywhere: bash would eat the backslashes.
- **Getting the commit:** from WSL, `git -C /mnt/c/src/master-procrastinator fetch --tags ~/src/master-procrastinator <branch>`
  (the owner's WSL clone is the source; `--tags`, because `/__dev/ref/cp1/` and `cp2b/` need `v1.1` and `v1.3`), then
  `git.exe -C 'C:\src\master-procrastinator' checkout --detach <commit>`, with `<commit>` the candidate's full hash
  (`git rev-parse <branch>` in the WSL clone), and check that `git.exe -C 'C:\src\master-procrastinator' rev-parse HEAD`
  prints it. If either git reports "dubious ownership", repeat that one command with
  `-c safe.directory='<the path git prints>'` right after `git` or `git.exe`. Never change the global git config.
- **Running it from the WSL session:**
  `powershell.exe -NoProfile -Command 'Set-Location C:\src\master-procrastinator; $env:MP_WORKERS=<n>; npm.cmd test'`, as
  a background task of the session's tool. Use single quotes, so bash passes `$env:` to PowerShell unchanged. Use
  `npm.cmd`, not `npm`: under Windows PowerShell's default execution policy (Restricted on Windows 11) `npm` resolves to
  `npm.ps1` and is refused, while `npm.cmd` runs the same scripts in `cmd.exe`; never change the policy for the owner. A
  variable set in bash reaches a Windows process only through `WSLENV`, so set it inside the command as shown; otherwise
  the Windows run falls back to half the cores. If interop is off, the owner runs the same command in a Windows terminal
  (Git Bash or PowerShell) and pastes the last lines.
- A failure that exists only on Windows gets a branch like any other. Record the commit, counts and wall time in
  `docs/progress/checkpoints.md`.

## 9. The GPU (optional)

The tests keep **software WebGL** (SwiftShader, `--enable-unsafe-swiftshader`) on purpose, so results never depend on a GPU. In
WSL 2 a browser can reach the RTX 3060 Ti only through Mesa's d3d12 layer, which is experimental. The new chat may time one
full e2e run with hardware WebGL, and adopt it **only as its own reviewed change**, if it is faster and equally stable
across two full runs. There is no other GPU work.

## 10. Native Windows instead of WSL

If the session runs in a plain Windows folder: the same steps, with these differences. Clone to a short path outside OneDrive
and Dropbox (under about 60 characters), `git config core.longpaths true`; Node 24 for Windows; `npm ci`, then
`npx playwright install chromium firefox webkit` (no `install-deps`); the resource check in PowerShell
(`[Environment]::ProcessorCount`, `Get-CimInstance Win32_OperatingSystem | Select-Object TotalVisibleMemorySize, FreePhysicalMemory`,
`Get-PSDrive`); `$env:MP_WORKERS=4; npm test`; and `npm test` must pass in **both Git Bash and PowerShell** (as it did on the old
machine). In PowerShell, if `npm` is refused because running scripts is disabled, use `npm.cmd` (never change the
execution policy for the owner). Everything else (the first message, the downloads, the baseline, worktrees, ports) is the
same.
