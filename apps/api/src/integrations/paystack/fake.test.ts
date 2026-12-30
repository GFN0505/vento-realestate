import { describe, expect, it } from 'vitest'
import { createFakeTransport } from './fake'
import type { NewCustomer, PaystackGateway } from './gateway'
import { createPaystack } from './transport'

// The fake (plan §9): deterministic account numbers, one Paystack account per organization and
// mode (so a rotated key sees the same customers), and each key switch the e2e world uses.

const key = (extra = '') => `sk_test_${extra}${'a'.repeat(40)}`

const adaeze: NewCustomer = {
  email: 'adaeze@example.com',
  firstName: 'Adaeze',
  lastName: 'Okonkwo',
  phone: '+2348031234567',
  metadata: { vento_contact: 'c1' },
}

async function assign(g: PaystackGateway, c: NewCustomer) {
  const customer = await g.createCustomer(c)
  if (!customer.ok) throw new Error('no customer')
  return g.createDedicatedAccount({ customer: customer.data.code, preferredBank: 'test-bank' })
}

describe('the fake Paystack', () => {
  it('gives the same customer the same number every time, at Test Bank', async () => {
    const one = await assign(createFakeTransport().bind(key()), adaeze)
    const two = await assign(createFakeTransport().bind(key()), adaeze)
    expect(one).toEqual(two)
    expect(one).toMatchObject({
      ok: true,
      data: { bankName: 'Test Bank', bankSlug: 'test-bank', accountName: 'VENTO/ADAEZE OKONKWO' },
    })
    expect(one.ok && one.data.accountNumber).toMatch(/^99\d{8}$/)
  })

  it('keeps each organization apart, even on the same test key, and a rotation within one', async () => {
    const t = createFakeTransport()
    const mine = await assign(t.bind(key(), { organizationId: 'org-1' }), adaeze)
    const theirs = await assign(t.bind(key(), { organizationId: 'org-2' }), adaeze)
    if (!mine.ok || !theirs.ok) throw new Error('no account')
    expect(theirs.data.accountNumber).not.toBe(mine.data.accountNumber)
    expect(theirs.data.customerCode).not.toBe(mine.data.customerCode)
    expect(
      await t.bind(key(), { organizationId: 'org-2' }).fetchDedicatedAccount(mine.data.id),
    ).toMatchObject({ ok: false, kind: 'not_found' })
    expect(
      await t.bind(key('r2'), { organizationId: 'org-1' }).fetchDedicatedAccount(mine.data.id),
    ).toEqual(mine)
  })

  it('keys customers by email and shares one account across keys of a mode', async () => {
    const t = createFakeTransport()
    const made = await assign(t.bind(key()), adaeze)
    if (!made.ok) throw new Error('no account')
    const rotated = t.bind(key('r2'))
    expect(await rotated.fetchDedicatedAccount(made.data.id)).toEqual(made)
    expect(await rotated.createCustomer({ ...adaeze, firstName: 'Ngozi' })).toMatchObject({
      ok: true,
      data: { code: made.data.customerCode },
    })
    const customer = await rotated.fetchCustomer(made.data.customerCode ?? '')
    if (!customer.ok) throw new Error('no customer')
    expect(await rotated.listDedicatedAccounts({ customer: customer.data.id })).toEqual({
      ok: true,
      data: [made.data],
    })
    // The list takes the customer's id: a code is refused.
    expect(
      await rotated.listDedicatedAccounts({ customer: made.data.customerCode ?? '' }),
    ).toMatchObject({ ok: false, kind: 'refused', status: 400 })
    expect(await t.bind(key('other')).fetchDedicatedAccount(made.data.id)).toMatchObject({
      ok: false,
      kind: 'not_found',
    })
    expect(
      await t.bind(`sk_live_${'a'.repeat(40)}`).fetchDedicatedAccount(made.data.id),
    ).toMatchObject({ ok: false, kind: 'not_found' })
  })

  it('answers each key switch', async () => {
    const t = createFakeTransport()
    expect(await t.bind(key('rejected')).checkKey()).toMatchObject({
      kind: 'rejected',
      status: 401,
    })
    expect(await t.bind(key('slow')).providers()).toMatchObject({ kind: 'unavailable', status: 0 })
    expect(await t.bind(key('novas')).providers()).toMatchObject({ kind: 'refused', status: 400 })
    expect(await t.bind(key()).providers()).toMatchObject({
      ok: true,
      data: [{ slug: 'test-bank', bankName: 'Test Bank' }],
    })
    const limited = t.bind(key('limit3'))
    for (const n of [1, 2, 3]) {
      expect((await assign(limited, { ...adaeze, email: `b${n}@example.com` })).ok).toBe(true)
    }
    expect(await assign(limited, { ...adaeze, email: 'b4@example.com' })).toMatchObject({
      ok: false,
      kind: 'refused',
    })
  })

  it('is what createPaystack makes for fake, and http otherwise', () => {
    expect(createPaystack({ PAYSTACK_TRANSPORT: 'fake' }).kind).toBe('fake')
    expect(createPaystack({ PAYSTACK_TRANSPORT: 'http' }).kind).toBe('http')
  })
})
