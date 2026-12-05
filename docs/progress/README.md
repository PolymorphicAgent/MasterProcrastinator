# Progress files

There is one file per sub-version of [the roadmap](../roadmap.md), named `vX.Y.Z.md`, plus a findings file
`vX.Y.Z.findings.md` once its review has run. Both live **on that version's branch**:
- the parent creates the progress file with the brief, as the branch's first commit;
- every agent working on that version keeps it current.

**If you are resuming interrupted work, follow the resume procedure in roadmap §2.5.** It lists the unmerged `v*`
branches and has you read these files and `git log` before doing anything else.

## Progress file format

```markdown
# vX.Y.Z — <title>

Branch: vX.Y.Z-<slug> · Worktree: <path> · Status: brief | building | review | fixing | finalizing | merged
Workflow run (if any): <run id> (resumable only from the session that started it)
Rollback target: <tag or merge commit> (+ any special steps)

## Brief
<scope copied from the roadmap, acceptance criteria, files likely touched, files this branch owns (for ∥ work),
review dimensions, ★ or not>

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
- Never delete history from the log; correct it with a new line.
- "Untestable here" lists only what no agent could test: real devices, real data, real deployments, subjective feel.
