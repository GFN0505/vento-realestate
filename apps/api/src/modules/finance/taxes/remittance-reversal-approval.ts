import {
  type ApprovalChange,
  type CreditNoteSnapshot,
  creditNoteRef,
  creditNoteSnapshot,
  creditNotesCancelledText,
  dueDateText,
  journalRef,
  moneyText,
  type NigerianState,
  periodLabel,
  REMITTANCE_RECORDER_EXCLUDED,
  remittanceAccountOffMessage,
  remittanceReversalScopeMessage,
  remittanceReversalTitle,
  remittanceReversedMessage,
  remittanceReversedNotice,
  whtAuthorityLabel,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { actorOf, type MemberContext, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import {
  type ApprovalPlugin,
  approvalMetadata,
  type ExecuteMeta,
  type ExecuteResult,
  type Released,
} from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { whtRemittanceReversals } from '@/db/schema'
import { type EmailMessage, withSafeHeaders } from '@/email/mailer'
import { whtCreditNoteCancelledEmail } from '@/email/templates/wht-credit-note-cancelled'
import { type RawAccount, rawAccountLabel } from '@/lib/collection-accounts'
import { notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  booksClosedError,
  closedFor,
  holdBooks,
  post,
  readBooks,
  unusableAccount,
} from '@/modules/ledger/seam'
import { companyStillInScope, endedBy, howItEnded, lastApprover } from '../bills/approve'
import { inCompanies } from '../bills/scope'
import { lagosTodayOf } from '../bills/void-approval'
import { CREDIT_NOTE_TARGET, REMITTANCE_REVERSE_ACTION, REMITTANCE_TARGET } from './approvals-keys'

// `finance.wht_remittance.reverse` (decision 0086, owner Q3; Finance slice 10 plan §5 "Reverse
// remittance"), as 0084's payment reversal: a wrong remittance is corrected only by a reversal
// someone else approves. Neither the asker (the engine) nor whoever recorded the remittance
// approves it. The waiting request holds nothing: the remittance stays live and its notes issued.
//
// The last approval runs in the approving transaction as the asker. Lock order, as the ask: the
// organization and the request (the engine's decide), the company's posting lock (shared) and
// books, then the remittance FOR UPDATE (append-only: the lock only serialises). Re-checked, each a
// StaleError the asker can act on: the remittance still live, the company in the asker's scope,
// today (Lagos, database clock) in an open month, and every account its entry names still usable
// (the mirror posts to them). Then the reversal row dated the Lagos day of the approval, the
// mirror of its entry, its credit notes' sending stopped, and the audit as the last approver with
// the asker beside. After commit, one short email per vendor whose note was emailed (read from the
// notes' `finance.wht_credit_note.emailed` audit events: Email again moves `email_status` back),
// or was being sent at that moment.

const stale = (note: string) => new StaleError(note, { note })
const naira = (v: string) => moneyText(v, 'NGN')
/** The request's vendors listed by name, then "and 180 more". */
const MAX_VENDORS_SHOWN = 20

export const remittanceReversePayload = z.strictObject({
  remittanceId: z.uuid(),
  reason: z.string().min(3).max(300),
})
export type RemittanceReversePayload = z.infer<typeof remittanceReversePayload>

export type RemittanceFacts = {
  id: string
  entityId: string
  periodMonth: string
  authority: 'nrs' | 'state'
  state: NigerianState | null
  authorityLabel: string
  paidOn: string
  reference: string
  amount: string
  paymentCount: number
  collectionAccountId: string
  recordedByUserId: string
  reversedOn: string | null
}

type Scope = { organizationId: string; member: Pick<MemberContext, 'entityIds' | 'projectIds'> }

/** No company limit: execute, released and excluded read the remittance in the organization. */
const inOrganization = (organizationId: string): Scope => ({
  organizationId,
  member: { entityIds: null, projectIds: null },
})

/**
 * The remittance in the viewer's companies (null outside them, and for a member limited to
 * projects: Taxes are company-level), with its reversal day when reversed.
 */
export async function remittanceFacts(
  tx: DbOrTx,
  ctx: Scope,
  remittanceId: string,
): Promise<RemittanceFacts | null> {
  if (ctx.member.projectIds !== null) return null
  const result = await tx.execute<{
    id: string
    entity_id: string
    period_month: string
    authority: 'nrs' | 'state'
    authority_state: NigerianState | null
    paid_on: string
    reference: string
    amount: string
    payment_count: number
    collection_account_id: string
    recorded_by_user_id: string
    reversed_on: string | null
  }>(sql`
    select r.id, r.entity_id, r.period_month::text, r.authority::text as authority,
      r.authority_state, r.paid_on::text, r.reference, r.amount::text, r.payment_count,
      r.collection_account_id, r.recorded_by_user_id, v.reversed_on::text
    from wht_remittances r
    left join wht_remittance_reversals v on v.organization_id = r.organization_id
      and v.remittance_id = r.id
    where r.organization_id = ${ctx.organizationId} and r.id = ${remittanceId}
      and ${inCompanies(ctx.member, sql`r.entity_id`)}`)
  const r = result.rows[0]
  if (!r) return null
  return {
    id: r.id,
    entityId: r.entity_id,
    periodMonth: r.period_month,
    authority: r.authority,
    state: r.authority_state,
    authorityLabel: whtAuthorityLabel(r.authority, r.authority_state),
    paidOn: r.paid_on,
    reference: r.reference,
    amount: r.amount,
    paymentCount: Number(r.payment_count),
    collectionAccountId: r.collection_account_id,
    recordedByUserId: r.recorded_by_user_id,
    reversedOn: r.reversed_on,
  }
}

/** The remittance's `paid` entry: its id, number and accounts. */
async function paidEntry(tx: DbOrTx, organizationId: string, remittanceId: string) {
  const result = await tx.execute<{ entry_id: string; number: number; accounts: string[] }>(sql`
    select j.id as entry_id, j.number,
      array(select distinct jl.account_id from journal_lines jl
        where jl.organization_id = j.organization_id and jl.entry_id = j.id) as accounts
    from posting_links l
    join journal_entries j on j.organization_id = l.organization_id and j.id = l.entry_id
    where l.organization_id = ${organizationId} and l.source_type::text = 'wht_remittance'
      and l.source_id = ${remittanceId} and l.event::text = 'paid' and l.outcome::text = 'posted'`)
  return result.rows[0] ?? null
}

/** The first account on the remittance's entry no longer usable in the company, if any. */
export async function remittanceAccountOff(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  remittanceId: string,
) {
  const entry = await paidEntry(tx, organizationId, remittanceId)
  return unusableAccount(tx, organizationId, entityId, entry?.accounts ?? [])
}

/** The remittance FOR UPDATE, after the company's posting lock and books (the ask's order). */
export async function lockedRemittance(tx: DbOrTx, org: string, r: RemittanceFacts) {
  await holdBooks(tx, org, r.entityId)
  await tx.execute(sql`
    select 1 from wht_remittances where organization_id = ${org} and id = ${r.id} for update`)
  return remittanceFacts(tx, inOrganization(org), r.id)
}

type NoteFacts = { first: number; last: number; count: number; emailed: number }

/** Its credit notes' numbers, and how many were emailed (audit events, not `email_status`). */
async function notesOf(tx: DbOrTx, org: string, remittanceId: string): Promise<NoteFacts> {
  const result = await tx.execute<NoteFacts>(sql`
    select coalesce(min(n.number), 0)::int as first, coalesce(max(n.number), 0)::int as last,
      count(*)::int as count,
      (count(*) filter (where exists (select 1 from audit_events a
        where a.organization_id = n.organization_id and a.target_type = ${CREDIT_NOTE_TARGET}
          and a.target_id = n.id and a.action = 'finance.wht_credit_note.emailed')))::int
        as emailed
    from wht_credit_notes n
    where n.organization_id = ${org} and n.remittance_id = ${remittanceId}`)
  return result.rows[0] ?? { first: 0, last: 0, count: 0, emailed: 0 }
}

const cancelledText = (n: NoteFacts) =>
  creditNotesCancelledText({
    first: creditNoteRef(n.first),
    last: creditNoteRef(n.last),
    count: n.count,
    emailed: n.emailed,
  })

export async function describeRemittanceReversal(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: RemittanceReversePayload,
) {
  const r = await remittanceFacts(tx, ctx, p.remittanceId)
  if (!r) throw notFound()
  const head = await tx.execute<RawAccount & { company: string }>(
    sql`
    select e.name as company, a.kind::text as kind, a.bank_name, a.account_name, a.account_number
    from entities e
    join collection_accounts a on a.organization_id = e.organization_id
      and a.id = ${r.collectionAccountId}
    where e.organization_id = ${ctx.organizationId} and e.id = ${r.entityId}`,
  )
  const h = head.rows[0]
  if (!h) throw notFound()
  const vendors = await tx.execute<{ name: string; amount: string; total: number }>(sql`
    select c.name, sum(i.amount)::text as amount, (count(*) over ())::int as total
    from wht_remittance_items i
    join contacts c on c.organization_id = i.organization_id and c.id = i.vendor_id
    where i.organization_id = ${ctx.organizationId} and i.remittance_id = ${r.id}
    group by c.id, c.name
    order by sum(i.amount) desc, c.name, c.id
    limit ${MAX_VENDORS_SHOWN}`)
  const entry = await paidEntry(tx, ctx.organizationId, r.id)
  const notes = await notesOf(tx, ctx.organizationId, r.id)
  const row = (field: string, after: string): ApprovalChange => ({ field, before: null, after })
  const changes: ApprovalChange[] = [
    row('Company', h.company),
    row('Period', `${periodLabel(r.periodMonth)} · ${r.authorityLabel}`),
    row('Paid on', dueDateText(r.paidOn)),
    row('From', `${rawAccountLabel(h)} · ref ${r.reference}`),
    row(
      'Amount',
      `${naira(r.amount)} for ${r.paymentCount} payment${r.paymentCount === 1 ? '' : 's'}`,
    ),
  ]
  for (const v of vendors.rows) changes.push(row(v.name, naira(v.amount)))
  const more = (vendors.rows[0]?.total ?? 0) - vendors.rows.length
  if (more > 0) changes.push(row('Vendors', `and ${more} more`))
  if (entry) {
    changes.push(
      row('Entry', `${journalRef(Number(entry.number))}, reversed on the day it's approved`),
    )
  }
  if (notes.count > 0) changes.push(row('Credit notes', cancelledText(notes)))
  changes.push(row(`WHT payable: ${r.authorityLabel}`, `${naira(r.amount)} goes back on`))
  return {
    entityId: r.entityId,
    summary: {
      title: remittanceReversalTitle(r.periodMonth, r.authorityLabel, r.paidOn),
      recordLabel: `${periodLabel(r.periodMonth)} · ${r.authorityLabel}`,
      recordLink: `/finance/taxes?entity=${r.entityId}&month=${r.periodMonth.slice(0, 7)}`,
      amount: { value: r.amount, currency: 'NGN' as const, ngnValue: r.amount },
      changes,
      actionLabel: `Reverse ${naira(r.amount)} remittance`,
    },
  }
}

type Told = { vendor_id: string; number: number; email: string | null; snapshot: unknown }

/**
 * Who hears the notes are cancelled, and every send stopped. The notes are locked first, so a
 * drain's mark in flight commits before they are read; then, in a statement of its own (so its
 * snapshot sees that mark and its `emailed` event), the told are the notes with an `emailed`
 * event, and the notes marked as being sent right now (`email_sending_at`, set just before the
 * mailer is called: the email may land after this commits, and is still recorded then). A note
 * only claimed or queued was never sent: it is stopped (`not_sent`) and its vendor isn't told.
 */
async function stopAndTell(tx: DbOrTx, org: string, remittanceId: string) {
  await tx.execute(sql`
    select 1 from wht_credit_notes
    where organization_id = ${org} and remittance_id = ${remittanceId}
    order by id
    for update`)
  const told = await tx.execute<Told>(sql`
    select n.vendor_id, n.number, nullif(trim(c.email), '') as email, n.snapshot
    from wht_credit_notes n
    join contacts c on c.organization_id = n.organization_id and c.id = n.vendor_id
    where n.organization_id = ${org} and n.remittance_id = ${remittanceId}
      and (n.email_sending_at is not null
        or exists (select 1 from audit_events a
          where a.organization_id = n.organization_id and a.target_type = ${CREDIT_NOTE_TARGET}
            and a.target_id = n.id and a.action = 'finance.wht_credit_note.emailed'))
    order by n.vendor_id, n.number`)
  const stopped = await tx.execute<{ id: string }>(sql`
    update wht_credit_notes set email_status = 'not_sent', email_next_at = null,
      email_sending_at = null, updated_at = now()
    where organization_id = ${org} and remittance_id = ${remittanceId}
      and email_status in ('queued', 'failed')
    returning id`)
  const untold = told.rows.filter((t) => !t.email)
  return {
    told: told.rows,
    stopped: stopped.rows.length,
    // A vendor whose email address was removed since: named in the audit, so they can be found.
    untoldVendorIds: [...new Set(untold.map((t) => t.vendor_id))],
    untoldNotes: untold.map((t) => creditNoteRef(t.number)),
  }
}

/** One cancellation per vendor told, from the company's name in its branding (0045). */
function cancellations(told: readonly Told[], cancelledOn: string): EmailMessage[] {
  const byVendor = new Map<string, { email: string; notes: CreditNoteSnapshot[] }>()
  for (const t of told) {
    const parsed = creditNoteSnapshot.safeParse(t.snapshot)
    if (!t.email || !parsed.success) continue
    const v = byVendor.get(t.vendor_id) ?? { email: t.email, notes: [] }
    v.notes.push(parsed.data)
    byVendor.set(t.vendor_id, v)
  }
  return [...byVendor.values()].map(({ email, notes }) => {
    const [s] = notes
    const replyTo = s?.brand.contact?.email
    return withSafeHeaders({
      to: email.toLowerCase(),
      ...whtCreditNoteCancelledEmail(notes, cancelledOn),
      tag: 'wht_credit_note_cancelled',
      ...(s && { fromName: s.company.name }),
      ...(s && replyTo && { replyTo: { name: s.company.name, email: replyTo } }),
    })
  })
}

/** Reverses the remittance and posts its mirror. See the steps above. */
export async function executeRemittanceReversal(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: RemittanceReversePayload,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  const org = ctx.organizationId
  // Read in the organization: the asker's companies are checked below, with words. Read again
  // under the remittance's lock: a reversal approved at the same moment wrote its row first.
  const seen = await remittanceFacts(tx, inOrganization(org), p.remittanceId)
  if (!seen) throw new StaleError('The remittance is gone')
  const r = await lockedRemittance(tx, org, seen)
  if (!r) throw new StaleError('The remittance is gone')
  if (r.reversedOn)
    throw stale(remittanceReversedMessage(r.periodMonth, r.authorityLabel, r.paidOn))
  const books = await readBooks(tx, org, r.entityId)
  const company = books?.companyName ?? 'this company'
  if (!(await companyStillInScope(tx, ctx, r.entityId))) {
    throw stale(remittanceReversalScopeMessage(company))
  }
  // The mirror is dated today in Lagos: a month locked since the ask refuses it in the lock's words.
  const today = await lagosTodayOf(tx)
  const closed = books ? closedFor(books, today) : null
  if (books && closed) throw stale(booksClosedError(books, closed, today).message)
  const off = await remittanceAccountOff(tx, org, r.entityId, r.id)
  if (off) throw stale(remittanceAccountOffMessage(`${off.code} ${off.name}`, company))
  const maker = actorOf(ctx)
  // The catalog refuses with no rule and with nobody else to approve, so this runs on approval.
  if (!meta.approvalRequestId) throw new Error('a remittance reversal runs only on approval')
  const approver = (await lastApprover(tx, org, meta.approvalRequestId)) ?? maker
  await tx.insert(whtRemittanceReversals).values({
    organizationId: org,
    entityId: r.entityId,
    remittanceId: r.id,
    reason: p.reason,
    reversedOn: today,
    approvalRequestId: meta.approvalRequestId,
    askedByUserId: maker.userId,
    reversedByUserId: approver.userId,
  })
  const posted = await post(
    tx,
    { organizationId: org, ...maker },
    { source: 'wht_remittance', id: r.id, event: 'reversed' },
  )
  if (posted.outcome !== 'posted') throw new Error(`a remittance reversal posted ${posted.outcome}`)
  const mirror = journalRef(posted.number)
  const original = await paidEntry(tx, org, r.id)
  const reverses = original ? journalRef(Number(original.number)) : 'its entry'
  const notes = await notesOf(tx, org, r.id)
  const stop = await stopAndTell(tx, org, r.id)
  const emails = cancellations(stop.told, today)
  const target = {
    type: REMITTANCE_TARGET,
    id: r.id,
    label: `${periodLabel(r.periodMonth)} · ${r.authorityLabel}`,
  }
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.wht_remittance.reversed',
    actor: approver,
    target,
    metadata: {
      entityId: r.entityId,
      period: r.periodMonth.slice(0, 7),
      authority: r.authority,
      state: r.state,
      paidOn: r.paidOn,
      reversedOn: today,
      reason: p.reason,
      amount: r.amount,
      count: r.paymentCount,
      entryId: posted.entryId,
      entry: mirror,
      reverses,
      maker,
      ...approvalMetadata(meta),
    },
  })
  if (notes.count > 0) {
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.wht_credit_note.cancelled',
      actor: approver,
      target,
      metadata: {
        entityId: r.entityId,
        remittanceId: r.id,
        count: notes.count,
        first: creditNoteRef(notes.first),
        last: creditNoteRef(notes.last),
        vendorsTold: emails.length,
        requeueStopped: stop.stopped,
        ...(stop.untoldVendorIds.length > 0 && {
          vendorsUntold: stop.untoldVendorIds.length,
          untoldVendorIds: stop.untoldVendorIds,
          untoldNotes: stop.untoldNotes,
        }),
        approvalRequestId: meta.approvalRequestId,
      },
    })
  }
  const notice = remittanceReversedNotice(
    r.periodMonth,
    r.authorityLabel,
    mirror,
    reverses,
    notes.count,
    stop.untoldVendorIds.length,
  )
  // The engine sends the emails after commit (never undoing the reversal); its own "… approved"
  // gives way to this notice (approvals/after-commit.ts).
  return { notice, emails, afterCommit: async () => ({ notice }) }
}

/** The request ended without reversing: nothing was touched; the remittance's history hears. */
export async function releasedRemittanceReversal(
  tx: DbOrTx,
  organizationId: string,
  p: RemittanceReversePayload,
  ended: Released,
): Promise<void> {
  const r = await remittanceFacts(tx, inOrganization(organizationId), p.remittanceId)
  const how = await howItEnded(tx, organizationId, ended.requestId)
  if (!r || !how) return
  await recordAudit(tx, {
    organizationId,
    action: 'finance.wht_remittance.reversal_ended',
    actor: endedBy(how),
    target: {
      type: REMITTANCE_TARGET,
      id: r.id,
      label: `${periodLabel(r.periodMonth)} · ${r.authorityLabel}`,
    },
    metadata: {
      entityId: r.entityId,
      amount: r.amount,
      approvalRequestId: ended.requestId,
      ended: how.status,
      ...(how.ended_reason && { endedReason: how.ended_reason }),
      ...(how.comment && { comment: how.comment }),
    },
  })
}

export const remittanceReversalPlugin: ApprovalPlugin<RemittanceReversePayload> = {
  key: REMITTANCE_REVERSE_ACTION,
  ownStaleNote: true,
  permission: { module: 'finance', action: 'edit' },
  payload: remittanceReversePayload,
  subject: (p) => ({ type: REMITTANCE_TARGET, id: p.remittanceId }),
  describe: describeRemittanceReversal,
  // The engine keeps the asker out; whoever recorded the remittance is kept out here (0086).
  async excluded(tx, ctx, p) {
    const r = await remittanceFacts(tx, inOrganization(ctx.organizationId), p.remittanceId)
    return r ? [{ userId: r.recordedByUserId, reason: REMITTANCE_RECORDER_EXCLUDED }] : []
  },
  execute: executeRemittanceReversal,
  released: releasedRemittanceReversal,
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== REMITTANCE_TARGET) return { applies: false, entityId: null }
    const r = await remittanceFacts(tx, ctx, subject.id)
    if (!r) throw notFound()
    return { applies: true, entityId: r.entityId }
  },
}
