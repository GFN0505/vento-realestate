# 0064 · Jobs are cron'd commands and in-process follow-ups over Postgres rows; no queue yet

- **Date:** 2026-12-23
- **Status:** accepted (owner, 23 Dec 2026: accepted as recommended). The [Finance spec](../specs/finance.md) (M7, approved by the owner on 23 Dec 2026) leaves the mechanism to the architect.

## Context
Vento Real Estate has no background-job system. Today's jobs are CLI commands run by the host's cron with `VENTO_CRON=1`: `sales sweep` every 15 minutes, `payments remind` hourly, and `approvals expire`, `files sweep` and `imports sweep` daily (RUNBOOK). Each one is idempotent, batched, logs counts only, and leaves nothing broken if it stops. Finance needs four more pieces of background work:
- Paystack payments verified and receipted within a minute.
- The catch-up after books start (0057): resumable and idempotent.
- The 06:00 Lagos settlement pull.
- Virtual accounts assigned in batches when a connection goes live.

The stack is Node 24 and Postgres 18 with one API process. Adding Redis or a worker service means something new to deploy, monitor and back up.

## Decision
- **The record is the queue.** Each kind of work is a status on its own domain row, not a generic job table:
  - `provider_events.status` (`received → verified | queued | failed`, with `attempts` and `next_attempt_at`);
  - `books_settings.catch_up_*` (started, posted up to, finished);
  - the settlement pull reads Paystack, so it keeps no queue state;
  - a connection's buyers without a virtual account.

  Workers claim rows with `FOR UPDATE SKIP LOCKED` in short transactions, so two runners never take the same row, and a rerun does nothing because every write is keyed (0056, provider event uniqueness).
- **In-process follow-ups after commit.** The webhook stores the event, answers 200, then verifies it in the same process with `setImmediate` (status, amount, currency, reference) and writes the receipts. The *Post opening balances* and *Connect Paystack* approvals start the catch-up and the virtual-account batches from their `afterCommit`. A batch takes the company's `pg_advisory_xact_lock` and commits on its own. In-process work is best-effort, and the cron command finishes whatever a crash or deploy cuts off.
- **New cron commands,** following the existing pattern (`finance` group in `platform/cli`):
  - `finance paystack-sweep` **every minute**: events still `received` after 30 seconds, failed ones whose retry time has passed (backoff), and unassigned virtual accounts.
  - `finance catch-up` every 15 minutes: resumes any unfinished catch-up.
  - `finance paystack-settlements` daily at **06:00 Lagos**.

  Each command is idempotent, batched, logs counts only, needs `--by` a super-admin by hand, checks `availabilityForOrganization` at run time (except webhook verification, which is never gated), and is documented in RUNBOOK with what happens if it stops.
- **Nothing else runs on a clock.** Bill, due and tax statuses are worked out on read with Lagos today.

## Consequences
- Nothing new to run: no dependency, no worker process, no Redis.
- "95% within a minute" rests on in-process verify. The per-minute sweep bounds the worst case to about 1.5 minutes after a crash.
- Several API instances are safe (SKIP LOCKED and advisory locks). Each instance can do in-process work for its own requests.
- Each new kind of job needs a status on its own row and a sweep. That is fine for a handful; a generic queue becomes worth it if we pass about ten kinds, need retries across many kinds, or need sub-minute scheduling. Moving to one needs a new record.
- Heavy documents (0037: statements, board packs) can use the same pattern when they need it.

## Alternatives considered
- **pg-boss or graphile-worker** (a Postgres-backed queue): proven, but a new dependency with its own schema and migrations, a polling worker inside the API or beside it, and job retention to tune. For four kinds of work whose state already lives on domain rows, it adds a second source of truth.
- **BullMQ on Redis:** new infrastructure to host, secure and back up.
- **`setInterval` timers in the API:** run on every instance, die with every deploy, and hide failures that cron and RUNBOOK make visible.
- **Verify inside the webhook before answering:** Paystack retries slow webhooks, and a slow verify would produce duplicate deliveries.
