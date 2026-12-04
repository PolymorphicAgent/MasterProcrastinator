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
- [ ] INT-1 [ ] REQ-1 [ ] REQ-2 [ ] REQ-3 [ ] CAL-1 [ ] CAL-2 [ ] CAL-3 [ ] LAY-2
- [ ] REQ-4 [ ] REQ-5 [ ] REQ-6 [ ] REQ-7 [ ] REQ-8 [ ] REQ-9 [ ] REQ-10 [ ] REQ-11
- [ ] PAR-1 [ ] PAR-2 [ ] PAR-3 [ ] PAR-4 [ ] CAL-4 [ ] CAL-5 [ ] CAL-7
- [ ] INT-2 [ ] INT-3 [ ] INT-4 [ ] INT-5 [ ] INT-6 [ ] INT-7 [ ] INT-8
- [ ] THM-1 [ ] THM-3 [ ] THM-4 [ ] THM-6 [ ] THM-7 [ ] THM-8
- [ ] LAY-1 [ ] LAY-3 [ ] LAY-4 [ ] LAY-6 [ ] LAY-7
