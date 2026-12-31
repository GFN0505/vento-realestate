import { lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { createFakeTransport, fakeFeeKobo, fakeTransferReference } from './fake'

// Finance slice 13 (plan §9 "Gateway"): the fake pays out each Lagos day's verified payments in
// one settlement, its own fee rule in integer kobo, and the words in the key script a short
// payout, a deduction and a payment no Verify knows.

const key = (extra = '') => ['sk', 'test', `${extra}${'a'.repeat(40)}`].join('_')
const today = lagosTodayIso()
const window = { from: '2026-01-01', to: '2099-12-31', page: 1, perPage: 100 }

async function paidOnce(extra = '') {
  const g = createFakeTransport().bind(key(extra), { organizationId: 'org-1' })
  const c = await g.createCustomer({
    email: 'adaeze@example.com',
    firstName: 'Adaeze',
    lastName: 'Okonkwo',
    phone: '+2348031234567',
    metadata: { vento_contact: 'c1' },
  })
  if (!c.ok) throw new Error('no customer')
  const dva = await g.createDedicatedAccount({ customer: c.data.code, preferredBank: 'test-bank' })
  if (!dva.ok) throw new Error('no account')
  const ref = fakeTransferReference('50000000', c.data.code, 1)
  const v = await g.verifyTransaction(ref)
  if (!v.ok) throw new Error('not verified')
  return { g, ref }
}

describe('the fake’s fee', () => {
  it('is 1.5% plus ₦100, half-up to the kobo, the ₦100 waived under ₦2,500, capped at ₦2,000', () => {
    expect(fakeFeeKobo('200000')).toBe('3000')
    expect(fakeFeeKobo('250000')).toBe('13750')
    expect(fakeFeeKobo('50000000')).toBe('200000')
    expect(fakeFeeKobo('333')).toBe('5')
    expect(fakeFeeKobo('300')).toBe('5')
    expect(fakeFeeKobo('299')).toBe('4')
  })
})

describe('the fake’s settlements', () => {
  it('pays the day’s payments less the fee, its lines by reference', async () => {
    const { g, ref } = await paidOnce()
    const list = await g.listSettlements(window)
    if (!list.ok) throw new Error('no list')
    const [s, ...more] = list.data.items
    expect(more).toEqual([])
    expect(s).toMatchObject({
      status: 'success',
      currency: 'NGN',
      totalProcessedKobo: '50000000',
      totalFeesKobo: '200000',
      totalAmountKobo: '49800000',
      effectiveAmountKobo: '49800000',
      deductionsKobo: null,
      settlementDate: `${today}T00:00:00.000Z`,
    })
    const lines = await g.listSettlementTransactions(s?.id ?? '', { page: 1, perPage: 100 })
    expect(lines).toMatchObject({
      ok: true,
      data: { items: [{ reference: ref, feesKobo: '200000' }] },
    })
    expect(await g.listSettlementTransactions('1', { page: 1, perPage: 100 })).toMatchObject({
      ok: false,
      status: 404,
    })
  })

  it('pays ₦2,000 short, takes a deduction, or lists a payment nobody verified, as the key says', async () => {
    const short = await paidOnce('short2000')
    const s = await short.g.listSettlements(window)
    expect(s.ok && s.data.items[0]?.totalAmountKobo).toBe('49600000')
    const deducted = await paidOnce('deducted')
    const d = await deducted.g.listSettlements(window)
    expect(d.ok && d.data.items[0]).toMatchObject({
      totalAmountKobo: '49800000',
      effectiveAmountKobo: '49600000',
      deductionsKobo: '200000',
    })
    const unknown = await paidOnce('unknownref')
    const u = await unknown.g.listSettlements(window)
    const id = u.ok ? (u.data.items[0]?.id ?? '') : ''
    const lines = await unknown.g.listSettlementTransactions(id, { page: 1, perPage: 100 })
    expect(lines.ok && lines.data.items.map((l) => l.reference)).toEqual([
      unknown.ref,
      `fake-unknown-${today}`,
    ])
  })
})
