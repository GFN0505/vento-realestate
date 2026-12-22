import { type EndKind, PROMISE_PAUSE_MAX_DAYS } from '@vento/shared'
import { and, asc, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { subscriptionEndings, subscriptions } from '@/db/schema'
import type { SeamCtx } from '@/modules/payments/seam'
import { activateReady } from './activation'
import { otherVerifierExists } from './kyc-verifiers'
import { salesRules } from './sales-settings.service'

// The Sales side of the Sales–payments seam (decision 0042, amended 9 Dec 2026): the only file in
// modules/sales that modules/payments may import. Inside every receipt, clearing and reversal
// transaction Payments calls `lockForMoney` BEFORE writing its rows (the subscription is the
// lock both sides meet on), then `onMoneyChanged` after, with `today` (Lagos).

/**
 * Locks these subscriptions in id order (the lock order's subscription step), whatever their
 * status, before Payments writes receipts or allocations against them. A KYC verify or a sweep
 * that reaches the same subscription waits here, so it reads the money after the receipt
 * commits, never half of it. Ids of another organization lock nothing.
 */
export async function lockForMoney(
  tx: DbOrTx,
  ctx: SeamCtx,
  subscriptionIds: readonly string[],
): Promise<void> {
  if (subscriptionIds.length === 0) return
  await tx
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        inArray(subscriptions.id, [...subscriptionIds]),
      ),
    )
    .orderBy(asc(subscriptions.id))
    .for('update')
}

/**
 * Money changed on these subscriptions: lock each (id order), read money and the buyer's KYC, and
 * move offered → active or active → completed. Never moves back (a reversal after activation
 * leaves it active; Sales warns "Deposit no longer covered").
 */
export async function onMoneyChanged(
  tx: DbOrTx,
  ctx: SeamCtx,
  subscriptionIds: readonly string[],
  today: string,
): Promise<{ activated: string[]; completed: string[] }> {
  return activateReady(tx, ctx, { subscriptionIds }, today)
}

/**
 * Whether an active member other than `excludeUserIds` could clear held cash in this company
 * (payments plan §2): the same people who could verify the buyer's KYC (Compliance edit with
 * Sales view, covering the company). Clearing by the recorder or the agent is allowed only when
 * this is false, and recorded "No one else could clear".
 */
export function otherClearerExists(
  db: DbOrTx,
  ctx: Pick<SeamCtx, 'organizationId'>,
  options: { excludeUserIds: readonly string[]; entityId: string },
): Promise<boolean> {
  return otherVerifierExists(db, ctx, {
    excludeUserIds: options.excludeUserIds,
    entityIds: [options.entityId],
  })
}

/**
 * The Sales setting for how far a rate may sit from the last one (percent, e.g. "5.00"). Payments
 * holds foreign cash whose typed rate is further than this from the sale's own rate.
 */
export async function fxTolerancePercent(
  db: DbOrTx,
  ctx: Pick<SeamCtx, 'organizationId'>,
): Promise<string> {
  return (await salesRules(db, ctx.organizationId)).fxTolerancePercent
}

/**
 * The sale's (the alias `s`) promise to pay (slice 7 plan §2, question 10): `promise_on` of its
 * newest call, of any outcome, while that date is `today` (Lagos) or later; null otherwise. Any
 * later call (Reached, No answer, Disputes) ends a promise, so a mistaken one is corrected by
 * logging another call. Newest is by id (uuidv7). Payments' reminder job skips a sale through
 * this date.
 */
export function promisedUntilSql(s: SQL, today: string): SQL<string | null> {
  return sql<string | null>`(select p.promise_on::text from (select c.promise_on
      from sales_calls c
      where c.organization_id = ${s}.organization_id and c.subscription_id = ${s}.id
      order by c.id desc limit 1) p
    where p.promise_on >= ${today}::date)`
}

/**
 * Until when the sale's (the alias `s`) promise pauses **automatic** reminders, while that is
 * `today` (Lagos) or later; null otherwise. The newest call decides (`promisedUntilSql`), with a
 * cap (owner, 15 Dec 2026): a run of promises pauses for at most 30 days from its first promise,
 * so a buyer can't be kept off reminders by promising again and again. The run is the promises
 * logged since the latest call of another outcome or the latest payment that counts (a receipt
 * not reversed), whichever came later: a payment in between starts a new run. Manual reminders
 * are never paused.
 */
export function reminderPauseUntilSql(s: SQL, today: string): SQL<string | null> {
  const sale = (a: string) =>
    sql`${sql.raw(a)}.organization_id = ${s}.organization_id and ${sql.raw(a)}.subscription_id = ${s}.id`
  return sql<string | null>`(select p.until::text from (
      select least(n.promise_on,
          (coalesce((select min(c2.created_at) from sales_calls c2
              where ${sale('c2')} and c2.outcome = 'promised_to_pay'
                and c2.created_at > coalesce(greatest(
                  (select max(c3.created_at) from sales_calls c3
                    where ${sale('c3')} and c3.outcome <> 'promised_to_pay'),
                  (select max(rc.created_at) from receipts rc
                    where ${sale('rc')} and rc.status <> 'reversed')),
                  '-infinity'::timestamptz)),
            n.created_at) at time zone 'Africa/Lagos')::date + ${PROMISE_PAUSE_MAX_DAYS}::int)
        as until
      from (select c.promise_on, c.created_at from sales_calls c
          where c.organization_id = ${s}.organization_id and c.subscription_id = ${s}.id
          order by c.id desc limit 1) n
      where n.promise_on is not null) p
    where p.until >= ${today}::date)`
}

/**
 * How a sale ended, or null while it hasn't (Sales slice 7): Payments refuses a receipt reversal
 * on an ended sale with these words, since the refund was worked out from its receipts.
 */
export async function endingOf(
  db: DbOrTx,
  ctx: Pick<SeamCtx, 'organizationId'>,
  subscriptionId: string,
): Promise<{ kind: EndKind; endedOn: string } | null> {
  const [row] = await db
    .select({ kind: subscriptionEndings.kind, endedOn: subscriptionEndings.endedOn })
    .from(subscriptionEndings)
    .where(
      and(
        eq(subscriptionEndings.organizationId, ctx.organizationId),
        eq(subscriptionEndings.subscriptionId, subscriptionId),
      ),
    )
  return row ?? null
}
