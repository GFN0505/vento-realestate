import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { unitTypes } from '@/db/schema'
import { subscriptionMoney } from '@/modules/payments/money-read'
import { DEPOSIT, receiptsWorld } from '@/modules/payments/receipts.test-world'
import { createPriceList } from '@/test/factories'
import { TODAY } from '../sales.test-world'
import { saleInput } from '../subscriptions.test-world'

// The Overdue buyers tests' world (Sales slice 7 plan §8): the receipts world with three active
// sales whose schedules are moved back in time (test-only: no flow back-dates a sale), so each is
// overdue today in its own bucket, plus an offered sale that is overdue but never ages:
// - Adaeze, Victoria Gardens A-02, NGN, 100 days back;
// - Chidi, Victoria Gardens A-03, GBP at ₦1,960 (diaspora), 40 days back;
// - Adaeze again, Parkview B-01 (Parkview Residences SPV Ltd), NGN, 130 days back;
// - Chidi, Victoria Gardens C-01, offered with nothing paid, 100 days back.
// Funmi (Admin) reaches only Parkview's company; Halima (PM) only Victoria Gardens' project.

export const GBP_RATE = '1960'

/** Moves every schedule row of a sale `days` earlier (replica role: the row guards stay off). */
export async function backdate(tx: DbOrTx, subscriptionId: string, days: number): Promise<void> {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update schedule_rows set due_on = due_on - ${days}::int
    where subscription_id = ${subscriptionId}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

export async function overdueWorld(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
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
  const depositOf = async (id: string, currency: 'NGN' | 'GBP') =>
    (await subscriptionMoney(tx, w.org.id, [{ id, currency }], TODAY)).get(id)?.depositAmount ??
    '0.00'

  const adaVg = await w.offer('A-02', w.adaeze.id)
  await w.record(w.tunde.user, adaVg, DEPOSIT, { email: false })
  await backdate(tx, adaVg, 100)

  const chidiGbp = await w.offer('A-03', w.chidi.id, { fx: { rate: GBP_RATE } })
  await w.record(w.tunde.user, chidiGbp, await depositOf(chidiGbp, 'GBP'), {
    currency: 'GBP',
    fx: { rate: GBP_RATE, source: 'cbn_official', date: TODAY },
    method: 'foreign_transfer',
    account: w.vgGbp,
    email: false,
  })
  await backdate(tx, chidiGbp, 40)

  const created = await w.client(w.grace.user).client.sales.subscriptions.create(
    saleInput({
      unitId: await w.unitId('B-01'),
      contactId: w.adaeze.id,
      priceListId: pvList.id,
      listPrice: '82320000.00',
      plan: w.plan24,
      emailLetter: false,
    }),
  )
  if (created.status !== 'created') throw new Error('expected created')
  const adaPv = created.subscription.id
  await w.record(w.tunde.user, adaPv, await depositOf(adaPv, 'NGN'), {
    account: w.access,
    email: false,
  })
  await backdate(tx, adaPv, 130)

  const offered = await w.offer('C-01', w.chidi.id, { listPrice: '98000000.00' })
  await backdate(tx, offered, 100)

  return { ...w, pvList, sales: { adaVg, chidiGbp, adaPv, offered } }
}

export type OverdueWorld = Awaited<ReturnType<typeof overdueWorld>>
