# Roadmap review log

The Opus reviews of [roadmap.md](roadmap.md), round by round, and what was done about every finding.
Statuses:
- **Accepted:** done as recommended.
- **Accepted, changed:** the problem is fixed, but differently from the recommendation, for the reason given.
- **Rejected:** with a reason.

Each round's section and version references are to the revision that answered it: round 1 → revision 2, round 2 →
revision 3, round 3 → revision 4, round 4 → revision 5, round 5 → revision 6, round 6 → revision 7, round 7 →
revision 8, round 8 → revision 9, round 9 → revision 10, round 10 → revision 11, round 11 → revision 12.
Revisions 3 and 4 renumbered some versions, so an older reference may now point elsewhere.

**Outcome:** the roadmap passed in round 9 (every lens with no blocker or major finding). Rounds 10 and 11 confirmed
the revisions that applied the remaining minors, and revision 12, the final one, applies round 11's three one-line
fixes.

## Round 1 (2026-12-04, on revision 1)

Verdicts:

| Lens | Verdict | Blocker | Major | Minor |
|---|---|---|---|---|
| Requirements | pass-with-changes | 0 | 4 | 8 |
| Data | **fail** | 1 | 11 | 4 |
| Process | pass-with-changes | 0 | 11 | 6 |
| Security | pass-with-changes | 0 | 11 | 6 |

### Main structural changes in revision 2

1. **Hosting moves first.** The production static server (v1.1.5) and the deploy files (v1.1.6) come before any
   new-app code. At CP-1 the owner moves classic 1.1 to the homelab under the same hostname. (P1, DS-11, SEC-7)
2. **Preview, then parity.**
   - The new app is built at `/next.html` in a sandboxed preview mode (§4.10).
   - The owner tests it on the real origin with a copy of their data (CP-2a).
   - The switch-over (v1.3.8) comes only once a parity table holds. (RT-1, P2, P3, DS-6)
3. **A rewritten data contract (§4).**
   - Mutation stamps in both apps.
   - Read-modify-write instead of merging.
   - One deferred-deletion rule with frozen formats.
   - Backups in IndexedDB that hold their files.
   - An exact Merge specification.
   - Forward compatibility, a rollback section (§2.9), write-failure handling, and a table of frozen formats. (DS-1–DS-16, P4)
4. **The process** gains:
   - smaller sub-versions;
   - ★ on every version that writes data;
   - a stamp tool;
   - port isolation;
   - finalizing on the branch, so the merge is the only commit on `main`;
   - a resume procedure and a findings file;
   - a deploy policy;
   - three tags. (P5–P17, RT-7–RT-9)
5. **Server security** is specified up front:
   - an allowlist and path rules;
   - device tokens instead of keys;
   - a schedule model with budgets;
   - the ntfy JSON API;
   - client-address trust;
   - the service-worker kill switch;
   - Cloudflare settings;
   - a privacy promise. (SEC-1–SEC-17)

### Requirements lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| RT-1 | major | **Accepted, changed:** took option 2, real parity, and added a preview phase.<br>• Every preset and custom theme ships before the switch.<br>• Clear completed, sort/filter and What's new ship by v1.3.8.<br>• Theme editing stays in classic until 1.6 (D16).<br>• An explicit parity table replaces the vague parity e2e.<br>• The deploy policy (D21) settles what goes public when. | v1.3.3, v1.3.5, v1.3.7, v1.3.8, §2.8 |
| RT-2 | major | **Accepted.**<br>• Classic gets B14 exactly as the owner specified: `hw.particlesMax`, its default the larger of 10,000 and the count, default and Reset 5,000.<br>• Seeding rule added.<br>• D2 lists B9 and B12 as fixed in the new app only.<br>• B7's checkbox is removed in classic. | v1.1.4, §4.5, D2 |
| RT-3 | major | **Accepted.** The new app's versions now restate:<br>• the N guards (v1.3.6);<br>• one click = one download (v1.3.7);<br>• duplicate stamps (v1.3.5);<br>• settings never closing by accident (v1.3.3);<br>• missing `lastLoadedVersion` (v1.3.8).<br>Each comes with e2e, and the §10 rows are updated. | v1.3.3–v1.3.8, §10 |
| RT-4 | major | **Accepted.**<br>• Same origin is a goal (§1.6) and a rollback rule (§2.9).<br>• The cutover is a route change only.<br>• Oracle is retired only after verification.<br>• CP-1 checks the real data after the cutover. | §1.6, §2.9, v1.1.6, CP-1 |
| RT-5 | minor | **Accepted.**<br>• Events move to Past when over, with Restore.<br>• Bulk Move goes to top or bottom.<br>• Complete applies to tasks only.<br>• The rail is hidden in Calendar view.<br>• Ctrl+Enter saves.<br>• A type filter in ⋯. | §5, v1.3.6, v1.4.0, v1.4.2, v1.5.3 |
| RT-6 | minor | **Accepted.** The already-tested checkpoint items are removed: the What's-new-once check and the Force Dark check. | §8 |
| RT-7 | minor | **Accepted.**<br>• v2.0.0 names its models: Sonnet reviewers and verifiers, plus one Opus reviewer per dimension at high effort.<br>• The parent only quick-checks diffs. | §2.2, v2.0.0 |
| RT-8 | minor | **Accepted, changed:** the brief is the branch's first commit, not a commit on `main` (P9 forbids direct commits there). A resume procedure lists unmerged `v*` branches and reads their progress files. | §2.1, §2.5 |
| RT-9 | minor | **Accepted:** tags only at `v1.1`, `v1.3` and `v2.0`, in the existing `vX.Y` format. D7 is reworded as an interpretation for the owner to confirm at CP-1. | §2.1, D7, CP-1 |
| RT-10 | minor | **Accepted.**<br>• The Folio gate has a fallback: wait, or MP's own minimal endpoint.<br>• v1.9.0 uses Folio's report shape: honeypot, `elapsed`, cooldown, limits. | §5, v1.9.0, v1.9.1 |
| RT-11 | minor | **Accepted.**<br>• D13 records B19 (and B20, B21) as new.<br>• Classic waits while a dialog has unsaved input. | §4.4, v1.1.2, D13 |
| RT-12 | minor | **Accepted.**<br>• (a) O3 gets a single-flight guard, a timeboxed repro and a CP-1 check.<br>• (b) `NTFY_SERVER` defaults to ntfy.sh.<br>• (c) The CLAUDE.md conventions are updated in v1.1.0. | v1.1.0, v1.1.4, v1.8.1 |

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS-1 | blocker | **Accepted.**<br>• Both apps stamp `updatedAt` and `completedAt` (classic from v1.1.2).<br>• Duplicate rules.<br>• `completedAt` normalization.<br>• An explicit Merge tie rule: keep both.<br>• Cross-tab sync no longer relies on `updatedAt`. | §4.2, §4.3, §4.13, v1.1.2 |
| DS-2 | major | **Accepted.**<br>• Read-modify-write patches, with a Web Lock between new-app tabs.<br>• `storage` events replace state and keep drafts.<br>• "Save as new / Discard".<br>• Classic gets the same pattern.<br>• Tests for all three races, new app + new app and new app + classic. | §4.4, v1.1.2, v1.2.1, v1.3.5 |
| DS-3 | major | **Accepted.** Undo is inverse patches through the store. Undoing a Replace warns that later changes are discarded. Tested after an intervening change. | v1.2.1, §4.13 |
| DS-4 | major | **Accepted.**<br>• Backups move to IndexedDB `b_` records.<br>• They hold their files.<br>• "No backup, no action".<br>• Restore is a Replace, with a `prerestore` backup, a confirmation, Undo and a missing-files report.<br>• 3 timestamped slots per kind, plus daily snapshots. | §4.9, v1.2.0, v1.2.3, v1.3.7 |
| DS-5 | major | **Accepted, changed:**<br>• One frozen `mp.protectedFiles` key, plus `mp.pendingDeletes` with `notBefore`, processed by any tab after a fresh recount.<br>• `notBefore` is a fixed 24 hours instead of the undo expiry, and `protectedFiles` holds only persistent v2 holders (tiles, the default icon, backups). The 24-hour delay covers transient holders (undo, open dialogs, other tabs) in both apps with one rule, and the list stays computable by every tab.<br>• The known limit is written down. | §4.8, v1.1.2, v1.2.0, D19 |
| DS-6 | major | **Accepted.**<br>• (a) The preview is sandboxed (§4.10) instead of excluded, so the owner can still test on the real origin (P2).<br>• (b) Precise first-run rules (`mp.welcomed`).<br>• (c) The CP-1 deploy is mandatory, and the switch-over waits at least 14 days after it.<br>• (d) Foreign-write detection with a `foreign` backup and Restore. | §4.4, §4.10, v1.3.8, CP-2b |
| DS-7 | major | **Accepted.** The exact Merge spec:<br>• skip, win or keep both;<br>• a preview before writing;<br>• a backup and Undo for Merge too;<br>• files written only for winners;<br>• freed files deferred;<br>• the insertion position;<br>• a test for each case. | §4.13, v1.2.3 |
| DS-8 | major | **Accepted.**<br>• An atomic, versioned and hashed precache.<br>• A waiting worker, activated by the Reload toast.<br>• Every tab reloads on `controllerchange`, deferred while a dialog is open.<br>• Static imports only.<br>• A tombstone `sw.js` kill switch.<br>• Unknown fields preserved; read-only when the schema is newer. | §3, §4.5, v1.7.1, D11 |
| DS-9 | major | **Accepted.** New §2.9:<br>• forward compatibility, with future fixtures;<br>• a rollback target per release;<br>• a runbook with service-worker steps;<br>• user-side recovery from daily backups;<br>• the steps back to 1.1 recorded, plus an e2e test of classic over v2 data. | §2.9, v1.3.8 |
| DS-10 | major | **Accepted:** same as RT-4. | §1.6, §2.9, v1.1.6, CP-1 |
| DS-11 | major | **Accepted:**<br>• hosting moves to our own server before any module ships (D14);<br>• `tools/check-host.mjs` checks MIME types, caching and headers at every checkpoint;<br>• a fallback block, plus `<noscript>`, links to classic. | v1.1.5, v1.1.6, v1.3.1, v1.3.8, §8 |
| DS-12 | major | **Accepted.**<br>• A two-phase cleanup with `mp.cleanupCandidates` and at least 24 hours between phases.<br>• An age floor for new files, using `addedAt`.<br>• It runs under the lock and never on unparseable data.<br>• A race e2e against a slow classic import. | v1.7.2, §4.1 |
| DS-13 | minor | **Accepted.**<br>• Attachments are frozen at `{id,name,type}`.<br>• The names `iconDataURL`, `iconName` and `iconType` are reserved for exports.<br>• An "omitted" export format.<br>• Undated events.<br>• Characterization pins classic's exact behaviour. | §4.2, §4.13, v1.1.0 |
| DS-14 | minor | **Accepted.** Export v2 carries tiles, defaults, themes and settings without secrets. Import has a checkbox for them. | §4.13 |
| DS-15 | minor | **Accepted.**<br>• A scalar `mp.classic` key.<br>• "Pause reminders?" when turning on Always open classic.<br>• The Notifications tab notes that reminders update only while the new app is open. | §4.5, v1.3.8, v1.8.2 |
| DS-16 | minor | **Accepted.** The new fixtures are listed. Write failures are fatal, with rollback and "Export now". There is an import size guard, and classic B20. | §4.11, §6, v1.2.1 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| P1 | major | **Accepted, changed:**<br>• The server and deploy move to v1.1.5–v1.1.6, and classic 1.1 goes to the homelab at CP-1.<br>• Instead of a Report-Only CSP, classic's last inline handler is removed in v1.1.1, so the CSP is enforced from the start. `CSP_MODE=report-only` stays as an emergency switch.<br>• The e2e suite runs against mp-server from v1.1.0.<br>• The Rocket Loader warning is in the deploy README. | v1.1.0, v1.1.1, v1.1.5, v1.1.6 |
| P2 | major | **Accepted.**<br>• CP-2a is the preview on the real origin.<br>• Deploy policy D21.<br>• Tags only after sign-off.<br>• A test URL for each checkpoint.<br>• A rollback procedure (§2.9). | §2.8, §2.9, §8 |
| P3 | major | **Accepted:**<br>• all 10 presets and custom themes ship before the switch (v1.3.3);<br>• the editor stays at v1.6.0, with a link to classic until then;<br>• the active-theme key is never overwritten by a fallback, with a test;<br>• the rail column is hidden until v1.5.3. | §4.7, v1.3.1, v1.3.3 |
| P4 | major | **Accepted, changed:**<br>• the full holder list is fixed in §4.8 before v1.1.2;<br>• backups hold their files;<br>• because backups moved to IndexedDB (DS-4), classic reads the frozen `mp.protectedFiles` instead of scanning `mp.backup.*` keys. | §4.8, v1.1.2, v1.2.0 |
| P5 | major | **Accepted.**<br>• ★ on v1.3.5, v1.3.6, v1.3.7, v1.4.0 and v1.7.2 (and on v1.1.3, v1.2.0 and v1.2.1).<br>• A mandatory data-safety dimension for every version that touches data (DoD 4), named for v1.4.x. | §2.3, §7 |
| P6 | major | **Accepted, changed numbering.** v1.1 is split into 7 sub-versions and v1.3 into 9. v1.4 has 4. O3 is timeboxed, with a CP-1 check. | §7 |
| P7 | major | **Accepted.**<br>• `npm run stamp` writes `version.js`, `version.json`, and later the service worker's list and hash.<br>• The parent runs it in the Finalize step on the branch.<br>• An agreement test. | §2.4, §2.7, v1.3.1, v1.7.1 |
| P8 | major | **Accepted.**<br>• A port from `MP_PORT` or a free port, with `reuseExistingServer: false`.<br>• An `X-MP-Root` check.<br>• Merge `main` into the branch and run the full suite before merging.<br>• A merge-order rule and file ownership for ∥ pairs (v1.5/v1.6 named). | §2.3, §2.6, §6, v1.1.0 |
| P9 | major | **Accepted.** Ticking §7, the Summary and the stamp are the last commits on the branch, and the merge is the only commit on `main`. | §2.1, §2.4 |
| P10 | major | **Accepted:** same as RT-6. The forcedark project covers the flag's variants. | §8, v1.6.1 |
| P11 | major | **Accepted:** an allowlist with 404 tests; the Dockerfile and `.dockerignore` built from the allowlist; the same hostname. | v1.1.5, v1.1.6, §1.6 |
| P12 | minor | **Accepted.**<br>• Quoted globs, `"type": "module"`, injected adapters.<br>• Fixtures named `v1-*` and `v2-*`, plus `!tests/fixtures/**`.<br>• A lockfile. | §6, v1.1.0 |
| P13 | minor | **Accepted.**<br>• CDN hosts allowed only in v1.1.0, and `test.fail()` with B-ids.<br>• Every external request blocked from v1.1.1.<br>• Vendoring from registry tarballs checked against `dist.integrity`, with `vendor/MANIFEST.json` and a test.<br>• marked pinned to 15.0.12, which the live CDN URL serves today. | v1.1.0, v1.1.1 |
| P14 | minor | **Accepted.**<br>• The parent resume procedure.<br>• The brief as the first commit.<br>• `vX.Y.Z.findings.md` with statuses.<br>• Worktrees removed after merge. | §2.4, §2.5, progress/README.md |
| P15 | minor | **Accepted:** same as RT-9. | §2.1, D7 |
| P16 | minor | **Accepted.**<br>• A `v2.0.0-rc` branch, with fix branches merged into it.<br>• At most 4 rounds, then the owner.<br>• The Folio gate questions go in the CP-3 message. | v2.0.0, v1.9.1, CP-3 |
| P17 | minor | **Accepted.**<br>• (a) The `mp.classic` key and the "Try the new version" link arrive with the switch-over.<br>• (b) One `ui/pointer-drag.js` engine, reused by the calendar.<br>• (c) Notes for every minor from 1.3, with a test. | v1.3.5, v1.3.8, v1.5.2, §2.7 |

### Security lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| SEC-1 | major | **Accepted.**<br>• No server-URL field (D17).<br>• `connect-src 'self'`.<br>• The exact CSP strings are pinned by server tests.<br>• A grep test for `fetch` with absolute URLs. | §3, v1.1.5, v1.8.2 |
| SEC-2 | major | **Accepted.**<br>• A `--new-key` generator and a strict format check at start.<br>• Unlock returns a device token, and only its hash is stored.<br>• Bearer header auth.<br>• Revocation, and Forget this device.<br>• The unlock limiter.<br>• Secrets are never exported, backed up or sent, with a test. | v1.8.0, v1.8.2, §4.5, D18 |
| SEC-3 | major | **Accepted.**<br>• Devices are server-created and keyed by key and device, one topic per device, 10 devices per key.<br>• Daily budgets per key and globally, topic spacing, and same-minute merging.<br>• Spread-out late sends.<br>• A limit on `/test`.<br>• `NTFY_TOKEN`; the click URL from `PUBLIC_URL`.<br>• 30-day expiry with a daily heartbeat.<br>• Bounded retries. | v1.8.0, v1.8.1, v1.8.2 |
| SEC-4 | major | **Accepted, changed:**<br>• new bug B21, fixed in classic in v1.1.3 and in the new app;<br>• safe-type lists, downloads as `application/octet-stream`, import type normalization, and e2e that nothing runs;<br>• non-raster icons are rasterized in memory for display instead of being re-encoded on save, so stored files, exports and classic stay unchanged. | v1.1.3, v1.2.0, v1.2.3, v1.3.6 |
| SEC-5 | major | **Accepted.**<br>• The allowlist.<br>• `sitePath()` ported, with `realpath`.<br>• A fixed MIME map with nosniff and gzip only for text.<br>• A Dockerfile that copies only allowlisted paths, and a deny-all `.dockerignore` checked by a test.<br>• Traversal tests.<br>• The dev server binds 127.0.0.1. | v1.1.0, v1.1.5, v1.1.6 |
| SEC-6 | major | **Accepted.**<br>• `who()`, `clientAddr()` and `Limiter` ported.<br>• `CLIENT_IP_HEADER` honoured only from `TRUSTED_PROXY_CIDRS`.<br>• The port published only to the tunnel.<br>• The proxy strips forwarding headers and sets its own; Folio trusts it only from MP's address.<br>• Spoofing tests. | v1.1.6, v1.8.0, v1.9.1 |
| SEC-7 | major | **Accepted.**<br>• `server/lib/headers.mjs` from v1.1.0, with the CSP enforced in dev from v1.1.1.<br>• The guard fails on `securitypolicyviolation`.<br>• Trusted Types adopted on new-app pages (D20). | §3, §6, v1.1.0, v1.1.1, v1.3.1 |
| SEC-8 | major | **Accepted.**<br>• The tombstone `sw.js` is the primary kill switch, with an e2e test.<br>• Only ok, basic, same-origin GETs are cached.<br>• `updateViaCache: 'none'`.<br>• A rule never to send `Clear-Site-Data` with storage. | §3, v1.7.1 |
| SEC-9 | major | **Accepted.**<br>• The privacy promise text (§5) in ABOUT, README and the About tab, updated at v1.7.0 and v1.8.2.<br>• A `/v1/ABOUT.md` patch.<br>• A logging policy with tests.<br>• The Cloudflare line.<br>• A review point at v2.0.0. | §5, v1.1.5, v1.7.0, v1.8.2, v2.0.0 |
| SEC-10 | major | **Accepted.**<br>• Cloudflare settings and a Cache Rule in the deploy README.<br>• `check-host` compares the served scripts with the repo's.<br>• CP-1 checks for console CSP errors.<br>• `CSP_MODE=report-only` as a fallback. | v1.1.6, CP-1 |
| SEC-11 | major | **Accepted.**<br>• The ntfy JSON publish API, with user text only in the body.<br>• Control characters stripped and a 120-character cap.<br>• 4xx is permanent.<br>• Tests with emoji, RTL and CR/LF. | v1.8.1 |
| SEC-12 | minor | **Accepted.**<br>• A token tree with a DOM renderer.<br>• The `new URL()` protocol check.<br>• Display as hostname plus path.<br>• Text-only components.<br>• A grep test.<br>• An XSS corpus.<br>• A 200 ms budget on 100 KB.<br>• Trusted Types. | §3, v1.2.2, v1.3.2 |
| SEC-13 | minor | **Accepted.** Registry tarballs checked against `dist.integrity`, `vendor/MANIFEST.json` with a re-hash test, exact versions named, and fonts from Fontsource with their OFL texts. | v1.1.1, D10 |
| SEC-14 | minor | **Accepted.**<br>• `__proto__`, `constructor` and `prototype` are dropped wherever data is parsed.<br>• Theme values are validated on load and import: colors, a strict shadow pattern, no `url(` or `image-set(`, a length cap.<br>• Shared validators. | §4.2, §4.7, v1.2.1, v1.2.3, v1.6.0 |
| SEC-15 | minor | **Accepted.**<br>• No pre-filled topic.<br>• Generate uses 16 random bytes in base64url.<br>• The server minimum is 16 characters, and the UI warns.<br>• Never descriptions or locations in messages. | v1.8.0–v1.8.2 |
| SEC-16 | minor | **Accepted.**<br>• Scrubber rules, as in Folio.<br>• The proxy re-validates and re-serializes, caps the body at 64 KB, has its own limiter and an 8 s timeout, and never forwards cookies or `Authorization`. | §5, v1.9.1 |
| SEC-17 | minor | **Accepted.**<br>• Body caps and timeouts.<br>• A global reminder cap.<br>• `reminders.json` written atomically with mode 0600.<br>• A non-root user and the `DATA_DIR` check.<br>• `/api/health` returns only `{ok:true}`.<br>• `reminders.json` backed up as sensitive data. | v1.1.5, v1.1.6, v1.8.0, v1.8.1, v1.8.3 |

Nothing was rejected outright in round 1.

### The parent's own findings while revising

| ID | Finding | Resolution |
|---|---|---|
| PR-1 | Classic already deletes files immediately when a task is deleted or an attachment is removed (`js/app.js:257`, `:277`), checking only its own, possibly stale, in-memory list. | v1.1.2 turns these deletions into deferred ones as well, not only the actions that leave orphans today. |
| PR-2 | The live site's unpinned `marked/marked.min.js` resolves to **marked 15.0.12**. Newer majors (18.x) ship no root `marked.min.js`. | Pinned to 15.0.12 (v1.1.1, D10), so rendering doesn't change. |
| PR-3 | Classic's `render()` calls `saveLocal()` on every render (`js/app.js:24`), and its 20-minute task re-renders. Any render in a stale tab therefore writes. | Named explicitly in B19 (v1.1.2): no saves on render. |

## Round 2 (2026-12-04, on revision 2)

Verdicts:

| Lens | Verdict | Blocker | Major | Minor | Round-1 items still open |
|---|---|---|---|---|---|
| Requirements | pass-with-changes | 0 | 2 | 8 | none |
| Data | pass-with-changes | 0 | 6 | 5 | none |
| Process | pass-with-changes | 0 | 7 | 10 | P7 |
| Security | pass-with-changes | 0 | 2 | 8 | SEC-3 |

### Round-1 items reopened

| ID | What was still wrong | Resolution in revision 3 |
|---|---|---|
| P7 | The stamp couldn't work as written:<br>• Finalize ran `npm test` before the stamp, so the hash check would fail on every branch that touches a precached file;<br>• parallel merges could make the version go backwards. | Closed by N1 and N3:<br>• merges in §7 order;<br>• the stamp never writes a lower version;<br>• `npm test` checks agreement only, and `npm run check:stamp` checks the hash right after the stamp in the reordered Finalize step. |
| SEC-3 | The per-key reminder budget equalled the global one, so one key could use up the whole server's ntfy allowance. | Closed by R2-SEC-1: per-device, per-key and global budgets, with reserved budgets (D24). |

### Main structural changes in revision 3

1. **A checkpoint pauses merges, not work (D22).**
   - While a checkpoint is open, later versions are built and reviewed on their branches. Nothing but that
     checkpoint's fixes merges until sign-off, so `main` equals what the owner is testing.
   - Merges happen in §7 order; ∥ only means "built in parallel".
   - Checkpoint fixes take the next free ID. "The switch-over" names that version by role, whatever its final ID.

   (RT2-1, N1, N12)
2. **The seal (`hw.tasksSeal`) replaces the field-loss detector** for writes by pre-1.1 code. (DS2-1)
3. **The preview has its own IndexedDB** (`mpPreview`) and writes nothing to `localStorage`. Isolation is enforced by
   read-only real adapters that throw, and by a byte-equality fixture in every preview test. (DS2-2, N5, RT2-10)
4. **Read-modify-write for every shared key**, including classic 1.1's theme saves. (DS2-3)
5. **Backups:**
   - a `prerelease` kind;
   - every automatic backup is taken before the first write;
   - restore is grouped and selective;
   - `mp.protectedFiles` is recomputed inside the lock, and backups that roll off release their files.

   (DS2-4, DS2-5, DS2-10)
6. **Updates compare build hashes (D23).** A rollback is deploying the previous checkpoint's commit, followed by a
   roll-forward revert sub-version. (DS2-6)
7. **Finalize is reordered**, and `npm run check:stamp` is split off from `npm test`. (N3, closes P7)
8. **Smaller sub-versions and one new checkpoint:**
   - v1.2 starts with the adapters (N4);
   - several versions are split (N15);
   - CP-3a, for features and offline, comes after v1.7.2, and the reminders checkpoint becomes CP-3b (N7).
9. **v1.8 owns only new files**, so the main line keeps the headers, allowlist and Dockerfile. (N2, R2-SEC-2)

**Renumbering, revision 2 → revision 3:**

| Revision 2 | Revision 3 |
|---|---|
| v1.2.0 IndexedDB, files, references, backups | v1.2.2 |
| v1.2.1 Store, schema, migration, undo | v1.2.1 adapters, schema, ids, locks · v1.2.3 store · v1.2.4 migration and undo |
| v1.2.2 Time and Markdown | v1.2.0 |
| v1.2.3 Import, export, restore, storage | v1.2.5 |
| v1.3.5 Cards, list, drag, sort and filter | v1.3.5 pointer-drag engine · v1.3.6 cards, list, sort and filter |
| v1.3.6 Task dialog · v1.3.7 Data tab (CP-2a) · v1.3.8 Switch-over (CP-2b) | v1.3.7 · v1.3.8 (CP-2a) · v1.3.9 (CP-2b) |
| v1.4.0 Tasks vs events, due times, reminder fields | v1.4.0 events · v1.4.1 task dates and reminder fields |
| v1.4.1 · v1.4.2 · v1.4.3 | v1.4.2 · v1.4.3 · v1.4.4 (now ★) |
| CP-3 (after v1.8.3) | CP-3a (after v1.7.2) · CP-3b (after v1.8.3) |

### Requirements lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| RT2-1 | major | **Accepted.**<br>• While a checkpoint is open, only its fixes merge (D22).<br>• Fix sub-versions take the next free ID after the checkpoint's version. CP-2a's take v1.3.9 onward, and the switch-over moves to the next free ID.<br>• The text says "the switch-over" instead of a fixed number.<br>• The stamp refuses a lower version. | §2.6, §2.7, §2.8, §8, D22 |
| RT2-2 | major | **Accepted.** v2.0.0 gains two dimensions:<br>• **requirements and traceability:** every §10 row is checked on the rc against the owner's words, with its covering e2e test, in `docs/progress/v2.0.0.traceability.md`. A row without a passing test is a major finding;<br>• **F3 fidelity and feel:** screenshots of every view and dialog at 1440 / 1024 / 390 in every preset, compared with F3, plus the original-feel checklist. | v2.0.0 |
| RT2-3 | minor | **Accepted.** Classic gets:<br>• B10 part 2: Cancel gets `type="button"`, and Enter never activates it;<br>• B9's attachment part: removals are staged until Save.<br>D2 now excludes only icon removal and B12. | v1.1.4, D2, §10 |
| RT2-4 | minor | **Accepted.** v1.7.2 is "(D4, B8)". The B7 row points at v1.1.4 and at the "Include attachments in exports" option, which is in the Data tab (v1.3.8). | v1.7.2, §10 |
| RT2-5 | minor | **Accepted.**<br>• List \| Calendar sits directly after Active (n) and before Select, below the labelled progress strip, as in F3.<br>• The no-movement test from v1.3.1 (toolbar bounding boxes during the whole typing + glitch animation, at every width) covers it. | v1.3.1, v1.5.0 |
| RT2-6 | minor | **Accepted.**<br>• Light themes declare `color-scheme: only light` and dark ones `dark`, on `:root` and in the meta tag, as in Folio.<br>• Under detected forcing, user colors are painted pre-inverted with Folio's thresholds, and the forcedark e2e asserts the computed colors. | §5, v1.3.1, v1.6.1 |
| RT2-7 | minor | **Accepted.**<br>• A checkpoint log, `docs/progress/checkpoints.md`.<br>• Owner events go into the memory note at once and into the log with the next branch commit.<br>• The resume procedure reads both first.<br>• Finalize updates the log and the memory note. | §2.4, §2.5, §2.8, §8 |
| RT2-8 | minor | **Accepted, changed.** D17, D21 and the new D22 join the decisions to confirm, and all of them go to the owner with the roadmap hand-off. Changed: v1.1.0 doesn't wait for the answers, because it depends on none of them. Any still open are asked again at CP-1. If the owner rejects D22, checkpoints become full stops. | §8, D22 |
| RT2-9 | minor | **Accepted, with N7.** The new CP-3a has a feel check of the new pieces at the owner's window sizes, plus the phone checks (the always-visible "+ New task here", multi-select, calendar drag). | §8 CP-3a |
| RT2-10 | minor | **Accepted, changed.** Instead of a size check on a `localStorage` copy, the preview keeps its copy in its own IndexedDB (`mpPreview`): in memory at run time, written back after each change. It uses no `localStorage` at all, so it can't push the real data toward the quota. After the switch-over the Welcome dialog offers to delete it; otherwise it is deleted 30 days later, and Settings › Data lists it until then. | §4.10 |

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS2-1 | major | **Accepted, changed.** Instead of an `updatedAt` digest, **the seal**:<br>• `hw.tasksSeal` holds the length and FNV-1a hash of the exact `hw.tasks` string. Every 1.1+ writer writes the seal first, then `hw.tasks`.<br>• Both apps check it on load and after each `hw.tasks` storage event (again after 250 ms).<br>• A mismatch means pre-1.1 code or a hand edit wrote the list. v2 keeps a `foreign` backup (from memory, or from the `shadow` backup on load) and offers Restore. Classic 1.1 asks whether to put its tasks back.<br>Why changed: v1.0 writes no `updatedAt`, so a digest can't reliably tell a stale v1.0 write from a legitimate one. Any write by code that doesn't know the seal breaks it, and 1.1+ writers never do. | §4.1, §4.4, §4.9, v1.1.2, v1.2.3 |
| DS2-2 | major | **Accepted.**<br>• (a) A source-grep test: only `src/core/adapters.js` touches browser storage (from v1.2.1).<br>• (b) Every e2e test that opens `/next.html` snapshots every `localStorage` key and every `masterProcrastinator` record before and after, and asserts byte equality.<br>• In preview mode the real adapters are read-only and throw on writes.<br>• Preview isolation is a review dimension for v1.3.1–v1.3.8. | §2.3, §3, §4.10, v1.2.1, v1.3.1 |
| DS2-3 | major | **Accepted.**<br>• Read-modify-write covers `hw.tasks`, `hw.mp_custom_themes_v1`, `mp.settings`, `mp.tiles`, `mp.pendingDeletes` and `mp.protectedFiles`.<br>• In v2 this runs under the `mp.tasks` lock, and `mp.protectedFiles` is recomputed inside the same critical section.<br>• Classic 1.1's theme save, delete and import re-read the key, patch by id and merge `vars`.<br>• v2's theme additions are top-level fields, which classic's merge keeps. | §4.4, §4.7, §4.12, v1.1.2, v1.2.3 |
| DS2-4 | major | **Accepted.** Restore is grouped and selective:<br>• tasks are always restored (Replace, through the patch path);<br>• themes, tiles and defaults, and settings are checkboxes, off by default, merged by id;<br>• a fixed never-restored list;<br>• a `prerestore` backup, counts per group, and one Undo. | §4.9, v1.2.5 |
| DS2-5 | major | **Accepted.**<br>• A `prerelease` kind (newest 3) on the first load of each new version, tracked by `mp.lastBackupVersion`.<br>• Every automatic backup is taken before the store accepts writes, before the migration and before the deletion tick.<br>• `daily` is taken on the first load or 20-minute tick of each local day, so long-lived tabs make one too. | §2.9, §4.5, §4.9, v1.2.4 |
| DS2-6 | major | **Accepted.**<br>• `version.json` is `{version, build}`, and the update check prompts when the build hash differs, never on a semver comparison.<br>• A rollback is deploying the previous checkpoint's commit, then a revert sub-version (roll forward).<br>• The tombstone calls `skipWaiting()` and `clients.claim()`, deletes the caches and unregisters itself. It is served for a target without `sw.js`. | §2.7, §2.9, v1.7.0, v1.7.1, D23 |
| DS2-7 | minor | **Accepted.**<br>• The store has a pending-operations counter and `idle()`.<br>• Both reload paths wait for it (30 s cap).<br>• The two-tab update e2e includes a save on a slow fake IndexedDB. | v1.2.3, v1.7.1 |
| DS2-8 | minor | **Accepted.**<br>• An unparseable or non-array `hw.tasks` is never written.<br>• Classic blocks mutations and offers "Export raw data"; v2 opens read-only.<br>• Classic writes at load only if its migration changed something.<br>• A corrupt fixture. | §4.4, §6, v1.1.2, v1.2.3 |
| DS2-9 | minor | **Accepted.**<br>• No conflict copy if any local item already has identical content.<br>• `importedFrom` records the source id.<br>• A test: importing the same file twice adds nothing the second time. | §4.2, §4.13, v1.2.5 |
| DS2-10 | minor | **Accepted.**<br>• `mp.protectedFiles` is recomputed inside the lock from a fresh listing: on load, every 20 minutes and on every holder change.<br>• v2's processor also checks backup records directly.<br>• Roll-off queues the ids only that backup held.<br>• Unit tests for concurrent recomputes and roll-off. | §4.8, v1.2.2 |
| DS2-11 | minor | **Accepted.**<br>• The "Always open classic" redirect happens only when online.<br>• Offline, or if `/v1/` fails, the new app loads with "Classic needs a connection — showing the new version".<br>• An offline e2e case. | §3, v1.7.1 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| N1 | major | **Accepted.**<br>• Merges in §7 order.<br>• The stamp refuses a lower version.<br>• Server-only versions (v1.8.0, v1.8.1) leave `src/version.js` alone. "Shipped client files" means the allowlisted site paths.<br>• Every checkpoint deploys the commit the parent names, recorded in the checkpoint log.<br>• The reminder server is dormant without `MP_KEYS` (tested). | §2.6, §2.7, §2.8, v1.8.0 |
| N2 | major | **Accepted.**<br>• v1.8.0–v1.8.1 own only new files, plus one route-registration hunk.<br>• `headers.mjs`, `allowlist.mjs`, the static serving code, the Dockerfile and `.dockerignore` stay with the main line.<br>• They merge after v1.7.2 and CP-3a.<br>• Server tests at the switch-over (the CSP per document, `/next.html` 308) and in v1.7.1 (`/sw.js`). | v1.3.9, v1.7.1, v1.8 header |
| N3 | major | **Accepted.**<br>• `npm test` checks that the version files agree; `npm run check:stamp` checks the hash.<br>• Finalize order: quick check and look-and-feel → merge `main` → stamp → `npm test` → `check:stamp` → ticks, Summary, checkpoint log and memory note → commit.<br>• The merge is a separate step, and any change restarts Finalize. | §2.3, §2.4, §2.7 |
| N4 | major | **Accepted.**<br>• v1.2.1 is adapters (real, Map fake, preview), the Web Lock helper with a fallback, `schema.js` and `ids.js`.<br>• Everything after imports them.<br>• The source grep from §3. | §3, v1.2.1 |
| N5 | major | **Accepted, with DS2-2.**<br>• The isolation fixture and the throwing adapters.<br>• v1.3.1 is ★.<br>• Preview isolation is a mandatory review dimension for v1.3.1–v1.3.8. | §2.3, §4.10, v1.3.1 |
| N6 | major | **Accepted.**<br>• v1.3.0 starts only after CP-1 sign-off and any CP-1 fixes.<br>• A byte-equality test between `v1/` and the root classic runs until the switch-over. | v1.3.0, v1.3.9, §8 |
| N7 | major | **Accepted, changed name.** The new checkpoint after v1.7.2 is **CP-3a** (features and offline) instead of CP-2c, and the reminders checkpoint becomes CP-3b. Its list:<br>• the feel of the rail, calendar, events and theme editor;<br>• calendar drag on the phone;<br>• install and offline.<br>CP-3b includes the first real update test, with the CP-3a build open in a tab. v1.8.0–v1.8.2 may be built meanwhile but merge after sign-off (D22). | v1.7.2, §8 |
| N8 | minor | **Accepted.** The pre-check runs on the homelab host against `http://172.18.0.1:8385`, through `docker run … node:24-slim`, so the host needs no Node. CP-1 matches. | v1.1.6, §8 CP-1 |
| N9 | minor | **Accepted.**<br>• Platform-aware tests: a junction on Windows and a symlink on POSIX; file modes asserted only on POSIX.<br>• `tools/check-container.mjs` runs inside the container. Its command is on the CP-1 and CP-3b lists. | §6, v1.1.5, v1.1.6, §8 |
| N10 | minor | **Accepted.**<br>• The ESM builds (`three.module.js`, `marked.esm.js`) come from the same verified tarballs.<br>• Every brief lists its downloads, and the parent performs them in the main session. | §2.4, v1.1.1 |
| N11 | minor | **Accepted.**<br>• Every Playwright project except `sw` sets `serviceWorkers: 'block'`, and a test asserts those pages stay uncontrolled.<br>• The `sw` project injects faults through `/__dev/fault`. | §6, v1.7.1 |
| N12 | minor | **Accepted:** same as RT2-1. Tags go on the signed-off merge commit, checkpoint fixes included. | §2.1, §2.8 |
| N13 | minor | **Accepted, changed.**<br>• (a) The rollback test uses `/__dev/ref/cp1/`: the dev server serves a `git archive` copy of the CP-1 commit on the **same origin**. An alternate root on another port would be another origin with empty storage, so it couldn't test coexistence, and the X-MP-Root check stays as it is.<br>• (b) v1.1.6 adds an e2e test of classic 1.0 (`/__dev/ref/v1.0/`) over 1.1-written fixtures. The runbook warns that falling back to Oracle brings B19 back. | §2.9, §6, v1.1.6, v1.3.9 |
| N14 | minor | **Accepted.**<br>• v1.4.4 (tiles and defaults) is ★, with the acceptance test "a classic tab deletes the last task using a tiled icon; 25 hours later the file is still there".<br>• v1.8.2 is ★. | v1.4.4, v1.8.2 |
| N15 | minor | **Accepted.**<br>• v1.1.0 makes only the `v1-*` and hostile fixtures. The `v2-*` and future fixtures come with `schema.js` in v1.2.1, with Haiku doing the permutations.<br>• The splits are in the renumbering table above. | §6, §7 |
| N16 | minor | **Accepted.**<br>• The allowlist applies in every mode; `--dev` only adds the dev-only features.<br>• Production refuses them (server test).<br>• Numeric merge order already puts v1.2.x after v1.1.5. | v1.1.5, §6 |
| N17 | minor | **Accepted.**<br>• "Before v1.1.0": merge `docs/roadmap`, then remove the stale worktree with the owner's OK.<br>• Fix branches are `v2.0.0-fix-<slug>`, listed against `v2.0.0-rc` on resume. | §2.1, §2.4, §2.5, v2.0.0 |

### Security lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| R2-SEC-1 | major | **Accepted.**<br>• Budgets reset at 00:00 UTC: 50 per device, 50 per key, 200 overall.<br>• An `MP_KEYS` entry can reserve its own budget. Reserved budgets are guaranteed, and the server refuses to start if they add up to more than the global one.<br>• Status says "daily limit reached, n dropped".<br>• The README sets the global budget to the ntfy tier's limit minus Folio's alerts.<br>• Server tests isolate keys and devices. | v1.8.0, v1.8.1, v1.8.3, D24 |
| R2-SEC-2 | major | **Accepted:** same as N2. | v1.8 header, v1.3.9, v1.7.1 |
| R2-SEC-3 | minor | **Accepted.**<br>• The new-app CSP is `trusted-types mp-md mp-sw` from v1.3.1, so the pinned string never changes.<br>• `mp-sw` has only `createScriptURL` and accepts exactly `'/sw.js'`.<br>• `createPolicy` appears in two modules only (grep test).<br>• Trusted Types may be dropped only with a written reason the parent approves, never to work around our own sinks.<br>• The v1.7.1 e2e checks that the controller is set after the first reload. | §3, v1.3.1, v1.7.1, D20 |
| R2-SEC-4 | minor | **Accepted.**<br>• `mp.reminders` is never exported or imported.<br>• Imported settings are validated by the `mp.settings` schema and clamped, and a particle max above the user's own is ignored.<br>• Nothing that turns on a data-sending feature is imported.<br>• The preview lists the settings that would change.<br>• A test: importing `includeTitles: true` changes nothing. | §4.5, §4.13, v1.2.5 |
| R2-SEC-5 | minor | **Accepted.**<br>• `.env.example` sets `TRUSTED_PROXY_CIDRS` to the tunnel subnet, with the reason.<br>• Headers from untrusted peers are counted, and one warning line carries only the count.<br>• CP-3b checks `docker logs` for it.<br>• The pre-check runs on the host (N8). | v1.1.6, v1.8.0, §8 |
| R2-SEC-6 | minor | **Accepted.**<br>• The parent installs Playwright's Firefox and WebKit in v1.1.0. Smoke projects run from v1.1.1. If the install fails, the smoke list goes to CP-1 and CP-2a for Safari/Firefox.<br>• In v1.1.3 the parent checks PDFs in headed Chromium. If the CSP blocks them, they download instead, and the CSP isn't loosened. | §6, v1.1.0, v1.1.1, v1.1.3, §8 |
| R2-SEC-7 | minor | **Accepted, all five:**<br>• (a) a per-device limiter (60 per 10 minutes), and writes coalesced to one per 2 s;<br>• (b) a strict `rid` format with duplicates rejected, `Map`s, and only known fields copied;<br>• (c) a 409 for an 11th device, and a device list with last sync;<br>• (d) expiry at the later of 30 days after the last sync and 1 day after the last `fireAt`, with "expires on" in status and a re-unlock message on 401;<br>• (e) over 240 KB the schedule is sent without titles, and status says so. | v1.8.0, v1.8.1, v1.8.2 |
| R2-SEC-8 | minor | **Accepted.**<br>• "Always Use HTTPS" in the Cloudflare settings.<br>• The server sends HSTS (`max-age=31536000`) in production.<br>• check-host checks the http → https 301, HSTS, and a Report-Only CSP without an enforced one. | §3, v1.1.5, v1.1.6, §8 CP-1 |
| R2-SEC-9 | minor | **Accepted.**<br>• `--dev` refuses a non-loopback HOST.<br>• The allowlist applies in every mode, and production refuses the dev-only features.<br>• `/v1` gets a 301 to `/v1/`.<br>• Compose hardening: `read_only`, tmpfs, `cap_drop`, `no-new-privileges`, only the data volume writable.<br>• Folio's chown step goes in the README. | v1.1.0, v1.1.5, v1.1.6, v1.3.0, v1.8.3 |
| R2-SEC-10 | minor | **Accepted.**<br>• The proxy authenticates to Folio with `FEEDBACK_PROXY_KEY`, sent as `X-MP-Proxy-Key` and compared with `eq()`. The address header is honoured only with the key, on a named Docker network.<br>• The privacy promise mentions the network address. | §5, v1.9.1 |

Nothing was rejected in round 2.

## Round 3 (2026-12-04, on revision 3)

Verdicts:

| Lens | Verdict | Blocker | Major | Minor | Round-2 items still open |
|---|---|---|---|---|---|
| Requirements | pass-with-changes | 0 | 1 | 4 | none |
| Data | pass-with-changes | 0 | 3 | 9 | none |
| Process | pass-with-changes | 0 | 5 | 9 | N12 |
| Security | pass-with-changes | 0 | 1 | 6 | none |

The requirements lens reported three findings under other lenses' prefixes. They are renamed here and in the findings
file: its P3-1 → **RT3-3**, its DS3-1 → **RT3-4**, its P3-2 → **RT3-5**.

### Round-2 item reopened

| ID | What was still wrong | Resolution in revision 4 |
|---|---|---|
| N12 | The switch-over may be built during CP-2a, so a branch `v1.3.9-…` and `docs/progress/v1.3.9.md` would exist before any CP-2a fix, and the first fix would claim the same ID. | The switch-over's branch and progress file are named by role (`v1.3-switch-over`) until its Finalize step fixes the ID. Versions are compared numerically, so 1.3.10 > 1.3.9 (§2.1, §2.7, §2.8, switch-over). |

### Main structural changes in revision 4

1. **Stacked branches (§2.6).**
   - A version may be cut from its predecessor's unmerged branch.
   - The base is recorded, and reviews cover `<base>...HEAD`.
   - The base is merged in again after it changes, and `main` replaces it once it merges. Never rebase.
   - At most 3 unmerged branches per stack.
   - The chains are marked in §7, and the "while waiting" lines build as stacks.

   (RT3-3, P3-2)
2. **The switch-over is named by role**, numbering is numeric (`core/semver.js`), and CP-4 fixes stay 2.0.0 on the
   rc. (RT3-1, N12, P3-3, DS3-9, RT3-4, P3-9)
3. **Rollback to a release before the first service worker works as is.** From v1.1.5 the server answers `/sw.js` with
   a built-in tombstone whenever the site has no `sw.js`, so every checkpoint commit retires installed workers when
   redeployed. v1.7.1 tests the real rollback, restarting the server from the CP-2b commit on the same origin.
   (DS3-2, P3-5, R3-SEC-1)
4. **Prerelease backups are keyed by build.**
   - Every deploy gets one, rc builds included.
   - A rollback load takes none.
   - The newest 3 are kept, plus every one from the last 30 days.

   (RT3-4, DS3-7, R3-SEC-3)
5. **The seal's order is fixed:**
   - it is checked before a tab adopts a list, and inside every read-modify-write;
   - a mismatch is re-read after 250 ms, also on load;
   - the backup is taken from memory that hasn't been replaced yet;
   - classic leaves a `hw.tasksSealBroken` marker for v2.

   (DS3-1)
6. **Real-mode testing before the switch-over.** The dev-only `/real.html` runs the new app in real mode on fixture
   data, so multi-tab, the seal, import, restore, backups and deletion are tested long before CP-2b. (P3-1)
7. **New bug B22:** classic's drop handler deletes every task the title filter hides. It is fixed in v1.1.2 and
   pinned by a `test.fail` in v1.1.0. (DS3-3)
8. **Line endings:** `.gitattributes` in v1.1.0, and the build hash normalizes CRLF. (P3-4)
9. **Restore, import and deletion details:**
   - a key-to-group table for restore;
   - a backup exports as a standard export;
   - import refuses the internal backup format;
   - Merge rules for a newer local copy, themes and tiles;
   - only `f_` ids are ever deleted.

   (DS3-4, DS3-5, DS3-6, DS3-8, R3-SEC-6)
10. **v1.3.1 is split.** The ★ preview and real-mode infrastructure stays in v1.3.1. The shell moves into v1.3.2,
    "Shell and UI components", so no other version is renumbered. (P3-12)
11. **Reminders never take the site down.** A bad reminder configuration leaves the reminder routes dormant and is
    reported in `/api/health`. v1.1.5's hook means v1.8 adds only new files, and shutdown flushes state. (P3-10,
    P3-11, R3-SEC-7)

### Requirements lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| RT3-3 (was P3-1) | major | **Accepted.** The stacking rules from the recommendation: the base is recorded, the review diff is `<base>...HEAD`, the base is merged in again after it changes and `main` replaces it once it merges, and a stack has at most 3 unmerged branches. The chains are marked in §7, and the resume procedure uses the recorded base. The depth cap is 3 rather than 2, so CP-1's wait can carry v1.2.1–v1.2.3 alongside v1.2.0. | §2.1, §2.4, §2.5, §2.6, §7 intros, §8, progress README |
| RT3-1 | minor | **Accepted.**<br>• (1) The switch-over's branch and progress file are named by role. Changed: they keep the role name instead of being renamed at Finalize, which avoids renaming files mid-flight; the progress file records the final ID.<br>• (2) "Every version from v1.3.1 up to the switch-over, CP-2a fixes included" everywhere.<br>• (3) Numeric semver, with the unit cases. | §2.1, §2.3, §2.7, §2.8, §3, §4.10, v1.3 intro, switch-over |
| RT3-4 (was DS3-1) | minor | **Accepted.** Prerelease backups are keyed by `mp.lastBackupBuild`. The version stays as a label. CP-4 fixes are `v2.0.0-fix-*` on the rc, never v2.0.1. | §2.8, §2.9, §4.5, §4.9, v1.2.4, v2.0.0 |
| RT3-5 (was P3-2) | minor | **Accepted, with DS3-12 and P3-7.**<br>• `/__dev/ref` copies run as they did live: CDN URLs are rewritten to the same vendored versions, and they are served without a CSP so v1.0's inline `onload` runs.<br>• Each test first asserts a full boot, then exercises the theme, particle and task saves and the periodic save. | §6, v1.1.2, v1.1.6, §2.9 |
| RT3-2 | minor | **Accepted.** D25 explains the six checkpoints and how to have fewer: CP-2b in the same sitting as CP-2a when no fixes are needed (now allowed in §8), or CP-3a and CP-3b as one deploy. It joins the decisions sent with the hand-off, and the hand-off message lists the sessions and what each involves. | §8, D25 |

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS3-1 | major | **Accepted.** §4.4 now fixes the order:<br>• the seal is checked before adopting, and inside every read-modify-write (an addition, so a mutation in the 250 ms window can't swallow the evidence);<br>• the 250 ms re-read applies on load too;<br>• the previous state is taken from memory that hasn't been replaced yet;<br>• the `hw.tasksSealBroken` marker is frozen, and `shadow` isn't refreshed while it is set.<br>All three recommended tests are included. | §4.1, §4.4, §4.9, §4.12, v1.1.2, v1.2.3 |
| DS3-2 | major | **Accepted, changed.** Instead of a rollback build tool, the built-in tombstone from R3-SEC-1: every commit from v1.1.5 serves it when it has no `sw.js`, so a rollback is the old commit as it is. The tombstone navigates no `/v1/` page. The real rollback is tested with the CP-2b commit's own server, and the CP-3a message names the rollback commit. | §2.9, v1.1.5, v1.7.1, v1.7.2, §8, D23 |
| DS3-3 | major | **Accepted.** B22 (new, D13):<br>• v1.1.2 disables drag while the title filter or a non-manual sort is active;<br>• a drop is a by-id move patch on the freshly read list;<br>• v1.1.0 adds the `test.fail('B22')` characterization test.<br>Confirmed in code: `js/utils.js` rebuilds `state.tasks` from the visible items. | v1.1.0, v1.1.2, §10, D13 |
| DS3-4 | minor | **Accepted.**<br>• A key-to-group table, with `hw.tasksSeal` and the classic keys never restored.<br>• Restored tasks go through the inline-dataURL step.<br>• Deleting a backup queues its own files, like roll-off.<br>• Unit tests. | §4.8, §4.9, v1.2.2, v1.2.5 |
| DS3-5 | minor | **Accepted.**<br>• Both apps' processors delete only `^f_[a-z0-9]+$` ids.<br>• Both importers keep a bare reference only if it is an `f_` id whose record exists.<br>• Frozen in §4.12, set in v1.1.2.<br>Confirmed in code: classic import keeps `{...t}`, so a bare `iconId` survives. | §4.1, §4.8, §4.12, §4.13, v1.1.2, v1.2.2 |
| DS3-6 | minor | **Accepted.**<br>• A backup's Export is a standard export v2 with its files, named `todo-backup-<kind>-<date>.json`.<br>• The Safari/iOS line is in the Data tab and ABOUT.<br>• The persistent-storage status is already in the Data tab (S1). | §4.9, v1.2.5, v1.3.8 |
| DS3-7 | minor | **Accepted, changed (with R3-SEC-3).** The newest 3 plus 30 days, and a rollback load takes no backup. The "never roll off the backup before a replaced version" rule is left out: the 30-day window and the skipped rollback cover the case more simply. | §4.9, v1.2.2, v1.2.4 |
| DS3-8 | minor | **Accepted.**<br>• "Local strictly newer → kept (yours is newer)".<br>• A theme with the same id and different content becomes an " (imported)" copy.<br>• Tiles: union.<br>• Undo reverts every group the import wrote.<br>• Unit tests. | §4.13, v1.2.5 |
| DS3-9 | minor | **Accepted.** `core/semver.js` is used by the stamp, What's new and backups, and `mp.lastSeenVersion` only moves up. | §2.7, v1.2.1 |
| DS3-10 | minor | **Accepted.**<br>• `masterProcrastinator` is opened only with the literal `1` (grep test).<br>• The isolation snapshot includes the database version.<br>• The preview-existence check uses `indexedDB.databases()`, or an aborted upgrade.<br>• The deletion date lives in `mpPreview`'s `kv`. | §4.1, §4.10, v1.2.2 |
| DS3-11 | minor | **Accepted, extended.**<br>• v2's Clear completed removes tasks only, and "Clear past & dismissed events" is separate (v1.4.0).<br>• Instead of only documenting classic's behaviour, classic 1.1's Clear completed also keeps `kind: 'event'` items (a frozen behaviour set in v1.1.2), so classic never deletes events that way. | §4.6, §4.12, §5, v1.1.2, v1.3.8, v1.4.0 |
| DS3-12 | minor | **Accepted, with RT3-5.** Changed: the CDN URLs are rewritten by the server rather than routed per test, so the copy also works when opened by hand. | §6 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| P3-1 | major | **Accepted.**<br>• The dev-only `/real.html` is `next.html` with real storage mode, generated by the dev server and refused in production.<br>• Every v1.3.x data-path e2e test runs there, including v1.3.6's and v1.3.7's multi-tab and v2 + classic tests, and v1.3.8's Data tab.<br>• The switch-over's parity rows have already passed in real mode.<br>• The CP-2b message says real mode was tested on fixtures only. | §3, §4.10, §6, v1.3 intro, v1.3.1, v1.3.6–v1.3.8, switch-over, §8 |
| P3-2 | major | **Accepted:** same as RT3-3. | §2.6 |
| P3-3 | major | **Accepted, changed.** Instead of fixing the switch-over at v1.3.10 (which leaves no room for a second CP-2a fix round), the switch-over is named by role until its Finalize step (see N12). Numeric comparison is required everywhere. | §2.1, §2.7, §2.8, switch-over |
| P3-4 | major | **Accepted.**<br>• v1.1.0 commits `.gitattributes` (`* text=auto eol=lf`, `vendor/** -text`, binary types) with `git add --renormalize .`.<br>• The build hash normalizes line endings and leaves out the stamped files.<br>• The vendor test hashes raw bytes.<br>• A fresh-worktree `check:stamp` test.<br>Confirmed on this machine: the system gitconfig sets `core.autocrlf=true`, and there is no `.gitattributes`. | §2.7, §3, v1.1.0, v1.1.1, v1.3.1 |
| P3-5 | major | **Accepted, changed:** the built-in tombstone (R3-SEC-1) makes a `rollback/pre-sw` branch unnecessary, because every commit from v1.1.5 already serves it. The real rollback is tested against the CP-2b commit's own server. | §2.9, v1.1.5, v1.7.1, v1.7.2 |
| P3-6 | minor | **Accepted** (the second option): v1.2.1, the first version whose harness pages import `src/`, adds it to the allowlist, the Dockerfile and `.dockerignore`. Nothing deploys between v1.2.1 and CP-2a. | v1.1.5, v1.2 intro, v1.2.1 |
| P3-7 | minor | **Accepted, with RT3-5.** The guard's allowances are per test, each with its B-id. | §6 |
| P3-8 | minor | **Accepted.**<br>• check-host `--origin` and `--public`.<br>• The pre-check mounts the repo read-only.<br>• check-container runs through a mount and tests symlink refusal in a `/tmp` root through the server's own resolver.<br>• The data folder is created at CP-1.<br>• A unit test checks the paths in the README's commands. | v1.1.6, v1.8.3, §8 CP-1 |
| P3-9 | minor | **Accepted.**<br>• Finalize merges `main` (or the rc) first, then does the quick check and look-and-feel.<br>• Finalize runs only when the version is next to merge.<br>• `stamp` and `check:stamp` are placeholders until v1.3.1.<br>• The v2.0.0 fix mechanics (progress-file names, merging the rc, stamping 2.0.0 at rc cut). | §2.4, §2.8, v1.1.0, v2.0.0 |
| P3-10 | minor | **Accepted.**<br>• (a) `theme/usercolor.js` `applyUserColor()` is created in v1.3.6 and used by tiles and chips. v1.6.1 changes only the helper, and its probe starts from the theme engine, not from v1.5's boot code.<br>• (b) v1.1.5's optional-module hook. | v1.1.5, v1.3.6, v1.4.4, v1.5, v1.6, v1.8 header |
| P3-11 | minor | **Accepted.**<br>• An invalid reminder configuration leaves the reminder routes dormant, with one error line, and the site keeps serving.<br>• `/api/health` reports `'off' \| 'on' \| 'misconfigured'`, and check-host fails on `'misconfigured'`.<br>• Server tests. | v1.1.5, v1.8 header, v1.8.0, v1.8.1, v1.8.3, §8 CP-3b |
| P3-12 | minor | **Accepted, changed.** v1.3.1 keeps the ★ infrastructure (preview mode, `/real.html`, CSP and Trusted Types, version files and stamp, greps). The shell moves into v1.3.2, now "Shell and UI components", so nothing after it is renumbered. | v1.3.1, v1.3.2, §10 |
| P3-13 | minor | **Accepted.** From v1.7.1, `check-host --public` checks `cf-cache-status` and `Cache-Control` on `/sw.js`, `/version.json` and `/`, so CP-3a's first step covers the Cache Rule. | v1.7.1, §8 CP-3a |
| P3-14 | minor | **Accepted.**<br>• (a) In v2.0.0, Opus covers five dimensions, and from round 2 only re-verifies its own open majors.<br>• (b) Playwright uses at most half the cores, at most 2 concurrent e2e runs, and one worker for timing-sensitive tests. | §6, v2.0.0 |

### Security lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| R3-SEC-1 | major | **Accepted.**<br>• v1.1.5's built-in tombstone, served when the site has no `sw.js`.<br>• The client unregisters on a 404.<br>• The e2e restarts the CP-2b commit's own server on the same port.<br>• §2.9.3 and the README say a rollback is just deploying the previous checkpoint commit.<br>The tombstone navigates no `/v1/` page (from DS3-2). `tools/sw-tombstone.js` is dropped. | §2.9, §3, v1.1.5, v1.7.1, D23 |
| R3-SEC-2 | minor | **Accepted.** check-host `--origin` and `--public`, both commands in the README, and a Cloudflare check on a temporary, unlisted hostname before the CP-1 cutover. Later checkpoints run `--public`. | v1.1.6, §8 |
| R3-SEC-3 | minor | **Accepted:** same as DS3-7, plus "Before <version>" labels. | §4.9, v1.2.4, v1.3.8 |
| R3-SEC-4 | minor | **Accepted.**<br>• Device default 20 and key default 50.<br>• Reminders are `'misconfigured'` (instead of refusing to start, per P3-11) unless the device budget is below every key's budget.<br>• A server test. | v1.8.1, v1.8.3 |
| R3-SEC-5 | minor | **Accepted, changed.**<br>• The fixed name map, `execFile` with an argument array, and the `Host` check against DNS rebinding.<br>• Instead of a per-run token on every `/__dev/*` path, `/__dev/fault`, the one that changes behaviour, accepts only POST with an `X-MP-Dev` header, which no cross-site page can send without a preflight. `/__dev/ref` only serves fixed, read-only copies.<br>• Server tests. | §6, v1.1.0 |
| R3-SEC-6 | minor | **Accepted.**<br>• Import refuses every format that isn't an export, including `mp-backup`, and never writes raw keys.<br>• A backup's Export is a standard export (DS3-6).<br>• A unit test. | §4.9, §4.13, v1.2.5 |
| R3-SEC-7 | minor | **Accepted.**<br>• The integration surface: `mountReminders(env)` returns `{handler, close, state}`, and `keys.mjs` handles `--new-key`, both through v1.1.5's hook.<br>• `close()` flushes on SIGTERM, and compose has `stop_grace_period: 10s`.<br>• A server test.<br>• MP's `who()` trusts the header only from `TRUSTED_PROXY_CIDRS`. | v1.1.5, v1.1.6, v1.8 header, v1.8.1 |

Nothing was rejected in round 3.

## Round 4 (2026-12-04, on revision 4)

Verdicts:

| Lens | Verdict | Blocker | Major | Minor | Round-3 items still open |
|---|---|---|---|---|---|
| Requirements | pass | 0 | 0 | 4 | none |
| Data | pass-with-changes | 0 | 1 | 6 | none |
| Process | pass-with-changes | 0 | 1 | 8 | none |
| Security | pass | 0 | 0 | 4 | none |

Every round-3 finding, and the reopened N12, is resolved.

### What the planner checked before answering

Both majors rest on facts about the live site, so the planner checked them on 2026-12-04 by reading
`https://todo.polimorph.dev` in a browser (headers, and git blob hashes of the served files):

- **The live code is commit `8a5ced6`** (2026-11-27). Every JS and CSS file, `README.md` and `latest.json` match its
  blobs. `index.html` matches apart from one line, the Google Fonts link, which **Cloudflare Fonts** rewrites into an
  inline `<style>` serving fonts from `/cf-fonts/`. The `v1.0` tag (2025-12-03) is 14 app commits older: it loads
  `three@0.152.2`, no `marked`, and has neither the 20-minute tick nor the `visibilitychange` save. P4-1 is confirmed.
- **Caching today:**
  - HTML is sent with `Last-Modified` and no `Cache-Control`, so browsers cache it heuristically.
  - JS and CSS carry `max-age=14400` (Cloudflare's default Browser Cache TTL), and Cloudflare's edge caches them
    (`cf-cache-status: HIT`).
  - The origin is Apache.
  - DS4-1 is confirmed, with different numbers: the scripts are fresh for 4 hours, not a month, but documents can
    stay fresh for days, and the edge would serve 1.0 scripts after the cutover.
- **The unpinned `marked` URL serves 15.0.12**, as the roadmap assumed.

### New items found by the planner

| ID | What | Resolution |
|---|---|---|
| B23 (new bug) | Found while checking P4-1. Classic 1.0's `loadLocal()` awaits `openDB()` before it reads `hw.tasks`, and nothing catches a failed open. `state.tasks` then stays `[]`, and the next `render()` (which saves), tab switch, unload or 20-minute tick writes `[]` over the stored tasks. An IndexedDB failure is uncommon but real (low disk, Safari's lost IndexedDB connection, a corrupt database). | §4.4 "Nothing writes before the load has finished"; v1.1.0 `test.fail('B23')`; fixed in v1.1.2 (read `hw.tasks` before opening IndexedDB, refuse mutations until loaded); v2's store in v1.2.3; §10 row; D13. It goes to the owner with B19–B22. |
| PN4-1 | §6's CDN rewrite for `/__dev/ref` copies needs `vendor/`, which only arrives in v1.1.1. | The rewrite moves to v1.1.1, with a boot test of the `live1.0` copy. No test uses a ref copy before v1.1.2. |
| PN4-2 | Cloudflare Fonts is on, and the old check-host compared only scripts, so it would miss a style injection. | Cloudflare Fonts joins the "off" list. check-host compares every served HTML document byte for byte. |
| PN4-3 | The O17–O20 row said "v1.3.1 (semver)". | Fixed before the revision-4 commit: semver is v1.2.1, the version files v1.3.1. |

### Main changes in revision 5

1. **Classic 1.0 means `8a5ced6`.**
   - The ref map is `live1.0` → that hash, `cp1` → tag `v1.1`, `cp2b` → tag `v1.3`.
   - The stale-writer and forward-compatibility tests run against the live code, including its `visibilitychange`
     and periodic saves.

   (P4-1)
2. **HTTP caches are handled before CP-1:**
   - the owner adds `Cache-Control: no-cache` to the old host at least 7 days before the cutover (the drain);
   - classic 1.1 uses versioned local URLs;
   - Cloudflare's cache is purged at the cutover;
   - Browser Cache TTL is set to "Respect existing headers" only then;
   - check-host verifies the delivered headers and HTML.

   (DS4-1)
3. **The tombstone's protocol is settled in v1.1.5 and tested there.** A running app reloads through its own safe
   path, and only pages that don't answer within 10 s are navigated. The `sw` project starts in v1.1.5. (DS4-4,
   R4-SEC-1)
4. **Data rules:**
   - a mutation that meets a seal mismatch is queued, never busy-waited;
   - the marker load gives a notice, never a one-click Restore;
   - only `pre2`, `preimport` and `prerestore` are hard gates;
   - unknown enum values are never written back;
   - the set of file holders is frozen;
   - malformed shared keys are never overwritten;
   - export markers are never stored.

   (DS4-2, DS4-3, DS4-6, DS4-7)
5. **Process:**
   - a stack takes `main` only through its root;
   - the stamp takes the version as an argument and keeps it when the build didn't change;
   - grouped v2.0.0 fix branches and a `@matrix` tag;
   - v1.6.0 is ★, and so is any fix that touches a ★ area or stored data;
   - every download is approved once at the hand-off.

   (RT4-1, P4-4, P4-5, P4-7, P4-8)

### Requirements lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| RT4-1 | minor | **Accepted.**<br>• §2.6: a stacked branch receives `main` only through its base; the root merges `main`, then each branch above merges its base, with Log lines.<br>• A brief checks that its base holds the main-line work its scope needs.<br>• The v1.8 header spells out the merges before v1.8.2 is cut. | §2.6, v1.8 header, progress README |
| RT4-2 | minor | **Accepted** (checked against the mockup's `itemMenu()` and card actions).<br>• v1.3.6: the F3 card action bar and the card ⋯ menu (Duplicate, Set color…, Delete).<br>• v1.3.7: Edit joins the bar.<br>• v1.4.0: ✕ Dismiss and ↺ Restore.<br>• v1.4.2: ↑ Move to top and ⇄ Swap in the bar (hidden at ≤560 px) and in the menu, with Move to bottom.<br>• §10 O15 updated. | v1.3.6, v1.3.7, v1.4.0, v1.4.2, §10 |
| RT4-3 | minor | **Accepted.**<br>• D3 now describes the per-build prerelease backups and the hard gates.<br>• The progress README says the role-named files keep their name, and the format has a `Final ID` line. | §9 D3, §2.8, progress README |
| RT4-4 | minor | **Accepted.**<br>• CP-4 step 1 drops the toast check unless v1.9.x or v2.0.0 changed `net/updates.js` or `sw.js`.<br>• CP-3a's item asks how editing a theme feels. | §8 |

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS4-1 | major | **Accepted, changed** after measuring the live headers (above). Kept: a drain request at the hand-off, versioned URLs in v1.1.1, a purge at the cutover, the unit test, and a precondition on CP-1.<br>Changed:<br>• the drain must **add** `no-cache`, because switching Browser Cache TTL to "Respect existing headers" first would make files from 2025 heuristically cacheable for weeks;<br>• "Respect existing headers" is set at the cutover, and a drain rule made in Cloudflare is removed then;<br>• the precondition is 7 days after the drain (the computed heuristic window is about a day), not a window added to the switch-over's 14 days;<br>• instead of a cache-priming e2e, an e2e asserts that every same-origin script and style request carries the version query;<br>• check-host compares HTML byte for byte and checks the delivered `Cache-Control` on a script and a stylesheet. | §4.4, v1.1.1, v1.1.5, v1.1.6, §2.9, §8 |
| DS4-2 | minor | **Accepted.**<br>• Once the seal matches, the step is synchronous.<br>• On a mismatch the mutation is queued in order, with a busy state in classic and the lock held in v2, and it applies after the asynchronous re-read.<br>• Busy-waiting is forbidden.<br>• Tests in v1.1.2 and v1.2.3. | §4.4, v1.1.2, v1.2.3 |
| DS4-3 | minor | **Accepted.**<br>• A marker load keeps the `foreign` backup and shows a non-blocking notice with both dates and the count of later changes, without a one-click Restore.<br>• A restore's confirmation counts the items changed since the backup.<br>• Unit test. | §4.4, §4.9, v1.2.3, v1.2.5, v1.3.8 |
| DS4-4 | minor | **Accepted.**<br>• The tombstone posts `mp-retire` and navigates only clients that don't answer `mp-retire-handled` within 10 s.<br>• The v1.7.1 app answers and reloads through `idle()` and dialog deferral.<br>• Settled and tested in v1.1.5, since it is frozen into every checkpoint commit.<br>• v1.7.1's real-rollback e2e covers an open dialog, a slow save and a broken app. | v1.1.5, v1.7.1, §2.9, D23 |
| DS4-5 | minor | **Accepted.**<br>• The boot watchdog in `src/boot/classic.js` (v1.7.1): after 8 s without a boot signal, or on a module error, it calls `registration.update()` and activates a waiting worker with one guarded reload.<br>• An `sw` e2e.<br>• The runbook says a release that fails to boot is rolled back. | v1.7.1, §2.9 |
| DS4-6 | minor | **Accepted.**<br>• Only `pre2`, `preimport` and `prerestore` are hard gates.<br>• The others roll off the oldest automatic backups, retry once, then show a persistent notice and continue, keeping `mp.lastBackupBuild` so the next load retries.<br>• Backup deletion works in read-only mode.<br>• Quota-fake unit tests. | §4.9, v1.2.4, v1.3.8, D3 |
| DS4-7 | minor | **Accepted, all five parts.**<br>• (a) Unknown values in known fields are shown as the default and never written back; future-enum fixtures.<br>• (b) The holder set is frozen from v1.2.2.<br>• (c) The unreadable rule covers every read-modify-write key. Changed: `mp.protectedFiles` is excluded because it is recomputed whole.<br>• (d) Both importers drop `iconOmitted` and `omitted`.<br>• (e) `hw.tasksSealBroken` is in the Never row.<br>Confirmed in code: `loadCustomThemes()` falls back to `[]`. | §4.2, §4.4, §4.8, §4.9, §4.12, §4.13, §6, v1.1.2, v1.2.1–v1.2.5, v1.6.0 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| P4-1 | major | **Accepted** (confirmed in git and against the live files, above).<br>• `live1.0` → `8a5ced6` (full hash in §6), `cp1` → tag `v1.1`, `cp2b` → tag `v1.3`.<br>• A name whose tag doesn't exist yet is 404, and its test fails as a setup error.<br>• The tag `v1.0` is a fixture source only.<br>• Ref tests seed `noFirstVisit` and `lastLoadedVersion`, so the absolute fetches (B17) don't happen.<br>• The stale-writer cases cover `visibilitychange` and the periodic tick.<br>• The wording "classic 1.0" now means the live commit throughout. | intro, §2.9, §4.4, §6, v1.1.2, v1.1.6, switch-over, v1.7.1 |
| P4-2 | minor | **Accepted.**<br>• `/api/health`'s `reminders` field comes from the mounted module's `state` from v1.1.5.<br>• check-host fails on `'misconfigured'` from v1.1.6.<br>• Tested with the fake module, so v1.8 edits neither file. | v1.1.5, v1.1.6, v1.8 header |
| P4-3 | minor | **Accepted, changed.**<br>• The preview copy's lifecycle (detection, the deletion date, 30-day deletion, a Data-tab row with Export and Delete now) is built in v1.3.8 and tested on `/real.html`, rather than added to the already heavy switch-over.<br>• The switch-over retires the preview-mode tests, except those for the copy's lifecycle.<br>• Entry URLs come from `tests/helpers/urls.js` (v1.3.1). | §4.10, §6, v1.3.1, v1.3.8, switch-over, v1.7.2 |
| P4-4 | minor | **Accepted.**<br>• `npm run stamp -- <X.Y.Z>`, with the ID from the progress file's header (the switch-over's `Final ID`).<br>• The stamp writes a new version only when `build` changed.<br>• Unit cases for both.<br>• The progress README is fixed. | §2.4, §2.7, §2.8, progress README |
| P4-5 | minor | **Accepted.**<br>• Every download is listed in the hand-off with its source and size, approved once, and performed before v1.1.0's Build.<br>• `npm cache add` for the vendor tarballs, and `npm ci --offline` in later worktrees. | §2.4, §8, v1.1.0 |
| P4-6 | minor | **Accepted.**<br>• v1.3.6's two-tab cases use classic edits and v2's complete and duplicate.<br>• The v2 + v2 edit cases move to v1.3.7. | v1.3.6, v1.3.7 |
| P4-7 | minor | **Accepted.**<br>• v1.6.0 is ★, with the data safety dimension and its classic e2e cases as acceptance criteria.<br>• §2.8: a fix version is ★ when it changes files of a ★ version or code that writes stored data. | v1.6.0, §2.8 |
| P4-8 | minor | **Accepted.**<br>• Fixes are grouped per round and dimension (`v2.0.0-fix-r<N>-<dimension>`, CP-4: `v2.0.0-fix-cp4-<slug>`).<br>• The screenshot matrix is tagged `@matrix`, skipped by `npm test`, and run by `npm run test:matrix` in Finalize for UI versions and on the rc once per round and before CP-4. | §2.4, §2.8, §6, v2.0.0, progress README |
| P4-9 | minor | **Accepted.** In v1.1.0, `.claude/launch.json`'s `site` runs `node server/mp-server.mjs --dev --port 8080`, and CLAUDE.md's "Running it" says the same. | v1.1.0 |

### Security lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| R4-SEC-1 | minor | **Accepted, changed (with DS4-4).**<br>• The tombstone never navigates a page that answers its retire message, so v1.7.1's `idle()` and dialog protections apply.<br>• Unlike the recommendation, it still navigates pages that don't answer within 10 s, so a release that fails to boot is rescued.<br>• `/sw.js` is network-only in the real worker.<br>• The real-rollback e2e covers the open dialog and the slow save. | v1.1.5, v1.7.1, §2.9, D23 |
| R4-SEC-2 | minor | **Accepted** (checked in Folio's `feedback.js`: `KEEP_DAYS` 365, `KEEP_DONE_DAYS` 30, `NTFY_FIRST_LINE` defaulting to yes).<br>• For `app: "mp"` reports, Folio's alert names only the kind (a Folio-side change at the v1.9.1 gate).<br>• The fallback ports `retain()` and a kind-only alert.<br>• The privacy promise and the dialog state the retention and the alert, and that both features use the network address only in memory.<br>• The v2.0.0 security dimension checks the text against the deployment. | §5, v1.9.0, v1.9.1 |
| R4-SEC-3 | minor | **Accepted.**<br>• Turning reminders off deletes the device on the server (queued offline) and clears the token.<br>• "Include titles" off syncs at once.<br>• `DELETE` removes the token hash, topic, schedule and titles.<br>• A server test checks that no trace remains.<br>• One line in the promise and the Notifications tab.<br>• The deploy README warns that old backups of `reminders.json` keep titles. | §5, v1.8.0, v1.8.2, v1.8.3 |
| R4-SEC-4 | minor | **Accepted.**<br>• Exec-form `CMD ["node", "server/mp-server.mjs"]`, asserted by the agreement test.<br>• check-container asserts that PID 1 is node running `mp-server.mjs`.<br>• The README asks for the shutdown line after a redeploy. | v1.1.6, v1.8.3 |

Nothing was rejected in round 4.

## Round 5 (2026-12-04, on revision 5)

Verdicts:

| Lens | Verdict | Blocker | Major | Minor | Round-4 items still open |
|---|---|---|---|---|---|
| Requirements | pass | 0 | 0 | 4 | none |
| Data | pass | 0 | 0 | 7 | none |
| Process | pass-with-changes | 0 | 1 | 7 | none |
| Security | pass | 0 | 0 | 5 | none |

Every round-4 finding is resolved. The lenses filed the gaps that remained in a few of those resolutions as new
findings (DS5-1, DS5-2, DS5-5, P5-1, P5-2, P5-5, P5-7, R5-SEC-1, R5-SEC-3).

### Main changes in revision 6

1. **Test entry URLs are constants from the start.** `tests/helpers/urls.js` exists from v1.1.0 with `CLASSIC_URL`, and
   a grep test forbids literal entry paths in specs. v1.3.0 runs the characterization suite at the root and at `/v1/`.
   The switch-over moves the classic tests to `/v1/` by changing constants, retires the root run, and deletes the root
   `js/` and `css/` together with their allowlist, Dockerfile and `.dockerignore` entries. (P5-1)
2. **The tombstone never claims pages.** It messages only the pages the old worker controlled, and after 10 s navigates
   only those that didn't answer and are visible. In v1.7.1 the app handles the retire message at any time and
   reloads with no deadline, and only background saves are capped at 30 s, so an import, restore or export always
   finishes. Tests cover a frozen tab, an uncontrolled tab and a long import. (DS5-1, R5-SEC-1)
3. **First load and backups:**
   - the pressure roll-off deletes only `daily` and non-newest `prerelease` backups, at most once per load, and a failed
     `shadow` never triggers it;
   - the first-load steps run inside the `mp.tasks` lock with re-checks, so tabs reloading together take one backup;
   - IndexedDB opens with a 5 s timeout that counts as a failure;
   - v2 offers "Put back" or "Export" when it can't write the `foreign` backup.

   (DS5-2, DS5-3, DS5-4)
4. **Unreadable data:**
   - a malformed `mp.pendingDeletes` is replaced, never blocking;
   - a malformed `mp.settings` or `mp.tiles` gets "Export raw data", then "Reset this group to defaults";
   - Restore and Replace import stay available while `hw.tasks` is unreadable;
   - "Export raw data" holds only the keys that failed to parse, never the reminder token.

   (DS5-5, R5-SEC-2)
5. **Owner-facing gaps:** the What's new dialog is built and tested in the switch-over, and the F3 toolbar ⋯ menu is
   complete (Search, Filter, Sort, Settings, Export, Show date created, Select items, Send feedback). (RT5-1, RT5-2)
6. **Process:**
   - B8 moves to v1.1.3;
   - `npm run stamp -- <X.0.0> --release` for the rc cut;
   - `src/` is dev-only until v1.3.1;
   - v1.4.3 is ★;
   - v1.9.0 makes no request;
   - vendor sources are saved at the hand-off;
   - v1.1.5 owns the files its tombstone test needs.

   (P5-2 to P5-8, DS5-7)
7. **Closing v2.0.0 and Cloudflare:**
   - the rc gets a last Finalize and, if a CP-4 fix shipped, the owner's sign-off before it merges and is tagged;
   - the traceability rule exempts rows no test can cover;
   - Cloudflare changes are Cache Rules scoped to `todo.polimorph.dev`;
   - CP-4 checks the feedback alert and Folio's retention settings;
   - an optional SRI pin for the old site.

   (RT5-3, RT5-4, R5-SEC-3, R5-SEC-4)

### Requirements lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| RT5-1 | minor | **Accepted.**<br>• The switch-over builds the What's new dialog: the notes of every minor in (`mp.lastSeenVersion`, current], newest first, once. Never for a first-time visitor, never on the same load as Welcome, never after a rollback.<br>• Three e2e cases as recommended.<br>• v1.3.3's About tab gets "What's new in <version>".<br>• §10 O17–O20 updated. | v1.3.3, switch-over, §10 |
| RT5-2 | minor | **Accepted** (checked against the mockup's toolbar menu).<br>• v1.3.6: the toolbar ⋯ as in F3 (Search, Filter and Sort under "Where did these go?", and Settings), with an e2e test for every item.<br>• v1.3.8: Export all tasks (Ctrl+S).<br>• v1.4.1: Show date created.<br>• v1.4.3: Select items.<br>• v1.9.0: Send feedback in the footer, the About tab and the toolbar ⋯, with e2e. | v1.3.6, v1.3.8, v1.4.1, v1.4.3, v1.9.0, §10 |
| RT5-3 | minor | **Accepted, all three parts.**<br>• (1) Each traceability row records its e2e test, or the checkpoint item for feel, deploy and real-data rows; out-of-scope and done rows are exempt.<br>• (2) After the last CP-4 fix, the rc gets a Finalize (`npm test`, `check:stamp`, `test:matrix`); if any CP-4 fix shipped, the owner deploys and signs off that commit; then the `--no-ff` merge and the tag on the merge commit.<br>• (3) §2.1 names the fix branches `v2.0.0-fix-r<N>-<dimension>` and `v2.0.0-fix-cp4-<slug>`. | §2.1, v2.0.0, §8 CP-4 |
| RT5-4 | minor | **Accepted.** Every Cloudflare change is a Cache Rule scoped to `todo.polimorph.dev`: the bypass rule, and Browser TTL "Respect origin" created at the cutover. The zone-wide Browser Cache TTL is never changed, and a Cloudflare drain rule is scoped the same way. (The security lens notes that Folio sends its own `no-cache`, so it wouldn't have been affected; scoping costs nothing and keeps the zone untouched.) | v1.1.6, §8 hand-off, CP-1 |

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS5-1 | minor | **Accepted** (with R5-SEC-1).<br>• No `clients.claim()`: the old worker's controlled pages become the tombstone's clients by themselves, and pages it never controlled are never touched (tested with an uncontrolled page holding an open dialog).<br>• Only background saves are capped at 30 s; an import, restore or export holds the reload; the tombstone path has no deadline.<br>• The tombstone test runs in firefox and webkit when installed; otherwise the WebKit reply is an accepted risk in D23. | v1.1.5, v1.7.1, §2.9, D23 |
| DS5-2 | minor | **Accepted.**<br>• The pressure roll-off deletes only `daily` (oldest first) and non-newest `prerelease`, never `pre2`, `foreign`, `preimport` or `prerestore`, at most once per load.<br>• A failed `shadow` never triggers it.<br>• The switch-over's line now says only `pre2` makes the app read-only.<br>• v1.2.4 unit test: 20 failing `shadow` writes leave the `foreign` backup and the last 30 days of prereleases. | §4.9, v1.2.4, switch-over |
| DS5-3 | minor | **Accepted.**<br>• The first-load steps (backups, migration, `hw.schema`, `mp.lastBackupBuild`, `mp.lastBackupVersion`) run in the `mp.tasks` Web Lock, with every condition re-checked inside it; the 20-minute `daily` check too.<br>• Harness e2e: three tabs loading a new build take one `prerelease`, at most one `pre2`, and migrate once. | §4.9, v1.2.4 |
| DS5-4 | minor | **Accepted.**<br>• IndexedDB opens with a timeout of about 5 s that counts as a failure, in classic and v2; file-free edits keep working.<br>• Classic's load finishes once `hw.tasks` is read (or its inline dataURLs are moved).<br>• If v2 can't write the `foreign` backup it offers "Put back the tasks shown here" or "Export them", never a silent adopt.<br>• v1.7.1's boot signal fires when `main.js` has evaluated and the shell is mounted.<br>• v1.1.2's and v1.2.3's tests: after the timeout a title edit saves, and file actions explain. | §4.4, v1.1.2, v1.2.3, v1.7.1 |
| DS5-5 | minor | **Accepted.**<br>• A malformed `mp.pendingDeletes` is logged and replaced by an array of only the new entries, never blocking (classic in v1.1.3, after the P5-4 split; v2 in v1.2.3).<br>• The refuse rule stays for `hw.tasks`, the themes key, `mp.settings` and `mp.tiles`; for the last three v2 offers "Export raw data", then "Reset this group to defaults" after a `prerestore` backup (UI in v1.3.8).<br>• Added: Restore and Replace import stay available while `hw.tasks` is unreadable, as a way out.<br>• Unit and e2e tests as recommended. | §4.4, §4.12, v1.1.3, v1.2.3, v1.3.8 |
| DS5-6 | minor | **Accepted.**<br>• Fixture "a classic 1.1 export of v2 data".<br>• v1.2.5 tests: Merge by `updatedAt` (local newer, imported newer, equal), and Replace keeps every field.<br>• §4.13: the export's `version` never changes how item fields are read. | §4.13, §6, v1.2.5 |
| DS5-7 | minor | **Accepted, changed** (with P5-2). Instead of "a higher version is always written", which would break the rule that server-only versions don't bump, the rc cut uses `npm run stamp -- 2.0.0 --release`, allowed only for `X.0.0`. | §2.7, v2.0.0 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| P5-1 | major | **Accepted.**<br>• v1.1.0 creates `tests/helpers/urls.js` with `CLASSIC_URL = '/'`; v1.3.0 adds `V1_URL` and `CHARACTERIZATION_URLS`; v1.3.1 adds `PREVIEW_URL` and `REAL_URL`.<br>• A unit grep test: no spec passes a literal `'/'`, `'/v1/'`, `'/next.html'` or `'/real.html'` to `page.goto` or a new page.<br>• The switch-over sets `CLASSIC_URL = '/v1/'`, `REAL_URL = '/'` and `CHARACTERIZATION_URLS = [V1_URL]`: the root run retires, and every classic coexistence test keeps running against `/v1/`.<br>• The root `js/` and `css/` are deleted, and leave the allowlist, Dockerfile and `.dockerignore` in the same commit, with a 404 test. | §4.10, §6, v1.1.0, v1.3.0, v1.3.1, switch-over |
| P5-2 | minor | **Accepted** (the flag).<br>• `npm run stamp -- <X.0.0> --release`, allowed only for `X.0.0`, with unit cases (accepted for 2.0.0, refused for 1.9.2).<br>• v2.0.0 fix branches pass `2.0.0`.<br>• §2.5's resume query leaves `v2.0.0-fix-*` out and lists them with `--no-merged v2.0.0-rc`. | §2.5, §2.7, v2.0.0 |
| P5-3 | minor | **Accepted.** `src/` is served only with `--dev` from v1.2.1 (with a test that production answers 404), and v1.3.1 adds it to production with `next.html`, `styles/` and `version.json`. No v1.2 version touches a deploy file. | v1.1.5, v1.2 header, v1.2.1, v1.3.1 |
| P5-4 | minor | **Accepted.** Split without renumbering: B8 and its file-lifetime pieces move to v1.1.3, renamed "Classic files and untrusted content" and still ★, with their e2e cases. v1.1.2 keeps the multi-tab work for tasks and themes, the seal, B23, B22, unreadable data, stamps, B13, B10 part 1 and B20. §4.6, §4.8 and §10 updated. | v1.1.2, v1.1.3, §4.6, §4.8, §10 |
| P5-5 | minor | **Accepted** (the first option). v1.4.3 is ★, with bulk Undo made of inverse patches and two real-mode e2e cases: bulk Delete plus Undo while a `/v1/` tab edits a selected item, and the deleted items' files surviving 24 hours. | v1.4.3 |
| P5-6 | minor | **Accepted.** v1.9.0 offers only Copy and Download, with no Send button and no request (e2e asserts it); its wording describes only that. v1.9.1 adds Send, and the Feedback line of the privacy promise arrives with it. | §5, v1.9.0, v1.9.1 |
| P5-7 | minor | **Accepted.** At the hand-off the parent saves the `npm view <pkg>@<ver> dist` output of the four packages and the Google Fonts CSS (fetched with a current Chrome User-Agent) into the dev-only `tests/fixtures/vendor-sources/`, committed with v1.1.1's brief. The implementer extracts with `npm pack <spec> --offline` and makes no network calls. | §2.4, v1.1.1, §8 |
| P5-8 | minor | **Accepted.** v1.1.5 owns `playwright.config.js`, `tests/harness/sw-*`, `tests/e2e/sw/` and `tests/helpers/guard.js` until it merges. Parallel versions declare their guard allowances in their own specs through a guard option, so they never edit `guard.js`. | v1.1.5, §6 |

### Security lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| R5-SEC-1 | minor | **Accepted** (with DS5-1).<br>• After 10 s the tombstone navigates only clients that didn't answer and whose `visibilityState` is `'visible'`.<br>• The v1.7.1 app handles `mp-retire` at any time, also when a frozen tab resumes.<br>• Tests: a page frozen through CDP isn't navigated and gets the message on resume (v1.1.5); the same with an open dialog in v1.7.1's real-rollback e2e.<br>• §2.9 and D23 say "only visible pages that don't answer". | v1.1.5, v1.7.1, §2.9, D23 |
| R5-SEC-2 | minor | **Accepted.** "Export raw data" writes only the raw strings of the keys that failed to parse, labelled by key, never any other key or `mp.reminders*`, in classic (v1.1.2, frozen) and v2 (v1.2.3). Tests in v1.1.2 and v1.2.3, and v1.8.2's secrets test checks both apps' raw exports with the token seeded. | §4.4, v1.1.2, v1.2.3, v1.8.2 |
| R5-SEC-3 | minor | **Accepted.**<br>• The fallback hard-codes its retention (365 and 30 days) and the kind-only alert, with no environment override, and unit-tests both.<br>• On Folio's side, the per-app rule pins retention for `mp` reports, or Folio logs its effective values.<br>• CP-4: a `CANARY` report whose alert must show only its kind, and the owner confirms `KEEP_DAYS` and `KEEP_DONE_DAYS` (agents never read `.env`).<br>• The v2.0.0 security dimension checks the wording against the code in both repos. | v1.9.1, v2.0.0, §8 CP-4 |
| R5-SEC-4 | minor | **Accepted, as an optional request.** The hand-off asks the owner to pin `marked@15.0.12` (and add SRI to `three@0.149.0`) on the Oracle copy, with hashes the parent computes from the cached tarballs. If declined, the interim risk is recorded as accepted in the checkpoint log. No test changes, since the `live1.0` copy already uses the same vendored versions. | §8 hand-off |
| R5-SEC-5 | minor | **Accepted, changed.** The query string is split off at the first literal `?` of the raw request target, before any decoding, in v1.1.0's dev server and v1.1.5. Not with `new URL()`, as recommended, because it would resolve dot-segments (including `%2e%2e`) before the resolver can reject them. The four recommended server tests are added. | v1.1.0, v1.1.1, v1.1.5 |

Nothing was rejected in round 5.

## Round 6 (2026-12-05, on revision 6)

Verdicts:

| Lens | Verdict | Blocker | Major | Minor | Round-5 items still open |
|---|---|---|---|---|---|
| Requirements | pass | 0 | 0 | 1 | none |
| Data | pass-with-changes | 0 | 2 | 5 | none |
| Process | pass | 0 | 0 | 7 | none |
| Security | pass-with-changes | 0 | 1 | 1 | none |

Every round-5 finding is resolved.

### What the planner checked before answering

All three majors were checked against the code the live site runs (`8a5ced6`):

- **DS6-2 holds, and is a live bug (B24).**
  - `saveLocal()` deletes `iconDataURL` and rebuilds every attachment as `{id, name, type}`.
  - `loadLocal()`'s move skips an attachment whose `putFileBlob()` throws, so it is dropped from the item, and a
    failed icon keeps `iconDataURL` only until the unconditional `saveLocal()` at the end of the load deletes it.
  - The export calls `getFileRecord(a.id)`, which returns `null` for an attachment without an `id`, so never-moved
    attachments are skipped.
  - Only users who still have pre-IndexedDB inline data are affected, but for them the loss is permanent and silent.
- **R6-SEC-1 holds.** The live `index.html` loads both scripts with no `crossorigin` attribute, and `js/globals.js`
  line 62 runs `new THREE.Scene()` at top level, outside the `try` that guards the renderer. A blocked three.js would
  stop every later script.
- **DS6-1** is about the plan only: the `b_` record shape in §4.9 had no list of the ids it holds, and §4.8 had no
  rule for an incomplete view.

### New items found by the planner

| ID | What | Resolution |
|---|---|---|
| B24 (new bug) | Found while checking DS6-2: classic drops a legacy inline file whose move fails, strips unmoved inline data on every save, and its export skips never-moved attachments. | §4.4 "Inline files are never lost" (frozen); v1.1.0 `test.fail('B24')`; fixed in v1.1.2; v2 in v1.2.3, v1.2.4 and v1.2.5; §10 row; D13; the Oracle fallback notes. It goes to the owner with B19–B23. |
| PN6-1 | The reviewer's "two of three attachments move" test contradicted its own per-item rule, and retries of a partly stored item would leak copies on a full disk. | The move is atomic per item, and records written for an item whose move failed are deleted at once (nothing ever referenced them; the one immediate deletion in either app). The tests use three one-attachment items, plus a two-attachment item that leaves no record behind. |

### Main changes in revision 7

1. **Files held only by backups stay protected.** Every `b_` record carries `fileIds`. `mp.protectedFiles` shrinks only
   on a complete view, and is written before any reference leaves `hw.tasks`. A backup with valid `fileIds` never stops
   deferred deletion. (DS6-1)
2. **Inline files are never lost** (B24, frozen in both apps). The move is atomic per item, no writer removes unmoved
   inline data, `hw.tasks` is read-only for the load while any remains, and import and restore fail as a whole. (DS6-2)
3. **Backups under pressure:**
   - the roll-off deletes one backup at a time with a retry after each, follows kind rules, and runs at most once per
     build (`mp.lastRollOff`);
   - `pre2` comes first and doubles as the switch-over's `prerelease`;
   - IndexedDB work inside the `mp.tasks` lock has a 10 s deadline, and waiting mutations show the busy state.

   (DS6-3, DS6-4, DS6-5)
4. **Updates and rollbacks:**
   - precache entries carry sha256 hashes;
   - an outdated tab stops background maintenance;
   - the retire listener lives in `classic.js` from the first moment;
   - the tombstone decides on a fresh `visibilityState`.

   (DS6-6, DS6-7, R6-SEC-2)
5. **The optional SRI pin is safe:** `crossorigin` on both tags, hashes checked against what jsDelivr delivers, a local
   boot test before and a public boot test after, a revert in the same message, and the drain never waits for it.
   (R6-SEC-1, P6-6)
6. **Process:**
   - classic source paths come from `paths.js`, and check-host's probes come from the served HTML;
   - the first-load dialogs are built in v1.3.3 in real mode;
   - `src/` is dev-only from v1.1.5, and the guard option exists from v1.1.0;
   - the manifest and images move to v1.7.0;
   - tombstone test construction is explicit;
   - docs-only commits after Finalize;
   - the rc re-check and CP-4 step 3 are scoped.

   (P6-1 to P6-5, P6-7, RT6-1)

### Requirements lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| RT6-1 | minor | **Accepted, step 3 changed.**<br>• (a) The closing re-check covers only the CP-4 items the shipped fixes touched, which the parent lists with their fix branches.<br>• (b) CP-4 step 3 applies only if v1.9.1 chose Folio's log-line option, and then asks the owner to read that log line rather than `.env`. It is dropped with the pin or with MP's own store. | v2.0.0, §8 CP-4 |

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS6-1 | major | **Accepted.**<br>• `b_` records carry `fileIds`, computed at creation; for a key that doesn't parse, they come from a conservative `f_[a-z0-9]+` scan.<br>• `refs.js`, deferred deletion and cleanup use `fileIds` and never parse backup blobs.<br>• `mp.protectedFiles` shrinks only on a complete view; otherwise it is a union.<br>• Protection is written before references are removed; a failed write rolls the action back, and a backup whose ids can't be protected is deleted and counts as failed.<br>• `fileIds` joins the frozen holder set.<br>• The three recommended tests are in v1.2.2. | §4.4, §4.8, §4.9, §4.12, v1.2.2 |
| DS6-2 | major | **Accepted, extended** (confirmed in code; filed as B24).<br>• The rule is frozen in both apps: the move patches only fully stored items; no writer removes unmoved inline data; `hw.tasks` is read-only for that load while any remains, with a notice and Export; the export passes the data through.<br>• Changed: the move is atomic per item, and records written for an item whose move failed are deleted at once, so retries never pile up copies (PN6-1).<br>• Import and restore fail as a whole.<br>• Tests in v1.1.2, v1.2.3, v1.2.4 and v1.2.5.<br>• The §4.2 note on the frozen attachment shape is added. | §4.2, §4.4, §4.8, §4.12, v1.1.0, v1.1.2, v1.2.3–v1.2.5, §10 |
| DS6-3 | minor | **Accepted, changed.**<br>• At most once per build (`mp.lastRollOff`, a new key in §4.5 and the restore "Never" row).<br>• Kind rules as recommended.<br>• Instead of re-checking `navigator.storage.estimate()`, which is coarse and unreliable in Safari, it deletes one backup at a time and retries the failed write after each, stopping at the first success.<br>• v1.2.4's wording now points to §4.9.<br>• Unit tests. | §4.5, §4.9, v1.2.4 |
| DS6-4 | minor | **Accepted.**<br>• IndexedDB operations under `mp.tasks` have a deadline of about 10 s, after which the step fails and the lock is released.<br>• Waiting mutations show the busy state after 1 s and an error after the deadline.<br>• The marker and the seal join the re-checks inside the lock.<br>• Harness e2e and a two-tab marker test. | §4.4, §4.9, v1.2.2, v1.2.3 |
| DS6-5 | minor | **Accepted.**<br>• `pre2` comes first and also counts as that build's `prerelease`, so the switch-over load writes one backup.<br>• A failed `pre2` lists any existing backups with Delete.<br>• Unit tests. | §4.5, §4.9, v1.2.4, switch-over |
| DS6-6 | minor | **Accepted.**<br>• The stamp writes `{url, sha256}` precache entries.<br>• Install fetches each file with `?b=<build>` and `cache: 'reload'`, hashes it, and fails on any mismatch.<br>• `sw` e2e with a file from another build. | §2.7, v1.7.1 |
| DS6-7 | minor | **Accepted.** An outdated tab stops deferred deletion, roll-off, cleanup, daily backups and the daily reminder sync, and never shrinks `mp.protectedFiles`. The user's own mutations stay allowed. The rule is triggered by a different build from v1.7.0, and by a waiting worker or `mp-retire` from v1.7.1. E2E in both versions. | v1.7.0, v1.7.1, v1.8.2 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| P6-1 | minor | **Accepted.**<br>• `tests/helpers/paths.js` (`CLASSIC_DIR` from v1.1.0, `CLASSIC_DIRS` from v1.3.0), used by every test that reads classic's files; the switch-over moves them to `v1`.<br>• check-host takes its script and stylesheet probes from the served HTML, and probes `/v1/` from the switch-over.<br>• The grep is widened to every `page.goto` and to file reads.<br>• §4.10 no longer counts constants. | §4.10, §6, v1.1.0, v1.1.1, v1.1.3, v1.1.6, v1.3.0, switch-over |
| P6-2 | minor | **Accepted.**<br>• The Welcome, About and What's new dialogs and their logic are built in v1.3.3, active only in real mode, with the e2e cases on `/real.html`.<br>• Welcome's preview-copy offer joins in v1.3.8 with the copy's lifecycle.<br>• The switch-over only turns them on at the root and re-runs the cases there. | §4.5, v1.3.3, v1.3.8, switch-over, §10 |
| P6-3 | minor | **Accepted.**<br>• v1.1.5 lists `src/` as a dev-only path from the start, with a production-404 test; no v1.2 version edits a server file.<br>• v1.1.0 builds the guard option with a unit test, before v1.1.5 takes `guard.js`. | §6, v1.1.0, v1.1.5, v1.2 header, v1.2.1 |
| P6-4 | minor | **Accepted, in part.**<br>• The manifest, the S6 images and their allowlist entries move to v1.7.0, which becomes "Update check, manifest and images".<br>• "Always open classic" offline stays in v1.7.1, since it needs the worker.<br>• §10 S2 and S6 updated. | v1.1.5, v1.7.0, v1.7.1, §10 |
| P6-5 | minor | **Accepted, with the reload option.**<br>• The dummy worker doesn't claim, like the real one: controlled pages reload after the registration and are asserted controlled, and the uncontrolled page is opened before the registration.<br>• The frozen case asserts `'hidden'` first and is Chromium-only.<br>• The firefox and webkit runs cover the other cases and skip where there is no service worker.<br>• The precondition is repeated in v1.7.1. | v1.1.5, v1.7.1 |
| P6-6 | minor | **Accepted** (with R6-SEC-1). The drain never waits; the pin is a follow-up after the downloads, boot-tested locally before and publicly after, with the revert in the same message. | §8 |
| P6-7 | minor | **Accepted.** A commit that touches only `docs/progress/` and §7's checkboxes, after which `check:stamp` still passes, doesn't restart Finalize. The CP-4 sign-off line uses it before the merge. | §2.4, v2.0.0 |

### Security lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| R6-SEC-1 | major | **Accepted** (confirmed in code, with P6-6).<br>• Both tags get `integrity` and `crossorigin="anonymous"`, as two exact lines to paste.<br>• The parent compares the sha384 of the bytes jsDelivr delivers with the cached tarballs' files; the two CDN files are listed as downloads.<br>• It boots a patched local copy before sending.<br>• After the edit it loads the public site in a throwaway headless profile: no integrity or CORS errors, `THREE` and `marked` defined, the title animation running, a task rendering. The result is logged.<br>• The original lines come in the same message, to put back at once. | §8 |
| R6-SEC-2 | minor | **Accepted.**<br>• The retire listener is installed synchronously in `src/boot/classic.js` (`navigator.serviceWorker.onmessage`).<br>• After boot it hands over to the app's safe reload; before boot it waits up to 8 s, then reloads once under the watchdog's guard, which also rescues hidden failed-boot pages.<br>• The tombstone re-queries `matchAll` after 10 s.<br>• The fallback block gets a Reload link.<br>• `sw` e2e for a mid-load activation and a frozen failed-boot tab. | v1.1.5, v1.7.1 |

Nothing was rejected in round 6.

## Round 7 (2026-12-05, on revision 7)

Verdicts:

| Lens | Verdict | Blocker | Major | Minor | Round-6 items still open |
|---|---|---|---|---|---|
| Requirements | pass | 0 | 0 | 1 | none |
| Data | pass-with-changes | 0 | 1 | 4 | none |
| Process | pass-with-changes | 0 | 1 | 4 | none |
| Security | pass | 0 | 0 | 2 | none |

Every round-6 finding is resolved. Both majors are defects revision 7 introduced, and both were confirmed in the plan
text before answering:
- **DS7-1:** §4.9's "Migration runs once" counted a `b_pre2` record as "already migrated", and the inline move was
  step 2 of that migration.
- **P7-1:** the stamp runs only in Finalize (§2.4), while the `sw` project runs in every `npm test`.

### Main changes in revision 8

1. **The v2 inline-data move runs on every load**, separate from the run-once migration (`core/inline.js`), so a
   failed move is retried, as in classic. (DS7-1)
2. **The dev server serves a live `/sw.js`**, whose precache block is computed from the worktree by the stamp's own
   function. Implementers never stamp, `check:stamp` checks the precache list, and production serves the committed
   file. (P7-1)
3. **Precache hashes come from the raw bytes as served**, and check-host and check-container re-hash every entry.
   (R7-SEC-1)
4. **Inline-data rules:**
   - only the affected items are read-only, and the rest of the list stays writable;
   - the notice names the cause (and offers "Manage backups" in v2);
   - the move's patch is a compare-and-swap per entry;
   - a failed import or restore deletes the records it wrote;
   - a complete view also requires `mp.tiles` and `mp.settings` to parse.

   (RT7-1, DS7-2 to DS7-5)
5. **Smaller ★ versions:**
   - B24 moves to v1.1.3;
   - v1.7.1 splits into "Service worker" and a new "v1.7.2 — Retire and boot watchdog", and storage tools become
     v1.7.3 (CP-3a);
   - v1.7.0 is ★, with negative tests for the outdated-tab rule.

   (P7-2, P7-3)
6. **Test and hand-off details:**
   - the mid-load retire case pauses the page through CDP against the current dev server;
   - the retire listener checks for the service-worker API and replies only when it will reload;
   - the pin's local boot uses `git archive` and `py -m http.server`.

   (P7-4, P7-5, R7-SEC-2)

### Requirements lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| RT7-1 | minor | **Accepted, changed** (with DS7-5).<br>• Instead of a "keep working" switch after an Export, only the items that still hold unmoved inline data are read-only for that load (no edit, completion, deletion, duplication or move). The rest of the list stays writable, since no writer can strip that data. Whole-list actions skip those items.<br>• The notice names the cause and offers Export; in v2 also "Manage backups" and the storage readout.<br>• E2E: with a quota fake that always fails, another task's completion saves and survives a reload, with the inline data byte-identical. | §4.4, §4.12, v1.1.3, v1.2.3, v1.2.4 |

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS7-1 | major | **Accepted.**<br>• "Already migrated" gates only `pre2` and `hw.schema`.<br>• The inline move is its own module (`core/inline.js`) and runs on every load where a loaded item still holds inline data, after the backups and inside the `mp.tasks` lock.<br>• A unit test and harness e2e (and the preview-mode case): the first load writes `pre2`, one item's put fails, a reload with storage freed moves it, and the item becomes writable. | §3, §4.4, §4.9, v1.2.4 |
| DS7-2 | minor | **Accepted.** A view is complete only if `hw.tasks`, `mp.tiles` and `mp.settings` parse, as well as the IndexedDB conditions; otherwise the recompute is a union, plus a conservative `f_` scan of any raw string that didn't parse. Unit case in v1.2.2. | §4.8, v1.2.2 |
| DS7-3 | minor | **Accepted.** A failed import or restore deletes the records it wrote during that attempt, named as the second exception in §4.8. It is frozen for classic 1.1 (v1.1.3) and in v1.2.5, with tests that the set of `f_` records is unchanged. | §4.4, §4.8, v1.1.3, v1.2.5 |
| DS7-4 | minor | **Accepted.** The move's patch is a compare-and-swap per inline entry on the freshly read item; a tab that loses the race deletes the records it wrote. Two-page e2e in v1.1.3 and a unit case in v1.2.4. | §4.4, §4.12, v1.1.3, v1.2.4 |
| DS7-5 | minor | **Accepted, the narrowing option** (with RT7-1). The notice names the cause, offers "Manage backups" in v2, and the lock covers only the affected items. | §4.4, v1.1.3, v1.2.3 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| P7-1 | major | **Accepted.**<br>• `sw.js` carries its precache list and cache name in one generated block. `mp-server --dev` recomputes it live with the stamp's own function, loaded from `tools/stamp.mjs` only in dev mode, since `tools/` isn't in the image. Production serves the committed file byte for byte, and server tests cover both modes.<br>• `check:stamp` checks the precache URL set and every hash.<br>• §2.4: implementers never run the stamp. | §2.4, §2.7, §6, v1.7.1 |
| P7-2 | minor | **Accepted.**<br>• B24 moves to v1.1.3, with its tests; v1.1.2 notes that inline data is protected from v1.1.3, which merges before anything deploys.<br>• v1.7.1 splits: "v1.7.1 — Service worker" and "v1.7.2 — Retire and boot watchdog", both ★; storage tools become v1.7.3 🚩 CP-3a.<br>• Every reference was updated: §2.9, §3, §6's ref map, v1.1.5, the v1.8 header, CP-3a, §10 B8, B24 and S2. | v1.1.2, v1.1.3, v1.7.1–v1.7.3, §8, §10 |
| P7-3 | minor | **Accepted.**<br>• v1.7.0 is ★ with the data-safety dimension.<br>• A tab is outdated only after a successful, well-formed check returns a different build.<br>• E2E: failed, offline and malformed checks leave maintenance running, and a matching build still takes its daily backup and processes deletions. | v1.7.0 |
| P7-4 | minor | **Accepted.** The mid-load case runs against the current dev server, with `/__dev/fault` serving the built-in tombstone in place of `sw.js` (a v1.7.2 switch). It pauses the page through CDP right after `classic.js` runs, asserts that the page counts as answered, then resumes it and asserts a safe reload. | §6, v1.7.2 |
| P7-5 | minor | **Accepted.** The local boot is `git archive 8a5ced6` into a scratch folder, patched, served with `py -m http.server`, and loaded in headless Chromium through the installed Python Playwright. It needs nothing from v1.1.0. | §8 |

### Security lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| R7-SEC-1 | minor | **Accepted.**<br>• Precache sha256 values are computed from the raw bytes as served (`build` stays normalized), with a CR unit case.<br>• check-host (both modes) and check-container re-hash every entry against the served `/sw.js`.<br>• CP-3a step 1 runs both. | §2.7, v1.7.1, §8 CP-3a |
| R7-SEC-2 | minor | **Accepted.**<br>• (a) The listener is installed only where `'serviceWorker' in navigator`, so the redirect and the watchdog run without it. E2E with `delete Navigator.prototype.serviceWorker`.<br>• (b) The watchdog's guard is cleared when the boot signal fires. Before boot, `classic.js` answers only when it will really reload; otherwise the tombstone's navigate stays the fallback, with an `sw` e2e. | v1.7.2 |

Nothing was rejected in round 7.

## Round 8 (2026-12-05, on revision 8)

Verdicts:

| Lens | Verdict | Blocker | Major | Minor | Round-7 items still open |
|---|---|---|---|---|---|
| Requirements | pass | 0 | 0 | 2 | none |
| Data | pass | 0 | 0 | 2 | none |
| Process | pass-with-changes | 0 | 1 | 2 | none |
| Security | pass | 0 | 0 | 1 | none |

Every round-7 finding is resolved. The one major was confirmed in the plan text before answering:
- **P8-1:** §2.7 left `sw.js` out of `build` entirely. A fix that changes only the worker's logic would keep the
  version, the build and the cache name, so it would never show the Reload toast. The waiting worker would also make
  every open tab "outdated", which stops their background maintenance.

### Main changes in revision 9

1. **`build` covers `sw.js`** with its generated block replaced by a fixed placeholder, so worker logic changes the
   build, and re-stamping doesn't. (P8-1)
2. **The dev server serves all three stamped files live** (`sw.js`, `version.json`, `src/version.js`), computed for
   the root it serves through the stamp's one exported function.
   - So every tree it serves is consistent, and an edit during a manual check shows the Reload toast as a deploy would.
   - Simulated deploys go through `tests/helpers/deploy.js`.
   - v1.7.1's Build commits a placeholder block, which the agreement test accepts and `check:stamp` refuses.

   (P8-2, R8-SEC-1)
3. **The committed worker is checked before users get it:**
   - a unit test that dev mode serves a stamped tree byte for byte;
   - `check:stamp` and check-host compile `sw.js`;
   - `npm run test:sw-prod` installs it from a production-mode server in Finalize.

   (R8-SEC-1)
4. **v2's inline-data move runs in the background** after the first render. Its puts run outside the `mp.tasks` lock,
   and each put has a deadline (10 s in v2, 5 s in classic); the first expiry ends the move for that load. (DS8-2)
5. **Items with unmoved inline data:**
   - they can be deleted after their own confirmation, which v2 can undo;
   - the v2 UI shows their state on cards, in the dialog, in bulk toasts and on refused calendar drags.

   (RT8-1, RT8-2)
6. **Imports and restores commit when they write `hw.tasks`.** Any failure before that, including that write, deletes
   the records the attempt wrote. (DS8-1)
7. **The mid-load tombstone test asserts what it can observe.** (P8-3)

### Requirements lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| RT8-1 | minor | **Accepted.**<br>• v1.3.6: the card shows "Files not in storage yet" (or "Moving files…"). Its checkbox, drag handle, Duplicate and Set color are disabled with that reason, and so is every item-changing control added later. Real-mode e2e on the legacy inline fixture with an always-failing quota fake.<br>• v1.3.7: the dialog opens such an item read-only, with the reason.<br>• v1.3.8: the notice, with Export, "Manage backups" and the storage readout.<br>• v1.4.2: no move or swap, and the item can't be a swap target.<br>• v1.4.3: bulk actions skip such items and the toast counts them.<br>• v1.5.2: a refused drag explains why. | v1.3.6, v1.3.7, v1.3.8, v1.4.2, v1.4.3, v1.5.2 |
| RT8-2 | minor | **Accepted.**<br>• Deleting such an item is allowed after its own confirmation: its files were never moved into storage and will be lost with it, and it offers Export first. Classic uses a `confirm()` with that text. v2 makes it undoable within the session.<br>• Bulk Delete and Clear completed still skip such items.<br>• E2E in v1.1.3 and v1.3.6, and a unit case in v1.2.3. | §4.4, §4.12, v1.1.3, v1.2.3, v1.3.6 |

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS8-1 | minor | **Accepted.**<br>• Import and restore commit when they write `hw.tasks`. A failure before that, a put or that write itself, changes nothing in storage or on screen and deletes the records the attempt wrote. Once `hw.tasks` references them, nothing deletes them at once.<br>• Tests with a `localStorage` fake that throws on the `hw.tasks` write after every put succeeded, in v1.1.3 and v1.2.5. | §4.4, §4.8, §4.12, v1.1.3, v1.2.5 |
| DS8-2 | minor | **Accepted, extended to classic.**<br>• v2's load finishes once `hw.tasks` is read and the first-load steps have run. The move runs in the background after the first render (§3: migrate → render → inline move). Its puts run outside the `mp.tasks` lock, and only each item's compare-and-swap patch takes it.<br>• Each put has a deadline (10 s in v2), and the first expiry ends the move for that load.<br>• Classic keeps its move inside the load but gets a 5 s put deadline with the same rule, so its load takes seconds at most.<br>• Tests: a v1.2.4 unit and harness case with `f_` puts that never settle and 10 inline items; a v1.1.3 e2e. | §3, §4.4, §4.9, §4.12, v1.1.3, v1.2.4 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| P8-1 | major | **Accepted.**<br>• `build` counts `sw.js` with its generated block replaced by a fixed placeholder; only `src/version.js` and `version.json` are left out.<br>• Stamp unit cases: a change outside the block changes `build`, and re-stamping doesn't.<br>• An `sw` e2e: a deploy that differs only in worker logic shows Reload and activates under a new cache name. | §2.7, v1.7.1 |
| P8-2 | minor | **Accepted, extended.**<br>• Instead of a live `sw.js` block alone, dev mode serves `sw.js`, `version.json` and `src/version.js` as the stamp would write them for the served root. The version comes from that root's `version.json`, and `build` and the block are computed from its files. So a deploy copy is consistent by construction, and a manual check after an edit shows the Reload toast instead of a silently waiting worker.<br>• `tests/helpers/deploy.js` copies the allowlisted files, applies the change, stamps the copy with the case's version, and restarts the dev server on the same port.<br>• The first block: v1.7.1's Build commits a fixed placeholder that the agreement test accepts and `check:stamp` refuses, and its Finalize writes the first real block. | §2.7, §6, v1.7.1 |
| P8-3 | minor | **Accepted, changed.** Reordered as recommended: pause at the first statement of `main.js`, trigger the update from the old worker or through CDP, wait for the activation plus a short delay, resume about 3 s later, then assert one reload before the 10 s mark, no navigation through 15 s, and an uncontrolled, booted page.<br>• Not adopted: asserting that the not-yet-booted path handled the message. A message queued while the page is paused there is dispatched only after `main.js` finishes evaluating, so it normally takes the booted path.<br>• The not-yet-booted path is covered by the failed-boot cases and the spent-guard case. | v1.7.2 |

### Security lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| R8-SEC-1 | minor | **Accepted, all three checks.**<br>• (1) One exported function returns the full text of all three stamped files, with the file list from the allowlist module. The stamp writes it and dev mode serves it, and a unit test checks byte identity for a stamped fixture tree.<br>• (2) `check:stamp` compiles the committed `sw.js`, and check-host (both modes) the served one, with `new vm.Script` (`sw.js` is a classic worker script with no `importScripts`).<br>• (3) `npm run test:sw-prod` in Finalize from v1.7.1, in the DoD and in v2.0.0's fix and closing steps.<br>• CP-4 step 1 now names `net/updates.js`, `sw.js` outside its generated block, or `tools/stamp.mjs`. | §2.3, §2.4, §2.7, §6, v1.7.1, v2.0.0, §8 CP-4 |

Nothing was rejected in round 8.

## Round 9 (2026-12-05, on revision 9)

Verdicts:

| Lens | Verdict | Blocker | Major | Minor | Round-8 items still open |
|---|---|---|---|---|---|
| Requirements | pass | 0 | 0 | 1 | none |
| Data | pass | 0 | 0 | 3 | none |
| Process | pass | 0 | 0 | 3 | none |
| Security | pass | 0 | 0 | 2 | none |

**Every lens passes, with no blocker or major finding: revision 9 passed the Opus review.** Every round-8 finding is
resolved. Revision 10 takes all nine minors, and one more Opus round checks revision 10's changes before the roadmap
merges.

### Main changes in revision 10

1. **A write that timed out never lingers.** Every record's id is chosen before its write. On expiry the transaction
   is aborted, and the id is deleted in a transaction that runs after it, so a late commit leaves no orphan. This covers
   the inline move in both apps and every IndexedDB write under the lock. (DS9-1)
2. **The pressure roll-off runs only on a quota error.** A timeout or other error shows the notice with its cause and
   deletes no backup. (DS9-2)
3. **Import and restore write in a fixed order:** file puts, then `hw.tasks` (the commit), then the other groups. A
   failure after the commit re-reads storage and reports a partial result; Undo still covers every group, and the
   failed group's records go to deferred deletion. (DS9-3)
4. **Service-worker tests and checks:**
   - each `sw` test owns its server (`tests/helpers/swserver.js`), and faults and deploys never touch the shared one;
   - a production-mode install runs in `npm test`;
   - the precache set is one export (`precacheFiles`) without `sw.js`, `version.json` and `v1/`, and the network-only
     list is checked first;
   - check-host and check-container refuse the placeholder block.

   (P9-1, P9-2, R9-SEC-1, R9-SEC-2)
5. **Process:**
   - a failed Finalize check goes back to Fix and review;
   - from v1.7.1, manual checks run without a stale worker and confirm the build shown in About;
   - the B24 row lists every UI version.

   (P9-2, P9-3, RT9-1)

### Requirements lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| RT9-1 | minor | **Accepted.** The B24 row now lists v1.1.0 (`test.fail`), v1.1.3, v1.2.3, v1.2.4 and v1.2.5, and for the UI v1.3.6, v1.3.7, v1.3.8, v1.4.2, v1.4.3 and v1.5.2. | §10 |

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS9-1 | minor | **Accepted, generalized.**<br>• Every record's id is chosen before its write; classic 1.1 passes it into `putFileBlob`. On a deadline the transaction is aborted and the id is deleted in a new transaction, which IndexedDB runs after the aborted one.<br>• Stated for the inline move in both apps and for every IndexedDB write under the `mp.tasks` lock, so a backup that commits late is removed too and never sits unprotected.<br>• Tests: a put that commits 2 s after its deadline, in v1.1.3 and v1.2.4, and a late `prerelease` in v1.2.4. | §4.4, §4.12, v1.1.3, v1.2.4 |
| DS9-2 | minor | **Accepted.** The roll-off runs only when the write failed with `QuotaExceededError`, and stops if a retry fails with anything else. A timeout or other error shows "Couldn't save a safety backup" with its cause ("storage didn't respond") and leaves `mp.lastBackupBuild` unchanged. v1.2.4 unit case: a `prerelease` put that never settles deletes nothing and doesn't write `mp.lastRollOff`. | §4.9, v1.2.4, v1.3.8 |
| DS9-3 | minor | **Accepted.**<br>• The order is fixed: file puts (tasks and tiles), then `hw.tasks` (the commit), then themes, `mp.tiles` and `mp.settings`.<br>• A failure after the commit isn't rolled back: the tab re-reads storage and reports what was saved, Undo still reverts every group written, and the failed group's records are queued in `mp.pendingDeletes`. They are deferred and re-checked, not deleted at once, because the committed tasks may share a record.<br>• §4.11 states the post-commit rule.<br>• v1.2.5 test: a fake that throws on the `mp.tiles` write after `hw.tasks` succeeded. | §4.4, §4.11, §4.13, v1.2.5 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| P9-1 | minor | **Accepted.** Each `sw` test gets its own `mp-server` from `tests/helpers/swserver.js`, on a free port it keeps for every restart within the test, with a short `EADDRINUSE` retry for Windows. `/__dev/fault` switches and simulated deploys act only on that server, and the shared `webServer` is never faulted or restarted. Stated in §6 and v1.1.5, used by v1.7.1's deploy helper; v1.7.2's parenthesis is removed. | §6, v1.1.5, v1.7.1, v1.7.2 |
| P9-2 | minor | **Accepted.**<br>• (1) v1.7.1's `sw` e2e has a production-mode case: `deploy.js` stamps a copy and the test's server runs it without `--dev`. `test:sw-prod` stays in Finalize for the committed bytes.<br>• (2) §2.4: if a Finalize check fails, the branch goes back to Fix, the fix's diff is reviewed on the brief's dimensions (plus Opus for ★), and Finalize starts again. | §2.4, v1.7.1 |
| P9-3 | minor | **Accepted, without a new endpoint.** From v1.7.1, Finalize's manual checks run in a context with service workers blocked, or after unregistering the worker and deleting its caches, and only once About shows the build that the dev server printed. About shows the version and build (v1.7.0), and the dev server prints its build at start (§6). A `/__dev/reset-sw` page isn't added: the worker's scope covers it, and a console call does the same. | §2.4, §6, v1.7.0 |

### Security lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| R9-SEC-1 | minor | **Accepted.**<br>• The precache list is the allowlist module's `precacheFiles` export: the shipped client files except `sw.js`, `version.json` and `v1/`. The stamp, `check:stamp` and check-container use it.<br>• A unit case that none of the three is listed, and a server test that every entry is served as itself (200, not redirected).<br>• The worker checks its network-only list first.<br>• An `sw` e2e: while the page is controlled, a changed `version.json` reaches the app's probe. | §2.7, v1.7.1 |
| R9-SEC-2 | minor | **Accepted.** check-host (both modes) and check-container fail on the placeholder block and on an empty list, check-container also compares the listed set with the image's `precacheFiles`, and each tool has a unit case on a placeholder fixture. | v1.7.1 |

Nothing was rejected in round 9.

## Round 10 (2026-12-05, confirmation round on revision 10)

A confirmation round, scoped to revision 10's changes, since revision 9 had already passed.

Verdicts:

| Lens | Verdict | Blocker | Major | Minor | Round-9 items still open |
|---|---|---|---|---|---|
| Requirements | pass | 0 | 0 | 0 | none |
| Data | pass | 0 | 0 | 2 | none |
| Process | pass | 0 | 0 | 3 | none |
| Security | pass | 0 | 0 | 0 | none |

Every round-9 finding is resolved, and revision 10 introduced no blocker or major problem. Revision 11 takes the five
minors, which are small, exact additions.

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS10-1 | minor | **Accepted, simplified.**<br>• After a failure past the commit, still inside the `mp.tasks` lock, the action deletes at once the records it wrote that nothing it wrote references. They are fresh ids that no other key has held, so this is the third exception in §4.8. Records that the committed `hw.tasks` or a saved group references are in use and stay.<br>• Nothing goes to `mp.pendingDeletes`, so no `localStorage` write is needed, and a full `localStorage` can't leave orphans.<br>• v1.2.5's fake throws on every key-growing `localStorage` write after `hw.tasks`, and the test asserts that unreferenced tile records are gone and a shared one remains. | §4.4, §4.8, §4.12, v1.2.5 |
| DS10-2 | minor | **Accepted.**<br>• `abort()` is called inside try/catch; an `InvalidStateError` means the write is committing, and it counts as written.<br>• The delete of the pre-chosen id is started before the `mp.tasks` lock is released, so every later transaction on `files`, from any tab, runs after it.<br>• v1.2.4 unit case: a `pre2` whose `abort()` throws and which then commits; a second tab's check after the release finds no `b_pre2`. | §4.4, v1.2.4 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| P10-1 | minor | **Accepted.** Before a failed Finalize goes back to Fix, the parent discards the uncommitted stamp output (`git restore src/version.js version.json sw.js`), so only Finalize's own commit ever contains it. | §2.4 |
| P10-2 | minor | **Accepted, changed.**<br>• `mp-server` serves the folder that contains its own `server/` directory by default (or `--root <dir>`), and prints its absolute root and port at start, plus its build from v1.7.1.<br>• To check a version, the parent runs that worktree's own server, so both the server code and the root come from the worktree.<br>• §2.4: the printed root must be the version's worktree. This replaces the recommended cwd default, which would serve the main checkout whenever the parent starts the server from there. | §2.4, §6, v1.1.0 |
| P10-3 | minor | **Accepted.** v1.7.1 now lists the `precacheFiles` export with its unit case and server test, so the brief copies them. | v1.7.1 |

Nothing was rejected in round 10.

## Round 11 (2026-12-05, final confirmation round on revision 11)

Scoped to revision 11's changes, like round 10.

Verdicts:

| Lens | Verdict | Blocker | Major | Minor | Round-10 items still open |
|---|---|---|---|---|---|
| Requirements | pass | 0 | 0 | 0 | none |
| Data | pass | 0 | 0 | 1 | none |
| Process | pass | 0 | 0 | 2 | none |
| Security | pass | 0 | 0 | 0 | none |

Every round-10 finding is resolved, and revision 11 introduced no blocker or major problem. **The review ends here.**
- The three minors are exact one-line fixes, so revision 12 applies them directly, with no further round.
- Leaving them for the version briefs would have kept text in the roadmap that is slightly wrong.
- The versions they touch (v1.1.3, v1.2.4, v1.2.5 and every Finalize) are reviewed again when they are built.

### Data lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| DS11-1 | minor | **Accepted.**<br>• §4.4 now reads: an `InvalidStateError` means the write may already be committing, so its id is deleted all the same, and the step still counts as failed.<br>• The inline-move bullet says that the timed-out put's id joins the item's records to delete.<br>• v1.2.4's case also asserts that the first tab doesn't migrate (`hw.schema` unchanged, the no-backup notice).<br>• v1.1.3's late-put fake makes `abort()` throw, and asserts that the handler doesn't throw and the late record is deleted. | §4.4, v1.1.3, v1.2.4 |

### Process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| P11-1 | minor | **Accepted.** The restore is `git restore src/version.js version.json`, plus `sw.js` from v1.7.1, because naming a missing file makes git restore nothing. It is followed by a `git status --porcelain` check. | §2.4 |
| P11-2 | minor | **Accepted, the second option.** In v1.2.5's post-commit case the fake stays on during Undo. Undo restores the `preimport` tasks, and its `mp.pendingDeletes` append fails, is logged and never escapes, leaving those records to the manual cleanup. That is §4.4's existing rule that the queue never blocks an action, now tested on the full-storage path. | v1.2.5 |

Nothing was rejected in round 11.

## Amendment review (2026-12-05): the owner's answers and A12

Scope: commit 86dd206 on branch `docs/owner-answers`. It records the owner's answers to the hand-off, plans A12 (the
owner's addition to D2), fixes v1.1.1's offline unpack command and starts the checkpoint log. Two Opus lenses at high
effort, with an Opus verifier for each blocker or major finding (run wf_3ffce7a0-e9b).

| Lens | Verdict | Blocker | Major | Minor |
|---|---|---|---|---|
| Requirements and consistency | pass with changes | 0 | 2 (+1 downgraded to minor by its verifier) | 11 |
| Data safety, security and process | pass with changes | 0 | 1 (+2 downgraded to minor by their verifiers) | 10 |

### Requirements lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| AM-R1 | major | **Accepted.** The new app reaches users at the switch-over as version 1.3, so no string says "2.0": classic 1.1 offers "Move me to the new version" / "Stay on 1.1", `/v1/` offers "Open the new version" / "Stay on 1.1", and a line says the choice applies to this browser only. The owner confirmed the reading and the timing the same day. Not taken: renaming v2's "Always open classic". | §1, §4.5, v1.1.4, switch-over, §8, §9, §10, decisions.md |
| AM-R2 | major → minor | **Accepted.** At `/v1/` the two options are radios that save on change and never navigate; a "Try the new version →" link clears `mp.classic` and opens `/`. | switch-over |
| AM-R3 | major | **Accepted, with the verifier's additions.** v1.8.2's `/v1/` patch shows a reminders line whenever "Stay on 1.1" is shown and reminders are enabled, and tells the user how to reach the new app to pause them. Classic reads only `mp.reminders.enabled` (a new §4.12 row). | v1.8.2, §4.12, §10 |
| AM-R4 | minor | **Accepted.** The switch-over replaces v1.1.4's A12 spec and updates the `/v1/` Settings pins in the same commit. | switch-over |
| AM-R5 | minor | **Accepted.** The redirect E2E also asserts that the visit leaves every store untouched. | switch-over |
| AM-R6 | minor | **Accepted** (with AM-D7). A browser that always goes to `/v1/` keeps its preview copy until it opens the new app; recorded as an accepted residue. | §4.10 |
| AM-R7 | minor | **Accepted** (with AM-D4): radio inputs, writes only on `change`, the failure path, other stored values, and the E2E cases. | v1.1.4 |
| AM-R8 | minor | **Accepted.** v1.1.6's notes and `ABOUT.md` introduce the choice in v1.1.4's words. | v1.1.6 |
| AM-R9 | minor | **Accepted.** A parity row, §6's list of ref-copy tests, §3's description of `boot/classic.js`. | §3, §6, switch-over |
| AM-R10 | minor | **Accepted.** The owner's words are quoted, with what the owner was told next. | decisions.md, checkpoint log |
| AM-R11 | minor | **Accepted.** D2's Why points to A12 and D26. | §9 |
| AM-R12 | minor | **Accepted.** §8 records the unanswered B23/B24 hotfix offer; §2.4's worktree step and the conditional Firefox/WebKit items say they are done or not needed. | §2.4, §8 |
| AM-R13 | minor | **Accepted.** The checkpoint log holds the exact pinned lines, the originals, and when they were sent, applied and checked. | checkpoint log |
| AM-R14 | minor | **Accepted** (with AM-D9). | v1.1.1, §8 |

### Data and process lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| AM-D1 | major → minor | **Accepted, then settled.** D26 is the §9 decision that §4.12 requires for the new writer, and the owner confirmed the reading the same day, so §8 records A12 as confirmed, not open. | §8, §9, decisions.md |
| AM-D2 | major | **Accepted** (the same fix as AM-R1). | as AM-R1 |
| AM-D3 | major → minor | **Accepted in part.** The boot-time question in v2 isn't taken: AM-R3's `/v1/` line covers the path without a new v2 flow or a stored paused state. The flaw it found in v1.8.2's existing guard is fixed: "Always open classic" turns on only after the server acknowledges the pause. | v1.8.2 |
| AM-D4 | minor | **Accepted** (with AM-R7). The brief names the data-safety dimension, and the frozen-format test gains classic as a writer. | v1.1.4 |
| AM-D5 | minor | **Accepted.** A `?v2` load is never redirected, and the server's error pages under `/v1/` link to it, with an E2E. | §3, §4.5, switch-over, D26 |
| AM-D6 | minor | **Accepted.** The "Try the new version →" link is always visible in `/v1/`'s header. | switch-over |
| AM-D7 | minor | **Accepted** (with AM-R6). | §4.10 |
| AM-D8 | minor | **Accepted.** The rollback fixture runs with and without the flag, and the written steps cover it. | switch-over |
| AM-D9 | minor | **Accepted.** The pack destination is outside the worktree, the sha512 is checked before `tar -xzf`, only the listed files are copied, and the command never runs without `--offline`. | v1.1.1, §8 |
| AM-D10 | minor | **Accepted, done another way:** the vendor sources are committed now, in `tests/fixtures/vendor-sources/`. | §8 |
| AM-D11 | minor | **Accepted.** §6's `live1.0` row and the checkpoint log record the pinned lines. | §6, checkpoint log |
| AM-D12 | minor | **Accepted.** §8 records the unanswered hotfix offer, and the log explains the first drain check. The re-check schedule became moot: the drain passed at 19:53 UTC. | §8, checkpoint log |
| AM-D13 | minor | **Accepted.** This branch merges before v1.1.0's Finalize, and §2.8 describes the "Before CP-N" heading. | §2.8 |

### Parent changes after the review

- **The owner's confirmation:** the owner answered "Yep" to the planned A12, so D26 and §8 record it as confirmed.
- **The drain as delivered:** after the owner reloaded Apache, HTML, Markdown and JSON carry `no-cache`, but
  Cloudflare keeps its 4-hour `max-age` on JS, CSS and images. That residue is accepted in §4.4 and §8, because
  classic 1.1's versioned script and style URLs (v1.1.1) and the cache purge at the cutover (v1.1.6) already cover
  it. The 7 days count from 2026-12-05 19:53 UTC.
- **The SRI pin:** applied by the owner and checked live in three browsers (§6, §8, checkpoint log).

**Outcome:** no blocker. The three remaining majors (AM-R1, AM-D2, AM-R3) and every minor are resolved; AM-R1's
renaming and AM-D3's v2 question are the parts not taken. The branch merges to `main`.

## Confirmation round (2026-12-05): the amendment's resolutions, B25 and B26

Scope: commits 61d3ab0 (the amendment review's resolutions, the owner's "Yep", the drain and the SRI pin) and 14f10fd
(B25, B26 and the nowebgl flag, found while building v1.1.0) on `docs/owner-answers`. Two Opus lenses at high effort,
with an Opus verifier for each blocker or major finding (run wf_fd02b3ee-0fe). Resolved in 75b511f, which also carries
the roadmap side of two findings from v1.1.0's test review (FL-1 and INF-5, below).

| Lens | Verdict | Blocker | Major | Minor |
|---|---|---|---|---|
| Resolutions (61d3ab0) | pass with changes | 0 | 0 (+1 downgraded to minor by its verifier) | 9 |
| Additions (14f10fd) | pass with changes | 0 | 1 | 7 |

### Resolutions lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| CF-R1 | major → minor | **Accepted.** Any 404 or 5xx under `/v1/` gets a fixed page under the classic CSP, with no script and a link to `/?v2`, and a server test; the E2E uses a new `/__dev/fault` mode, `v1-missing` (which server it faults: CC-R1). | §6, switch-over |
| CF-R2 | minor | **Accepted.** SOURCES.md gives the full command: `--pack-destination` outside the worktree, the sha512 checked before `tar -xzf`. | SOURCES.md |
| CF-R3 | minor | **Accepted.** The parity text names the A12 row as built and first tested at the switch-over. | switch-over |
| CF-R4 | minor | **Accepted.** The `/v1/` patch rewrites `v1/ABOUT.md`'s paragraph in the present tense; `v1/version-readmes/1.1.md` stays as history. | switch-over |
| CF-R5 | minor | **Accepted.** The `/v1/` reminders line links to `/?v2`, which opens the new app without clearing the choice, and is worded to hold after a pause. | v1.8.2 |
| CF-R6 | minor | **Accepted, with a third choice.** The dialog offers Pause, "Keep them running" and Cancel, so staying on classic doesn't force a pause; a locked browser skips the dialog; E2E for each. | v1.8.2 |
| CF-R7 | minor | **Accepted.** D26 freezes `mp.reminders.enabled` for classic's read, and v1.8.2's header names the classic coexistence dimension. | §9, v1.8.2 |
| CF-R8 | minor | **Accepted.** The checkpoint log has the hand-off answers in the owner's words, and decisions.md quotes "Yep". | checkpoint log, decisions.md |
| CF-R9 | minor | **Accepted.** Navigations are matched without their query, query URLs are never cached at run time, and the sw E2E covers `/?v2`. | v1.7.1 |
| CF-R10 | minor | **Accepted** (with CF-A7): images are accepted for their own reason (no code, and 1.1 changes none). | §4.4, §8, decisions.md, checkpoint log |

### Additions lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| CF-A1 | major | **Accepted.** v1.1.0 lists B25's and B26's `test.fail()`s, says classic has no B12 test (it belongs to v1.3.3) and names the shared B26 mobile helper. The v1.1.0 branch builds them (its findings R2–R5). | v1.1.0 |
| CF-A2 | minor | **Accepted.** B25's fix is specified as the handler picks (Soft Light from a dark theme, Midnight from a light one), §10 says B12's theme loss now reaches classic, and B25's row says "not declared". | v1.1.4, §10 |
| CF-A3 | minor | **Accepted.** The B26 E2E waits for the typing animation, covers several widths and the dialogs, and the CSS sits in a media query (refined by CC-N1). | v1.1.4 |
| CF-A4 | minor | **Accepted.** The cursor stays after the last letter, the header stops sticking where it wraps, the parent's look check covers classic, and CP-1 gains a phone step. | v1.1.4, §8 |
| CF-A5 | minor | **Accepted.** `locator.tap()`, `download` and `filechooser`; the shared helper is deleted with the fix; the drag branch goes if `dragTo` works. | v1.1.4 |
| CF-A6 | minor | **Accepted, measured.** At 390, 360 and 320 px the page is about 880 px wide, the header intercepts real taps, and the list panels are 391 px wide. | §10 |
| CF-A7 | minor | **Accepted** (with CF-R10): the query-keyed edge cache is recorded, and history loads are named as the stale-tab case that the seal covers. | §4.4, §8 |
| CF-A8 | minor | **Accepted.** The nowebgl flag is described accurately, and B5's fix (and v1.3.4) create the renderer only after a WebGL probe, so three.js logs nothing and nowebgl needs no allowance. | §6, v1.1.1, v1.3.4 |

### From the v1.1.0 test review

- **FL-1:** classic deletes `iconDataURL` on save, and all three icon fields on import; the load deletes `iconName`
  and `iconType` only with a moved inline icon. v1.1.0's pin wording is corrected (refined by CC-R3).
- **INF-5:** a fix version deletes the guard allowances that cite its B-id (scoped by CC-R2).

## Check of the resolutions (2026-12-05)

Scope: commit 75b511f. Two Opus lenses at high effort (the resolutions; the new text read as a specification), with
an Opus verifier for each blocker or major (run wf_9330c37b-318). Resolved in 804c608.

| Lens | Verdict | Blocker | Major | Minor |
|---|---|---|---|---|
| Resolutions | pass with changes | 0 | 0 (+3 downgraded to minor by their verifiers) | 6 |
| New text | pass with changes | 0 | 2 (+2 downgraded to minor by their verifiers) | 9 |

### Resolutions lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| CC-R1 | major → minor | **Accepted** (the same gap as CC-N5). Any test that uses `/__dev/fault` or a simulated deploy gets its own server from the `swserver.js` fixture, in any project; the switch-over case runs there, outside the `sw` project, so its pages stay uncontrolled. | §6, switch-over |
| CC-R2 | major → minor | **Accepted, with CC-N9.** The rule covers `tests/e2e/`, the app the fix is in, and allowances that cite only that B-id (any that cite another open bug are narrowed; a whole-word search finds them). Ref-copy allowances name their ref and are kept, and the guard's own tests are not allowances. | §6 |
| CC-R3 | major → minor | **Accepted, as the verifier narrowed it.** Only the save's `iconDataURL` deletion is B24's behaviour: its pin cites B24, and v1.1.3 replaces it. A general rule: a pin of behaviour that a later version changes on purpose names that version and is listed in the progress file. | v1.1.0, v1.1.3 |
| CC-R4 | minor | **Accepted** (with CC-N1). | v1.1.4 |
| CC-R5 | minor | **Accepted** (with CC-N8): the E2E names the two existing long-text fixtures. | v1.1.4 |
| CC-R6 | minor | **Accepted.** | checkpoint log |
| CC-R7 | minor | **Accepted:** these two sections. They supersede the amendment review's outcome line. | roadmap-review.md |
| CC-R8 | minor | **Accepted.** | §4.4 |
| CC-R9 | minor | **Accepted.** | §4.12, §5 |

### New-text lens

| ID | Sev. | Resolution | Where |
|---|---|---|---|
| CC-N1 | major → minor | **Accepted.** B26 uses the existing 980 px breakpoint, with `flex-wrap: wrap` on the header at every width as a backstop; the E2E compares `scrollWidth` with both the viewport and `clientWidth`, and pins 979 and 981 px. | v1.1.4 |
| CC-N2 | major | **Accepted.** The B26 E2E checks that the title is whole and its cursor sits after the last letter, at four widths in two themes; v1.1.0's B26 test carries the same check; the look check adds 320 px. | v1.1.0, v1.1.4 |
| CC-N3 | minor | **Accepted.** `max-width: max-content` only, since the animation owns `width`; the glitch offsets may be in `em` inside the query. | v1.1.4 |
| CC-N4 | major | **Accepted. This reverses AM-D3's "no stored paused state":** without it, an on-load, debounced or queued sync undoes a pause, and CF-R5's `/?v2` link makes that likely. `mp.reminders` gains `paused`; while it is set, every sync sends the empty schedule; pausing cancels the debounce and drops queued schedules first; other tabs cancel theirs on the `storage` event; Resume restores. The dialog's Pause sets the same flag, an unconfirmed pause keeps the toggle off with an accurate message, and an already-paused browser skips the dialog. Classic still reads only `enabled` (D26), so the `/v1/` line is worded to hold whether or not reminders are paused. | §4, v1.8.2 |
| CC-N5 | major → minor | **Accepted** (the same gap as CC-R1). | §6, switch-over |
| CC-N6 | minor | **Accepted.** The probe asks for the contexts three.js r149 asks for, with default attributes, and releases its context with `WEBGL_lose_context`. | v1.1.1 |
| CC-N7 | minor | **Accepted.** `isLightColor`'s rule is stated (a `--bg` that isn't six-digit hex counts as dark, as today), the E2E seeds a custom light and a custom dark theme, and the mobile project taps through the shared helper until B26's fix. | v1.1.4 |
| CC-N8 | minor | **Accepted.** v1.1.0's B26 bullet lists what its test taps, and v1.1.4 widens it. | v1.1.0, v1.1.4 |
| CC-N9 | minor | **Accepted** (with CC-R2). | §6 |
| CC-N10 | minor | **Accepted.** A navigation to `/` is answered with the precached `index.html`; no separate `/` entry is stored. | v1.7.1 |
| CC-N11 | minor | **Accepted.** The E2E lists Esc and the 401 path, and "Keep them running" lasts until the device expires. | v1.8.2 |
| CC-N12 | minor | **Accepted.** A 5xx server test; the header link's `href` is `/?v2`, so it still works without classic's scripts, with an E2E. | switch-over |
| CC-N13 | minor | **Accepted.** CP-1's phone step says what the real phone adds, and v1.1.4 lists it as untestable. | §8, v1.1.4 |

## Final check (2026-12-05)

Scope: commit 804c608, blockers and majors only. One Opus reviewer at high effort, with an Opus verifier for each
finding (run wf_eb6a7a6c-73a). **Verdict: pass, with no findings.** Its notes listed minor gaps, which the parent
applied in the commit that adds this log:
- v1.1.1 deletes the nowebgl specs' allowances for three.js's context log (they cite B5), since §6's rule only
  reaches allowances that cite a B-id.
- B26: the query forces the header's wrap (at 979 px it still fits on one line), and the title check measures the box
  width minus the cursor border with a 1 px tolerance (`clientWidth` is snapped to whole pixels).
- v1.8.2: syncs never overlap, so the empty schedule lands last; turning reminders off clears `paused`, and Unlock
  leaves it as it is (the tab shows it); the unconfirmed-pause message tells offline from a failed send; the
  offline-load E2E runs in the `sw` project.
- v1.1.5: the guard accepts the origin of a test's own fixture server in any project.
- For the v1.1.0 branch, before its Finalize: the helpers README takes §6's allowance rule, the B26 `test.fail()`
  gains the title check, the save's `iconDataURL` pin cites B24, and the nowebgl three.js-log allowances cite B5.

**Outcome:** no blocker. Every major of the three rounds (CF-A1, CC-N2, CC-N4) and every minor is resolved; CC-N4
reverses part of AM-D3. This supersedes the amendment review's outcome line. `docs/owner-answers` merges to `main`
before v1.1.0's Finalize.

## Amendment: `chore/handover` (2026-12-08)

What it changes: nothing in the shipped app. The branch makes the repository carry what a fresh clone on the owner's new
machine (Windows 11 with WSL 2) needs: `docs/progress/state.md` (the one-page state, machine profiles, merge order),
`docs/agents/` (the roles, the workflow shapes and the rules block every agent prompt carries, and
`new-machine.md`, the setup and the first message of a new session), `docs/decisions.md` ("Standing instructions" and
"Open owner items"), `tools/look.mjs` (the look check, with its seed fixture and a syntax test), the roadmap's §2.2 to §2.5,
§2.8, §4 wording, §6 Load (workers sized per machine), §8 CP-1 (the fresh-clone drill, the CRLF re-checkout and the hand-off
to the new machine) and §7 v1.1.6 ("Environment and handover": the doctor tool, portability fixes, the README's Development
section, a "fresh clone" review dimension). It touches no file that `v1.1.3-files-untrusted` or `v1.1.5-prod-server`
edits at the same lines (`git merge-tree` is clean against both).

The audit that led to it: workflow run `wf_39089bbe-73a` (a read-only audit of what a fresh clone lacks: memory notes, scratch
folders, machine paths, an untested Linux path, unwritten setup steps). Its items FC-01 to FC-19 were decided by the parent
(D1 to D14) and built by a Sonnet implementer.

The review was two independent reviews of the branch (19 findings, CS-01 to CS-19, and 17, HO-1 to HO-17; the
two overlap): **1 blocker, 5 distinct majors, and the rest minors and nits**. All were applied except the lightweight tag:
- **Blocker (HO-1):** the default scratch folder `test-results/agents/` is inside Playwright's own output folder, which
  every run without `--output` empties, `npm test` included, so the agents' resume notes, scratch copies and `npm test` logs
  would be deleted by the first full run. Fixed: the default is `test-results-agents/<version>/` (git-ignored by
  `test-results-*/`, never cleaned), `rules.md` says why and how to make a scratch copy without `cp -r` of the worktree
  (CS-01), and `tools/look.mjs` writes to `test-results-look/`.
- **Majors:** the 2-suite cap (CS-03, HO-2: restored in §6 Load, rules, README and new-machine, as CLAUDE.md and v1.1.5 keep
  it); the Windows-side `npm test` from a WSL session (CS-02, HO-7: who installs, getting the commit without a push,
  `powershell.exe` with `MP_WORKERS` set inside the command because `WSLENV` is not set, and before the checkpoint message,
  not after); the push commands moved out of the CP-1 message (CS-05: the tag and the final `state.md` do not exist yet);
  `install-deps` run before `node_modules` exists (CS-06, HO-12: reordered, run from `./node_modules/.bin`); and the clash in
  meaning with v1.1.3's own fresh-clone text (CS-04, HO-3: recorded in `state.md`'s rows for v1.1.3 and v1.1.5, so that
  v1.1.3's Finalize replaces it with a pointer and v1.1.5's Docs for Finalize still apply).
- **Minors, applied:** the push list takes every unmerged branch and `v1.0` (CS-07, HO-9); no unconditional `git fetch`
  (CS-08); the look tool records the commit and branch of each tree, warns when the base is not `main`, uses the suite's
  software-WebGL flag, applies the noise floor to the dialog scenes only, escalates a server that outlives its kill, and
  installs its signal handlers only when run as a script (CS-10, HO-5, HO-6, CS-19); the worker count reaches the session
  through the owner's `.claude/settings.local.json` after sizing (CS-11); Node through NodeSource (CS-12); download sizes
  split into download and disk (CS-13); a sharper baseline comparison and a stop before resuming (CS-14); `refs/wip/*` are
  never deleted (CS-15); the first message reads `docs/agents/` and the port question is one line (CS-16); the file-mode
  statement says when it becomes true (CS-17); `free -m`'s `available` column for "free RAM" (HO-8); DoD 5 names the look tool
  and v1.1.6 gains its 320 px viewport (HO-10); owner events are committed at once (HO-11); "public" removed (HO-13);
  `state.md` tips and the reasons of the e2e skips (CS-09, HO-4, HO-14); the `git checkout` and `git restore` wording
  (HO-16); and the nits (CS-18, HO-15).
- **Noted, not changed (HO-17):** the tag `v1.0` in the main checkout is a lightweight tag (it points at b08229d), while
  CLAUDE.md calls such tags annotated. Nothing depends on its type; the owner is told in one line.

A second review of the fixed branch (4 findings, RC-01 to RC-04: **1 major, 3 minors**) was applied in full, none declined:
- **Major (RC-01):** the Windows-side commands in `new-machine.md` section 8 did not work from the WSL session's bash.
  Inside double quotes bash expands `$env` to nothing, so PowerShell never saw `$env:MP_WORKERS`; an unquoted
  `C:\src\...` loses its backslashes; and nothing said who makes the Windows clone or from where. Fixed: single quotes for
  both commands, the first clone made from WSL out of the owner's own clone (no push, no network), the commit fetched from
  the same place, and the `WSLENV` reason kept.
- **Minors:** the forcedark project needs the full Chromium build, not the headless shell (RC-02, the download bullet
  reworded); the baseline's expected difference was hard-coded to the v1.1.5 counts, so it now reads "every test that the old
  machine's CP-1 row lists as skipped for being POSIX-only", and the final `state.md` must list the skipped tests by suite
  with each reason (RC-04, in `new-machine.md`, `state.md` and CP-1 11.2); and "the next commit" survived in
  `checkpoints.md`, `progress/README.md` and `state.md` after HO-11 changed only §2.8, so all four places now say that the
  parent commits each owner event at once, and §2.8 names the `docs/owner-events` branch for the case where no branch is
  open or a workflow is writing the worktree (RC-03).

After the second review's recheck (4 findings, RR-01 to RR-04: **1 major, 2 minors, 1 nit**), the parent applied them
itself, together with the first recheck's four nits that the loops had left (RC-05 to RC-08):
- **Major (RR-01):** the `docs/owner-events` fallback said nothing about which file takes the event, and a branch's progress
  file there would conflict when the branch merges. Fixed: a `docs/owner-events-<yyyy-mm-dd>` branch writes the event only in
  `checkpoints.md`, and a Log line on the branch points to it once its workflow has stopped (§2.8, `progress/README.md`,
  `checkpoints.md`, `state.md`).
- **Minors:** the Windows clone is made by `git.exe init` (a folder that WSL creates under `/mnt/c` is case-sensitive, so a
  clone made by WSL's git would not test case folding), checked with `fsutil.exe`, fetched with `--tags` (for `cp1` and
  `cp2b`), checked out by the candidate's full hash, with a one-command `safe.directory` for dubious ownership (RR-02); and
  `npm.cmd` instead of `npm` under Windows PowerShell's default execution policy (RR-03).
- **Nits:** ragged lines (RR-04), the audit's range FC-01 to FC-19 (RC-05), `<dir>` for the worktree folder in §2.5 (RC-06),
  `mkdir -p` before `tar -x -C` and a pre-mutation copy for uncommitted files (RC-07), and what to do when the look check's
  same-tree run differs on the new OS (RC-08).
- **HO-17 resolved:** CLAUDE.md's tag line now says "annotated from `v1.1` on", instead of citing the lightweight `v1.0` as
  an annotated tag. The "Interrupted runs" quote in `decisions.md` is now the owner's full sentence from the kickoff message
  of 2026-12-04, instead of a paraphrase of its second half.
