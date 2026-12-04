# Progress (design/ui-proposals)
Output: proposals/ui-proposals.html (single file). Serve from repo root.
- [x] 0. Studied original, branch created
- [x] 1. Shell: base CSS vars, switcher, notes panel, particles, header, data
- [x] 2. Shared dialogs (task/event, settings tabs, feedback), menus, toasts
- [x] 3. Proposal A (Refresh)
- [x] 4. Proposal B (Focus)
- [x] 5. Proposal C (Terminal + Ctrl+K palette + week agenda)
- [x] 6. Check in headless browser at 1440/1024/390, fix, final commit

Notes: base CSS+JS core+dialogs done (markers @@HTML-A/B/C, @@CSS-A/B/C left in ui-proposals.html). Next: Proposal A HTML+CSS.
Proposal A done (HTML+CSS, verified loads w/o console errors). Next: B (replace @@HTML-B / @@CSS-B).
Proposal B done. Next: C (replace @@HTML-C / @@CSS-C).
All three proposals done and browser-checked (1440/1024/390, light+dark, dialogs, palette, no console errors). Final commit made.

## Round 2 (branch design/ui-proposals-r2) -> proposals/ui-proposals-r2.html
Single shared app DOM, variants F1/F2/F3 via body[data-p]. Built by assembling pieces (CSS from r1 + new body/js).
- [x] R2.1 Skeleton: page, switcher, header (reserved title width), toolbar row with List|Calendar, three.js particles
- [x] R2.2 Calendar month/week + drag reschedule + localStorage
- [x] R2.3 Settings (gated notifications, reminders, data, about/classic), task dialog (removable tiles), force-dark probe, Ctrl+S
- [x] R2.4 Events past/dismissed section, undo toasts, F2 compact cards, F3 rail
- [x] R2.5 Verify 1440/1024/390 both themes; final commit
R2: file assembled and loads (three.js ok). Remaining: verify F2/F3/calendar/drag/dialogs, widths, fixes.
R2 verified at 1440/1024/390, no console errors, no overflow. Done.

## Round 2 review fixes
- [x] INT-1 [x] REQ-1 [x] REQ-2 [x] REQ-3 [x] CAL-1 [x] CAL-2 [x] CAL-3 [x] LAY-2
- [x] REQ-4 [x] REQ-5 [x] REQ-6 [x] REQ-7 [x] REQ-8 [x] REQ-9 [x] REQ-10 [x] REQ-11
- [x] PAR-1 [x] PAR-2 [x] PAR-3 [x] PAR-4 [x] CAL-4 [x] CAL-5 [x] CAL-7
- [x] INT-2 [x] INT-3 [x] INT-4 [x] INT-5 [x] INT-6 [x] INT-7 [x] INT-8
- [x] THM-1 [x] THM-3 [x] THM-4 [x] THM-6 [x] THM-7 [x] THM-8
- [x] LAY-1 [x] LAY-3 [x] LAY-4 [x] LAY-6 [x] LAY-7

## Round 2 review fixes (pass 2)
- [ ] PRT-1 real 10 presets, retheme all vars + particles, notes on adjustments
- [ ] PRT-2 full theme editor (11 vars, particles, shadow picker, save/reset/import/export)
- [ ] PRT-3 locked Notifications lead-time chips dimmed
