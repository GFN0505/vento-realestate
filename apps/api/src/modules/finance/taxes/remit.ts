import {
  BILL_DATE_IN_FUTURE_MESSAGE,
  creditNoteRef,
  Decimal,
  monthStart,
  type NigerianState,
  nothingToRemitMessage,
  payAccountUnavailableMessage,
  periodLabel,
  REMIT_KEY_REUSED_MESSAGE,
  type RemitOutput,
  remitBeforePeriodMessage,
  remitBooksNotStartedMessage,
  type remitInput,
  remitStaleMessage,
  remittedNotice,
  whtAuthorityLabel,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { whtRemittanceItems, whtRemittances } from '@/db/schema'
import { badRequest, conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  booksClosedError,
  type Company,
  closedFor,
  holdBooks,
  post,
  readBooks,
} from '@/modules/ledger/seam'
import { lockOrganization } from '@/modules/organization/organization.service'
import { REMITTANCE_TARGET } from './approvals-keys'
import { issueCreditNotes } from './credit-notes'
import { candidatesOf, reversalWaitingOn, totalOf, waitingRefusal } from './remit-read'
import { type PeriodKey, taxCompany } from './scope'

// Record remittance (Finance slice 10 plan §2 rules 1–10, §5 "Record remittance"; decision 0085):
// what the company paid the NRS or a state IRS for a month, covering every live payment of the
// period with WHT left and paid on or before the day, as they stand now. The amount is theirs,
// never typed. One transaction: the remittance, its items, a credit note per item, the entry and
// the audit. No approval: it records what the bank already paid (spec Q8).
//
// Lock order, as bills.pay and the payment reversal: the organization (so no payment, reversal or
// other remittance changes the set until this commits) → the candidates' pending reversal
// requests FOR UPDATE (an approval landing now waits) → the company's posting lock (shared) and
// the books FOR SHARE → the account FOR KEY SHARE → each covered payment FOR NO KEY UPDATE (0115's
// item guard) → the company's credit note counter → `post`. Then 0115 checks it all at commit.

type Input = z.output<typeof remitInput>

const labelOf = (key: Pick<PeriodKey, 'month' | 'authority' | 'state'>) =>
  `${periodLabel(monthStart(key.month))} · ${whtAuthorityLabel(key.authority, key.state)}`

/** The toast, from what was stored: the same words for a repeat of the key. */
async function noticeFor(tx: DbOrTx, org: string, remittanceId: string): Promise<RemitOutput> {
  const result = await tx.execute<{
    period_month: string
    authority: 'nrs' | 'state'
    authority_state: NigerianState | null
    amount: string
    notes: number
  }>(sql`
    select r.period_month::text, r.authority::text as authority, r.authority_state,
      r.amount::text,
      (select count(*)::int from wht_credit_notes n
        where n.organization_id = r.organization_id and n.remittance_id = r.id) as notes
    from wht_remittances r where r.organization_id = ${org} and r.id = ${remittanceId}`)
  const r = result.rows[0]
  if (!r) throw new Error('taxes: the remittance was not written')
  return {
    remittanceId,
    notice: remittedNotice(r.period_month, r.authority, r.authority_state, r.amount, r.notes),
    creditNotes: r.notes,
  }
}

/** The same key again: the remittance it recorded, or `request_key_reused` for anything else. */
async function repeatOf(tx: DbOrTx, org: string, input: Input) {
  const [r] = await tx
    .select()
    .from(whtRemittances)
    .where(
      and(eq(whtRemittances.organizationId, org), eq(whtRemittances.requestKey, input.requestKey)),
    )
  if (!r) return null
  const same =
    r.entityId === input.entityId &&
    r.periodMonth === monthStart(input.month) &&
    r.authority === input.authority &&
    r.authorityState === input.state &&
    r.paidOn === input.paidOn &&
    r.collectionAccountId === input.collectionAccountId
  if (!same) throw conflict('request_key_reused', REMIT_KEY_REUSED_MESSAGE)
  return noticeFor(tx, org, r.id)
}

/** Rule 3's days, before any lock: not after today, not before the period. */
function checkDay(input: Input, today: string) {
  if (input.paidOn > today) {
    throw badRequest('date_in_future', BILL_DATE_IN_FUTURE_MESSAGE, { field: 'date' })
  }
  const from = monthStart(input.month)
  if (input.paidOn < from) {
    throw badRequest('before_period', remitBeforePeriodMessage(from), { field: 'date' })
  }
}

/**
 * An NGN bank account of the company, live, FOR KEY SHARE; `account_unavailable` else (rule 4).
 * Never a gateway (slice 11; 0119's `wht_remittances_from_bank` too).
 */
async function holdAccount(tx: DbOrTx, org: string, company: Company, id: string) {
  const result = await tx.execute<{ id: string }>(sql`
    select id from collection_accounts
    where organization_id = ${org} and id = ${id} and entity_id = ${company.id}
      and currency = 'NGN' and kind = 'bank' and archived_at is null
    for key share`)
  if (!result.rows[0]) {
    throw conflict('account_unavailable', payAccountUnavailableMessage(company.name))
  }
}

/** Rule 3's books, under their lock: started, and the day open. */
async function checkBooks(tx: DbOrTx, org: string, company: Company, paidOn: string) {
  await holdBooks(tx, org, company.id)
  const books = await readBooks(tx, org, company.id)
  if (!books?.startedAt) {
    throw conflict('books_not_started', remitBooksNotStartedMessage(company.name))
  }
  const closed = closedFor(books, paidOn)
  if (closed) throw booksClosedError(books, closed, paidOn)
}

/** `taxes.remit`. See the contract for its refusals. */
export async function recordRemittance(
  ctx: ServiceContext,
  input: Input,
  today: string,
): Promise<RemitOutput> {
  const org = ctx.organizationId
  const key: PeriodKey = input
  return ctx.db.transaction(async (tx) => {
    // Scope first: a replayed key never answers a member who can't see the company.
    const company = await taxCompany(tx, ctx, input.entityId, { write: true })
    const again = await repeatOf(tx, org, input)
    if (again) return again
    checkDay(input, today)
    await lockOrganization(tx, org)
    // The same key sent twice at once: the second waited on the organization for the first.
    const raced = await repeatOf(tx, org, input)
    if (raced) return raced
    const covered = await candidatesOf(tx, org, key, input.paidOn)
    const waiting = await reversalWaitingOn(tx, org, covered, true)
    await checkBooks(tx, org, company, input.paidOn)
    await holdAccount(tx, org, company, input.collectionAccountId)
    const label = whtAuthorityLabel(key.authority, key.state)
    const from = monthStart(key.month)
    if (waiting) {
      const r = waitingRefusal(waiting, key)
      throw conflict('reversal_waiting', r.message, { requestId: r.requestId })
    }
    if (covered.length === 0) {
      throw conflict('nothing_to_remit', nothingToRemitMessage(label, from, input.paidOn))
    }
    const total = totalOf(covered)
    if (
      !new Decimal(total.amount).eq(input.expectedAmount) ||
      total.count !== input.expectedCount
    ) {
      throw conflict('stale', remitStaleMessage(from, label, total.amount, total.count))
    }
    const [made] = await tx
      .insert(whtRemittances)
      .values({
        organizationId: org,
        entityId: company.id,
        authority: key.authority,
        authorityState: key.state,
        periodMonth: from,
        paidOn: input.paidOn,
        collectionAccountId: input.collectionAccountId,
        amount: total.amount,
        paymentCount: total.count,
        reference: input.reference,
        note: input.note || null,
        requestKey: input.requestKey,
        recordedByUserId: ctx.user.id,
      })
      .returning({ id: whtRemittances.id })
    if (!made) throw new Error('taxes: the remittance was not written')
    for (let i = 0; i < covered.length; i += 1000) {
      await tx.insert(whtRemittanceItems).values(
        covered.slice(i, i + 1000).map((c) => ({
          organizationId: org,
          entityId: company.id,
          remittanceId: made.id,
          paymentId: c.id,
          vendorId: c.vendorId,
          amount: c.wht,
        })),
      )
    }
    const issued = await issueCreditNotes(
      tx,
      org,
      {
        id: made.id,
        entityId: company.id,
        authority: key.authority,
        state: key.state,
        periodMonth: from,
        paidOn: input.paidOn,
        reference: input.reference,
        preparedBy: ctx.user.name,
      },
      covered,
    )
    const posted = await post(
      tx,
      { organizationId: org, ...actorOf(ctx) },
      { source: 'wht_remittance', id: made.id, event: 'paid' },
    )
    if (posted.outcome !== 'posted') throw new Error(`a WHT remittance posted ${posted.outcome}`)
    const target = { type: REMITTANCE_TARGET, id: made.id, label: labelOf(key) }
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.wht.remitted',
      actor: actorOf(ctx),
      target,
      metadata: {
        entityId: company.id,
        period: key.month,
        authority: key.authority,
        state: key.state,
        paidOn: input.paidOn,
        amount: total.amount,
        count: total.count,
        collectionAccountId: input.collectionAccountId,
        reference: input.reference,
        entryId: posted.entryId,
      },
    })
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.wht_credit_note.issued',
      actor: actorOf(ctx),
      target,
      metadata: {
        entityId: company.id,
        remittanceId: made.id,
        count: issued.count,
        first: creditNoteRef(issued.first),
        last: creditNoteRef(issued.last),
      },
    })
    return noticeFor(tx, org, made.id)
  })
}
