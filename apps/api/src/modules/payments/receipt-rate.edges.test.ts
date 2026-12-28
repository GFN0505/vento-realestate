import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents } from '@/db/schema'
import { addRateRow } from '@/modules/ledger/fx/fx.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createOrganization, setOverride } from '@/test/factories'
import { receiptsWorld } from './receipts.test-world'

// Record receipt's CBN rate at its edges (Finance slice 7 plan §5, §9): the seven days across a
// weekend and a year end, withdrawn rates, and what the audit event says.

const T = { timeout: 120_000 }

async function gbpSale(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
  const receipts = w.client(w.tunde.user).client.finance.receipts
  const cbn = async (on: string) => (await receipts.rate({ subscriptionId: sub, on })).cbn
  return { w, sub, receipts, cbn }
}

const withdraw = (tx: DbOrTx, userId: string, id: string) =>
  tx.execute(sql`update fx_rates set withdrawn_at = now(), withdrawn_by_user_id = ${userId},
    withdraw_reason = 'Wrong' where id = ${id}`)

async function audit(tx: DbOrTx, orgId: string) {
  const [row] = await tx
    .select({ metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, orgId),
        eq(auditEvents.action, 'finance.receipt.recorded'),
      ),
    )
  return (row?.metadata ?? {}) as Record<string, unknown>
}

const atRate = (w: Awaited<ReturnType<typeof gbpSale>>['w'], rate: string, on = TODAY) => ({
  currency: 'GBP' as const,
  fx: { rate, source: 'bank' as const, date: on },
  method: 'foreign_transfer' as const,
  account: w.vgGbp,
  receivedOn: on,
})

describe('the seven days', T, () => {
  it.each([
    ['the Saturday after', '2027-01-02', 'CBN · Fri 1 Jan 2027'],
    ['the Sunday after', '2027-01-03', 'CBN · Fri 1 Jan 2027'],
    ['the seventh day after', '2027-01-08', 'CBN · Fri 1 Jan 2027'],
    ['the day itself', '2027-01-01', 'CBN · 1 Jan 2027'],
  ])('offers Friday’s rate on %s', (_name, on, label) =>
    withRollback(async (tx) => {
      const { w, cbn } = await gbpSale(tx)
      await addRateRow(tx, w.org, { date: '2027-01-01', rate: '1970' })
      expect(await cbn(on)).toMatchObject({ date: '2027-01-01', label })
    }),
  )

  it('offers nothing on the eighth day, or the day before the rate', () =>
    withRollback(async (tx) => {
      const { w, cbn } = await gbpSale(tx)
      await addRateRow(tx, w.org, { date: '2027-01-01', rate: '1970' })
      expect(await cbn('2027-01-09')).toBeNull()
      expect(await cbn('2026-12-31')).toBeNull()
    }))

  it('skips a withdrawn rate for the one before it, and takes its replacement', () =>
    withRollback(async (tx) => {
      const { w, cbn } = await gbpSale(tx)
      await addRateRow(tx, w.org, { date: '2027-01-01', rate: '1970' })
      const id = await addRateRow(tx, w.org, { date: '2027-01-04', rate: '1980' })
      await withdraw(tx, w.org.owner.id, id)
      expect(await cbn('2027-01-04')).toMatchObject({ rate: '1970.000000' })
      await addRateRow(tx, w.org, { date: '2027-01-04', rate: '1981' })
      expect(await cbn('2027-01-04')).toMatchObject({ rate: '1981.000000' })
    }))

  it('keeps to the sale’s currency', () =>
    withRollback(async (tx) => {
      const { w, cbn } = await gbpSale(tx)
      await addRateRow(tx, w.org, { date: TODAY, rate: '1400', currency: 'USD' })
      expect(await cbn(TODAY)).toBeNull()
    }))
})

describe('the audit comparison', T, () => {
  it('compares with the received-on day’s rate, not today’s', () =>
    withRollback(async (tx) => {
      const { w, sub } = await gbpSale(tx)
      const day = addDays(TODAY, -3)
      // A receipt can't be dated before its sale, so the sale is made older.
      // The sale date is frozen by a guard, so triggers are off for this one planted value.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update subscriptions set subscribed_on = subscribed_on - 10
        where organization_id = ${w.org.id} and id = ${sub}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await addRateRow(tx, w.org, { date: day, rate: '1975' })
      await addRateRow(tx, w.org, { date: TODAY, rate: '2500' })
      await w.record(w.tunde.user, sub, '100.00', atRate(w, '2016.50', day))
      expect(await audit(tx, w.org.id)).toMatchObject({
        cbnRate: '1975.000000',
        cbnDate: day,
        edited: true,
        offPercent: '2.1',
      })
    }))

  it('says edited for a difference too small to show in one decimal', () =>
    withRollback(async (tx) => {
      const { w, sub } = await gbpSale(tx)
      await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      await w.record(w.tunde.user, sub, '100.00', atRate(w, '1960.000001'))
      expect(await audit(tx, w.org.id)).toMatchObject({ edited: true, offPercent: '0.0' })
    }))

  it('records a rate far from CBN’s without refusing it', () =>
    withRollback(async (tx) => {
      const { w, sub } = await gbpSale(tx)
      await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      await w.record(w.tunde.user, sub, '100.00', atRate(w, '196'))
      expect(await audit(tx, w.org.id)).toMatchObject({ edited: true, offPercent: '90.0' })
    }))

  it('ignores a withdrawn rate and another organization’s', () =>
    withRollback(async (tx) => {
      const { w, sub } = await gbpSale(tx)
      const theirs = await createOrganization(tx)
      await addRateRow(tx, theirs, { date: TODAY, rate: '1960' })
      const mine = await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      await withdraw(tx, w.org.owner.id, mine)
      await w.record(w.tunde.user, sub, '100.00', atRate(w, '1960'))
      expect(await audit(tx, w.org.id)).not.toHaveProperty('cbnRate')
    }))

  it('is left out with Accounting off, and the receipt records', () =>
    withRollback(async (tx) => {
      const { w, sub } = await gbpSale(tx)
      await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      await w.record(w.tunde.user, sub, '100.00', atRate(w, '1980'))
      const metadata = await audit(tx, w.org.id)
      expect(metadata.fxRate).toBe('1980.000000')
      expect(metadata).not.toHaveProperty('cbnRate')
      expect(metadata).not.toHaveProperty('edited')
    }))
})
