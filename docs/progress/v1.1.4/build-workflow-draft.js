// The parent's build workflow for v1.1.4 (a Workflow tool script). Written on the original machine (Windows) in v1.1.3's
// Finalize; adapted on the new machine (WSL 2, 2026-12-12) for items 24 to 26 and for Linux. Machine paths come in
// through the Workflow's args, so this file holds none: { REPO, SCRATCH, NODE_BIN, TASKSET, TRAILER }, where REPO is
// the main checkout, SCRATCH the agents' scratch folder (default: <worktree>/test-results-agents/v1.1.4), NODE_BIN the
// folder of Node 24's binaries to put first on PATH (empty if `node -v` already prints v24), TASKSET the CPU-list
// prefix that sets the worker count until v1.1.5's MP_WORKERS merges (e.g. "taskset -c 0-15" for 8 workers), and
// TRAILER the session's commit trailer.
// The phases and the PARTS prompts follow the brief (docs/progress/v1.1.4.md, "The build's parts"); the brief wins
// wherever they differ. The parent's convention since 2026-12-12 (the owner: progress felt slow): a part runs the specs
// it touches in every project they run in, not a full e2e run; the integrate part runs the one full npm test.
export const meta = {
  name: 'v1.1.4-build',
  description: 'Build v1.1.4 (classic crash, render and input fixes) with Sonnet implementers in the v1.1.4 worktree, one part at a time',
  phases: [
    { title: 'Putback', detail: 'items 1 and 19: B29, the Put back rule classifies storage events; B33, Keep writes the marker', model: 'sonnet' },
    { title: 'Layout', detail: 'items 2-6: B25, B3/O13, O4, B28, B26 and the mobile click helper deleted', model: 'sonnet' },
    { title: 'Settings', detail: 'items 7-14: B1, B31, B11, the settings write, B7, A12, B14, B4/B17', model: 'sonnet' },
    { title: 'Input', detail: 'items 15-18, 20, 21 and 26: B10 part 2 and B32, O2, B9 staging, O3 single-flight export, B34 odd fields, B35 an unreadable file in Export, I3 the export from parts', model: 'sonnet' },
    { title: 'Decode', detail: 'items 24, 25, 22 and 23: I1 one URL per file across draws, I2 no separate decode check, B36 a raster past its deadline is not started again before it settles, readFiles says more', model: 'sonnet' },
    { title: 'Integrate', detail: 'the Tests section complete, the docs, npm test alone, every acceptance criterion', model: 'sonnet' },
  ],
}

const A = args || {}
if (!A.REPO || !A.TRAILER) throw new Error('args { REPO, SCRATCH, NODE_BIN, TASKSET, TRAILER } are required')
const REPO = A.REPO
const WT = REPO + '/.claude/worktrees/v1.1.4-classic-fixes'
const SCRATCH = A.SCRATCH || (WT + '/test-results-agents/v1.1.4')
const NODE = A.NODE_BIN ? `export PATH="${A.NODE_BIN}:$PATH"; ` : ''
const TASKSET = A.TASKSET ? A.TASKSET + ' ' : ''
const TRAILER = A.TRAILER

const RESULT = {
  type: 'object',
  properties: {
    ok: { type: 'boolean', description: 'true only if every acceptance check of your part passes' },
    commits: { type: 'array', items: { type: 'string' }, description: 'short hash + subject of each commit you made' },
    summary: { type: 'string' },
    tests: { type: 'string', description: 'what you ran and the pass/fail counts' },
    open_issues: { type: 'array', items: { type: 'string' } },
    pins: { type: 'array', items: { type: 'string' }, description: 'tests that pin behaviour a later version changes on purpose (version, test, what changes)' },
    deferred: { type: 'array', items: { type: 'string' }, description: 'anything left for later, with the reason' },
    untestable: { type: 'array', items: { type: 'string' }, description: 'only real devices, real data, real deployments, subjective feel, or engine limits outside our code' },
  },
  required: ['ok', 'commits', 'summary', 'tests', 'open_issues'],
}

// The rules block of docs/agents/rules.md, filled in. MP_WORKERS does not exist on this branch yet (v1.1.5 adds it),
// so the worker count is set by the CPUs the process may use (TASKSET): the config takes half of them.
const BLOCK = `WORKTREE: ${WT} (branch v1.1.4-classic-fixes, base main); the main checkout is ${REPO}.
Do every read, edit, test run and commit in the worktree, with absolute paths. Never touch the main checkout's files or
another worktree's working files. To read another branch or the main line, use git: \`git -C "${REPO}" show <ref>:<path>\`,
\`git -C "${REPO}" diff -U0 main...<branch> -- <file>\`. Use \`git -C "${WT}"\` and absolute paths; run tools from the
worktree in a subshell, for example \`(cd "${WT}" && node --test tests/unit/x.test.js)\`, so the session's own
directory never moves.
ENVIRONMENT: Linux (WSL 2, Ubuntu), bash, Node 24. Begin every shell command that runs node, npm or npx with
\`${NODE}\` so Node 24 is used (\`node -v\` must print v24). Files are LF (the repository forces it). Markdown prose wraps
at about 120 columns. npm runs scripts in cmd.exe on Windows, so globs in package.json stay quoted.
SCOPE: the brief in docs/progress/v1.1.4.md and the roadmap section it names. Where the brief and the roadmap
differ, or a rule here conflicts with the brief, stop and return ok false with the question in open_issues. Change only
what the brief's items need. Classic must look and feel the same apart from what the acceptance criteria name. Real
users' data is at stake: never change a storage key or a stored shape without the migration the brief gives, and every
export ever made must still import.
OWNERSHIP: touch only the files your part owns. A file that another open branch owns (the brief lists them) is never
edited: write the change you need into the progress file's "Open questions / decisions" for the parent.
NETWORK AND INSTALLS: nothing beyond localhost. Never run npm install, never npm ci online, never npx playwright
install, never download anything. If the task needs a download, stop and return ok false with the reason in
open_issues: the parent asks the owner, with source and size.
PORTS AND PROCESSES: never bind a fixed port (8080 is the owner's; 8090 and 8191 are reserved too). Use --port 0 or
MP_PORT, and read the port the server prints. Never start a server in the background from a shell. If you need a live
server outside Playwright, start it from a Node script that spawns it as its own child and kills it in a \`finally\`
block. Check that the X-MP-Root header names your worktree. Leave nothing running. Stop only processes you started, by
PID, never by name or command-line pattern: other agents' servers and browsers run on this machine, and orphan browser
or crash-reporter processes that are not yours are left alone.
TESTS: while developing, run only the specs you touch (\`npx playwright test <files> --project=<name>
--output=${SCRATCH}/out-<key>-<n>\`; \`node --test <file>\` for unit and server tests). A full e2e run is
\`${TASKSET}node tests/run-e2e.mjs --output=${SCRATCH}/full-<key>-<n>\` and a full npm test is \`${TASKSET}npm test\`
(the prefix sets the worker count: the config takes half of the CPUs it may use; MP_WORKERS arrives with v1.1.5); never
pass --workers. Run a full suite as a background task of your tool, its output to a file under ${SCRATCH}, and read the
end of the file. Never run two full e2e suites at the same time from one
worktree; nothing else runs a suite on this machine during this build. Give every Playwright run its own --output folder
under ${SCRATCH}. Use fake clocks for anything timed.
LOAD FAILURES: a failure that appears only in a full run is re-run alone, three times, before you change anything. A
failure that never reproduces alone is logged as load-related (its test, its message, the run's worker count) and
reported in open_issues. It is never fixed by loosening a test, raising a timeout, adding a sleep, or skipping. The
load-class messages are ERR_BLOB_OUT_OF_MEMORY, NotReadableError, "UNKNOWN: unknown error, open ...trace", "Close
context", and 60 s timeouts. A failure that reproduces alone is a real failure.
TESTS MUST BE ABLE TO FAIL: for every test you write or strengthen, show once, with a temporary mutation that is never
committed, that it fails when the behaviour it checks is broken. Prefer a scratch copy of the worktree under ${SCRATCH}:
make it with \`mkdir -p "${SCRATCH}/copy" && git -C "${WT}" archive HEAD | tar -x -C "${SCRATCH}/copy"\`, then copy in
the changed files (never \`cp -r\` the worktree: the scratch folder is inside it), link node_modules, and remove the link
afterwards with a plain delete of the link, never a recursive delete through it. If a mutation must be made in the
worktree, restore the file byte for byte (check with \`cmp\` against \`git show HEAD:<path>\`, or against a copy taken before
the mutation when the file has uncommitted changes) and say so in the commit message.
BUG TESTS: a known bug is a \`test.fail()\` named with its B-id. When you fix one, remove \`.fail\` in the fix commit, and
in the same commit delete every guard allowance that cites only that bug (and narrow any that also cites another open
bug). A \`test.fail()\` of a bug you don't fix stays. A pin that the brief changes on purpose gets a "Changes on purpose in
v1.1.4" comment. Never edit tests/helpers/guard.js to allow something.
GIT: commit often, in small commits with a clear message that ends with the line ${TRAILER}. Add paths explicitly:
\`git -C "${WT}" add -- <paths>\`; never \`git add -A\`, \`git commit -a\`, or a pathless \`git add .\`. Write a long
commit message into a file with your file-writing tool and use \`git commit -F <file>\` (a shell heredoc can drop
backslashes on Windows). If git reports an index.lock, wait 5 seconds and retry. Never push, rebase, amend, reset,
stash, \`git checkout\` or \`git restore\`, switch branches, or merge (the parent merges; a mutated file is put back by writing its
original bytes, then checked with \`cmp\`). Never commit node_modules, test
results or scratch files. Never write a machine path (a home folder, a drive letter, a temp folder), an email address or
a personal detail into a committed file: the repository is pushed to GitHub.
PROGRESS: after each commit, append one Log line to ${WT}/docs/progress/v1.1.4.md, in UTC (\`date -u\`):
\`- <yyyy-mm-dd hh:mm> <your key> (Sonnet): <what> (<short hash>) · next: <what>\`. The Log is append-only: correct an
earlier line with a new one. Keep a progress note at ${SCRATCH}/<your key>.md (what is done, with hashes, and what is
next). If it exists when you start, read it and continue from where it stops; update it after every commit, so a run
stopped by a usage limit can resume.
RESULT: return the structured result the task names. ok is true only if every acceptance check of your part passes.
Say what you ran and what it printed; do not say "should pass".`

const CONTEXT = `You are a Sonnet implementer on version v1.1.4 of the Master Procrastinator v2.0.0 roadmap: "Classic crash, render and
input fixes". Not a ★ version, but its item 1 (B29) decides whether the Put back question may overwrite another tab's
list, so treat it as data safety. Real users' data is at stake.
Merged before you: v1.1.0 (the dev server, Playwright, the helpers and console guard, the characterization suite with a
test.fail() per observable bug of roadmap §10), v1.1.1 (vendored libraries, the classic CSP on in every test, firefox and
webkit projects that run @smoke tests), v1.1.2 (js/store.js: the one commit path for hw.tasks with the seal, the queue and
storeDialog's settle, the Put back question as #putBackDialog, storage events, the notice, unreadable data; its late
decisions in docs/progress/v1.1.2.findings.md) and v1.1.3 (the deletion queue mp.pendingDeletes and its processor,
js/untrusted.js, the inline move, the files gates, Export as runExport, the B30 render generation).
READ FIRST: the brief ${WT}/docs/progress/v1.1.4.md (all of it: items 1-26, every **Decided** point, "Tests", the
acceptance criteria, "Files likely touched" with v1.1.5's files, the build's parts), then ${WT}/docs/roadmap.md §7
"v1.1.4" with §4.4, §4.5, §4.8, §4.12 and §4.13, then ${WT}/tests/helpers/README.md and the progress file's Log (earlier
parts of this build write there). Where v1.1.3's merged code names something differently from the brief, the merged
code wins: say so in the Log. Find code by name; line numbers in the brief may have moved.
Each part writes the tests the brief's "Tests" section gives for its items, in the same commits as the behaviour, and
each test of a fix is seen failing on the code before the fix (say which mutation in the commit message).`

const PARTS = [
  { key: 'putback', phase: 'Putback', prompt: `YOUR PART (key: putback): brief items 1 (B29) and 19 (B33, once item 1's rule is in), with their Tests. First set the progress file's Status to building (in the
same commit as your first Log line).
- In js/store.js, exactly as item 1 says: storeSeen (prevSeal, last, foreign with its newest-100-by-last-sight bound,
  marker, answered) and storeNoteEvent(e); storeAsked as { raw, at }; the consistent look (the only place, with the load,
  that takes the marker); the reads that add foreign seals and their exceptions (never at load, never this tab's list or
  a '11' string, never sealOf(null)); storeClassify(R, gap) with steps 1-8 and g1-g3 in the brief's order; the decision
  timer (one arming function with a generation counter, no clearTimeout, every decision callback catching its error);
  answered, taken by storeRespond and by an open-question check that doesn't resolve; the held answer and what events and
  storeResync do during it; the third case in storeDecide's branch without a question; storeLoadBegin's record and
  storeLoadDecide's marker read; the seal-broken notice on every close without its own answer, a resolved click included.
  storeResolvedBy11 and storeNoteReseal go.
- In js/triggers.js: the storage listener calls storeNoteEvent(e) first for hw.tasks, hw.tasksSeal and a null key (the
  keys it passes to storeSync), then storeSync; it passes no hw.tasksSealBroken event on.
- B33 (item 19), after item 1: one marker helper that the load and Keep call; Keep writes the marker only when it
  reseals; a marker write that throws still reseals and starts the page's 24 h hold, measured on performance.now().
  The hold and its check live in js/store.js with the marker helper (the vm's unit tests reach them there), and
  dueDeletesMayRead in js/utils.js calls the check. Run item 1's Keep tests (C8, the third case's false positive after
  Keep) with it, and log any outcome that changes. B33's six pins change on purpose exactly as its Tests list them
  (Keep on a mismatched seal now writes the marker first). Its E2E needs the live1.0 page and Playwright's clock on
  one 1.1 page (the brief's Tests); the E2E of dueDeletesMayRead's call goes in queue-processor.spec.js.
- Tests: write C4, C6, C8 and "a 1.1 write during a decision" FIRST and see them fail on the unchanged code (Log it),
  then the rule. The vm helper's event emitter (tests/helpers/store-vm.js, mirroring the page's listener), the recorder
  and replay helpers (tests/e2e/classic/store-support.js, with holdLater and hold moved there if a new spec needs them),
  every unit test and pin that changes on purpose as the brief lists them, the @smoke e2e of every sequence, and @smoke
  on the focus test.
Acceptance: npm run test:unit passes; store-putback (and the new events spec) pass in desktop, tablet, mobile, firefox and
webkit; B33's E2E passes in Chromium and Firefox; queue-processor, store-between-writes, rest-drag, store-live1, store-two-tabs and sync-storage-events pass in
desktop, tablet and mobile.` },
  { key: 'layout', phase: 'Layout', prompt: `YOUR PART (key: layout): brief items 2 to 6, with their Tests, in this order: B25 (item 2, its own commit, before
B26's), B3 and O13 (item 3), O4 (item 4), B28 (item 5), B26 (item 6), then the mobile click helper's deletion and the drag
branch (item 6's last bullets).
- Measure first (item 3): the widths the brief names, with the fixtures it names, written in the Log before you choose
  selectors. Run a throwaway Playwright script or spec under ${SCRATCH} for it, never committed.
- B26's CSS sits in the query, except flex-wrap on .app-header. Nothing at 1440 or 1024 may move, apart from B28's link
  colour and long words that now wrap: compare screenshots of the list at 1440 and 1024 in Midnight and Soft Light
  before and after your CSS (a throwaway script under ${SCRATCH}; the parent's tools/look.mjs does the final check).
- The helper's deletion (item 6 lists every importer: 12 specs directly, four support re-exports, inline-support.js's
  re-export, and the specs that import through those): rewrite every tap(...)/press(...) call to a real click with a
  script kept under ${SCRATCH}, and the six dispatched clicks on theme tiles (rest-themes, store-settle) by opening
  Settings first; then run the whole suite in the mobile project and fix what fails at its cause (the brief says how:
  never by dispatching; inert-on-purpose controls keep page.evaluate(() => el.click()) with a comment).
Acceptance: npm run test:unit passes; layout-widths, bugs-b03, bugs-b26, look-toggle and the specs you touched pass in
every project they run in; the whole suite passes in the mobile project after the helper's deletion; both greps of the
brief's B26 tests find nothing and mobile-click.js is gone.` },
  { key: 'settings', phase: 'Settings', prompt: `YOUR PART (key: settings): brief items 7 to 14, with their Tests, in this order: B1 (item 7), B31 (item 8), B11
(item 9), the settings write (item 10), B7 (item 11), A12 (item 12), B14 (item 13), B4 and B17 (item 14).
- The settings form is edited by four items: keep each one's commit small, and re-run bugs-b01, bugs-b11, the A12 and
  B14 specs, rest-settings-writes, bugs-b05 and look-particles after each.
- Nothing may write at load, or when Settings opens or closes (rest-settings-writes' Storage spy). hw.autosaveAttachments
  stays untouched. Each settings handler writes before it changes the state (item 10).
- B11 includes the custom theme tile's ✕ (renderThemeTiles), which gets type='button'.
- B14: particleSettingsOf runs in loadLocal's synchronous part (item 13 says where and what it sets); globals.js starts
  at 5000 and 10000; the pins of 3500 that the brief's B14 tests list (bugs-b05's nowebgl Reset too) change on purpose.
- The §4.12 unit test of classic's writers is tests/unit/classic-settings.test.js.
Acceptance: npm run test:unit passes; the specs you touched pass in every project they run in (the @smoke ones in firefox
and webkit too); the B1, B4, B11 and B14 test.fail()s are plain tests and the B4 and B14 allowances are gone.` },
  { key: 'input', phase: 'Input', prompt: `YOUR PART (key: input): brief items 15 to 18, 20, 21 and 26, with their Tests, in this order: B10 part 2 and B32 (item 15),
O2 (item 16), B9 (item 17), O3 (item 18), B34 (item 20), B35 (item 21: the same export code as O3 and B34), I3 (item 26:
the export from parts, last).
- B10: the new Enter tests run in New Task with a typed title, or they pass before the fix (the brief says why).
- B9 changes v1.1.3's pins of the attachment's ✕ in the dialog on purpose (store-two-tabs, store-settle, rest-stamps):
  each gets a "Changes on purpose in v1.1.4" comment. The card's ✕ keeps its tests unchanged. Save copies the staged
  set before its first await, and patches attachments only when the filter removed something (item 17). The
  attachment's ✕ keeps v1.1.3's refusal while file storage is down (alertIfFilesUnavailable() first; sync-load's test
  of that ✕ stays green).
- B34: Duplicate, the drag's setData and Export's file reads (isFileId); the drag test's card id is {"toString":0}
  (an id {} converts without throwing); the sweep of the other file-id reads goes in the Log with what it found.
- B35: an encode rejection that is neither TimeoutError nor AbortError leaves that one file out with v2's marker and
  Export goes on; one alert after the download names the files left out; a record read that fails, an expired encode
  and a store that is down still get the files question.
- O3: the flag clears in the same finally as the button's text; the timeboxed reproduction (30 minutes) goes in the
  Log, with what you tried and what you saw. blobToDataURL keeps fr.onload and fr.onerror as property handlers (add
  fr.onabort): inline-export.spec.js's fakes call this.onerror.
- B35 introduces buildExportTasks' optional third argument, the run carrier { unreadable: [] }; item 26 adds run.hold.
- I3 (item 26): newExportHold in js/store.js beside buildRawExport (pure, unit-tested through loadStore with a seeded
  fuzz and forced nonce collisions); only the two awaited encodes in buildExportTasks change; a fresh hold per build
  attempt; the bytes equal one JSON.stringify of the same tree (the oracle is buildExportTasks(state.tasks, false)).
Acceptance: npm run test:unit passes; the specs you touched pass in every project they run in; the B9, B10 (Cancel), O2
and O3 test.fail()s are plain tests; the export specs (files-export-import, files-fixtures, inline-export, files-odd-shapes,
inline-readonly, bugs-o3 and the new ones) pass in every project they run in.` },
  { key: 'decode', phase: 'Decode', prompt: `YOUR PART (key: decode): brief items 24 (I1), 25 (I2), 22 (B36) and 23 (readFiles), with their Tests, in that order.
- I1 (item 24): _listURLs (Map of id to Map of type to URL), listObjectURL, revokeUnusedListURLs in a finally at the end of
  render() against drawnFileIds (ids added when a card starts a read); the reads and every isCurrent() check stay;
  iconSourceFor takes a urlFor callback; the dialog's _dialogObjectURLs path is unchanged. The new B30 test must fail
  with the isCurrent() checks removed; check and log that the older B30 tests don't.
- I2 (item 25): fileInfo reads the head only (imageDecodes goes; decodes = isSafeImageKind(kind), "not known to fail");
  setStoredImage(img, url, info, fallback, isCurrent) at the four blob: <img> sites, listener before src, acting only
  for the current draw and while src is still its URL, never revoking. Move BROKEN_PNG out of the trace-on specs into
  the new untrusted-broken-image.spec.js (trace off, no allowance).
- BEFORE ANY CODE of this part: item 25's probe (its "a probe first": a throwaway spec under ${SCRATCH}, guard() with
  tracing off, an <img> given a blob: URL of BROKEN_PNG, in chromium, firefox and webkit). If an engine reports a console
  error or page error, stop and return ok false before your first commit (never an allowance). Also check canStoreBlob
  in WebKit on this machine and write the answer in the Log.
- B36 (item 22, js/utils.js, rasters only after I2): after a deadline, fileRaster's png stays the rejected promise until
  the raster behind it has settled, then the entry is dropped. decodeSerially still frees the queue at the deadline, a
  failure of the bytes stays cached, fileInfo (head read only) is left as item 25 made it, and decodeChain stays the
  global the specs drain. Its test holds one BMP's createImageBitmap call on a fake clock (page.clock) and counts
  calls in flight per file (the brief's Tests, B36).
- Item 23 (tests/helpers/seed.js): readFiles keeps its three attempts, 100 ms apart, and its words ("failed with
  NotReadableError in all 3 attempts"). When it gives up it names the record whose read failed and adds two probes: a
  fresh Blob read with blob.text() in the same page (never Blob.prototype.arrayBuffer, and no getAll in the test's
  page), and the same record read in a new page of the same context (the seed helper's blank page of the app's origin,
  closed afterwards). Each probe reports its own error by name and never throws past the message.
  tests/e2e/infra/seed.spec.js is v1.1.5's: don't edit it; it must pass unchanged. The new test goes in a new
  tests/e2e/helpers/read-files.spec.js (testDir takes any folder under tests/e2e).
Acceptance: npm run test:unit passes; bugs-b21, bugs-b30, files-url-reuse, untrusted-broken-image, untrusted-svg-error,
files-odd-shapes, files-dialog-size, sync-storage-events, tests/e2e/helpers/ and tests/e2e/infra/seed.spec.js pass in
every project they run in (the @smoke ones in firefox and webkit too); each new test was seen failing under its mutation
(say which in the commit message).` },
]

const results = []
for (const p of PARTS) {
  phase(p.phase)
  const r = await agent(`${CONTEXT}\n\n${BLOCK}\n\n${p.prompt}`, { label: `build:${p.key}`, phase: p.phase, model: 'sonnet', effort: 'high', schema: RESULT })
  results.push({ key: p.key, ...(r || { ok: false, commits: [], summary: 'agent returned nothing', tests: '', open_issues: [] }) })
  if (!r || !r.ok) {
    log(`Part ${p.key} did not pass its acceptance checks; stopping so the parent can look.`)
    return { stopped_at: p.key, results }
  }
  log(`Part ${p.key} done: ${r.commits.length} commit(s).`)
}

phase('Integrate')
const integrate = await agent(`${CONTEXT}

${BLOCK}

YOUR PART (key: integrate): bring the version together.
1. Go through the brief's "Tests" section line by line and check that each test exists, asserts what it says and can
   fail (the parts' commit messages name their mutations). Write any that is missing.
2. Docs, exactly as the brief's "Files likely touched" and "Docs for Finalize" (items 24 to 26) list them: the CLAUDE.md paragraphs ("The Put back question",
   "The mobile project", the Data model's settings keys, Known pitfalls, "Stamps, Save, drag and failed writes", the
   Layout's tests/ row with e2e/helpers/) and the tests/helpers/README.md sections (the B26 paragraph, the vm helper's
   events, the recorder and replay, answerQuestion's and dragCard's notes, "Theme saves", "The Put back question",
   what readFiles' message says when it gives up, and items 24 to 26's lines).
3. Run one full \`${TASKSET}npm test\` alone, in bash. Fix any failure at its cause (tests, fixtures and helpers freely;
   app code only within the brief's scope). The parent runs it again in Finalize.
4. Check every acceptance criterion in the brief one by one, with evidence (the command and what it printed), and close
   any gap. The look check is the parent's, in Finalize; just make sure nothing visual changed by accident apart from
   what item 6 expects.
5. ${WT}/docs/progress/v1.1.4.md: Log lines for your commits; fill "Pins that later versions change on purpose",
   "Untestable here", "Open questions / decisions" and "Deferred" from the parts' results below and your own; set Status
   to review.
The parts reported:
${JSON.stringify(results, null, 1)}
Acceptance: npm test passes on your last commit; every acceptance criterion holds, with evidence; \`git -C "${WT}" diff
--stat main...HEAD\` touches only files the brief names or implies, and none that v1.1.5 owns.`,
  { label: 'build:integrate', phase: 'Integrate', model: 'sonnet', effort: 'high', schema: RESULT })

return { results, integrate }
