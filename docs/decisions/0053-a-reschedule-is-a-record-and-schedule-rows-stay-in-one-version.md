# 0053 · A reschedule is a record, and schedule rows stay in one version

- **Date:** 2026-12-20
- **Status:** accepted (owner, 20 Dec 2026; [reschedule spec](../specs/reschedule-a-payment-plan.md), from the architect's feasibility check). Amends 0042. Built in Sales slice 8 PR 2–3: `schedule_reschedules` (0086, guards 0087), `schedule_rows.split_from_row_id` marks the part row, `notMovedSql` and `allocation-readers.test.ts`. The import Undo check reads "has a reschedule".

## Context
0042 and the payments spec said a reschedule makes "version 2" of a sale's schedule rows. On main, the schedule guard (`schedule_rows_balance`, migration 0074), the money read, automatic reminders and the Finance home all read only the live rows of the newest version. Version 2 rows would therefore have to carry the paid rows forward. But receipt allocations point at a row id and are append-only, so copied paid rows would read as unpaid and their money as credit. Making every reader look at "live rows of any version" means rewriting the guard and about eight tuned money queries.

## Decision
- Schedule rows keep their stored version. A reschedule never writes a new version of rows.
- On approval, in one transaction, the reschedule voids every unpaid and part-paid live row with reason `rescheduled` and inserts the new rows beside the paid ones, positions continuing from the highest. The live rows still add up to the contract total, so the guard, the money read, reminders and the Finance home work unchanged.
- Each reschedule is a row in `schedule_reschedules`: its number (the "version" shown on screen), the inputs (months, next due date), reason, **Why?**, who asked, the approval request (NOT NULL: `sales.schedule.reschedule` refuses with no rule and with nobody else to approve), the approvers, and the rows before and after as frozen data. New rows carry a nullable `schedule_rows.reschedule_id`. A database guard ties a reschedule to its approved request, as 0051's guard does for endings.
- The request freezes the new rows when it is asked for. Approval inserts exactly those rows. If money moved (a receipt landed, or a reversal was approved), the start date has passed, or the sale isn't active, the request expires the next time someone tries to approve it, or after the engine's 7 days.
- The schedule card and the statement leave out rows voided as `rescheduled` (rows voided by an ending or a lapse still show). *Earlier schedules* reads the reschedule records.

## Consequences
- The guard and the money queries don't change. The money read's rule "live rows = the schedule" still holds.
- The 0042 wording "a reschedule makes a new version" now reads "a reschedule is a record; its rows sit beside the paid ones".
- The import Undo check "version above 1" becomes "has a reschedule".
- Reports and the history card read `schedule_reschedules`, never audit events.
- Any future change to a schedule (construction-linked plans, R2) follows the same pattern: void and insert beside the paid rows, under a record.

## Alternatives considered
- Version 2 rows with the paid rows copied forward: their allocations stay on the old ids, so paid money would read as credit.
- Make readers use "live rows of any version": this rewrites the guard and about eight performance-tuned queries, for no product gain.
- Keep reschedule facts only in the audit trail: Reports and the history card would have to parse events, and there would be nothing for the database to check the approval against.
