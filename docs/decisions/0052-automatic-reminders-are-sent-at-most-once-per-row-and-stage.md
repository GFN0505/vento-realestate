# 0052 · Automatic reminders are sent at most once per row and stage

- **Date:** 2026-12-15
- **Status:** accepted 15 Dec 2026 (Sales slice 7 plan, question 9). Built in Sales slice 7 PR 3: `payment_reminders`, `payment_reminder_rows` (0080, guards 0081), `pnpm payments remind`, RUNBOOK §3.

## Context
Payments slice 4 emails buyers automatically: 3 days before a due date, on the day, and 7 and 30 days after. The job runs hourly from 08:00 to 18:00 Lagos. Cron can run twice, be late, crash mid-run or miss a day. A buyer reminded twice, or chased for money they paid, loses trust in the developer.

## Decision
- A reminder is a row (`payment_reminders`), unique per sale per Lagos day, automatic and manual together. Each schedule row and stage an automatic reminder covers is recorded once (`payment_reminder_rows`, unique per schedule row and stage), for good.
- The run inserts and commits before sending. A send whose outcome is unknown is marked `unknown` and never repeated: the provider threw, timed out or failed without answering, or the row is still `sending` 15 minutes later (a crash). Only a failure the provider clearly reported before accepting the message (transient, with its status code) is retried, by the next hourly run or by *Send reminder*, up to 3 attempts the same Lagos day and only if no payment landed on the sale since. A refused address or a send the environment may not make is never retried.
- A stage is sendable on its day and up to 2 days after; nothing is sent between 20:00 and 08:00 Lagos.
- Money, promises, the switch and `finance` are read at run time; the reminder stores what it said (rows, amounts, due dates, the account), never the buyer's email, phone or name.
- A promise to pay pauses automatic reminders only, through its date, and a run of promises pauses through the 30th day after the run's first promise. Any receipt not reversed (held cash included) or a call with another outcome starts a new run (owner, 15 Dec 2026). Manual reminders are never paused by a promise.
- Finance's pause: no reminder, automatic or manual, goes to a sale with a receipt reversed for AML review within `payment_settings.reminder_aml_pause_days` (90 by default, configuration). A reminder then could tip the buyer off. Sales sees only "Paused by finance".
- Turning automatic reminders on is one Finance edit action by someone with every company, behind a confirm step, with no maker-checker. No money moves and nothing is changed on any sale. The 2-day catch-up limits the first run to stages that fell due in the last 2 days, so switching on never sends a backlog. Turning it off works the same way, and a run in progress stops before its next batch.
- The database keeps the rules: the one-a-day and once-per-stage unique indexes, and a guard that lets a reminder only start `sending` on today's Lagos date for an active sale to its own buyer and then move `sending → sent | failed | unknown` or `failed → sending` (attempts + 1, at most 3, on its own Lagos day). Nothing is updated otherwise, deleted or truncated.

## Consequences
- Re-running the job is always safe. A crash can lose a reminder, never double it; RUNBOOK says how to count `unknown` ones.
- A sale reminded by hand on a stage's day gets that stage the next day (within the catch-up), since a manual reminder covers no stage: at most one email a day still holds.
- WhatsApp (later) is another channel on the same rows and stages.
- Editable schedules (R2) add stages without changing the rule.

## Alternatives considered
- At-least-once with retries: risks duplicate emails to buyers.
- A "last reminded" column on subscriptions: can't tell which row and stage was covered, so catch-up and paid rows go wrong.
