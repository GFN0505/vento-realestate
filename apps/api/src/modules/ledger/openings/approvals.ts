import {
  type ApprovalChange,
  Decimal,
  dueDateText,
  moneyText,
  WORKED_OUT_KINDS,
  type WorkedOutKind,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import type { ApprovalPlugin } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { entities, openingBalanceLines, openingBalances } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { executeOpenings, releaseOpenings } from './start'
import { type WorkedOutLine, workedOutLines } from './worked-out'

// `finance.opening_balances.post` (Finance slice 3 plan §5 "The plug-in", §7): Owner by default,
// refused with no rule, a sole owner may approve their own. What approvers see (`describe`) and
// who can't approve (`excluded`) come from the round as sent; send.ts raises the request;
// `execute` posts, covers and starts (start.ts); `released` hands the round back as a draft.

export const OPENINGS_ACTION = 'finance.opening_balances.post' as const
export const OPENINGS_TARGET = 'opening_balance'

export const openingsPayload = z.strictObject({ openingId: z.uuid(), version: z.number().int() })
export type OpeningsPayload = z.infer<typeof openingsPayload>

export const SENDER_EXCLUDED = 'You sent these opening balances, so someone else approves them.'

const WORKED_OUT_WORDS: Readonly<
  Record<WorkedOutKind, { label: string; one: string; many: string }>
> = {
  buyer_money_held: { label: 'Buyer money held', one: 'sale', many: 'sales' },
  buyer_charges_held: { label: 'Buyer charges held', one: 'sale', many: 'sales' },
  refunds_payable: { label: 'Refunds payable', one: 'refund', many: 'refunds' },
  goods_not_billed: { label: 'Goods received not billed', one: 'delivery', many: 'deliveries' },
}

type Round = {
  id: string
  entityId: string
  companyName: string
  round: number
  status: 'draft' | 'sent' | 'posted'
  startOn: string | null
  totalDebits: string | null
  countedGrnIds: string[]
  sentByUserId: string | null
}

/** The round, in the caller's companies; null outside them or the organization. */
export async function roundForApproval(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  openingId: string,
): Promise<Round | null> {
  const [row] = await tx
    .select({
      id: openingBalances.id,
      entityId: openingBalances.entityId,
      companyName: entities.name,
      round: openingBalances.round,
      status: openingBalances.status,
      startOn: openingBalances.startOn,
      totalDebits: openingBalances.totalDebits,
      countedGrnIds: openingBalances.countedGrnIds,
      sentByUserId: openingBalances.sentByUserId,
    })
    .from(openingBalances)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, openingBalances.organizationId),
        eq(entities.id, openingBalances.entityId),
      ),
    )
    .where(
      and(
        eq(openingBalances.organizationId, ctx.organizationId),
        eq(openingBalances.id, openingId),
        entityScope(ctx.member, openingBalances.entityId),
      ),
    )
  return row ?? null
}

/** The typed lines: how many, and their debits less their credits. */
async function typedLines(tx: DbOrTx, organizationId: string, openingId: string) {
  const [row] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      net: sql<string>`coalesce(sum(${openingBalanceLines.debit} - ${openingBalanceLines.credit}), 0)::text`,
    })
    .from(openingBalanceLines)
    .where(
      and(
        eq(openingBalanceLines.organizationId, organizationId),
        eq(openingBalanceLines.openingId, openingId),
      ),
    )
  return { n: row?.n ?? 0, net: new Decimal(row?.net ?? 0) }
}

/** "Yes", or "No · ₦0.01 more in debits" (send refuses that; this shows a stale request). */
function balancedText(net: Decimal): string {
  if (net.isZero()) return 'Yes'
  const more = net.gt(0) ? 'debits' : 'credits'
  return `No · ${moneyText(net.abs(), 'NGN')} more in ${more}`
}

/** "₦1,240,000,000.00 · worked out from 214 sales", one row per worked-out line. */
export function workedOutChanges(
  lines: readonly WorkedOutLine[],
  counts: Record<WorkedOutKind, number>,
): ApprovalChange[] {
  return WORKED_OUT_KINDS.flatMap((kind) => {
    const mine = lines.filter((l) => l.kind === kind)
    if (mine.length === 0) return []
    const net = mine.reduce(
      (t, l) => (l.side === 'credit' ? t.plus(l.ngn) : t.minus(l.ngn)),
      new Decimal(0),
    )
    const words = WORKED_OUT_WORDS[kind]
    const n = counts[kind]
    const of = `${n.toLocaleString('en-NG')} ${n === 1 ? words.one : words.many}`
    const after = `${moneyText(net, 'NGN')} · worked out from ${of}`
    return [{ field: words.label, before: null, after }]
  })
}

/** The approver's confirm (plan §8): what posts, dated when, and how to change it after. */
export function confirmWords(company: string, first: boolean, total: string, startOn: string) {
  const amount = moneyText(total, 'NGN')
  const on = dueDateText(startOn)
  return first
    ? {
        title: `Start ${company}'s books?`,
        body: `Posts ${amount} of opening balances dated ${on}. Everything after is posted automatically. Adjust later with another approval.`,
        label: `Approve ${amount}`,
      }
    : {
        title: `Adjust ${company}'s opening balances?`,
        body: `Posts ${amount} of adjustment dated ${on}. This can't be undone.`,
        label: `Approve ${amount}`,
      }
}

export const openingsPlugin: ApprovalPlugin<OpeningsPayload> = {
  key: OPENINGS_ACTION,
  ownStaleNote: true,
  permission: { module: 'accounting', action: 'edit' },
  payload: openingsPayload,
  subject: (p) => ({ type: OPENINGS_TARGET, id: p.openingId }),
  async describe(tx, ctx, p) {
    const r = await roundForApproval(tx, ctx, p.openingId)
    if (!r?.startOn || r.totalDebits === null) throw notFound()
    const first = r.round === 1
    const typed = await typedLines(tx, ctx.organizationId, r.id)
    const changes: ApprovalChange[] = [
      { field: 'Company', before: null, after: r.companyName },
      { field: 'Start', before: null, after: `after ${dueDateText(r.startOn)}` },
      { field: 'Typed lines', before: null, after: String(typed.n) },
    ]
    let net = typed.net
    if (first) {
      const company = { organizationId: ctx.organizationId, entityId: r.entityId }
      const worked = await workedOutLines(tx, {
        ...company,
        startOn: r.startOn,
        countedGrnIds: r.countedGrnIds,
      })
      changes.push(...workedOutChanges(worked.lines, worked.counts))
      net = worked.lines.reduce(
        (t, l) => (l.side === 'debit' ? t.plus(l.ngn) : t.minus(l.ngn)),
        net,
      )
    }
    // Worked out from the round as it is now: send refuses an unbalanced round, so "No" only
    // shows on a request whose figures moved since, which execute then expires.
    changes.push({ field: 'Balanced', before: null, after: balancedText(net) })
    return {
      entityId: r.entityId,
      summary: {
        title: first
          ? `Post opening balances for ${r.companyName}`
          : `Adjust opening balances · round ${r.round}`,
        recordLabel: r.companyName,
        recordLink: `/finance/accounting/books/opening?entity=${r.entityId}`,
        amount: { value: r.totalDebits, currency: 'NGN', ngnValue: r.totalDebits },
        changes,
        actionLabel: 'Approve opening balances',
        confirm: confirmWords(r.companyName, first, r.totalDebits, r.startOn),
      },
    }
  },
  async excluded(tx, ctx, p) {
    const r = await roundForApproval(tx, ctx, p.openingId)
    return r?.sentByUserId ? [{ userId: r.sentByUserId, reason: SENDER_EXCLUDED }] : []
  },
  execute: (tx, ctx, p, meta) => executeOpenings(tx, ctx, p, meta),
  released: (tx, organizationId, p, ended) => releaseOpenings(tx, organizationId, p, ended),
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== OPENINGS_TARGET) return { applies: false, entityId: null }
    const r = await roundForApproval(tx, ctx, subject.id)
    if (!r) throw notFound()
    return { applies: true, entityId: r.entityId }
  },
}
