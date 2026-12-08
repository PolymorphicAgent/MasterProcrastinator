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
and sign-off dates, and any fix versions (format in roadmap §2.8). The parent adds owner events to it in the next
commit on an open branch, so it reaches `main` with the next merge.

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
Workflow run (if any): <run id> (resumable only from the session that started it)
Rollback target: <the previous checkpoint's commit> (+ any special steps)

## Brief
<scope copied from the roadmap, acceptance criteria, files likely touched, files this branch owns (for ∥ work),
review dimensions, ★ or not, and every download the version needs (the parent performs them before Build)>

## Log
- <date time> <role/model>: <what was done> (<commit>) · next: <what comes next>

## Open questions / decisions
- ...

## Deferred (with reason)
- ...

## Untestable here (goes to the next checkpoint)
- ...

## Summary (written in the Finalize step)
<what shipped, test counts, review results>
```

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

- Add a Log line after every commit. Keep lines short, and link commits by short hash.
- A stacked branch logs every base event: merging its base again, switching its base to `main` once the base has
  merged, and the stack root merging `main` to bring in main-line work (roadmap §2.6).
- Never delete history from the log; correct it with a new line.
- "Untestable here" lists only what no agent could test: real devices, real data, real deployments, subjective feel.
