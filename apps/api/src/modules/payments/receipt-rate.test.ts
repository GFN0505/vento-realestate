import { addDays, FX_DATE_AFTER_RECEIVED_MESSAGE } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '@/db/schema'
import { addRateRow, rateRow } from '@/modules/ledger/fx/fx.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { receiptsWorld } from './receipts.test-world'

// Record receipt and the organization's FX rates (Finance slice 7 plan §5 "Record receipt", §9
// "Receipts"): the draft pre-fills the CBN rate offered today, `receipts.rate` answers for another
// day, and the receipt's audit event says how the typed rate compares with CBN's. Nothing is
// refused for differing; without Accounting nothing here is read.

const T = { timeout: 60_000 }

/** Chidi's GBP sale at ₦1,960, with Tunde's Record receipt procedures. */
async function gbpSale(tx: Parameters<typeof receiptsWorld>[0]) {
  const w = await receiptsWorld(tx)
  const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
  return { w, sub, receipts: w.client(w.tunde.user).client.finance.receipts }
}

async function recordedAudit(tx: Parameters<typeof receiptsWorld>[0], orgId: string) {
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

describe('the CBN rate on Record receipt', T, () => {
  it('pre-fills the CBN rate offered today, never a bank or manual one', () =>
    withRollback(async (tx) => {
      const { w, sub, receipts } = await gbpSale(tx)
      expect((await receipts.draft({ subscriptionId: sub })).cbnRate).toBeNull()
      await addRateRow(tx, w.org, { date: TODAY, rate: '1990', source: 'bank' })
      expect((await receipts.draft({ subscriptionId: sub })).cbnRate).toBeNull()
      const id = await addRateRow(tx, w.org, { date: addDays(TODAY, -2), rate: '1962.5' })
      expect((await receipts.draft({ subscriptionId: sub })).cbnRate).toMatchObject({
        id,
        rate: '1962.500000',
        source: 'cbn_official',
        date: addDays(TODAY, -2),
      })
    }))

  it('offers none for a naira sale, or when Accounting is off', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const ngn = await w.offer('A-02', w.adaeze.id)
      const gbp = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      const receipts = w.client(w.tunde.user).client.finance.receipts
      expect((await receipts.draft({ subscriptionId: ngn })).cbnRate).toBeNull()
      expect((await receipts.rate({ subscriptionId: ngn, on: TODAY })).cbn).toBeNull()
      expect((await receipts.draft({ subscriptionId: gbp })).cbnRate).not.toBeNull()
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      expect((await receipts.draft({ subscriptionId: gbp })).cbnRate).toBeNull()
      expect((await receipts.rate({ subscriptionId: gbp, on: TODAY })).cbn).toBeNull()
    }))

  it('answers for another received-on day, within seven days of it', () =>
    withRollback(async (tx) => {
      const { w, sub, receipts } = await gbpSale(tx)
      const day = addDays(TODAY, -10)
      await addRateRow(tx, w.org, { date: addDays(day, -7), rate: '1940' })
      expect((await receipts.rate({ subscriptionId: sub, on: day })).cbn).toMatchObject({
        rate: '1940.000000',
        date: addDays(day, -7),
      })
      expect((await receipts.rate({ subscriptionId: sub, on: addDays(day, 1) })).cbn).toBeNull()
    }))

  it('finds no sale outside the person’s scope or organization', () =>
    withRollback(async (tx) => {
      const { w, sub } = await gbpSale(tx)
      const other = await createOrganization(tx)
      const outsider = await createMember(tx, other, { role: 'finance' })
      await expect(
        clientAs(tx, outsider.user).client.finance.receipts.rate({
          subscriptionId: sub,
          on: TODAY,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const parkviewOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      await expect(
        w
          .client(parkviewOnly.user)
          .client.finance.receipts.rate({ subscriptionId: sub, on: TODAY }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('the receipt’s audit event', T, () => {
  it('records the CBN rate and how far the typed one is off, without refusing it', () =>
    withRollback(async (tx) => {
      const { w, sub } = await gbpSale(tx)
      await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      await w.record(w.tunde.user, sub, '100.00', {
        currency: 'GBP',
        fx: { rate: '2058', source: 'bank', date: TODAY },
        method: 'foreign_transfer',
        account: w.vgGbp,
      })
      expect(await recordedAudit(tx, w.org.id)).toMatchObject({
        fxRate: '2058.000000',
        cbnRate: '1960.000000',
        cbnDate: TODAY,
        edited: true,
        offPercent: '5.0',
      })
    }))

  it('marks a receipt at the CBN rate unedited, and that rate is then used', () =>
    withRollback(async (tx) => {
      const { w, sub } = await gbpSale(tx)
      const id = await addRateRow(tx, w.org, { date: TODAY, rate: '1961' })
      await w.record(w.tunde.user, sub, '100.00', {
        currency: 'GBP',
        fx: { rate: '1961', source: 'cbn_official', date: TODAY },
        method: 'foreign_transfer',
        account: w.vgGbp,
      })
      expect(await recordedAudit(tx, w.org.id)).toMatchObject({ edited: false, offPercent: '0.0' })
      const rates = w.client(w.tunde.user).client.accounting.fx.rates
      await expect(rates.correct({ id, version: 1, rate: '1962' })).rejects.toMatchObject({
        data: { reason: 'rate_used' },
      })
      expect((await rateRow(tx, w.org.id, id))?.rate).toBe('1961.000000')
    }))

  it('leaves the comparison out with no CBN rate in the window', () =>
    withRollback(async (tx) => {
      const { w, sub } = await gbpSale(tx)
      await w.record(w.tunde.user, sub, '100.00', {
        currency: 'GBP',
        fx: { rate: '1960', source: 'manual', date: TODAY },
        method: 'foreign_transfer',
        account: w.vgGbp,
      })
      const metadata = await recordedAudit(tx, w.org.id)
      expect(metadata.fxRate).toBe('1960.000000')
      expect(metadata).not.toHaveProperty('cbnRate')
    }))
})

describe('the receipt’s rate date', T, () => {
  it('is refused, in words, when it is after the day the money came in', () =>
    withRollback(async (tx) => {
      const { w, sub } = await gbpSale(tx)
      await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      const out = await w
        .record(w.tunde.user, sub, '100.00', {
          currency: 'GBP',
          receivedOn: addDays(TODAY, -1),
          fx: { rate: '1960', source: 'cbn_official', date: TODAY },
          method: 'foreign_transfer',
          account: w.vgGbp,
        })
        .catch((e: unknown) => e)
      expect(out).toMatchObject({ code: 'BAD_REQUEST' })
      expect(JSON.stringify(out)).toContain(FX_DATE_AFTER_RECEIVED_MESSAGE)
    }))
})
