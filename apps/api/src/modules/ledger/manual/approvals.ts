import {
  type ApprovalChange,
  type Currency,
  Decimal,
  dueDateText,
  FX_RATE_SOURCE_LABELS,
  JOURNAL_DRAFTER_EXCLUDED,
  JOURNAL_EDITOR_EXCLUDED,
  JOURNAL_SENDER_EXCLUDED,
  moneyText,
  moreLinesText,
  postJournalTitle,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { MemberContext, ServiceContext } from '@/access/context'
import type { ApprovalPlugin, Released } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import type { ApprovalExclusion } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { executePost, releaseDraft } from './execute'

// `finance.journal.post` (Finance slice 5 plan §5 "The plug-in", §6; decision 0074): one action
// for posting a manual journal and for reversing one, told apart by the payload's `kind`, so one
// rule (Finance or Owner by default; refused with no rule and with nobody else to approve)
// governs both. Each kind has its subject (one pending request per draft, and per entry), what
// approvers see, who can't approve, and its execute. This PR ships `post`; the reverse kind
// (subject: the entry) adds its member to the union and a case to each switch below.

export const JOURNAL_ACTION = 'finance.journal.post' as const
export const DRAFT_TARGET = 'journal_draft'

export const postPayload = z.strictObject({
  kind: z.literal('post'),
  draftId: z.uuid(),
  version: z.number().int(),
})
export type PostPayload = z.infer<typeof postPayload>

export const journalPayload = z.discriminatedUnion('kind', [postPayload])
export type JournalPayload = z.infer<typeof journalPayload>

/** How many lines approvers see one by one; the rest are counted. */
const LINES_SHOWN = 20

type DraftForApproval = {
  id: string
  entity_id: string
  company_name: string
  status: string
  entry_on: string
  description: string
  reason: string | null
  total_debits: string
  created_by_user_id: string
  sent_by_user_id: string | null
  editor_user_ids: string[]
}

/** `d.entity_id` within the member's companies (entityScope, for raw SQL on `d`). */
export function inScope(member: Pick<MemberContext, 'entityIds'>): SQL {
  if (member.entityIds === null) return sql`true`
  if (member.entityIds.length === 0) return sql`false`
  return sql`d.entity_id in (${sql.join(
    member.entityIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`
}

/** The draft in the caller's companies; null outside them or the organization. */
export async function draftForApproval(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  draftId: string,
): Promise<DraftForApproval | null> {
  const result = await tx.execute<DraftForApproval>(sql`
    select d.id, d.entity_id, e.name as company_name, d.status::text as status,
      d.entry_on::text as entry_on, d.description, d.reason, d.total_debits::text,
      d.created_by_user_id, d.sent_by_user_id, d.editor_user_ids::text[] as editor_user_ids
    from journal_drafts d
    join entities e on e.organization_id = d.organization_id and e.id = d.entity_id
    where d.organization_id = ${ctx.organizationId} and d.id = ${draftId}
      and ${inScope(ctx.member)}
  `)
  return result.rows[0] ?? null
}

type DescribedLine = {
  code: string
  account_name: string
  debit: string
  credit: string
  currency: Currency
  currency_amount: string
  fx_rate: string | null
  fx_rate_source: keyof typeof FX_RATE_SOURCE_LABELS | null
  fx_rate_date: string | null
  project_name: string | null
  other_company: string | null
  memo: string | null
}

async function describedLines(tx: DbOrTx, organizationId: string, draftId: string) {
  const result = await tx.execute<DescribedLine>(sql`
    select a.code, a.name as account_name, l.debit::text, l.credit::text, l.currency,
      l.currency_amount::text, l.fx_rate::text, l.fx_rate_source, l.fx_rate_date::text,
      p.name as project_name, oe.name as other_company, l.memo
    from journal_draft_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    left join projects p on p.organization_id = l.organization_id and p.id = l.project_id
    left join entities oe on oe.organization_id = l.organization_id
      and oe.id = l.counterparty_entity_id
    where l.organization_id = ${organizationId} and l.draft_id = ${draftId}
    order by l.position
  `)
  return result.rows
}

/** "₦1,960.00", "₦1,960.2525": the rate as typed, never fewer than two places. */
export function rateText(rate: string): string {
  const d = new Decimal(rate)
  const places = Math.max(2, d.decimalPlaces())
  const [whole = '0', minor = ''] = d.toFixed(places).split('.')
  return `₦${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${minor}`
}

/**
 * "Dr 1240 Prepayments" → "₦1,250,000.00 · Project Victoria Gardens Phase 1 · Site insurance";
 * a foreign line "£12,600.00 at ₦1,960.00 · CBN · 13 Dec 2026 · ₦24,696,000.00".
 */
export function lineChange(l: DescribedLine): ApprovalChange {
  const debit = new Decimal(l.debit).gt(0)
  const ngn = moneyText(debit ? l.debit : l.credit, 'NGN')
  const parts: string[] = []
  if (l.currency !== 'NGN' && l.fx_rate && l.fx_rate_source && l.fx_rate_date) {
    const amount = moneyText(new Decimal(l.currency_amount).abs(), l.currency)
    parts.push(`${amount} at ${rateText(l.fx_rate)}`, FX_RATE_SOURCE_LABELS[l.fx_rate_source])
    parts.push(dueDateText(l.fx_rate_date), ngn)
  } else {
    parts.push(ngn)
  }
  if (l.project_name) parts.push(`Project ${l.project_name}`)
  if (l.other_company) parts.push(`Other company ${l.other_company}`)
  if (l.memo) parts.push(l.memo)
  return {
    field: `${debit ? 'Dr' : 'Cr'} ${l.code} ${l.account_name}`,
    before: null,
    after: parts.join(' · '),
  }
}

/** "Yes", or "No · ₦0.01 more in debits" (send refuses that; it shows a request gone stale). */
function balancedText(lines: readonly DescribedLine[]): string {
  const net = lines.reduce((t, l) => t.plus(l.debit).minus(l.credit), new Decimal(0))
  if (net.isZero()) return 'Yes'
  return `No · ${moneyText(net.abs(), 'NGN')} more in ${net.gt(0) ? 'debits' : 'credits'}`
}

async function describePost(tx: DbOrTx, ctx: ServiceContext, p: PostPayload) {
  const d = await draftForApproval(tx, ctx, p.draftId)
  if (!d) throw notFound()
  const lines = await describedLines(tx, ctx.organizationId, d.id)
  const changes: ApprovalChange[] = [
    { field: 'Company', before: null, after: d.company_name },
    { field: 'Date', before: null, after: dueDateText(d.entry_on) },
    { field: 'Description', before: null, after: d.description },
    ...lines.slice(0, LINES_SHOWN).map(lineChange),
  ]
  if (lines.length > LINES_SHOWN) {
    changes.push({ field: 'Lines', before: null, after: moreLinesText(lines.length - LINES_SHOWN) })
  }
  changes.push({ field: 'Balanced', before: null, after: balancedText(lines) })
  if (d.reason) changes.push({ field: 'Reason', before: null, after: d.reason })
  const total = new Decimal(d.total_debits).toFixed(2)
  return {
    entityId: d.entity_id,
    summary: {
      title: postJournalTitle(d.description),
      recordLabel: d.company_name,
      recordLink: `/finance/accounting/journals?entity=${d.entity_id}&journal=${d.id}`,
      amount: { value: total, currency: 'NGN' as const, ngnValue: total },
      changes,
      actionLabel: 'Approve journal',
    },
  }
}

/**
 * Whoever drafted the journal, whoever sent it, and anyone else who saved it on the way (decision
 * 0074, owner Q8: nobody approves a journal they wrote), each with their own reason.
 */
async function excludedFromPost(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: PostPayload,
): Promise<ApprovalExclusion[]> {
  const d = await draftForApproval(tx, ctx, p.draftId)
  if (!d) return []
  const out: ApprovalExclusion[] = [
    { userId: d.created_by_user_id, reason: JOURNAL_DRAFTER_EXCLUDED },
  ]
  if (d.sent_by_user_id && d.sent_by_user_id !== d.created_by_user_id) {
    out.push({ userId: d.sent_by_user_id, reason: JOURNAL_SENDER_EXCLUDED })
  }
  const named = new Set(out.map((e) => e.userId))
  for (const userId of d.editor_user_ids) {
    if (named.has(userId)) continue
    named.add(userId)
    out.push({ userId, reason: JOURNAL_EDITOR_EXCLUDED })
  }
  return out
}

export const journalPlugin: ApprovalPlugin<JournalPayload> = {
  key: JOURNAL_ACTION,
  ownStaleNote: true,
  permission: { module: 'accounting', action: 'create' },
  payload: journalPayload,
  subject(p) {
    switch (p.kind) {
      case 'post':
        return { type: DRAFT_TARGET, id: p.draftId }
    }
  },
  describe(tx, ctx, p) {
    switch (p.kind) {
      case 'post':
        return describePost(tx, ctx, p)
    }
  },
  excluded(tx, ctx, p) {
    switch (p.kind) {
      case 'post':
        return excludedFromPost(tx, ctx, p)
    }
  },
  execute(tx, ctx, p, meta) {
    switch (p.kind) {
      case 'post':
        return executePost(tx, ctx, p, meta)
    }
  },
  async released(tx, organizationId, p, ended: Released) {
    switch (p.kind) {
      case 'post':
        return releaseDraft(tx, organizationId, p, ended)
    }
  },
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== DRAFT_TARGET) return { applies: false, entityId: null }
    const d = await draftForApproval(tx, ctx, subject.id)
    if (!d) throw notFound()
    return { applies: true, entityId: d.entity_id }
  },
}
