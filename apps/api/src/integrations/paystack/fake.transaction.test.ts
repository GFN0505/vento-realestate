import { describe, expect, it } from 'vitest'
import { createFakeTransport, fakeTransferReference } from './fake'

// Finance slice 12 (plan §9 "Gateway"): the fake's transfer references, so the e2e world can sign
// a webhook that Verify then confirms, and the failures words in the key still script.

const key = (extra = '', mode: 'test' | 'live' = 'test') =>
  ['sk', mode, `${extra}${'a'.repeat(40)}`].join('_')

const adaeze = {
  email: 'adaeze@example.com',
  firstName: 'Adaeze',
  lastName: 'Okonkwo',
  phone: '+2348031234567',
  metadata: { vento_contact: 'c1' },
}

describe('the fake Paystack’s transactions', () => {
  it('verifies a transfer reference to that amount, customer and account', async () => {
    const g = createFakeTransport().bind(key(), { organizationId: 'org-1' })
    const c = await g.createCustomer(adaeze)
    if (!c.ok) throw new Error('no customer')
    const dva = await g.createDedicatedAccount({
      customer: c.data.code,
      preferredBank: 'test-bank',
    })
    if (!dva.ok) throw new Error('no account')
    const ref = fakeTransferReference('247916700', c.data.code, 1)
    const out = await g.verifyTransaction(ref)
    expect(out).toMatchObject({
      ok: true,
      data: {
        reference: ref,
        status: 'success',
        domain: 'test',
        amountKobo: '247916700',
        currency: 'NGN',
        channel: 'dedicated_nuban',
        customerCode: c.data.code,
        receiverAccountNumber: dva.data.accountNumber,
        senderName: 'ADAEZE OKONKWO',
      },
    })
    expect(out.ok && out.data.paidAt).toBeTruthy()
  })

  it('answers the key’s mode and an abandoned transfer', async () => {
    const live = createFakeTransport().bind(key('', 'live'))
    expect(await live.verifyTransaction('fake-tr-100-CUS_1-1')).toMatchObject({
      data: { domain: 'live' },
    })
    expect(await live.verifyTransaction('fake-ab-100-CUS_1-1')).toMatchObject({
      data: { status: 'abandoned', paidAt: null },
    })
  })

  it('does not know any other reference or any id', async () => {
    const g = createFakeTransport().bind(key())
    expect(await g.verifyTransaction('T7c1a0b2d3e4f')).toMatchObject({
      ok: false,
      kind: 'not_found',
    })
    expect(await g.fetchTransaction('4099260516')).toMatchObject({ ok: false, kind: 'not_found' })
  })

  it('still fails as the words in the key script it', async () => {
    const t = createFakeTransport()
    expect(await t.bind(key('slow')).verifyTransaction('fake-tr-1-CUS_1-1')).toMatchObject({
      ok: false,
      kind: 'unavailable',
    })
    expect(await t.bind(key('rejected')).verifyTransaction('fake-tr-1-CUS_1-1')).toMatchObject({
      ok: false,
      kind: 'rejected',
    })
  })
})
