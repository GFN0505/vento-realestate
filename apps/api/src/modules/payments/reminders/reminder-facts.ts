import {
  addDays,
  type Currency,
  Decimal,
  REMINDER_FACTS_VERSION,
  type ReminderFactRow,
  type ReminderFacts,
  type ScheduleLine,
  subscriptionRef,
  toMoneyString,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { contacts, entities, projects, subscriptions, units } from '@/db/schema'
import { reminderPauseUntilSql } from '@/modules/sales/seam'
import { paymentInstructions } from '../payment-instructions'

// What a reminder about one sale says (Sales slice 7 plan §5): its overdue rows and the rows
// coming due, from the money read model (one rule for paid and overdue, decision 0042), with the
// company's first account in the plan's currency. Shared by the automatic job and Send reminder.

/** A sale as reminders need it: who it goes to and what the message names. */
export type ReminderSale = {
  id: string
  organizationId: string
  entityId: string
  projectId: string
  contactId: string
  number: string
  currency: Currency
  status: string
  buyerName: string
  /** The buyer's own email; never anyone else's. */
  email: string | null
  unitNumber: string
  projectName: string
  companyName: string
  /** The promise to pay that pauses automatic reminders, or null (`reminderPauseUntilSql`). */
  pausedUntil: string | null
  /** A reminder (automatic or manual) already went today. */
  remindedToday: boolean
}

/** These sales of the organization (ids of another simply don't come back), with their buyer. */
export async function remindableSales(
  db: DbOrTx,
  organizationId: string,
  ids: readonly string[],
  today: string,
): Promise<ReminderSale[]> {
  if (ids.length === 0) return []
  const rows = await db
    .select({
      id: subscriptions.id,
      organizationId: subscriptions.organizationId,
      entityId: subscriptions.entityId,
      projectId: subscriptions.projectId,
      contactId: subscriptions.contactId,
      number: subscriptions.number,
      currency: subscriptions.currency,
      status: subscriptions.status,
      buyerName: contacts.name,
      email: contacts.email,
      unitNumber: units.number,
      projectName: projects.name,
      companyName: entities.name,
      pausedUntil: reminderPauseUntilSql(sql`${subscriptions}`, today),
      remindedToday: sql<boolean>`exists (select 1 from payment_reminders pr
        where pr.subscription_id = ${subscriptions.id} and pr.sent_on = ${today}::date)`,
    })
    .from(subscriptions)
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, subscriptions.organizationId),
        eq(contacts.id, subscriptions.contactId),
      ),
    )
    .innerJoin(
      units,
      and(
        eq(units.organizationId, subscriptions.organizationId),
        eq(units.id, subscriptions.unitId),
      ),
    )
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, subscriptions.organizationId),
        eq(projects.id, subscriptions.projectId),
      ),
    )
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, subscriptions.organizationId),
        eq(entities.id, subscriptions.entityId),
      ),
    )
    .where(
      and(eq(subscriptions.organizationId, organizationId), inArray(subscriptions.id, [...ids])),
    )
  return rows.map((r) => ({
    ...r,
    number: subscriptionRef(r.number),
    currency: r.currency as Currency,
    status: r.status,
  }))
}

const owing = (l: ScheduleLine) => new Decimal(l.amount).minus(l.paid)

/**
 * The rows a reminder names on `today`: every overdue row (oldest first), then unpaid rows due
 * from today to `dueWithinDays` ahead (soonest first). Null when there is nothing to say.
 */
export function reminderRows(
  lines: readonly ScheduleLine[],
  today: string,
  dueWithinDays: number,
): ReminderFactRow[] | null {
  const last = addDays(today, dueWithinDays)
  const byDue = (a: ScheduleLine, b: ScheduleLine) =>
    a.dueOn === b.dueOn ? a.position - b.position : a.dueOn < b.dueOn ? -1 : 1
  const row = (l: ScheduleLine, status: 'overdue' | 'due'): ReminderFactRow => ({
    id: l.id,
    label: l.label,
    dueOn: l.dueOn,
    owing: toMoneyString(owing(l)),
    status,
  })
  const overdue = lines.filter((l) => l.status === 'overdue').sort(byDue)
  const coming = lines
    .filter((l) => l.status === 'due' || l.status === 'partially_paid' || l.status === 'upcoming')
    .filter((l) => l.dueOn >= today && l.dueOn <= last && owing(l).gt(0))
    .sort(byDue)
  const rows = [...overdue.map((l) => row(l, 'overdue')), ...coming.map((l) => row(l, 'due'))]
  return rows.length ? rows : null
}

export type ReminderAccount = ReminderFacts['account']

/**
 * The account a reminder shows: the company's first live account in the plan's currency that is
 * shown on letters (as the letter of offer leads with it), or null ("details will follow").
 */
export async function reminderAccount(
  db: DbOrTx,
  sale: Pick<ReminderSale, 'organizationId' | 'entityId' | 'currency' | 'number'>,
  cache: Map<string, ReminderAccount>,
): Promise<ReminderAccount> {
  const key = `${sale.entityId}:${sale.currency}`
  const known = cache.get(key)
  if (known !== undefined) return known
  const p = await paymentInstructions(db, { organizationId: sale.organizationId }, sale)
  const a = p.accounts[0]
  const account = a
    ? { bankName: a.bankName, accountNumber: a.accountNumber, accountName: a.accountName }
    : null
  cache.set(key, account)
  return account
}

/** The facts a reminder stores for `rows` (never the buyer's email, phone or name). */
export function factsOf(
  sale: ReminderSale,
  rows: readonly ReminderFactRow[],
  account: ReminderAccount,
  today: string,
): ReminderFacts {
  const overdue = rows.filter((r) => r.status === 'overdue')
  const since = overdue.reduce<string | null>(
    (m, r) => (m === null || r.dueOn < m ? r.dueOn : m),
    null,
  )
  return {
    version: REMINDER_FACTS_VERSION,
    wording: since ? 'overdue' : rows.some((r) => r.dueOn === today) ? 'due_today' : 'before_due',
    subscriptionNumber: sale.number,
    unitNumber: sale.unitNumber,
    projectName: sale.projectName,
    companyName: sale.companyName,
    currency: sale.currency,
    rows: [...rows],
    overdue: since
      ? {
          amount: toMoneyString(overdue.reduce((s, r) => s.plus(r.owing), new Decimal(0))),
          since,
        }
      : null,
    account,
    narration: sale.number,
  }
}
