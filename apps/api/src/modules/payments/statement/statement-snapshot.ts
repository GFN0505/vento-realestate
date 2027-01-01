import {
  type Currency,
  currentScheduleLines,
  lagosTodayIso,
  receiptRef,
  STATEMENT_VERSION,
  type StatementSnapshot,
  statementSnapshot as statementSchema,
  subscriptionRef,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { contacts, entities, projects, receipts, units } from '@/db/schema'
import { brandFor } from '@/modules/branding/brand-for'
import { payLinksWith } from '@/modules/finance/paystack/seam'
import { endingOf } from '@/modules/sales/seam'
import { moneyAndSchedule } from '../money-read'
import { paymentInstructions } from '../payment-instructions'
import { type MoneySubscription, subscriptionInScope, subscriptionNow } from '../receipt-access'
import { neverIssued } from '../receipt-delivery'
import { allocatable } from '../receipt-parts'

// What one sale's statement prints (Sales slice 7 plan §5), read when asked: the money read
// (one rule for paid, overdue and balance), every receipt on the sale with its state, the opening
// position, the developer's brand and payment accounts. Nothing is stored (question 12). Every
// read runs in one repeatable-read, read-only transaction, and the summary and the schedule come
// from the same rows, so a receipt landing meanwhile can't make the statement disagree with itself.
//
// Held cash is `to_follow` with no number. Its hold reason is never selected here, and the
// snapshot is parsed with its strict schema, so no reason can reach the PDF or the email
// (tipping-off).
//
// After a reschedule (Sales slice 8) the schedule is the current one only: rows voided
// `rescheduled` are never listed (the buyer would read two schedules), rows voided because the
// sale ended still are; a split row's paid part is marked, and one line says when it was revised.

export type StatementCtx = Pick<
  ServiceContext,
  'db' | 'organizationId' | 'organizationName' | 'member'
>

/** The statement and what its audit event needs (the sale's company and project). */
export type Statement = {
  snapshot: StatementSnapshot
  entityId: string
  projectId: string
}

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

/** Every receipt on the sale that counts or once counted, oldest first, as the statement says it. */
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
      currency: receipts.currency,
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
      // Cash held and then reversed without a receipt never counted and was never issued.
      .filter((r) => !(r.status === 'reversed' && neverIssued(r)))
      .map((r) => ({
        // Held cash shows no number until its receipt goes out.
        number: !neverIssued(r) && r.number !== null ? receiptRef(r.number) : null,
        receivedOn: r.receivedOn,
        method: r.method,
        amount: r.amount,
        currency: r.currency as Currency,
        state:
          r.status === 'reversed'
            ? ('reversed' as const)
            : r.status === 'held'
              ? ('to_follow' as const)
              : ('counted' as const),
        reversedOn: r.reversedAt ? lagosTodayIso(r.reversedAt) : null,
      })),
  }
}

/**
 * The revised line's day: the Lagos day of the latest reschedule, until a payment lands after it
 * (owner, 23 Dec 2026). Then "Balance unchanged." is no longer what the buyer needs to hear, so
 * the line goes; the next reschedule brings it back.
 *
 * "Lands after" = the receipt row was recorded after the reschedule row, compared by id. Both are
 * uuidv7 generated by Postgres at insert (decision 0012), so they order by insert time to well
 * under a millisecond, and a same-day payment recorded after the approval counts. Not the
 * receipt's `receivedOn`: a day can't order two events on the same day, and a payment recorded
 * after the approval but dated earlier still changed the balance after it. Not `created_at`: it is
 * each transaction's start, which can precede the reschedule for a receipt that waited on the
 * sale's lock. Counted as the statement counts it: any receipt not reversed (held cash counts on
 * the balance); a reversed one never removes the line, nor does an imported opening position.
 */
async function revisedLineOn(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
): Promise<string | null> {
  const { rows } = await db.execute<{ revised_on: string; paid_since: boolean }>(sql`
    select (r.created_at at time zone 'Africa/Lagos')::date::text as revised_on,
      exists (
        select 1 from receipts rc
        where rc.organization_id = r.organization_id and rc.subscription_id = r.subscription_id
          and rc.kind = 'receipt' and rc.status <> 'reversed' and rc.id > r.id
      ) as paid_since
    from schedule_reschedules r
    where r.organization_id = ${organizationId} and r.subscription_id = ${subscriptionId}
    order by r.id desc
    limit 1`)
  const [latest] = rows
  return latest && !latest.paid_since ? latest.revised_on : null
}

/** What the statement needs of whoever draws it: the organization only, never a member. */
type DrawerOrg = Pick<StatementCtx, 'organizationId' | 'organizationName'>

async function build(
  db: DbOrTx,
  ctx: DrawerOrg,
  s: MoneySubscription,
  today: string,
): Promise<StatementSnapshot> {
  const facts = await factsOf(db, ctx.organizationId, s)
  const read = await moneyAndSchedule(db, ctx.organizationId, s.id, today)
  if (!read) throw new Error('statement: no money read for the subscription')
  const { money: m, lines } = read
  const received = await receiptLines(db, ctx.organizationId, s.id)
  const ended = await endingOf(db, ctx, s.id)
  const revisedOn = await revisedLineOn(db, ctx.organizationId, s.id)
  const brand = await brandFor(db, ctx.organizationId, s.entityId)
  const instructions = await paymentInstructions(db, ctx, s, {
    day: today,
    rows: allocatable(lines),
  })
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
    currency: s.currency as Currency,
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
    schedule: currentScheduleLines(lines).map((l) => ({
      label: l.label,
      dueOn: l.dueOn,
      amount: l.amount,
      paid: l.paid,
      status: l.status,
      part: l.part,
    })),
    revisedOn,
    ...received,
    ending: ended
      ? {
          kind: ended.kind,
          endedOn: ended.endedOn,
          refund: m.refund
            ? { due: m.refund.due, refunded: m.refund.refunded, outstanding: m.refund.outstanding }
            : null,
        }
      : null,
    paymentInstructions: instructions,
  }
}

/**
 * The statement of one sale in the member's scope (NOT_FOUND otherwise), as at `today` (Lagos),
 * read from one snapshot of the database and checked against its schema.
 */
export async function loadStatement(
  ctx: StatementCtx,
  subscriptionId: string,
  today: string,
): Promise<Statement> {
  const st = await consistentRead(ctx.db, async (tx) => {
    const s = await subscriptionInScope(tx, ctx, subscriptionId)
    return {
      snapshot: statementSchema.parse(await build(tx, ctx, s, today)),
      entityId: s.entityId,
      projectId: s.projectId,
    }
  })
  return withPayLink(ctx.db, ctx.organizationId, subscriptionId, st)
}

/**
 * The sale's card payment link under How to pay (Finance slice 12, decision 0090), when it may
 * print one. Made after the read, outside its read-only snapshot (the first statement makes the
 * link), and only once the scope check inside it passed.
 */
async function withPayLink(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
  st: Statement,
): Promise<Statement> {
  const links = await payLinksWith(db, organizationId, [subscriptionId])
  const url = links.urls.get(subscriptionId)
  if (!url) return st
  const snapshot = statementSchema.parse({
    ...st.snapshot,
    paymentInstructions: {
      ...st.snapshot.paymentInstructions,
      payUrl: url,
      ...(links.page && { payPage: true }),
    },
  })
  return { ...st, snapshot }
}

/**
 * The statement drawn by the system, not a member (Sales slice 8 plan §5: the new-schedule email
 * after a reschedule is approved). No scope check: the id comes from the approved reschedule,
 * never from a request's input. Same snapshot read and schema as `loadStatement`.
 */
export async function loadStatementForSystem(
  db: DbOrTx,
  org: { id: string; name: string },
  subscriptionId: string,
  today: string,
): Promise<Statement> {
  const ctx: DrawerOrg = { organizationId: org.id, organizationName: org.name }
  const st = await consistentRead(db, async (tx) => {
    const s = await subscriptionNow(tx, org.id, subscriptionId)
    return {
      snapshot: statementSchema.parse(await build(tx, ctx, s, today)),
      entityId: s.entityId,
      projectId: s.projectId,
    }
  })
  return withPayLink(db, org.id, subscriptionId, st)
}
