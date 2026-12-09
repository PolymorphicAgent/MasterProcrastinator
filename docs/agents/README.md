# Working with agents

How the parent session (the one that talks to the owner) runs the other agents, written down so a new session on any
machine can do it the same way. The process itself is roadmap §2; this page is the working shapes behind it.

- [rules.md](rules.md): the rules block that every build, review, fix and recheck prompt includes.
- [new-machine.md](new-machine.md): a fresh clone or a new machine, and the first message for a new session.
- State of the work: [../progress/state.md](../progress/state.md). The owner's standing instructions and open
  questions: [../decisions.md](../decisions.md).

## Roles and models

The owner's policy, in the owner's words (December 2026 kickoff, `docs/decisions.md`, Standing instructions): "reserve
Opus models for high-stakes review and planning, capped at high effort. You, the parent, should do most of the
planning." / "reserve Sonnet models for brunt implementation, documentation, etc." / "reserve Haiku models for menial,
simple tasks."

| Role | Model and effort | Does |
|---|---|---|
| Parent | Opus, effort **high**, chosen by the owner when the session starts | Plans, writes the briefs, quick-checks every diff, does the look-and-feel check, triages review findings into the fix list, performs the downloads the owner approves, merges, keeps `state.md` and the checkpoint log current, talks to the owner. Never pushes. |
| Implementer, fixer | Sonnet, effort high | Builds one part of a version in its worktree; fixes the confirmed findings. |
| Reviewer, verifier, rechecker | Sonnet, effort high | Review one dimension; try to refute each finding; re-run every repro after a fix. |
| ★ reviewer, rechecker, brief reviewer, flake analyst | Opus, effort **high** (never higher) | A second, independent look at ★ versions and at briefs; the data-safety rechecks; the diagnosis of a Finalize failure. |
| Chores | Haiku | Fixture permutations, renames, table updates, image scripts. |

A subagent never decides what the roadmap leaves open: it returns `ok: false` with the question in `open_issues`, and the
parent decides (and, for an owner-level question, tells the owner in one line; see Standing instructions).

## The workflow shapes

The parent runs these with the harness's Workflow tool (a script of `agent()` calls with a result schema). The scripts
are written per run and live in the session, not in this repository; run IDs (`wf_...`) that older files mention are
history and cannot be resumed from another session (roadmap §2.5). What is portable is the shape, below, and the rules
block, which every prompt includes.

**Planning a version** (before any branch exists; see also "Planning a version" at the end):
1. *Map.* Three read-only Sonnet readers map the code the version changes, on the base as it will be merged (read from git,
   never from another worktree's files). Each returns items `{where (file:line), what, trigger, notes}`, a summary and
   pitfalls tied to code. Maps are a guide for the build only and are history once the version merges.
2. *Brief.* The parent writes `docs/progress/<version>.md` (format: `docs/progress/README.md`, "Brief format") and every
   **Decided** point the roadmap leaves open.
3. *Brief review.* For ★ versions: three Opus lenses at high effort (data safety, security, implementability and tests),
   each returning a verdict (`pass`, `pass with changes`, `fail`) and findings with the exact change to the brief, and an
   Opus verifier for each blocker or major (at most 4 per lens). The parent applies, rejects or changes each finding and
   records the resolution.
4. *One final check*, then stop (below).

**Build, in parts.** One Sonnet implementer per part, one after another in the same worktree (parts that share files must
not run at once), each given the rules block, the brief, and its items; then an *integrate* part that goes through the
brief's Tests section line by line, runs `npm test` in the shells the owner uses, checks every acceptance criterion with
evidence, and fills the progress file. A part that returns `ok: false` stops the run so the parent can look.

**Review.** `git diff <base>...HEAD`. One Sonnet reviewer per area of the brief's review dimensions (data safety and
coexistence, correctness and tests, security, UI fidelity, accessibility, as the brief lists), each returning findings
`{id, dimension, severity (blocker, major, minor), file, line, title, detail, repro, fix}`; then one adversarial Sonnet
verifier per finding returns `{refuted, reproduced, evidence, severity_ok, suggested_severity}`. For ★ versions an Opus
reviewer at high effort looks across the whole version, and an Opus verifier takes the data-safety blockers and majors.
As soon as the run returns, the parent writes every finding into `docs/progress/<version>.findings.md` and commits it, then
turns the confirmed ones into a numbered fix list (`R1`, `R2`, ...), which is authoritative where it differs from a
reviewer's suggestion.

**Fix.** Sonnet fixers by group of items, **one after another when their files overlap, in parallel when they own disjoint
files**, then one docs fixer, then a recheck: a Sonnet rechecker re-runs every original repro and every mutation, runs
`npm test` once, and reports regressions with the group that owns each; for ★ versions an Opus rechecker attacks the
data-safety items at the same time. **At most two loops.** After the second, the parent fixes the rest, defers it with a
reason in the progress file, or asks the owner. What an Opus rechecker still leaves open after loop 2 (v1.1.2's B29, a
timing-dependent case) goes to the parent as a deferral with its reason, not to a third loop.

**Finalize** is the parent's own step (roadmap §2.4 step 5). If `npm test` fails there, the failure is first re-run alone.
One that never reproduces alone goes to a **flake diagnosis**: a Sonnet reproducer (focused repeats, counts on `main`
and on the branch) and an Opus analyst (traces, the code diff) in parallel, then an Opus skeptic who tries to refute the
verdict. A verdict of "infrastructure" is recorded in the progress Summary and in `state.md`'s known load flakes, and
`npm test` is run again on the same commit; a failure that reproduces alone is a real failure and the branch goes back to Fix.

**The look check** of a UI version is `tools/look.mjs` (Finalize of every version that changes what the page looks like): the
parent runs it with `main`'s worktree as base and the branch's as head, and reads the summary. Every `withinNoise` entry is
opened (its `-diff.png`) and named in the progress file; it is not a pass by itself.

## What each result returns

Every agent returns a structured result (a JSON schema in the workflow script). The fields, so a new session writes the
same ones:

| Agent | Fields |
|---|---|
| Implementer (a part) | `ok`, `commits` (short hash and subject each), `summary`, `tests` (what ran, with counts), `open_issues`, `pins` (tests that pin behaviour a later version changes on purpose: version, test, what changes), `deferred` (with the reason), `untestable` (only real devices, real data, real deployments, feel, or an engine limit outside our code), `docs_for_finalize` (the CLAUDE.md, README and roadmap lines the parent applies in Finalize, written as facts the code bears out) |
| Reviewer | `findings` (above), `checked` (what was looked at and found sound) |
| Verifier | `refuted`, `reproduced`, `evidence`, `severity_ok`, `suggested_severity`, `notes` |
| Fixer | `items` (`id`, `status` fixed, partial or not_fixed, `commits`, `checked_by`, `docs_for_D`, `notes`), `other_changes` |
| Rechecker | `items` (`id`, `status` fixed, not_fixed or regressed, `evidence`, `todo`), `regressions` (`file`, `problem`, `group`), `npm_test` (`exit_code`, `unit`, `server`, `e2e` counts and minutes, `failures` that reproduce alone, `load_related` that don't), `foreign_files_untouched` |
| Opus rechecker | `items`, `regressions`, `attacks` (what was tried and what happened), `notes` |
| Brief reviewer | `verdict`, `findings` (`id`, `severity`, `where`, `title`, `detail`, `fix`), `checked` |

`ok` is true only if every acceptance check of the part passes. A result with `ok: false` is information, not failure:
the parent reads `open_issues` first.

## The caps

- Opus effort: **high, never higher**. Sonnet: high.
- Brief review: 3 lenses, and at most 4 verified findings per lens.
- Fix: at most **2 loops** per version (roadmap §2.4 step 4); in v2.0.0, at most 4 review rounds, with a 3-vote Sonnet
  verification of every blocker and major, and Opus re-verifying only the open majors of its own dimensions from round 2.
- At most 3 unmerged branches in one stack (roadmap §2.6).
- Workers: the parent runs at most 2 full e2e suites at once across worktrees, and the sum of their `MP_WORKERS` stays within
  the machine's budget (roadmap §6, Load). One worktree never runs two at once. Raising the cap of 2 on a bigger machine is
  the parent's reviewed change, recorded in `state.md`, not a default.

## The commit trailer

Every commit message ends with the trailer the session gives for its own commits (the line that names the model and
carries its `noreply` address). **Use the trailer the session gives**, for the parent's commits and in the prompts it
writes for subagents (`{TRAILER}` in [rules.md](rules.md)). Never copy a trailer from an old commit into a new prompt.

## When the Workflow tool or a model is unavailable

The roles matter more than the tool.
- **No Workflow tool:** run the same steps with the Agent (subagent) tool, one call per agent, with the same prompts
  (the rules block, the brief, the part), in the same order; run parallel agents in one message. Ask each for the same fields in
  its final message. Everything else is unchanged.
- **No Opus** (or not at high effort): the ★ reviews run on Sonnet at high effort with **two independent reviewers** per
  area and the verifier, and the parent reads the diff of the data-safety code itself. Tell the owner.
- **No Sonnet:** the parent builds in small steps and has a fresh agent (or session) review each diff.
- **No subagents at all:** the parent works serially in its own session, and the review of a diff is done by a **new
  session** that has not seen the build (the owner's call whether to start one). Tell the owner.
- In every case **the implementer never reviews its own diff**, and the substitution is logged in the progress file
  ("Log": what was replaced by what, and why) and said to the owner.

## Planning a version

About 40 versions remain. The rhythm that settled over v1.1.2, v1.1.3 and v1.1.5:

- **Small versions** (no stored-data or security change): map, brief, one check of the brief (one Opus lens, or the parent's
  own re-read against the roadmap), then build.
- **★ versions:** map, brief, the Opus brief review (3 lenses and verifiers), then **one final check** of the revised brief
  and then stop: the build's own review catches the rest. (v1.1.3 had three further checks and each still found things; the
  parent's rule afterwards is one final check, no more.)
- **Cut the branch only after its base has merged**, or from its base's tip when it stacks (roadmap §2.6). A brief written
  against code that is still changing says which commit it was written against.
- The brief commit is the branch's first commit, with the progress file and any roadmap and `decisions.md` rows the brief
  adds (v1.1.3's brief commit is the model).
- The format models: v1.1.2 and v1.1.3's progress files are the models of the format (`docs/progress/README.md`,
  "Brief format"): numbered items, **Decided** points with the reason, Tests, acceptance criteria, files likely touched
  and files owned, Open questions for the owner, Pins, Deferred, Untestable, Docs for Finalize.
- Anything the owner must decide is asked **once**, in one line, and recorded in `docs/decisions.md` ("Open owner items")
  with the default that applies until the answer.
