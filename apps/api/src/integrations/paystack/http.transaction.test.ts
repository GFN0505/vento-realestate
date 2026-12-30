import { describe, expect, it } from 'vitest'
import { createHttpTransport, PAYSTACK_API } from './http'

// Finance slice 12 (plan §9 "Gateway"): Verify and fetch by id against a stubbed fetch, so no
// request leaves the process. The amount stays integer kobo; metadata comes as an object, a JSON
// string or empty; every failure maps as the other calls do.

const KEY = ['sk', 'test', 'k'.repeat(40)].join('_')

function stub(status: number, body: unknown) {
  const seen: string[] = []
  const fetch: typeof globalThis.fetch = async (input) => {
    seen.push(String(input))
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { seen, gateway: createHttpTransport({ fetch }).bind(KEY) }
}

const DVA_CHARGE = {
  id: 4099260516,
  domain: 'test',
  status: 'success',
  reference: 'T7c1a0b2d3e4f',
  amount: 247916700,
  requested_amount: 247916700,
  fees: 30000,
  currency: 'NGN',
  paid_at: '2026-12-30T09:15:02.000Z',
  channel: 'dedicated_nuban',
  metadata: '',
  customer: { id: 100110, customer_code: 'CUS_abc123', email: 'adaeze@example.com' },
  authorization: {
    channel: 'dedicated_nuban',
    receiver_bank_account_number: '9912345678',
    receiver_bank: 'Test Bank',
    sender_name: 'ADAEZE OKONKWO',
    sender_bank_account_number: 'XXXXXX4567',
    narration: 'SUB-0142',
  },
}

describe('Verify and fetch a transaction', () => {
  it('verifies by reference and keeps only the fields matched on', async () => {
    const { seen, gateway } = stub(200, { status: true, data: DVA_CHARGE })
    expect(await gateway.verifyTransaction('T7c1a0b2d3e4f')).toEqual({
      ok: true,
      data: {
        id: '4099260516',
        reference: 'T7c1a0b2d3e4f',
        status: 'success',
        domain: 'test',
        amountKobo: '247916700',
        requestedAmountKobo: '247916700',
        feesKobo: '30000',
        currency: 'NGN',
        paidAt: '2026-12-30T09:15:02.000Z',
        channel: 'dedicated_nuban',
        customerCode: 'CUS_abc123',
        receiverAccountNumber: '9912345678',
        senderName: 'ADAEZE OKONKWO',
        narration: 'SUB-0142',
        metadata: null,
      },
    })
    expect(seen[0]).toBe(`${PAYSTACK_API}/transaction/verify/T7c1a0b2d3e4f`)
  })

  it('escapes the reference in the path', async () => {
    const { seen, gateway } = stub(200, { status: true, data: DVA_CHARGE })
    await gateway.verifyTransaction('a/b?c')
    expect(seen[0]).toBe(`${PAYSTACK_API}/transaction/verify/a%2Fb%3Fc`)
  })

  it('reads metadata as an object or as a JSON string', async () => {
    const meta = { vento_checkout: 'c1', vento_subscription: 's1' }
    const asObject = stub(200, { status: true, data: { ...DVA_CHARGE, metadata: meta } })
    const asString = stub(200, {
      status: true,
      data: { ...DVA_CHARGE, metadata: JSON.stringify(meta) },
    })
    const broken = stub(200, { status: true, data: { ...DVA_CHARGE, metadata: '{oops' } })
    expect(await asObject.gateway.verifyTransaction('r')).toMatchObject({
      data: { metadata: meta },
    })
    expect(await asString.gateway.verifyTransaction('r')).toMatchObject({
      data: { metadata: meta },
    })
    expect(await broken.gateway.verifyTransaction('r')).toMatchObject({ data: { metadata: null } })
  })

  it('answers an abandoned payment with its status and no paid-at', async () => {
    const { gateway } = stub(200, {
      status: true,
      data: { ...DVA_CHARGE, status: 'abandoned', paid_at: null },
    })
    expect(await gateway.verifyTransaction('r')).toMatchObject({
      ok: true,
      data: { status: 'abandoned', paidAt: null },
    })
  })

  it('refuses an amount that is not whole kobo as unreadable', async () => {
    const { gateway } = stub(200, { status: true, data: { ...DVA_CHARGE, amount: 2479167.5 } })
    expect(await gateway.verifyTransaction('r')).toMatchObject({ ok: false, kind: 'unavailable' })
  })

  it('maps 404, 401 and 429 as the other calls do', async () => {
    const missing = stub(404, { status: false, message: 'Transaction reference not found' })
    expect(await missing.gateway.verifyTransaction('r')).toMatchObject({
      ok: false,
      kind: 'not_found',
    })
    expect(await stub(401, { status: false }).gateway.verifyTransaction('r')).toMatchObject({
      kind: 'rejected',
    })
    expect(await stub(429, { status: false }).gateway.verifyTransaction('r')).toMatchObject({
      kind: 'limited',
    })
  })

  it('times out to unavailable', async () => {
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })
    const slow = createHttpTransport({ fetch: hang, timeoutMs: 20 }).bind(KEY)
    expect(await slow.verifyTransaction('r')).toMatchObject({ ok: false, status: 0 })
  })

  it('fetches by Paystack’s id', async () => {
    const { seen, gateway } = stub(200, { status: true, data: DVA_CHARGE })
    expect(await gateway.fetchTransaction('4099260516')).toMatchObject({
      ok: true,
      data: { reference: 'T7c1a0b2d3e4f', amountKobo: '247916700' },
    })
    expect(seen[0]).toBe(`${PAYSTACK_API}/transaction/4099260516`)
  })
})
