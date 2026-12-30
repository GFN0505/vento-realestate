import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { contextFor } from '@/test/factories'
import { settleCommittedFiles } from '../bills/bills.approve.test-world'
import { payInput } from '../bills/bills.pay.test-world'
import { payBill } from '../bills/pay'
import { recordRemittance } from './remit'
import {
  accountBill,
  ogunKey,
  REMIT_ON,
  remitIn,
  type TaxesWorld,
  taxesWorld,
} from './taxes.test-world'

// Credit note numbering and a payment landing while a remittance records, on real connections.

const T = { timeout: 120_000 }

async function committed(o: { ade?: boolean; open?: boolean } = {}) {
  return (await db.transaction(async (tx) => {
    const w = await taxesWorld(tx, { ade: o.ade })
    const billId = o.open
      ? await accountBill(tx, w, { number: 'LRC-2', total: '1000000.00', vendorId: w.roofing.id })
      : null
    const pay = billId
      ? await payInput({ ...w, billRow: w.billRow }, billId, '1000000.00', {
          paidOn: '2026-12-22',
        })
      : null
    await settleCommittedFiles(tx, w.org.id)
    return { w, pay }
  })) as { w: TaxesWorld; pay: Awaited<ReturnType<typeof payInput>> | null }
}

const ctx = (w: TaxesWorld, who: 'tunde' | 'owner') =>
  contextFor(db, who === 'owner' ? w.org.owner : w.tunde.user, w.org, w.storage)

const numbers = async (org: string) =>
  (
    await db.execute<{ number: number }>(
      sql`select number from wht_credit_notes where organization_id = ${org} order by number`,
    )
  ).rows.map((r) => r.number)

describe('at the same moment', () => {
  it('NRS and Ogun remittances number their credit notes 1 to 3, no gap or repeat', T, async () => {
    const { w } = await committed({ ade: true })
    const ogun = remitIn(w, { ...ogunKey(w), expectedAmount: '40000.00', expectedCount: 1 })
    await Promise.all([
      ctx(w, 'tunde').then((c) => recordRemittance(c, remitIn(w), REMIT_ON)),
      ctx(w, 'owner').then((c) => recordRemittance(c, ogun, REMIT_ON)),
    ])
    expect(await numbers(w.org.id)).toEqual([1, 2, 3])
  })

  it('a payment and a remittance: covered whole, or the sheet is stale', T, async () => {
    const { w, pay } = await committed({ open: true })
    if (!pay) throw new Error('no open bill')
    const [, remit] = await Promise.all([
      ctx(w, 'tunde').then((c) => payBill(c, pay, REMIT_ON)),
      ctx(w, 'owner')
        .then((c) => recordRemittance(c, remitIn(w), REMIT_ON))
        .then(
          () => 'ok',
          (e: { data?: { reason?: string } }) => e.data?.reason,
        ),
    ])
    expect(['ok', 'stale']).toContain(remit)
    expect(await numbers(w.org.id)).toEqual(remit === 'ok' ? [1, 2] : [])
  })
})
