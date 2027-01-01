import {
  addDays,
  amountToSend,
  type Currency,
  Decimal,
  paymentReference,
  REMINDER_AML_PAUSE_DAYS_DEFAULT,
  REMINDER_FACTS_VERSION,
  REMINDER_MAX_ATTEMPTS,
  type ReminderFactRow,
  type ReminderFacts,
  type ScheduleLine,
  subscriptionRef,
  toMoneyString,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { contacts, entities, projects, subscriptions, units } from '@/db/schema'
import {
  buyerKey,
  type PayLinks,
  type PrintableAccount,
  payLinksFor,
  payLinksWith,
  printableVirtualAccounts,
} from '@/modules/finance/paystack/seam'
import { freshSince } from '@/modules/payments/transfer-notices/tell'
import { promisedUntilSql, reminderPauseUntilSql } from '@/modules/sales/seam'
import { shownBankAccounts } from '../payment-instructions'
import { allocatable } from '../receipt-parts'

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
  /** The payment reference, "SUB0142G" (B1). */
  reference: string
  currency: Currency
  status: string
  buyerName: string
  buyerKind: 'individual' | 'company'
  /** The buyer's own email; never anyone else's. */
  email: string | null
  unitNumber: string
  projectName: string
  companyName: string
  /** The promise to pay that pauses automatic reminders, or null (`reminderPauseUntilSql`). */
  pausedUntil: string | null
  /** The promise staff see (`promisedUntilSql`): the newest call's, uncapped. */
  promisedUntil: string | null
  /**
   * Finance paused reminders: a receipt on the sale was reversed for AML review within the
   * organization's `reminder_aml_pause_days`. Never shown to Sales as anything but "Paused by
   * finance" (tipping-off).
   */
  financePaused: boolean
  /** Today's reminder (automatic or manual), if one was recorded. */
  today: TodayReminder | null
}

/** Today's reminder on a sale, and whether it may go again today. */
export type TodayReminder = {
  id: string
  status: 'sending' | 'sent' | 'failed' | 'unknown'
  /**
   * Failed with a provider-reported transient error, under 3 attempts, and no payment on the sale
   * since (it would name money already paid): it may be sent again today.
   */
  retryable: boolean
  attempts: number
  kind: 'automatic' | 'manual'
  facts: ReminderFacts
}

/** Finance paused reminders on the sale `s` (see `ReminderSale.financePaused`). */
export function financePausedSql(s: ReturnType<typeof sql>, today: string) {
  return sql<boolean>`exists (select 1 from receipts rc
      join receipt_reversals rr
        on rr.organization_id = rc.organization_id and rr.receipt_id = rc.id
      where rc.organization_id = ${s}.organization_id and rc.subscription_id = ${s}.id
        and rc.status = 'reversed' and rr.reason = 'aml_review'
        and (rc.reversed_at at time zone 'Africa/Lagos')::date > ${today}::date - coalesce(
          (select ps.reminder_aml_pause_days from payment_settings ps
            where ps.organization_id = ${s}.organization_id),
          ${REMINDER_AML_PAUSE_DAYS_DEFAULT}::int))`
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
      buyerKind: contacts.kind,
      email: contacts.email,
      unitNumber: units.number,
      projectName: projects.name,
      companyName: entities.name,
      pausedUntil: reminderPauseUntilSql(sql`${subscriptions}`, today),
      promisedUntil: promisedUntilSql(sql`${subscriptions}`, today),
      financePaused: financePausedSql(sql`${subscriptions}`, today),
      today: sql<TodayReminder | null>`(select json_build_object(
          'id', pr.id, 'status', pr.status, 'attempts', pr.attempts, 'kind', pr.kind,
          'facts', pr.facts,
          'retryable', pr.status = 'failed' and pr.failure = 'transient'
            and pr.attempts < ${REMINDER_MAX_ATTEMPTS}::int
            and not exists (select 1 from receipts rc
              where rc.organization_id = pr.organization_id
                and rc.subscription_id = pr.subscription_id
                -- uuidv7 ids carry the clock time they were made (created_at is the transaction's).
                and rc.status <> 'reversed' and rc.id > pr.id))
        from payment_reminders pr
        where pr.organization_id = ${subscriptions.organizationId}
          and pr.subscription_id = ${subscriptions.id} and pr.sent_on = ${today}::date)`,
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
    reference: paymentReference(r.number),
    currency: r.currency as Currency,
    status: r.status,
    buyerKind: r.buyerKind === 'company' ? 'company' : 'individual',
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

/** A batch's buyers' own accounts, by `buyerKey`: one query per batch (decision 0088). */
export type BatchVirtualAccounts = Map<string, PrintableAccount>

/** The printable virtual accounts of a batch's naira sales' buyers, in one query. */
export function virtualAccountsOf(
  db: DbOrTx,
  organizationId: string,
  sales: Iterable<Pick<ReminderSale, 'entityId' | 'contactId' | 'currency'>>,
): Promise<BatchVirtualAccounts> {
  const buyers = [...sales].filter((s) => s.currency === 'NGN')
  return printableVirtualAccounts(db, organizationId, buyers)
}

/** The buyer's own virtual account while it can receive money (prefetched for the batch). */
export function ownAccountOf(
  sale: Pick<ReminderSale, 'entityId' | 'currency' | 'contactId'>,
  virtuals: BatchVirtualAccounts,
): ReminderFacts['own'] {
  const own = sale.currency === 'NGN' ? virtuals.get(buyerKey(sale.entityId, sale.contactId)) : null
  return own
    ? { bankName: own.bankName, accountNumber: own.accountNumber, accountName: own.accountName }
    : undefined
}

/**
 * The bank account a reminder shows (B1, decision 0091: always the company's, before the buyer's
 * own): its first live account in the plan's currency that is shown on letters, as the letter of
 * offer leads with it, or null ("details will follow").
 */
export async function reminderAccount(
  db: DbOrTx,
  sale: Pick<ReminderSale, 'organizationId' | 'entityId' | 'currency'>,
  cache: Map<string, ReminderAccount>,
): Promise<ReminderAccount> {
  const key = `${sale.entityId}:${sale.currency}`
  const known = cache.get(key)
  if (known !== undefined) return known
  // The company's bank accounts only: the buyer's own was looked up for the batch.
  const [a] = await shownBankAccounts(db, sale.organizationId, sale)
  const account = a
    ? { bankName: a.bankName, accountNumber: a.accountNumber, accountName: a.accountName }
    : null
  cache.set(key, account)
  return account
}

/** What a reminder says about paying: the bank account, the buyer's own, the amount to send. */
export type ReminderPay = {
  account: ReminderAccount
  more: { own?: ReminderFacts['own']; amountToSend: string | null }
}

export async function reminderPay(
  db: DbOrTx,
  sale: Pick<ReminderSale, 'organizationId' | 'entityId' | 'currency' | 'number' | 'contactId'>,
  cache: Map<string, ReminderAccount>,
  virtuals: BatchVirtualAccounts,
  lines: readonly ScheduleLine[],
  today: string,
): Promise<ReminderPay> {
  return {
    account: await reminderAccount(db, sale, cache),
    more: {
      own: ownAccountOf(sale, virtuals),
      amountToSend: amountToSend(allocatable(lines), today),
    },
  }
}

/**
 * A batch's payment links (Finance slice 12, decision 0090; B2: for any sale that takes money
 * while `finance.payment_page` is on), by sale id: one read of the batch's sales and one insert
 * of the links they lack, never a query per sale.
 */
export async function payLinksOf(
  db: DbOrTx,
  organizationId: string,
  sales: Iterable<Pick<ReminderSale, 'id'>>,
): Promise<PayLinks & { sent: Set<string> }> {
  const ids = [...sales].map((s) => s.id)
  const links = await payLinksWith(db, organizationId, ids)
  return {
    ...links,
    sent: links.page ? await salesWithWaitingNotice(db, organizationId, ids) : new Set(),
  }
}

/**
 * B3: the sales whose buyer told us "I've sent it" in the last 3 days and Finance hasn't checked
 * it yet (plan §3 rule 5): their reminders still go, saying "Already sent it? You can ignore
 * this." An older notice no longer softens them (security review S2). One read a batch.
 */
async function salesWithWaitingNotice(
  db: DbOrTx,
  organizationId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const list = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const r = await db.execute<{ id: string }>(sql`select distinct subscription_id as id
    from transfer_notices where organization_id = ${organizationId} and status = 'waiting'
      and created_at >= ${freshSince} and subscription_id in (${list})`)
  return new Set(r.rows.map((x) => x.id))
}

/**
 * The card links of reminders that offered one (`facts.payLink`), by sale id, read when the email
 * is drawn: the address holds the link's token, so a reminder never stores it. One call per
 * organization; a link the sale can no longer print is simply absent.
 */
export async function payUrlsOf(
  db: DbOrTx,
  items: Iterable<{ organizationId: string; subscriptionId: string; facts: ReminderFacts }>,
): Promise<Map<string, string>> {
  const byOrg = new Map<string, string[]>()
  for (const i of items) {
    if (!i.facts.payLink) continue
    byOrg.set(i.organizationId, [...(byOrg.get(i.organizationId) ?? []), i.subscriptionId])
  }
  const out = new Map<string, string>()
  for (const [organizationId, ids] of byOrg) {
    for (const [id, url] of await payLinksFor(db, organizationId, ids)) out.set(id, url)
  }
  return out
}

/** The facts a reminder stores for `rows` (never the buyer's email, phone or name). */
export function factsOf(
  sale: ReminderSale,
  rows: readonly ReminderFactRow[],
  account: ReminderAccount,
  today: string,
  payLink = false,
  /**
   * B1: the buyer's own account (after the bank one) and the amount to send (`amountToSend`).
   * B2: `payPage` fixes the link's words ("Or pay online") when the reminder is planned; only
   * the address is read again when it's drawn, so a flag turned off later can't reword it.
   */
  more: {
    own?: ReminderFacts['own']
    amountToSend?: string | null
    payPage?: boolean
    /** B3: a fresh waiting "I've sent it" on the sale. */
    sentNotice?: boolean
  } = {},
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
    ...(payLink && { payLink: true as const }),
    ...(payLink && more.payPage && { payPage: true as const }),
    ...(sale.reference && { reference: sale.reference }),
    ...(more.amountToSend && { amountToSend: more.amountToSend }),
    ...(more.own && { own: more.own }),
    ...(more.sentNotice && { sentNotice: true as const }),
  }
}
