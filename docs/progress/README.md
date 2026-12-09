# Progress files

There is one file per sub-version of [the roadmap](../roadmap.md), named `vX.Y.Z.md`, plus a findings file
`vX.Y.Z.findings.md` once its review has run. Two kinds of name differ:
- the switch-over's branch and file keep the role name `v1.3-switch-over` for good (roadmap §2.8). Its header gets a
  `Final ID: v1.3.N` line when Finalize fixes the ID;
- v2.0.0 fixes use `v2.0.0-fix-r<N>-<dimension>.md` for a review round, and `v2.0.0-fix-cp4-<slug>.md` for CP-4.

Both files live **on that version's branch**:
- the parent creates the progress file with the brief, as the branch's first commit;
- every agent working on that version keeps it current.

The **checkpoint log**, `checkpoints.md` in this folder, records each checkpoint: the commit deployed, the deploy
and sign-off dates, and any fix versions (format in roadmap §2.8). The parent commits each owner event at once (roadmap
§2.8): a Log line in the progress file of the open branch it concerns and, for a checkpoint event, this log in the same
commit. It reaches `main` with that branch's merge. If no branch is open, or a workflow is writing that branch's worktree,
the event goes into this log alone, on a `docs/owner-events-<yyyy-mm-dd>` branch (roadmap §2.8).

**[state.md](state.md)** is the one-page state of the whole project: what is in flight, the merge order, the time gates,
the machine profiles, the known load flakes. It is rewritten in place, and edited only in a Finalize commit or on a
`chore/*` or `docs/*` branch. An agent memory note, if a session has one, is only a cache: where it disagrees with
`state.md`, the repo wins.

**If you are resuming interrupted work, follow the resume procedure in roadmap §2.5.** It has you read `state.md` and the
checkpoint log, list the unmerged `v*` branches (and, during v2.0.0, the `v2.0.0-fix-*` branches), and read these files
and `git log` before doing anything else.

## Progress file format

```markdown
# vX.Y.Z — <title>

Branch: vX.Y.Z-<slug> · Base: main | <branch it stacks on> · Worktree: <path>
Final ID: v1.3.N (the switch-over only, written by its Finalize step)
Status: brief | building | review | fixing | waiting to merge | finalizing | merged
Workflow runs (if any): <run ids> (resumable only from the session that started the run; in any other session they are history)
Rollback target: <the previous checkpoint's commit> (+ any special steps)

## Brief
<scope copied from the roadmap, acceptance criteria, files likely touched, files this branch owns (for ∥ work),
review dimensions, ★ or not, and every download the version needs (the parent performs them before Build)>

## Log
- <date time> <role/model>: <what was done> (<commit>) · next: <what comes next>

## Open questions / decisions
- ...

## Pins that later versions change on purpose
- <a test that pins today's behaviour although a later version changes it: version, test, what changes>

## Deferred (with reason)
- ...

## Untestable here (goes to the next checkpoint)
- ...

## Summary (written in the Finalize step)
<what shipped, test counts, review results>

## Docs for Finalize (when the branch doesn't own CLAUDE.md or the helpers README)
<the lines the parent applies to those files in Finalize, one block per part>
```

## Brief format

The brief is the "Brief" section of the progress file, and the specification a Sonnet implementer follows. About 40
briefs remain; write them in the shape of [v1.1.2.md](v1.1.2.md) and `v1.1.3.md` (the latter is on its branch until
it merges), which have these parts, in this order:

- **Header:** branch, base, worktree, Status, workflow runs, the rollback target, and "cut the branch only after <base> has
  merged" with what to check before cutting.
- **Opening paragraph:** the version in two sentences, whether it is ★, which roadmap sections are authoritative, and which
  owner answers shaped it.
- **Words used below:** each term the brief uses with a precise meaning (a file id, the queue, the settle), so an implementer never
  guesses one.
- **Scope (roadmap §7, vX.Y.Z):** the roadmap's items, numbered, each with its sub-bullets. A point the roadmap leaves open is
  marked **Decided**, with the reason. A point that is the owner's is marked as an owner answer, with its date.
- **Tests:** the tests each item needs (unit, server, e2e, in which projects), including a mutation each test must survive.
- **Acceptance criteria:** what must be true at the end, each checkable with a command.
- **Files likely touched,** split into new and changed, and **the files this branch owns** for versions built in parallel (a
  branch never edits another open branch's files; it writes the change it needs under Open questions).
- **Review dimensions:** which of the mandatory dimensions apply (roadmap §2.3), and whether the Opus reviewer runs (★).
- **Downloads:** every download the version needs, with source and size (the parent performs them).

After the brief: **Log** (append-only), **Open questions / decisions** (the parts' and the parent's decisions, with the reason),
**Pins that later versions change on purpose**, **Deferred (with reason)**, **Untestable here**, **Summary**, and **Docs for
Finalize**. What the planning pipeline does before the brief commit is in `docs/agents/README.md`, "Planning a version".

## Findings file format

```markdown
# vX.Y.Z findings

| ID | Dimension | Severity | Status | Finding | Commit / note |
|---|---|---|---|---|---|
| F1 | data safety | major | fixed | <one line> | abc1234 |
| F2 | ui | minor | rejected | <one line> | <why> |
```

- Statuses: `open`, `confirmed`, `rejected`, `fixed`, `deferred`.
- The parent writes every finding as soon as a review workflow returns, and updates the statuses as the fix loop goes.
- A re-run review gets this file as its list of known findings.

## Rules

- Add a Log line after every commit. Keep lines short, and link commits by short hash. **Log times are UTC**
  (`date -u`, written `<yyyy-mm-dd hh:mm>`), so logs from different machines and sessions sort.
- A stacked branch logs every base event: merging its base again, switching its base to `main` once the base has
  merged, and the stack root merging `main` to bring in main-line work (roadmap §2.6).
- Never delete history from the log; correct it with a new line.
- "Untestable here" lists only what no agent could test: real devices, real data, real deployments, subjective feel.

## Evidence

- **Evidence that a later version relies on is committed under `docs/progress/<version>/` before that version's Finalize.** A
  scratchpad, a session's temp folder and agent memory are not the record: a new session on a new machine has none of them.
  Examples: the PDF check behind B21's safe list (`docs/progress/v1.1.3/pdfcheck/`, copied in v1.1.3's Finalize), a diagnosis a
  deferral rests on. Logs, screenshots, patches and code maps are history and are not copied; say in the progress file what they
  showed.
- **Mentions of "the parent's scratchpad" and of workflow run IDs (`wf_...`) in older progress files are history.** They
  were true in the session that wrote them and cannot be followed from another. Finalize greps the version's progress file for
  `scratchpad` and resolves each hit: copy the evidence it names, or mark it as history.
