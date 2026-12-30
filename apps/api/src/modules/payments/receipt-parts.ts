import {
  type AllocatableRow,
  type Allocation,
  accountTail,
  auditDateText,
  Decimal,
  type FxRateSource,
  instalmentStatus,
  lagosTodayIso,
  type ReceiptMethod,
  receiptRef,
  type ScheduleLine,
  type SubscriptionMoney,
  subscriptionRef,
  toMoneyString,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { buyerProfiles, contacts, entities, projects, units } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { brandFor } from '@/modules/branding/brand-for'
import type { MoneySubscription } from './receipt-access'
import { RECEIPT_SNAPSHOT_VERSION, type ReceiptSnapshot } from './receipt-snapshot'

// The parts of a receipt both writers share (Finance slice 12 plan §1 "Codebase facts"): the
// person's Record receipt (receipts.service.ts) and Paystack's own receipts
// (finance/paystack/money/paystack-receipt.ts). Moved here from receipts.service.ts unchanged in
// behaviour: whether a sale takes money, the rows as the allocation sees them, the facts and
// frozen snapshot a receipt prints (decision 0037), and the money after it.

const OPEN = new Set(['offered', 'active', 'completed'])

/** "SUB-0142 lapsed on 15 Dec 2026. Ask sales to start a new subscription, then record…". */
function closedMessage(s: MoneySubscription): string {
  const ref = subscriptionRef(s.number)
  const next = 'Ask sales to start a new subscription, then record the money there.'
  if (s.status === 'lapsed' && s.lapsedAt) {
    return `${ref} lapsed on ${auditDateText(lagosTodayIso(s.lapsedAt))}. ${next}`
  }
  return `${ref} is ${s.status}. ${next}`
}

/** Whether a sale takes money: offered, active or completed (credit after the last row). */
export function takesMoney(s: Pick<MoneySubscription, 'status'>): boolean {
  return OPEN.has(s.status)
}

export function assertTakesMoney(s: MoneySubscription): void {
  if (!takesMoney(s)) throw conflict('subscription_closed', closedMessage(s))
}

/** The rows as the allocation sees them: counted paid, voided flag. */
export function allocatable(rows: readonly ScheduleLine[]): AllocatableRow[] {
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    position: r.position,
    label: r.label,
    dueOn: r.dueOn,
    amount: r.amount,
    paid: r.paid,
    voided: r.status === 'void',
  }))
}

export type ReceiptFacts = Awaited<ReturnType<typeof factsOf>>

/** The buyer, unit, project and company a receipt names. */
export async function factsOf(tx: DbOrTx, organizationId: string, s: MoneySubscription) {
  const [f] = await tx
    .select({
      buyerName: contacts.name,
      buyerKind: contacts.kind,
      unitNumber: units.number,
      projectName: projects.name,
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
  if (!f) throw new Error('recordReceipt: the subscription has no buyer, unit or project')
  return f
}

/** The money after this receipt, worked out from the read under the lock and the allocation. */
export function moneyAfter(
  money: SubscriptionMoney,
  rows: readonly ScheduleLine[],
  allocation: Allocation,
  amount: string,
  today: string,
): ReceiptSnapshot['after'] {
  const received = new Decimal(money.received).plus(amount)
  const total = new Decimal(money.contractTotal)
  const took = new Map(allocation.lines.map((l) => [l.scheduleRowId, l.amount]))
  const next = rows
    .filter((r) => r.status !== 'void')
    .map((r) => ({ ...r, paid: toMoneyString(new Decimal(r.paid).plus(took.get(r.id) ?? 0)) }))
    .find((r) => {
      const status = instalmentStatus({ ...r, voided: false }, r.paid, today)
      return status !== 'paid' && status !== 'overdue'
    })
  return {
    contractTotal: toMoneyString(total),
    received: toMoneyString(received),
    balance: toMoneyString(Decimal.max(0, total.minus(received))),
    nextDue: next
      ? { dueOn: next.dueOn, amount: toMoneyString(new Decimal(next.amount).minus(next.paid)) }
      : null,
  }
}

/** What a receipt's snapshot is made from, whoever recorded it. */
export type SnapshotFields = {
  number: number
  receivedOn: string
  amount: string
  currency: ReceiptSnapshot['currency']
  amountNgn: string
  fx: { rate: string; source: FxRateSource; date: string } | null
  method: ReceiptMethod
  bankReference: string | null
  /** The person, or "Paystack" (decision 0089). */
  recordedByName: string
  /** A gateway (Paystack's receipts) has no number: no tail is printed. */
  account: { bankName: string; accountNumber: string | null }
  allocation: Allocation
  after: ReceiptSnapshot['after']
  today: string
}

export async function snapshotOf(
  tx: DbOrTx,
  org: { id: string; name: string },
  s: MoneySubscription,
  facts: ReceiptFacts,
  r: SnapshotFields,
): Promise<ReceiptSnapshot> {
  const brand = await brandFor(tx, org.id, s.entityId)
  return {
    version: RECEIPT_SNAPSHOT_VERSION,
    number: receiptRef(r.number),
    subscriptionNumber: subscriptionRef(s.number),
    receivedOn: r.receivedOn,
    recordedOn: r.today,
    recordedByName: r.recordedByName,
    amount: r.amount,
    currency: r.currency,
    amountNgn: r.amountNgn,
    fx: r.fx,
    method: r.method,
    account: {
      bankName: r.account.bankName,
      accountTail: r.account.accountNumber ? accountTail(r.account.accountNumber) : '',
    },
    bankReference: r.bankReference,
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
      organizationName: org.name,
    },
    buyer: { name: facts.buyerName },
    unit: { number: facts.unitNumber },
    project: { name: facts.projectName },
    lines: r.allocation.lines.map((l) => ({
      label: l.label,
      amount: l.amount,
      leftAfter: l.leftAfter,
    })),
    credit: r.allocation.credit,
    after: r.after,
  }
}

/**
 * KEY SHARE on the buyer, before any sale's lock: a receipt's foreign key to the buyer takes it
 * anyway, and KYC verify holds the buyer FOR UPDATE then locks the sale, so taking it after the
 * sale would deadlock (the receipt + KYC race test). Buyer → sale on every money path.
 */
export async function lockBuyerKey(
  tx: DbOrTx,
  organizationId: string,
  contactId: string,
): Promise<void> {
  await tx
    .select({ id: buyerProfiles.contactId })
    .from(buyerProfiles)
    .where(
      and(eq(buyerProfiles.organizationId, organizationId), eq(buyerProfiles.contactId, contactId)),
    )
    .for('key share')
}
