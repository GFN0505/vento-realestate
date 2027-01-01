import {
  type Currency,
  MAX_NOTICES_PER_HOUR,
  MAX_WAITING_IN_ALL,
  MAX_WAITING_NOTICES,
  moneyText,
  NOTICE_STALE_DAYS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { isUniqueViolation } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { type ReviewObject, recordReviewFiles } from '@/modules/files/files.records'
import { NOTICE_TARGET } from './receipt-notice'

// "I've sent it" (three ways to get paid, plan §3 rules 5–6, §4): the buyer's notice, from the
// public payment page. One short transaction under the sale's notice lock, so the caps and "one
// email to Finance per sale a day" can't be raced: the same amount and day on the sale returns
// the waiting notice; different amounts are separate notices (buyers split transfers to fit a
// bank's daily limit). The caps (security review S2, S3): 5 waiting made in the last 3 days, 20
// waiting in all, and 10 made an hour per link, counted here as well as in the page's limiter
// (which another API instance doesn't share). It never confirms money, and never touches a
// receipt or the ledger. B3b: the buyer's bank receipt, already put under `review/`, is recorded
// with a new notice, or added to the waiting one by the same press again (a notice keeps its
// first file). `fileKept: false` tells the caller to delete the object it put.

/** Who the audit names: nobody signed in pressed it. */
export const BUYER_ON_PAGE = { userId: null, name: 'Buyer, on the payment page' } as const

export type NoticeLink = {
  organizationId: string
  entityId: string
  subscriptionId: string
  linkId: string
  currency: Currency
}

export type Said = { amount: string; sentOn: string; bankReference: string | null }

/** The bank details the buyer saw, whether the page's differ now, and their masked network. */
export type Seen = { shownAccountsId: string; shownChanged: boolean; sentFrom: string | null }

export type Told =
  | { kind: 'made'; noticeId: string; emailFinance: boolean; fileKept: boolean }
  | { kind: 'same'; noticeId: string; fileKept: boolean }
  | { kind: 'too_many' }
  | { kind: 'too_often' }

export async function tellTransferSent(
  db: DbOrTx,
  link: NoticeLink,
  seen: Seen,
  said: Said,
  today: string,
  file: ReviewObject | null = null,
): Promise<Told> {
  try {
    return await db.transaction((tx) => tell(tx, link, seen, said, today, file))
  } catch (error) {
    // Only a path that skipped the lock can get here; the notice it raced with is the answer.
    if (!isUniqueViolation(error, 'transfer_notices_waiting_unique')) throw error
    const same = await waitingSame(db, link, said)
    if (!same) throw error
    return { kind: 'same', noticeId: same, fileKept: false }
  }
}

/** Thrown inside the savepoint to undo the file row when the notice no longer takes one. */
class NoFileSlot extends Error {}

/**
 * The same press again with a file: added when the waiting notice has none (it keeps its first).
 * Security review S-L4: the notice changes only by a conditional update (waiting, no file yet),
 * in a savepoint with the file's row, so a notice closed or given a file meanwhile keeps the
 * first and the new row goes with the savepoint.
 */
async function addFile(
  tx: DbOrTx,
  link: NoticeLink,
  noticeId: string,
  file: ReviewObject | null,
): Promise<boolean> {
  if (!file) return false
  const org = link.organizationId
  try {
    await tx.transaction(async (sp) => {
      await recordReviewFiles(sp, org, [file], 'transfer_proof')
      const set = await sp.execute<{ amount: string }>(sql`update transfer_notices
        set file_id = ${file.id}, updated_at = now()
        where organization_id = ${org} and id = ${noticeId} and status = 'waiting'
          and file_id is null
        returning amount::text as amount`)
      const notice = set.rows[0]
      if (!notice) throw new NoFileSlot()
      await recordAudit(sp, {
        organizationId: org,
        action: 'finance.transfer_notice.proof_added',
        actor: BUYER_ON_PAGE,
        target: {
          type: NOTICE_TARGET,
          id: noticeId,
          label: moneyText(notice.amount, link.currency),
        },
        metadata: { entityId: link.entityId, subscriptionId: link.subscriptionId, fileId: file.id },
      })
    })
    return true
  } catch (error) {
    if (error instanceof NoFileSlot) return false
    throw error
  }
}

/**
 * Before the page writes the buyer's file (security review S-L2): would this press keep it? Not
 * when the same amount and day already has a file, or the sale's caps are full. A cheap read;
 * tell() decides again under the lock, so a stale answer only costs a discarded object.
 */
export async function wouldKeepFile(db: DbOrTx, link: NoticeLink, said: Said): Promise<boolean> {
  const r = await db.execute<{ has_file: boolean | null; full: boolean }>(sql`
    select (select file_id is not null from transfer_notices
        where organization_id = ${link.organizationId} and subscription_id = ${link.subscriptionId}
          and status = 'waiting' and amount = ${said.amount}::numeric
          and sent_on = ${said.sentOn}::date) as has_file,
      (select count(*) filter (where created_at >= ${freshSince}) >= ${MAX_WAITING_NOTICES}
          or count(*) >= ${MAX_WAITING_IN_ALL}
        from transfer_notices
        where organization_id = ${link.organizationId} and subscription_id = ${link.subscriptionId}
          and status = 'waiting') as full`)
  const row = r.rows[0]
  if (!row || row.has_file === true) return false
  // An existing notice without a file takes one whatever the caps say.
  return row.has_file === false || !row.full
}

async function waitingSame(db: DbOrTx, link: NoticeLink, said: Said): Promise<string | null> {
  const r = await db.execute<{ id: string }>(sql`select id from transfer_notices
    where organization_id = ${link.organizationId} and subscription_id = ${link.subscriptionId}
      and status = 'waiting' and amount = ${said.amount}::numeric and sent_on = ${said.sentOn}::date`)
  return r.rows[0]?.id ?? null
}

type Counts = { waiting: number; fresh: number; hour: number; today: number }

/** Notices made since this are fresh: they count towards the cap and hold reminders back. */
export const freshSince = sql`now() - make_interval(days => ${NOTICE_STALE_DAYS})`

async function tell(
  tx: DbOrTx,
  link: NoticeLink,
  seen: Seen,
  said: Said,
  today: string,
  file: ReviewObject | null,
): Promise<Told> {
  const org = link.organizationId
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`transfer-notice:${org}:${link.subscriptionId}`}::text, 0))`,
  )
  const same = await waitingSame(tx, link, said)
  if (same) return { kind: 'same', noticeId: same, fileKept: await addFile(tx, link, same, file) }
  const counts = await tx.execute<Counts>(sql`
    select count(*) filter (where status = 'waiting')::int as waiting,
      count(*) filter (where status = 'waiting' and created_at >= ${freshSince})::int as fresh,
      count(*) filter (where link_id = ${link.linkId}
        and created_at >= now() - interval '1 hour')::int as hour,
      count(*) filter (where (created_at at time zone 'Africa/Lagos')::date = ${today}::date)::int as today
    from transfer_notices
    where organization_id = ${org} and subscription_id = ${link.subscriptionId}`)
  const n = counts.rows[0] ?? { waiting: 0, fresh: 0, hour: 0, today: 0 }
  if (n.hour >= MAX_NOTICES_PER_HOUR) return { kind: 'too_often' }
  if (n.fresh >= MAX_WAITING_NOTICES || n.waiting >= MAX_WAITING_IN_ALL) return { kind: 'too_many' }
  if (file) await recordReviewFiles(tx, org, [file], 'transfer_proof')
  const made = await tx.execute<{ id: string }>(sql`
    insert into transfer_notices (organization_id, entity_id, subscription_id, link_id,
      shown_accounts_id, shown_changed, sent_from, amount, currency, sent_on, bank_reference,
      file_id)
    values (${org}, ${link.entityId}, ${link.subscriptionId}, ${link.linkId},
      ${seen.shownAccountsId}, ${seen.shownChanged}, ${seen.sentFrom}, ${said.amount}::numeric,
      ${link.currency}, ${said.sentOn}::date, ${said.bankReference}, ${file?.id ?? null})
    returning id`)
  const id = made.rows[0]?.id
  if (!id) throw new Error('transfer notice insert returned nothing')
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.transfer_notice.sent',
    actor: BUYER_ON_PAGE,
    target: { type: NOTICE_TARGET, id, label: moneyText(said.amount, link.currency) },
    after: { status: 'waiting' },
    // Ids, the amount and the day only: never the bank reference the buyer typed.
    metadata: {
      entityId: link.entityId,
      subscriptionId: link.subscriptionId,
      amount: said.amount,
      currency: link.currency,
      sentOn: said.sentOn,
      withReference: said.bankReference !== null,
      shownChanged: seen.shownChanged,
      // Security review S-L6: which file, so the trail follows it to its deletion.
      fileId: file?.id ?? null,
    },
  })
  // At most one email to Finance per sale a Lagos day (plan §4).
  return { kind: 'made', noticeId: id, emailFinance: n.today === 0, fileKept: file !== null }
}

/** The waiting notices on a sale, oldest first: "You told us about ₦… on 30 Dec 2026." */
export async function waitingNotices(
  db: DbOrTx,
  link: Pick<NoticeLink, 'organizationId' | 'subscriptionId'>,
): Promise<{ amount: string; sentOn: string; hasFile: boolean }[]> {
  const r = await db.execute<{ amount: string; sent_on: string; has_file: boolean }>(sql`
    select amount::text as amount, sent_on::text as sent_on, file_id is not null as has_file
    from transfer_notices
    where organization_id = ${link.organizationId} and subscription_id = ${link.subscriptionId}
      and status = 'waiting'
    order by created_at, id`)
  return r.rows.map((x) => ({ amount: x.amount, sentOn: x.sent_on, hasFile: x.has_file }))
}
