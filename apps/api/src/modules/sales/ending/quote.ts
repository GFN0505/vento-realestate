import {
  dueDateText,
  type EndKind,
  type EndQuote,
  type endQuoteInput,
  hasPermission,
  lagosTodayIso,
  moneyText,
  type SubscriptionMoney,
} from '@vento/shared'
import { and, count, eq, ne } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { expireOnRead } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { receipts, salesDocuments, subscriptions, unitAllocations, units } from '@/db/schema'
import { badRequest, notFound } from '@/lib/errors'
import { refundQuoteFor, subscriptionMoney } from '@/modules/payments/seam'
import { currentAllocationWhere } from '../allocation/ready'
import { listPriceColumns } from '../price-sql'
import { type SubscriptionRecord, subscriptionScope } from '../subscription-access'
import { blockersFrom, endFacts } from './blockers'

// The end sheet's read (Sales slice 7 plan §5, `sales.subscriptions.endQuote`, sales.view): what
// was received, the refund the project's terms give, what's in the way and what ending does. The
// same blockers and quote as `end`, which works them out again under its locks.

/** Takes effect on: from the sale's own date to today (Lagos). */
export function assertEffectiveOn(on: string, subscribedOn: string, today: string): void {
  if (on < subscribedOn || on > today) {
    throw badRequest('effective_on', `Pick a date from ${dueDateText(subscribedOn)} to today.`)
  }
}

async function receiptCount(db: DbOrTx, organizationId: string, id: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(receipts)
    .where(
      and(
        eq(receipts.organizationId, organizationId),
        eq(receipts.subscriptionId, id),
        ne(receipts.status, 'reversed'),
      ),
    )
  return row?.n ?? 0
}

async function unitNow(db: DbOrTx, organizationId: string, unitId: string, today: string) {
  const [u] = await db
    .select({ number: units.number, listPrice: listPriceColumns(today).listPrice })
    .from(units)
    .where(and(eq(units.organizationId, organizationId), eq(units.id, unitId)))
  if (!u) throw new Error('endQuote: the sale has no unit')
  return u
}

async function hasIssuedLetter(db: DbOrTx, organizationId: string, id: string) {
  const [d] = await db
    .select({ id: salesDocuments.id })
    .from(salesDocuments)
    .where(
      and(
        eq(salesDocuments.organizationId, organizationId),
        eq(salesDocuments.subscriptionId, id),
        eq(salesDocuments.status, 'issued'),
      ),
    )
    .limit(1)
  return Boolean(d)
}

/** The sheet's *What happens* lines. */
function effectsOf(
  unit: { number: string; listPrice: string | null },
  o: { allocated: boolean; letters: boolean; status: string; refundDue: string | null },
  money: SubscriptionMoney,
): string[] {
  const out = [
    unit.listPrice
      ? `${unit.number} becomes available at today's list price, ${moneyText(unit.listPrice, 'NGN')}.`
      : `${unit.number} becomes available.`,
  ]
  if (o.allocated) out.push('The allocation and its letter are withdrawn.')
  if (o.letters) out.push('Letters are marked void.')
  if (o.status === 'active') out.push('Unpaid instalments stop.')
  if (o.refundDue)
    out.push(
      `A refund of ${moneyText(o.refundDue, money.currency)} is recorded for Finance to pay.`,
    )
  return out
}

export async function endQuote(
  ctx: ServiceContext,
  input: z.output<typeof endQuoteInput>,
  today: string = lagosTodayIso(),
): Promise<EndQuote> {
  // A reschedule past its 7 days, not yet swept, isn't listed as waiting (slice 8).
  await expireOnRead(ctx.db, ctx.organizationId)
  const [sub] = await ctx.db
    .select()
    .from(subscriptions)
    .where(and(subscriptionScope(ctx), eq(subscriptions.id, input.subscriptionId)))
  if (!sub) throw notFound()
  assertEffectiveOn(input.effectiveOn ?? today, sub.subscribedOn, today)
  return quoteOf(ctx, sub, input.kind, today)
}

async function quoteOf(
  ctx: ServiceContext,
  sub: SubscriptionRecord,
  kind: EndKind,
  today: string,
): Promise<EndQuote> {
  const db = ctx.db
  const money = (await subscriptionMoney(db, ctx.organizationId, [sub], today)).get(sub.id)
  if (!money) throw notFound()
  const [facts, quote, receiptsCounted, unit, letters, [allocation]] = await runQueries(db, [
    () => endFacts(db, ctx.organizationId, sub, kind, money),
    () => refundQuoteFor(db, sub, kind, null, today, money),
    () => receiptCount(db, ctx.organizationId, sub.id),
    () => unitNow(db, ctx.organizationId, sub.unitId, today),
    () => hasIssuedLetter(db, ctx.organizationId, sub.id),
    () =>
      db
        .select({ id: unitAllocations.id })
        .from(unitAllocations)
        .where(currentAllocationWhere(ctx.organizationId, sub.id)),
  ])
  const blockers = blockersFrom(facts)
  const edit = hasPermission(ctx.member.permissions, 'sales', 'edit')
  const clear = edit && blockers.length === 0
  const nothing = money.received === '0.00'
  return {
    kind,
    version: sub.version,
    received: money.received,
    currency: money.currency,
    receivedNgn: quote?.receivedNgn ?? '0.00',
    receiptCount: receiptsCounted,
    quote,
    can: { atOnce: clear && nothing, needsApproval: clear && !nothing },
    blockers,
    unit: { number: unit.number, listPriceNow: unit.listPrice },
    effects: effectsOf(
      unit,
      {
        allocated: Boolean(allocation),
        letters,
        status: sub.status,
        refundDue: quote?.due ?? null,
      },
      money,
    ),
  }
}
