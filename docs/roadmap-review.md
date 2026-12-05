# Roadmap review log

The Opus reviews of [roadmap.md](roadmap.md), round by round, and what was done about every finding.
Statuses:
- **Accepted:** done as recommended.
- **Accepted, changed:** the problem is fixed, but differently from the recommendation, for the reason given.
- **Rejected:** with a reason.

Section and version references are to roadmap revision 2.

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
