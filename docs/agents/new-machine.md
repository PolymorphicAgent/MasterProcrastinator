# A new machine, or a fresh clone

For the owner and for a new session that starts with nothing but this repository: no agent memory, no scratchpad, no
workflow scripts, no npm cache, no Playwright browsers, no worktrees. Everything such a session needs is in the repo; this
page says how to get it running. It is written for **Windows 11 with WSL 2** (the owner's new machine, an RTX 3060 Ti
included), with a short native-Windows variant at the end.

Markers: **(from v1.1.5)** and **(from v1.1.6)** name things that exist only once those versions have merged; until
then the manual commands next to them are the way. v1.1.6's review removes every marker here (it is an acceptance item).

## 0. The first message (the owner pastes this into the new session)

Start the session on **Opus, effort high**, in the WSL environment (section 2). Choose the permission mode yourself: a
workflow whose subagents hit a permission prompt stalls silently. Then paste:

> You are the parent session (Opus, effort high) for the Master Procrastinator overhaul. This is a new machine: Windows 11
> with WSL 2, and the repository is a fresh clone inside the distro. Read CLAUDE.md, docs/decisions.md (Standing
> instructions and Open owner items), docs/progress/state.md, and docs/roadmap.md sections 2 and 8, then follow
> docs/agents/new-machine.md. Ask me once, with the source and size, before any download. Never push. If a memory note
> disagrees with the repository, the repository wins.

## 1. Before the move (on the old machine)

Matches the last item of CP-1 in roadmap §8; the parent does it, the owner pushes.

1. **A quiet point:** CP-1 is signed off and the annotated tag `v1.1` is on the signed-off merge commit; no workflow is
   running; every worktree is clean (`git -C <worktree> status --porcelain` prints nothing); each progress file's Status
   and last Log line are current; a paused run is closed with a Log line "paused for machine move, next: <step>"; the
   `refs/wip/*` backups are dropped as history, or turned into a branch if still needed.
2. **The final `state.md`** is written on a `docs/machine-move` branch and merged `--no-ff`: the branch tips, the old
   machine's last `npm test` counts and wall time at its worker count, and what is still pending (the Oracle host's
   retirement, any CP-1 follow-up).
3. **The owner pushes** (the parent never does): `git push origin main`, `git push origin v1.1`, then
   `git push origin <branch>` for every branch that `git branch --list 'v*' --no-merged main` lists (a stack's root first).
   Check with `git branch -vv` (no "ahead") and `git ls-remote --heads --tags origin`. Pushing `main` does not deploy
   anything. The `refs/wip/*` refs and old local-only branches are not pushed; losing them is fine.
4. **One writer:** no commits on the old machine after the push. The old checkout stays untouched as a fallback until the
   new machine's baseline `npm test` passes (section 3, step 6).

## 2. The owner's one-time setup in WSL

Do these before the first chat. The new session cannot do them: some need `sudo` (agents never enter a password).

1. **WSL 2.** `wsl -l -v` lists your distro with VERSION 2. Ubuntu is assumed below; use your distro's equivalents.
2. **Git and Node 24 inside the distro** (not the Windows ones): git from the distro's packages, Node 24 through nvm or
   NodeSource. `node -v` prints `v24.x`. (From v1.1.5, `.nvmrc` says `24`, so `nvm install` and `nvm use` read it.)
3. **Clone inside the distro, never under `/mnt/c`** (that is a network file system: slow, and file watching breaks), at a
   short path such as `~/src/master-procrastinator`. It must be a **full clone**: no `--depth`, no `--single-branch`,
   because `/__dev/ref/` copies of older commits (`live1.0`, and `cp1` after CP-1) need the history and the tags.
   `git fetch --tags` afterwards if in doubt; `git rev-parse --is-shallow-repository` prints `false`.
4. **The git identity:** `git config user.name` and `git config user.email` (your choice; the commits carry them). Line
   endings need nothing: `.gitattributes` forces LF.
5. **Optional, the VM's size:** `%UserProfile%\.wslconfig` with `[wsl2]`, `memory=` about three quarters of the machine's RAM and
   `processors=`, then `wsl --shutdown` and reopen the distro. Without it WSL 2 takes a share of the host's memory by default.
6. **The browsers' system libraries**, once the repo has `node_modules` (the new chat runs `npm ci`, section 3): in the repo, run
   `sudo env "PATH=$PATH" npx playwright install-deps chromium firefox webkit` (the `env` keeps nvm's Node visible to `sudo`).
7. **Claude's desktop app, Code tab:** start a new session, open the environment selector under the prompt box, pick your
   distro under the "WSL" heading, then choose the folder with its Linux path (`/home/<you>/src/master-procrastinator`).
   Docs: <https://code.claude.com/docs/en/desktop-wsl>. In a WSL session there are no plugins, connectors and the built-in
   terminal may be missing, and the file pane is view-only. The dev server the session starts is reachable from Windows
   browsers at `http://localhost:<port>` (WSL 2 forwards localhost).
8. **The session's model and permission mode are yours:** Opus at effort high (section 0). To give the session and its
   subagents a worker count, create the git-ignored `.claude/settings.local.json` once the number is known (section 4):
   `{"env":{"MP_WORKERS":"4"}}` (use your number). There is no tracked `.claude/settings.json`; adding one is your call
   (`docs/decisions.md`, Open owner items).

## 3. The new chat's first steps

1. Read what section 0 says, then `git status`, `git log --oneline -5`, and `node -v` (must be 24).
2. Tell the owner the downloads in one message and **ask once**, with source and size:
   - `npm ci` online: about 19 MB from the npm registry (`@playwright/test` 1.64.1 and its dependencies). Afterwards
     `git status` must show `package-lock.json` unchanged. Later worktrees run `npm ci --offline` from the npm cache this fills.
   - `npx playwright install chromium firefox webkit` for the pinned 1.64.1: about 1.25 GB from Playwright's download host
     (Chromium also brings the headless shell and the full build that the `forcedark` project uses).

   Subagents never download anything; the parent runs these two commands itself after the owner says yes.
3. Run them. Then the owner runs section 2's step 6 if it is not done.
4. **The environment check.** `npm run doctor` **(from v1.1.6)**: it prints the OS, Node, git state (shallow or not, the
   pinned `live1.0` commit and tags), the `@playwright/test` version, the browser executables, CPUs, RAM, disk and the path
   length, and suggests `MP_WORKERS`. Until it exists, check by hand: `node -v`; `git rev-parse --is-shallow-repository`
   (must print `false`) and `git cat-file -t 8a5ced6cd1fb22e17640323fd145ccae3582c13b` (must print `commit`); `git tag -l`
   (`v1.0`, and `v1.1` after CP-1); `npx playwright --version`; and the resource check in section 4.
5. **Size the workers** (section 4).
6. **The baseline.** `npm test` on `main`, with `MP_WORKERS` set, before any new work. Compare the counts with
   `docs/progress/state.md`'s machine profiles (the old machine's CP-1 row): the unit and e2e counts should match; the
   skip count differs on purpose (section 7). A failure that exists only here is **never skipped to get green**: it gets a
   `chore/first-run-wsl` branch, a fix reviewed like any change, and the owner is told in one line. Record the new
   machine's profile (CPUs, RAM, workers, counts, wall time) in `state.md`'s empty row on a `chore/*` branch.
7. Resume the work: roadmap §2.5 (`state.md`, then `git fetch --tags` if the network was approved, then
   `git branch -r --no-merged origin/main`, then each branch tip against `state.md`'s table).

## 4. Resource check and worker sizing

The owner's instruction (2026-12-08): "I plan on moving development to a more powerful machine, in a new session, after
the first checkpoint. So- please leave the number of workers configurable, and write down that a new chat should test
available resources and size workers accordingly."

**Workers are sized per machine.** A new chat on a new machine first tests the available resources (`npm run doctor`
**(from v1.1.6)**, or until it exists: logical CPUs, free and total RAM, free disk), sets `MP_WORKERS` **(from v1.1.5)**,
runs one full `npm test`, and records the profile and the counts in `docs/progress/state.md`.

- **Measure inside WSL**, because the VM's limits are what the tests get, not the host's: `nproc`, `free -g`, and `df -h .`
  on the repo's file system.
- **Starting point:** `min(floor(cpus / 2), floor((free RAM in GB - 2) / 1.5))`, at least 1.
- **Above 8 is unproven.** Raise it only after two clean full runs with at least 2 GB free at the lowest point and no
  load-class failure (`ERR_BLOB_OUT_OF_MEMORY`, a trace-file `UNKNOWN` error, 60 s timeouts; `docs/agents/rules.md`).
  To see the lowest free memory, sample it during the run, for example `while true; do free -m | awk 'NR==2{print $7}'; sleep 5; done`
  as a separate background task of the session's tool, stopped by its task id afterwards (`npm run doctor -- --watch -- npm test`
  does it from v1.1.6).
- **Never copy another machine's number.** This repository was developed on 16 logical CPUs and 31.5 GB at 8 workers, which
  is about 1.2 GB per worker and took free RAM from 10.6 GB to under 1 GB.
- **Never pass `--workers`.** The count comes from `MP_WORKERS` only; the `@timing` pass stays at one worker whatever it says.
- **Concurrent suites share the budget:** the sum of their `MP_WORKERS` stays within the number sized above.

Set it for one command in bash: `MP_WORKERS=4 npm test`; in PowerShell: `$env:MP_WORKERS=4; npm test`. For the session and its
subagents, put it in `.claude/settings.local.json` (section 2, step 8) or write it into each subagent prompt
(`{MP_WORKERS}` in `docs/agents/rules.md`): a value set in the parent's shell does not reach a subagent's commands. Record
the chosen value only in `state.md`, never in a tracked config.

## 5. Recreating the worktrees

A fresh clone has `main` and no worktrees. For each open branch `state.md` lists (it must also appear in
`git branch -r --no-merged origin/main`):

```bash
git fetch origin
git worktree add .claude/worktrees/<branch> <branch>     # git makes the local branch from origin/<branch>
cd .claude/worktrees/<branch> && npm ci --offline && cd -
```

Check each tip with `git log --oneline -3 <branch>` against `state.md`. `npm ci --offline` fails with `ENOTCACHED` if the
first online `npm ci` was never done on this machine: that is the signal to do section 3, step 2. The browsers are shared by
every worktree. A worktree's server is its own `server/mp-server.mjs` (CLAUDE.md, Running it).

## 6. Ports

Ask the owner which ports are taken on this machine (Docker, other dev servers). Tests and agents always use free ports
(`--port 0` or `MP_PORT`). `.claude/launch.json` keeps the `site` preview on 8080 (a unit test pins it); if 8080 is busy,
use `PORT=8081 npm run serve` (PowerShell: `$env:PORT=8081; npm run serve`). The rule "never bind 8080, 8090 or 8191" is the old
machine's: on any machine, agents and tests never bind a fixed port. Loopback binds raise no firewall prompt; a prompt means
something binds `0.0.0.0` and must be reported.

## 7. Platform notes

- **POSIX-only tests run here for the first time.** `shutdown.test.js` sends a real SIGTERM and SIGINT to a child server,
  the file-symlink cases of the server tests run, and the case-sensitive path branch is exercised. These were skipped on
  Windows (2 signals, 2 file symlinks), so a Linux run reports fewer skips. Their first failure is a real finding, not noise.
- **WebKit's Blob-in-IndexedDB probe** (`canStoreBlob` in the smoke-engines support) fails on Windows, where Playwright's
  WebKit cannot store a Blob. It may pass on Linux, so the reduced WebKit checks can become full ones. Good news, but check it
  and update the "Untestable here" lists that name it.
- **Junctions versus symlinks:** the server tests make a directory junction on Windows and a symlink on POSIX.
- **File modes** (0600 and the like) are tested on POSIX only; they are meaningful in the WSL file system, not under `/mnt/c`.
- **Fonts:** Segoe UI is absent off Windows. Width-sensitive checks (`bugs-b03`, `bugs-b26`) may differ; a difference is the
  first-run branch's to explain, not to hide.
- **Shells:** in WSL the login shell (bash) is the shell `npm test` must pass in. On the Windows side of the same machine it
  must also pass (below).
- **A Linux container check** (`tools/check-container.mjs`, from v1.1.6) runs on the homelab host, not here.

## 8. The Windows side of the same machine

Development runs in WSL, but the owner uses Windows and the Windows code paths (junctions, case folding, `cmd.exe` quoting of
the npm scripts) must keep passing. **At each checkpoint, one `npm test` run on the Windows side.** The first time, set up a
Windows clone: a short path outside OneDrive or Dropbox (for example `C:\src\master-procrastinator`), Git for Windows and
Node 24 for Windows, `git config core.longpaths true`, `npm ci` and `npx playwright install chromium firefox webkit` there
(a second set of downloads, approved by the owner then). Fetch the checkpoint commit from the same origin (the owner has
pushed it), check it out, and run `npm test` in Git Bash or PowerShell with a worker count that leaves the WSL work room
(the two share the machine's budget; do not run both at once). A failure that exists only on Windows gets a branch like any
other. Record the run in `docs/progress/checkpoints.md`.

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
machine). Everything else (the first message, the downloads, the baseline, worktrees, ports) is the same.
