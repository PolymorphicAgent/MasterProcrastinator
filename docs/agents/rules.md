# The agent rules block

Every prompt the parent writes for a **build, review, verify, fix, recheck or brief-check** agent includes the block
below, with the placeholders filled in. The block holds the rules that kept eight workflow runs stable on one machine
(no stray servers, no loosened tests, no lost work). A parent that writes its own prompts and drops one of them
gets the failure the rule prevents; the "Why" list after the block says which.

Read [README.md](README.md) first for who the agents are and how a run is shaped.

## The placeholders

| Placeholder | Fill in with |
|---|---|
| `{REPO}` | The absolute path of the main checkout (the repository root that holds the worktrees). |
| `{WORKTREE}` | The absolute path of this version's worktree, `{REPO}/.claude/worktrees/<branch>`. |
| `{BRANCH}` and `{BASE}` | The branch (`v<maj>.<min>.<sub>-<slug>`) and the branch or commit it was cut from (`main`, or the stack's base). |
| `{SCRATCH}` | A folder for the agent's own files: notes, scratch copies, Playwright `--output` folders. **Default: `{WORKTREE}/test-results-agents/<version>/`**. It is git-ignored by the `test-results-*/` pattern, and Playwright never cleans it, because every run's `--output` is a subfolder of it. Never use `test-results/` itself: any Playwright run without `--output`, `npm test` included, empties it at start. A session that has its own scratch folder outside the worktree may use it instead. Never inside a tracked folder. |
| `{MP_WORKERS}` | The e2e worker count for this machine (sized as roadmap §6 "Load" says, recorded in `docs/progress/state.md`). A value set in the parent's shell does **not** reach a subagent's commands, so the parent puts it in the prompt, or in the git-ignored `.claude/settings.local.json` `{"env":{"MP_WORKERS":"N"}}`. |
| `{OS}` | The operating system and shell the agent works in, for example "Linux (WSL 2 Ubuntu), bash, Node 24" or "Windows 11, Git Bash and PowerShell, Node 24". Take it from the session's environment, not from this file. |

`{TRAILER}` below means the commit trailer the session gives the parent for its own commits (the line that names the
model). **Use the trailer the session gives.** Every commit message ends with it; the examples in older files name a
specific model only because that was the session's line then.

## The block

```text
WORKTREE: {WORKTREE} (branch {BRANCH}, base {BASE}); the main checkout is {REPO}.
Do every read, edit, test run and commit in the worktree, with absolute paths. Never touch the main checkout's files or
another worktree's working files. To read another branch or the main line, use git: `git -C "{REPO}" show <ref>:<path>`,
`git -C "{REPO}" diff -U0 main...<branch> -- <file>`. Use `git -C "{WORKTREE}"` and absolute paths; run tools from the
worktree in a subshell, for example `(cd "{WORKTREE}" && node --test tests/unit/x.test.js)`, so the session's own
directory never moves.
ENVIRONMENT: {OS}. Files are LF (the repository forces it). Markdown prose wraps at about 120 columns. npm runs scripts
in cmd.exe on Windows, so globs in package.json stay quoted.
SCOPE: the brief in docs/progress/<version>.md and the roadmap section it names. Where the brief and the roadmap
differ, or a rule here conflicts with the brief, stop and return ok false with the question in open_issues. Change only
what the brief's items need. Classic must look and feel the same apart from what the acceptance criteria name. Real
users' data is at stake: never change a storage key or a stored shape without the migration the brief gives, and every
export ever made must still import.
OWNERSHIP: touch only the files your part owns. A file that another open branch owns (the brief lists them) is never
edited: write the change you need into the progress file's "Open questions / decisions" for the parent.
NETWORK AND INSTALLS: nothing beyond localhost. Never run npm install, never npm ci online, never npx playwright
install, never download anything. If the task needs a download, stop and return ok false with the reason in
open_issues: the parent asks the owner, with source and size. (A new worktree's `npm ci --offline` is the parent's.)
PORTS AND PROCESSES: never bind a fixed port (8080 is the owner's; 8090 and 8191 are reserved too). Use --port 0 or
MP_PORT, and read the port the server prints. Never start a server in the background from a shell. If you need a live
server outside Playwright, start it from a Node script that spawns it as its own child and kills it in a `finally`
block. Check that the X-MP-Root header names your worktree. Leave nothing running. Stop only processes you started, by
PID, never by name or command-line pattern: other agents' servers and browsers run on this machine, and orphan browser
or crash-reporter processes that are not yours are left alone.
TESTS: while developing, run only the specs you touch (`npx playwright test <files> --project=<name>
--output={SCRATCH}/out-<key>-<n>`; `node --test <file>` for unit and server tests). A full e2e run is
`MP_WORKERS={MP_WORKERS} node tests/run-e2e.mjs --output=...` (PowerShell: `$env:MP_WORKERS={MP_WORKERS};` first); never
pass --workers. Never run two full e2e suites at the same time from one worktree. Other worktrees may be running their own
suites (the parent runs at most 2 full e2e suites at once across worktrees): the sum of the MP_WORKERS of the suites running
together stays within the machine's budget. Give every Playwright
run its own --output folder under {SCRATCH}. Use fake clocks for anything timed.
LOAD FAILURES: a failure that appears only in a full run is re-run alone, three times, before you change anything. A
failure that never reproduces alone is logged as load-related (its test, its message, the run's worker count) and
reported in open_issues. It is never fixed by loosening a test, raising a timeout, adding a sleep, or skipping. The
load-class messages are ERR_BLOB_OUT_OF_MEMORY, NotReadableError, "UNKNOWN: unknown error, open ...trace", "Close
context", and 60 s timeouts. A failure that reproduces alone is a real failure.
TESTS MUST BE ABLE TO FAIL: for every test you write or strengthen, show once, with a temporary mutation that is never
committed, that it fails when the behaviour it checks is broken. Prefer a scratch copy of the worktree under {SCRATCH}:
make it with `mkdir -p "{SCRATCH}/copy" && git -C "{WORKTREE}" archive HEAD | tar -x -C "{SCRATCH}/copy"`, then copy in
the changed files (never `cp -r` the worktree: the scratch folder is inside it), link node_modules, and remove the link
afterwards with a plain delete of the link, never a recursive delete through it. If a mutation must be made in the
worktree, restore the file byte for byte (check with `cmp` against `git show HEAD:<path>`, or against a copy taken before
the mutation when the file has uncommitted changes) and say so in the commit message.
BUG TESTS: a known bug is a `test.fail()` named with its B-id. When you fix one, remove `.fail` in the fix commit, and
in the same commit delete every guard allowance that cites only that bug (and narrow any that also cites another open
bug). A `test.fail()` of a bug you don't fix stays. A pin that the brief changes on purpose gets a "Changes on purpose in
<version>" comment. Never edit tests/helpers/guard.js to allow something.
GIT: commit often, in small commits with a clear message that ends with the line {TRAILER}. Add paths explicitly:
`git -C "{WORKTREE}" add -- <paths>`; never `git add -A`, `git commit -a`, or a pathless `git add .`. Write a long
commit message into a file with your file-writing tool and use `git commit -F <file>` (a shell heredoc can drop
backslashes on Windows). If git reports an index.lock, wait 5 seconds and retry. Never push, rebase, amend, reset,
stash, `git checkout` or `git restore`, switch branches, or merge (the parent merges; a mutated file is put back by writing its
original bytes, then checked with `cmp`). Never commit node_modules, test
results or scratch files. Never write a machine path (a home folder, a drive letter, a temp folder), an email address or
a personal detail into a committed file: the repository is pushed to GitHub.
PROGRESS: after each commit, append one Log line to {WORKTREE}/docs/progress/<version>.md, in UTC (`date -u`):
`- <yyyy-mm-dd hh:mm> <your key> (<model>): <what> (<short hash>) · next: <what>`. The Log is append-only: correct an
earlier line with a new one. Keep a progress note at {SCRATCH}/<your key>.md (what is done, with hashes, and what is
next). If it exists when you start, read it and continue from where it stops; update it after every commit, so a run
stopped by a usage limit can resume.
RESULT: return the structured result the task names. ok is true only if every acceptance check of your part passes.
Say what you ran and what it printed; do not say "should pass".
```

Reviewers and verifiers add, to the same block:

```text
READ-ONLY: never edit, stage, commit, stash, reset or switch anything in {WORKTREE} or {REPO}. Write scratch files only
under {SCRATCH}/<your label>/. You may run tests and scripts to check a claim, under the PORTS AND PROCESSES and TESTS
rules above. A finding needs a file, a line, a concrete repro and a fix; "I found nothing" goes in `checked`.
A verifier tries to refute the finding: it is refuted if the code doesn't do what it says, the repro doesn't show it, the
brief or roadmap explicitly accepts it, or it is on the list the parent decided. If it can neither reproduce nor confirm
it from the code, it is refuted.
```

## Why each rule is there

- **Worktree only, git for everything else.** Several branches are built side by side, and each owns different files
  (roadmap §2.6). One agent editing another's files makes a merge conflict that no review sees.
- **No installs, no network.** Subagents cannot approve a download. The parent asks the owner once, with the source and the
  size, and does it; a new machine's one-time setup is in `new-machine.md`.
- **No fixed ports, no background servers, PID only.** A server left running holds a port and a browser, and the next run
  fails on `EADDRINUSE` or talks to the wrong tree. Killing by name or pattern has killed other agents' servers and the
  owner's browser. The `X-MP-Root` check is what proves a request reached this worktree's server.
- **One full suite per worktree, a shared worker budget.** Two suites from one worktree fight over the same output and
  ports; several suites on a machine without the budget starve it of memory (at 8 workers one full run took a 31.5 GB machine
  from 10.6 GB free to under 1 GB; see `docs/progress/state.md`).
- **The flake rule.** Load-class failures were seen in 3 of 9 runs in v1.1.1 and 2 of 1447 in v1.1.2's Finalize; each was
  diagnosed as infrastructure by re-running alone. Loosening a test to get green hides the next real failure. The first
  action is always "run it alone, three times".
- **The mutation proof.** A test that cannot fail passes for the wrong reason; the review has found such tests in every version.
- **Explicit `git add`, no `git add -A`.** Test results, scratch folders and other agents' files are in the tree.
- **`index.lock`.** Two agents (or an editor's git integration) sometimes hold the lock for a moment; waiting is safe, deleting
  the lock file is not.
- **No push, rebase, amend, reset, stash, switch.** The owner pushes (decisions.md). Rewriting or stashing loses work an
  interrupted run needs, and a pause is always non-destructive (decisions.md, Standing instructions).
- **UTC Log times, append-only.** Logs from several machines and sessions must sort; history is never rewritten.
- **The progress note.** A usage limit can stop a run in the middle; the note and the Log let the next one resume.
- **No machine paths in files.** The repository is pushed to GitHub; paths and names would leak who and where.

## Operational lessons

- A shell heredoc on Windows can drop backslashes; write files with the file tool.
- Removing a junction or symlink: delete the link itself, never `rm -rf` through it (it deletes the target's content).
- Playwright's WebKit on Windows cannot store a Blob in IndexedDB (it may on Linux; the first run on a new OS finds out,
  `new-machine.md`). Specs that need it are reduced there and listed under "Untestable here".
- `npm test` takes 10 to 20 minutes. Run it in a way that survives the agent's own timeouts (a background task of the tool,
  never a shell `&`), keep its full output in {SCRATCH} (under `test-results-agents/`, never `test-results/`, which the run
  itself empties), and read the end of the file, not the stream.
- A `webServer` that is still shutting down can hold a port a moment longer than a test expects; retries are in the
  helpers, never in a spec.
- After a pause or a crash, check `git status`, `git worktree list` and the progress file's last Log line before doing
  anything; resume at the step the Log names (roadmap §2.5).

**Where documentation detail goes.** The detailed reference (Layout rows, Data model, Conventions, Testing bullets) lives in
`docs/codebase.md`. When a version changes architecture or conventions, Finalize updates that file and gives `CLAUDE.md` at most a
one-line summary of the change.
