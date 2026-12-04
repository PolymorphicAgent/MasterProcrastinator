# Progress files

There is one file per sub-version of [the roadmap](../roadmap.md), named `vX.Y.Z.md`. The parent agent creates it with
the brief, and every agent working on that version keeps it current. **If you are resuming interrupted work, read the
file for your version and `git log` on its branch before doing anything else.**

## Format

```markdown
# vX.Y.Z — <title>

Branch: vX.Y.Z-<slug> · Worktree: <path> · Status: brief | building | review | fixing | merged
Workflow run (if any): <run id> (resume with resumeFromRunId)

## Brief
<scope copied from the roadmap, acceptance criteria, files likely touched, review dimensions, ★ or not>

## Log
- <date time> <role/model>: <what was done> (<commit>) · next: <what comes next>

## Open questions / decisions
- ...

## Deferred (with reason)
- ...

## Untestable here (goes to the next checkpoint)
- ...

## Summary (written at merge)
<what shipped, test counts, review results, merge commit>
```

Rules:
- Add a Log line after every commit. Keep lines short; link commits by short hash.
- Never delete history from the log; correct it with a new line.
- "Untestable here" lists only what no agent could test (real devices, real data, real deployments, subjective feel).
