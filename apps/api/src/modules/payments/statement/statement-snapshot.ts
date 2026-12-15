import {
  type Currency,
  lagosTodayIso,
  receiptRef,
  STATEMENT_VERSION,
  type StatementSnapshot,
  subscriptionRef,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, entities, projects, receipts, units } from '@/db/schema'
import { brandFor } from '@/modules/branding/brand-for'
import { scheduleOf, subscriptionMoney } from '../money-read'
import { paymentInstructions } from '../payment-instructions'
import { type MoneySubscription, subscriptionInScope } from '../receipt-access'
import { neverIssued } from '../receipt-delivery'

// What one sale's statement prints (Sales slice 7 plan §5), read when asked: the money read
// (one rule for paid, overdue and balance), every receipt on the sale with its state, the opening
// position, the developer's brand and payment accounts. Nothing is stored (question 12).
//
// Held cash is `to_follow` with no number and no reason: the buyer must never learn that a
// payment is under review (tipping-off), so the reason is never even read here.

export type StatementCtx = Pick<
  ServiceContext,
  'db' | 'organizationId' | 'organizationName' | 'member'
>

async function factsOf(db: DbOrTx, organizationId: string, s: MoneySubscription) {
  const [f] = await db
    .select({
      buyerName: contacts.name,
      buyerAddress: contacts.address,
      unitNumber: units.number,
      projectName: projects.name,
      area: projects.area,
      lga: projects.lga,
      state: projects.state,
      companyName: entities.name,
      rcNumber: entities.rcNumber,
      tin: entities.tin,
    })
    .from(contacts)
    .innerJoin(
      units,
      and(eq(units.organizationId, contacts.organizationId), eq(units.id, s.unitId)),
    )
    .innerJoin(
      projects,
      and(eq(projects.organizationId, contacts.organizationId), eq(projects.id, s.projectId)),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, contacts.organizationId), eq(entities.id, s.entityId)),
    )
    .where(and(eq(contacts.organizationId, organizationId), eq(contacts.id, s.contactId)))
  if (!f) throw new Error('statement: the subscription has no buyer, unit or project')
  return f
}

/** Every receipt on the sale (any state), oldest first, with what the statement says of it. */
async function receiptLines(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
): Promise<Pick<StatementSnapshot, 'receipts' | 'opening'>> {
  const rows = await db
    .select({
      kind: receipts.kind,
      number: receipts.number,
      receivedOn: receipts.receivedOn,
      method: receipts.method,
      amount: receipts.amount,
      status: receipts.status,
      heldAt: receipts.heldAt,
      clearedAt: receipts.clearedAt,
      reversedAt: receipts.reversedAt,
    })
    .from(receipts)
    .where(
      and(eq(receipts.organizationId, organizationId), eq(receipts.subscriptionId, subscriptionId)),
    )
    .orderBy(asc(receipts.receivedOn), asc(receipts.number), asc(receipts.createdAt))
  const opening = rows.find((r) => r.kind === 'opening' && r.status !== 'reversed')
  return {
    opening: opening ? { amount: opening.amount, asAt: opening.receivedOn } : null,
    receipts: rows
      .filter((r) => r.kind === 'receipt')
      .map((r) => {
        // A receipt that never went out (held, or reversed while held) shows no number.
        const issued = !neverIssued(r) && r.number !== null
        const state =
          r.status === 'reversed' ? 'reversed' : r.status === 'held' ? 'to_follow' : 'counted'
        return {
          number: issued && r.number !== null ? receiptRef(r.number) : null,
          receivedOn: r.receivedOn,
          method: r.method,
          amount: r.amount,
          state,
          reversedOn: r.reversedAt ? lagosTodayIso(r.reversedAt) : null,
        }
      }),
  }
}

/**
 * The statement of one sale in the member's scope (NOT_FOUND otherwise), as at `today` (Lagos).
 * Reads only: safe outside a transaction, every figure from committed rows.
 */
export async function statementSnapshot(
  ctx: StatementCtx,
  subscriptionId: string,
  today: string,
): Promise<StatementSnapshot> {
  const s = await subscriptionInScope(ctx.db, ctx, subscriptionId)
  // One after another: inside a transaction the reads share one client.
  const facts = await factsOf(ctx.db, ctx.organizationId, s)
  const money = await subscriptionMoney(ctx.db, ctx.organizationId, [s], today)
  const lines = await scheduleOf(ctx.db, ctx.organizationId, s.id, today)
  const received = await receiptLines(ctx.db, ctx.organizationId, s.id)
  const brand = await brandFor(ctx.db, ctx.organizationId, s.entityId)
  const instructions = await paymentInstructions(ctx.db, ctx, {
    ...s,
    number: subscriptionRef(s.number),
  })
  const m = money.get(s.id)
  if (!m) throw new Error('statement: no money read for the subscription')
  const currency = s.currency as Currency
  return {
    version: STATEMENT_VERSION,
    asAt: today,
    subscriptionNumber: subscriptionRef(s.number),
    saleStatus: s.status,
    brand: {
      primary: brand.colours.primary,
      onPrimary: brand.colours.onPrimary,
      accent: brand.colours.accent,
      logoFileId: brand.logoFileId,
      tagline: brand.tagline,
      contact: brand.contact
        ? {
            phone: brand.contact.phone,
            email: brand.contact.email,
            address: brand.contact.address,
            website: brand.contact.website,
          }
        : null,
    },
    company: {
      name: facts.companyName,
      rcNumber: facts.rcNumber,
      tin: facts.tin,
      organizationName: ctx.organizationName,
    },
    buyer: { name: facts.buyerName, address: facts.buyerAddress },
    unit: { number: facts.unitNumber },
    project: {
      name: facts.projectName,
      location: [facts.area, facts.lga, facts.state].filter(Boolean).join(', '),
    },
    plan: { name: s.planName },
    currency,
    fx:
      s.fxRate && s.fxRateSource && s.fxRateDate
        ? { rate: s.fxRate, source: s.fxRateSource, date: s.fxRateDate }
        : null,
    summary: {
      contractTotal: m.contractTotal,
      received: m.received,
      balance: m.balance,
      credit: m.credit,
      nextDue: m.nextDue,
      overdue: m.overdue
        ? {
            amount: m.overdue.amount,
            since: m.overdue.oldestDueOn,
            days: m.overdue.days,
            rows: lines.filter((l) => l.status === 'overdue').length,
          }
        : null,
    },
    schedule: lines.map((l) => ({
      label: l.label,
      dueOn: l.dueOn,
      amount: l.amount,
      paid: l.paid,
      status: l.status,
    })),
    ...received,
    paymentInstructions: instructions,
  }
}
