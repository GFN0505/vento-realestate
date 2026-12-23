import { and, asc, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { scheduleRows, unitTypes } from '@/db/schema'
import { subscriptionMoney } from '@/modules/payments/money-read'
import { remindersWorld, shift } from '@/modules/payments/reminders/reminders.test-world'
import { backdate } from '@/modules/sales/overdue/overdue.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { saleInput } from '@/modules/sales/subscriptions.test-world'
import { createPriceList } from '@/test/factories'

// The Finance overview and Buyers who owe tests' world (Finance slice 1 §8): the reminders world
// (Victoria Gardens Dev. Ltd with Wema Bank NGN and GBP, Parkview Residences SPV Ltd with Access
// Bank; Adaeze and Chidi with emails) and active sales whose schedules are moved so each owes in
// its own way today (test-only: no flow back-dates a sale):
// - `late`: Adaeze, Victoria Gardens A-02, NGN, instalment 1 ten days overdue, nothing this week;
// - `both`: Chidi, A-03, GBP at ₦1,960, instalment 1 overdue and instalment 2 due in 3 days;
// - `soon`: Adaeze, C-01, NGN, instalment 1 due in 3 days and ₦1,000,000.00 of it paid already;
// - `pvLate`: Adaeze, Parkview B-01, NGN, instalment 1 seventy days overdue (61–90);
// - `offered`: Chidi, C-02, offered 100 days ago with nothing paid: overdue, but never ages.

export const PART_PAID = '1000000.00'

export async function owedWorld(tx: DbOrTx) {
  const w = await remindersWorld(tx)
  const [flat] = await tx
    .select({ id: unitTypes.id })
    .from(unitTypes)
    .where(and(eq(unitTypes.organizationId, w.org.id), eq(unitTypes.projectId, w.pv.id)))
  if (!flat) throw new Error('no Parkview type')
  const pvList = await createPriceList(tx, w.org, w.pv, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [{ typeId: flat.id, price: '82320000.00' }],
  })
  /** A Parkview sale of `unit` (deposit paid into Access Bank) with instalment `n` due on `dueOn`. */
  const parkviewSale = async (unit: string, o: { n?: number; dueOn: string }) => {
    const created = await w.client(w.grace.user).client.sales.subscriptions.create(
      saleInput({
        unitId: await w.unitId(unit),
        contactId: w.adaeze.id,
        priceListId: pvList.id,
        listPrice: '82320000.00',
        plan: w.plan24,
        emailLetter: false,
      }),
    )
    if (created.status !== 'created') throw new Error('expected created')
    const id = created.subscription.id
    const money = await subscriptionMoney(tx, w.org.id, [{ id, currency: 'NGN' }], TODAY)
    await w.record(w.tunde.user, id, money.get(id)?.depositAmount ?? '0.00', {
      account: w.access,
      email: false,
    })
    const rows = await tx
      .select({ dueOn: scheduleRows.dueOn })
      .from(scheduleRows)
      .where(and(eq(scheduleRows.subscriptionId, id), eq(scheduleRows.kind, 'instalment')))
      .orderBy(asc(scheduleRows.position))
    const row = rows[(o.n ?? 1) - 1]
    if (!row) throw new Error('no such instalment')
    await shift(tx, id, Math.round((Date.parse(o.dueOn) - Date.parse(row.dueOn)) / 86_400_000))
    return id
  }
  return { ...w, pvList, parkviewSale }
}

export type OwedWorld = Awaited<ReturnType<typeof owedWorld>>

/** The world with the five sales above. */
export async function owedScenario(tx: DbOrTx) {
  const w = await owedWorld(tx)
  const late = (await w.activeSale('A-02', { dueOn: w.day(-10) })).id
  const both = (await w.activeSale('A-03', { gbp: true, n: 2, dueOn: w.day(3) })).id
  const soon = (await w.activeSale('C-01', { dueOn: w.day(3) })).id
  // Allocated oldest due first: the deposit is paid, so it lands on instalment 1.
  await w.record(w.tunde.user, soon, PART_PAID, { email: false, reference: 'PART-1' })
  const pvLate = await w.parkviewSale('B-01', { dueOn: w.day(-70) })
  const offered = await w.offer('C-02', w.chidi.id, { listPrice: '98000000.00' })
  await backdate(tx, offered, 100)
  return { ...w, sales: { late, both, soon, pvLate, offered } }
}

export type OwedScenario = Awaited<ReturnType<typeof owedScenario>>
